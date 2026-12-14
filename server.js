require("dotenv").config();

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const path = require("path");
const crypto = require("crypto");
const { Pool } = require("pg");

const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand
} = require("@aws-sdk/client-s3");

const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");

const app = express();

const BUCKET = process.env.AWS_S3_BUCKET || "rental-connect-media";
const MAX_PHOTO_SIZE = 5 * 1024 * 1024;

app.use(helmet({
  contentSecurityPolicy: false
}));

app.use(cors());
app.use(express.json({ limit: "7mb" }));

// Neon PostgreSQL connection
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: {
    rejectUnauthorized: false
  }
});

// Neon private object storage
let s3Client;

function getS3Client() {
  if (!s3Client) {
    const required = [
      "AWS_ENDPOINT_URL_S3",
      "AWS_ACCESS_KEY_ID",
      "AWS_SECRET_ACCESS_KEY",
      "AWS_REGION"
    ];

    for (const name of required) {
      if (!process.env[name]) {
        const error = new Error(
          "Property photo storage is not configured yet. Other preview features remain available."
        );
        error.statusCode = 503;
        error.code = "STORAGE_NOT_CONFIGURED";
        throw error;
      }
    }

    s3Client = new S3Client({
      endpoint: process.env.AWS_ENDPOINT_URL_S3,
      region: process.env.AWS_REGION,
      forcePathStyle: true,
      credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY
      }
    });
  }

  return s3Client;
}

// Generate temporary private image URL
async function createPhotoUrl(objectKey, expiresIn = 300) {
  if (!objectKey) return null;

  const command = new GetObjectCommand({
    Bucket: BUCKET,
    Key: objectKey
  });

  return getSignedUrl(
    getS3Client(),
    command,
    { expiresIn }
  );
}

// Cached authentication tools and signing keys
let joseModule;
let remoteJwks;

async function getJose() {
  if (!joseModule) {
    joseModule = await import("jose");
  }

  return joseModule;
}

// Verify signed Neon Auth token
async function verifyAuthToken(token) {
  const jwksUrl = process.env.NEON_AUTH_JWKS_URL;
  const issuer = process.env.NEON_AUTH_ISSUER;

  if (!jwksUrl || !issuer) {
    throw new Error("Authentication environment variables are missing.");
  }

  const { createRemoteJWKSet, jwtVerify } = await getJose();

  if (!remoteJwks) {
    remoteJwks = createRemoteJWKSet(new URL(jwksUrl));
  }

  const { payload } = await jwtVerify(token, remoteJwks, {
    issuer
  });

  return payload;
}

// Require a valid signed-in user
async function requireAuth(req, res, next) {
  const authorization = req.headers.authorization || "";

  if (!authorization.startsWith("Bearer ")) {
    return res.status(401).json({
      success: false,
      message: "Please sign in to continue."
    });
  }

  const token = authorization.slice(7).trim();

  if (!token) {
    return res.status(401).json({
      success: false,
      message: "Authentication token is missing."
    });
  }

  try {
    const payload = await verifyAuthToken(token);

    if (typeof payload.sub !== "string") {
      return res.status(401).json({
        success: false,
        message: "Invalid authentication token."
      });
    }

    req.authUserId = payload.sub;
    req.authEmail = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
    req.authName = typeof payload.name === "string" ? payload.name.trim() : "";

    // Neon Managed Auth JWTs do not include an email-verification claim.
    // Read the authoritative verification state from the Neon Auth user row.
    const authUserResult = await pool.query(
      `SELECT email, "emailVerified"
       FROM neon_auth.user
       WHERE id = $1
       LIMIT 1`,
      [req.authUserId]
    );
    const authUser = authUserResult.rows[0];
    req.authEmailVerified = Boolean(
      authUser &&
      authUser.emailVerified === true &&
      typeof authUser.email === "string" &&
      authUser.email.trim().toLowerCase() === req.authEmail
    );
    next();

  } catch (error) {
    console.error(
      "Authentication verification failed:",
      error.message
    );

    return res.status(401).json({
      success: false,
      message: "Your session could not be verified. Please sign in again."
    });
  }
}

// Resolve the authenticated Neon user to the application's account record.
async function getActiveAppUser(authUserId) {
  const result = await pool.query(
    `SELECT id, full_name, email, role, account_status
     FROM public.users
     WHERE auth_user_id = $1
       AND account_status = 'active'
     LIMIT 1`,
    [authUserId]
  );
  return result.rows[0] || null;
}


// Require a verified administrator account.
async function requireAdmin(req, res, next) {
  try {
    const result = await pool.query(
      `SELECT id, full_name, email, role, account_status
       FROM public.users
       WHERE auth_user_id = $1 AND account_status = 'active' AND role = 'admin'
       LIMIT 1`,
      [req.authUserId]
    );
    if (!result.rows.length) {
      return res.status(403).json({ success: false, message: "Administrator access is required." });
    }
    req.adminUser = result.rows[0];
    next();
  } catch (error) {
    next(error);
  }
}

// Verify the private owner-link cookie for administrator actions.
function constantTimeSecretMatch(candidate, expected) {
  if (typeof candidate !== "string" || typeof expected !== "string" || !candidate || !expected) return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function requireOwnerAdmin(req, res, next) {
  const expected = process.env.OWNER_ADMIN_SECRET;
  const cookieHeader = req.headers.cookie || "";
  const match = cookieHeader.match(/(?:^|;\s*)rcsa_owner=([^;]+)/);
  const candidate = match ? decodeURIComponent(match[1]) : "";
  if (!expected || !constantTimeSecretMatch(candidate, expected)) {
    return res.status(401).json({ success: false, message: "Open your private administrator link to access this dashboard." });
  }
  next();
}

// Record administrator actions without storing private message contents or credentials.
async function recordAdminAudit(action, entityType, entityId, summary, metadata = {}) {
  try {
    await pool.query(
      `INSERT INTO public.admin_audit_log
        (actor_label, action, entity_type, entity_id, summary, metadata)
       VALUES ('Private owner', $1, $2, $3, $4, $5::jsonb)`,
      [action, entityType, String(entityId), summary, JSON.stringify(metadata)]
    );
  } catch (error) {
    console.error("Admin audit log write failed:", error.message);
  }
}

// Require an active landlord account
async function requireLandlord(req, res, next) {
  try {
    const result = await pool.query(
      `SELECT
        u.id AS user_id,
        u.full_name,
        u.email,
        u.phone,
        u.role,
        u.account_status,
        lp.id AS landlord_profile_id,
        lp.business_name,
        lp.account_type,
        lp.verification_status,
        lp.profile_photo_url
      FROM public.users u
      INNER JOIN public.landlord_profiles lp
        ON lp.user_id = u.id
      WHERE u.auth_user_id = $1
        AND u.role = 'landlord'
        AND u.account_status = 'active'
        AND lp.verification_status = 'verified'
      LIMIT 1`,
      [req.authUserId]
    );

    if (result.rows.length === 0) {
      return res.status(403).json({
        success: false,
        message: "Your Property Partner application is awaiting administrator approval, or your Property Partner access is not active."
      });
    }

    req.landlord = result.rows[0];
    next();

  } catch (error) {
    console.error("Landlord verification error:", error.message);
    next(error);
  }
}

// Validate uploaded image
function validateImage(buffer, contentType) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return false;
  }

  if (buffer.length > MAX_PHOTO_SIZE) {
    return false;
  }

  if (
    contentType === "image/jpeg" &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return true;
  }

  if (
    contentType === "image/png" &&
    buffer.subarray(0, 8).equals(
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
    )
  ) {
    return true;
  }

  if (
    contentType === "image/webp" &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return true;
  }

  return false;
}

// Read and validate image data
function readImage(body) {
  let contentType = body.contentType;
  let base64 = body.image;

  if (typeof base64 !== "string") {
    throw new Error("Please select a profile photo.");
  }

  const dataUrl = base64.match(
    /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/i
  );

  if (dataUrl) {
    contentType = dataUrl[1].toLowerCase();
    base64 = dataUrl[2];
  }

  if (
    !["image/jpeg", "image/png", "image/webp"].includes(contentType)
  ) {
    throw new Error("Only JPG, PNG and WebP images are accepted.");
  }

  if (
    base64.length > 7 * 1024 * 1024 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) ||
    base64.length % 4 !== 0
  ) {
    throw new Error("The uploaded image is invalid or too large.");
  }

  const buffer = Buffer.from(base64, "base64");

  if (!validateImage(buffer, contentType)) {
    throw new Error("The image format is invalid or exceeds 5 MB.");
  }

  return { buffer, contentType };
}

// Validate and prepare property details


function prepareProperty(body) {
  const text = (value, maxLength) => {
    if (typeof value !== "string") return "";
    return value.trim().slice(0, maxLength);
  };

  const number = (value, defaultValue = 0) => {
    if (value === undefined || value === null || value === "") {
      return defaultValue;
    }

    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : NaN;
  };

  const title = text(body.title, 180);
  const description = text(body.description, 20000);
  const propertyType = text(body.property_type, 50);

  const rentalPrice = number(body.rental_price, null);
  const nightlyRate = number(body.nightly_rate, null);
  const weeklyRate = number(body.weekly_rate, null);
  const deposit = number(body.deposit, 0);
  const minStayDays = number(body.min_stay_days, 1);

  const bedrooms = number(body.bedrooms, 0);
  const bathrooms = number(body.bathrooms, 0);
  const parkingSpaces = number(body.parking_spaces, 0);
const maxGuests = number(body.max_guests, null);
  const parkingType = text(body.parking_type, 100);
  const parkingDescription = text(body.parking_description, 2000);
const allowedMealOptions = [
  "Breakfast",
  "Lunch",
  "Dinner",
  "Self-catering"
];

const mealOptions = Array.isArray(body.meal_options)
  ? [...new Set(
      body.meal_options.filter(option =>
        typeof option === "string" &&
        allowedMealOptions.includes(option)
      )
    )]
  : [];
  const address = text(body.address, 2000);
  const suburb = text(body.suburb, 120);
  const city = text(body.city, 120);
  const province = text(body.province, 120);
  const postalCode = text(body.postal_code, 20);

  const latitude =
    body.latitude === "" || body.latitude === undefined ||
    body.latitude === null
      ? null
      : number(body.latitude, NaN);
  const longitude =
    body.longitude === "" || body.longitude === undefined ||
    body.longitude === null
      ? null
      : number(body.longitude, NaN);
  const publicLocationEnabled = body.public_location_enabled === true;

  const accommodationTypes = [
    "Guesthouses and B&Bs",
    "Hotels",
    "Lodges and safari accommodation",
    "Farm stays",
    "Resorts",
    "Country houses",
    "Houseboats"
  ];

  const isAccommodation = accommodationTypes
    .map(type => type.toLowerCase())
    .includes(propertyType.toLowerCase());

  const statusMap = {
    available: "published",
    occupied: "rented",
    pending: "pending",
    unavailable: "removed"
  };

  const allowedStatuses = [
    "draft",
    "pending",
    "published",
    "rented",
    "rejected",
    "removed"
  ];

  const requestedStatus =
    text(body.status, 30).toLowerCase() || "available";

  const status =
    statusMap[requestedStatus] || requestedStatus;

  if (!title) {
    return { error: "Please enter a property title." };
  }

  if (!propertyType) {
    return { error: "Please select a property type." };
  }

  if (
    (rentalPrice !== null &&
      (!Number.isFinite(rentalPrice) || rentalPrice <= 0)) ||
    (nightlyRate !== null &&
      (!Number.isFinite(nightlyRate) || nightlyRate <= 0)) ||
    (weeklyRate !== null &&
      (!Number.isFinite(weeklyRate) || weeklyRate <= 0))
  ) {
    return { error: "Please enter valid prices greater than zero." };
  }

  const selectedPrices = [
    rentalPrice,
    weeklyRate,
    nightlyRate
  ].filter(price => price !== null);

  if (selectedPrices.length === 0) {
    return {
      error: "Please enter a monthly, weekly or nightly price."
    };
  }

  if (selectedPrices.length > 1) {
    return {
      error: "Please select only one price period: monthly, weekly or nightly."
    };
  }
  if (!Number.isInteger(minStayDays) || minStayDays < 1 || minStayDays > 365) {
    return { error: "Minimum stay must be between 1 and 365 days." };
  }
  if (publicLocationEnabled && (
    latitude === null || longitude === null ||
    !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 || Math.abs(longitude) > 180
  )) {
    return { error: "Capture valid GPS coordinates before sharing the exact location publicly." };
  }

  if (!Number.isFinite(deposit) || deposit < 0) {
    return { error: "Please enter a valid deposit amount." };
  }

  if (
    !Number.isInteger(bedrooms) || bedrooms < 0 ||
    !Number.isInteger(bathrooms) || bathrooms < 0 ||
    !Number.isInteger(parkingSpaces) || parkingSpaces < 0
  ) {
    return {
      error: "Bedrooms, bathrooms and parking spaces must be whole numbers of zero or more."
    };
  }

  if (!address) {
    return { error: "Please enter the property address." };
  }

  if (!city) {
    return { error: "Please enter the property city." };
  }

  if (!province) {
    return { error: "Please enter the property province." };
  }

  if (!allowedStatuses.includes(status)) {
    return { error: "Please select a valid property status." };
  }

  if (
    latitude !== null &&
    (!Number.isFinite(latitude) || latitude < -90 || latitude > 90)
  ) {
    return { error: "The property latitude is invalid." };
  }

  if (
    longitude !== null &&
    (!Number.isFinite(longitude) || longitude < -180 || longitude > 180)
  ) {
    return { error: "The property longitude is invalid." };
  }

  return {
    data: {
      title,
      description: description || null,
      property_type: propertyType,
max_guests: maxGuests,
rental_price: rentalPrice,
nightly_rate: nightlyRate,
weekly_rate: weeklyRate,
meal_options: mealOptions,
deposit,
      bedrooms,
      bathrooms,
      parking_spaces: parkingSpaces,
      parking_type: parkingType || null,
      parking_description: parkingDescription || null,
      address,
      suburb: suburb || null,
      city,
      province,
      postal_code: postalCode || null,
      latitude,
      longitude,
      public_location_enabled: publicLocationEnabled,
      wifi_available: body.wifi_available === true,
      min_stay_days: minStayDays,
      status
    }
  };
}


// Validate a property ID before using it in a database query
function isValidUuid(value) {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

// Database health check
app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");

    res.json({
      success: true,
      message: "RENTAL CONNECT SA backend is running",
      database: "Connected"
    });

  } catch (error) {
    console.error("Database connection error:", error.message);

    res.status(503).json({
      success: false,
      message: "Backend is running, but database connection failed"
    });
  }
});

// Report landlord sign-in eligibility without exposing private profile data.
app.get("/api/landlord/login-status", requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT u.role, u.account_status, lp.verification_status
       FROM public.users u
       LEFT JOIN public.landlord_profiles lp ON lp.user_id = u.id
       WHERE u.auth_user_id = $1
       LIMIT 1`,
      [req.authUserId]
    );
    if (!result.rows.length || result.rows[0].account_status !== "active") {
      return res.status(403).json({ success: false, message: "This account is not active. Please contact support." });
    }
    const account = result.rows[0];
    if (account.role !== "landlord") {
      return res.json({ success: true, isLandlord: false, approved: false });
    }
    return res.json({
      success: true,
      isLandlord: true,
      approved: account.verification_status === "verified",
      verificationStatus: account.verification_status || "pending"
    });
  } catch (error) {
    next(error);
  }
});

// Submit a formal landlord application from a verified account.
// This is an explicit application action; it never grants landlord dashboard access.
app.post("/api/landlord/apply", requireAuth, async (req, res, next) => {
  let client;
  try {
    if (req.authEmailVerified !== true) {
      return res.status(403).json({ success: false, message: "Please verify your email before applying as a Property Partner." });
    }

    const accountType = ["individual", "agency"].includes(req.body.account_type)
      ? req.body.account_type
      : "individual";

    client = await pool.connect();
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [req.authUserId]);

    const accountResult = await client.query(
      `SELECT id, full_name, email, role, account_status
       FROM public.users
       WHERE auth_user_id = $1
       LIMIT 1
       FOR UPDATE`,
      [req.authUserId]
    );

    if (!accountResult.rowCount || accountResult.rows[0].account_status !== "active") {
      await client.query("ROLLBACK");
      return res.status(403).json({ success: false, message: "Your account is not active. Please contact support." });
    }

    const account = accountResult.rows[0];
    if (!["tenant", "landlord"].includes(account.role)) {
      await client.query("ROLLBACK");
      return res.status(403).json({ success: false, message: "This account cannot submit a Property Partner application." });
    }

    let updatedAccount = account;
    if (account.role === "tenant") {
      const updateResult = await client.query(
        `UPDATE public.users
         SET role = 'landlord', updated_at = NOW()
         WHERE id = $1 AND role = 'tenant' AND account_status = 'active'
         RETURNING id, full_name, email, role, account_status`,
        [account.id]
      );
      if (!updateResult.rowCount) {
        await client.query("ROLLBACK");
        return res.status(409).json({ success: false, message: "Your account changed while the application was being submitted. Please sign in again." });
      }
      updatedAccount = updateResult.rows[0];
    }

    await client.query(
      `INSERT INTO public.landlord_profiles (user_id, account_type, verification_status)
       VALUES ($1, $2, 'pending')
       ON CONFLICT (user_id) DO NOTHING`,
      [updatedAccount.id, accountType]
    );

    await client.query("COMMIT");
    return res.status(201).json({
      success: true,
      account: updatedAccount,
      application_status: "pending",
      message: "Your Property Partner application has been submitted and is pending Admin approval."
    });
  } catch (error) {
    if (client) {
      try { await client.query("ROLLBACK"); } catch (rollbackError) {
        console.error("Landlord application rollback failed:", rollbackError.message);
      }
    }
    return next(error);
  } finally {
    if (client) client.release();
  }
});

// Secure landlord account endpoint
app.get(
  "/api/landlord/me",
  requireAuth,
  requireLandlord,
  async (req, res, next) => {
    try {
      const landlord = { ...req.landlord };

      landlord.profile_photo_url = await createPhotoUrl(
        landlord.profile_photo_url
      );

      res.json({
        success: true,
        landlord
      });

    } catch (error) {
      next(error);
    }
  }
);

// Get the signed-in landlord's dashboard summary
app.get(
  "/api/landlord/dashboard-summary",
  requireAuth,
  requireLandlord,
  async (req, res, next) => {
    try {
      const result = await pool.query(
        `SELECT
           COUNT(p.id)::int AS total_properties,

           COUNT(p.id) FILTER (
             WHERE LOWER(COALESCE(p.listing_status, '')) IN ('published', 'available')
           )::int AS available_properties,

           COUNT(p.id) FILTER (
             WHERE LOWER(COALESCE(p.listing_status, '')) = 'rented'
           )::int AS occupied_properties,

           COALESCE(
             SUM(p.monthly_rent) FILTER (
               WHERE LOWER(COALESCE(p.listing_status, '')) = 'rented'
             ),
             0
           ) AS monthly_rental_income,

           (
             SELECT COUNT(*)::int
             FROM public.enquiries e
             JOIN public.properties ep ON ep.id = e.property_id
             WHERE ep.landlord_id = $1
               AND LOWER(COALESCE(e.status, '')) = 'new'
           ) AS new_enquiries,

           (
             SELECT COUNT(*)::int
             FROM public.viewing_requests v
             JOIN public.properties vp ON vp.id = v.property_id
             WHERE vp.landlord_id = $1
               AND LOWER(COALESCE(v.status, '')) = 'pending'
           ) AS pending_viewing_requests

         FROM public.properties p
         WHERE p.landlord_id = $1`,
        [req.landlord.user_id]
      );

      res.json({
        success: true,
        summary: result.rows[0]
      });

    } catch (error) {
      next(error);
    }
  }
);

// List enquiries for properties owned by the signed-in landlord.
app.get("/api/landlord/enquiries", requireAuth, requireLandlord, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT e.id, e.property_id, e.tenant_id, e.message, e.status, e.created_at,
              p.title AS property_title, p.city AS property_city,
              u.full_name AS tenant_name, u.email AS tenant_email, u.phone AS tenant_phone
       FROM public.enquiries e
       INNER JOIN public.properties p ON p.id = e.property_id
       INNER JOIN public.users u ON u.id = e.tenant_id
       WHERE p.landlord_id = $1
       ORDER BY e.created_at DESC
       LIMIT 200`,
      [req.landlord.user_id]
    );
    res.json({ success: true, enquiries: result.rows });
  } catch (error) { next(error); }
});

// List viewing requests for properties owned by the signed-in landlord.
app.get("/api/landlord/viewing-requests", requireAuth, requireLandlord, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT v.id, v.property_id, v.tenant_id, v.requested_at, v.message, v.status, v.created_at,
              p.title AS property_title, p.city AS property_city,
              u.full_name AS tenant_name, u.email AS tenant_email, u.phone AS tenant_phone
       FROM public.viewing_requests v
       INNER JOIN public.properties p ON p.id = v.property_id
       INNER JOIN public.users u ON u.id = v.tenant_id
       WHERE p.landlord_id = $1
       ORDER BY v.requested_at ASC, v.created_at DESC
       LIMIT 200`,
      [req.landlord.user_id]
    );
    res.json({ success: true, viewing_requests: result.rows });
  } catch (error) { next(error); }
});

// Update an enquiry belonging to one of the signed-in landlord's properties.
app.patch("/api/landlord/enquiries/:id/status", requireAuth, requireLandlord, async (req, res, next) => {
  const { id } = req.params;
  const status = typeof req.body.status === "string" ? req.body.status.trim().toLowerCase() : "";
  if (!isValidUuid(id)) return res.status(400).json({ success: false, message: "Invalid enquiry ID." });
  if (!["replied", "closed"].includes(status)) return res.status(400).json({ success: false, message: "Choose a valid enquiry status." });
  try {
    const result = await pool.query(
      `UPDATE public.enquiries e SET status = $1
       FROM public.properties p
       WHERE e.id = $2 AND p.id = e.property_id AND p.landlord_id = $3
       RETURNING e.id, e.status`,
      [status, id, req.landlord.user_id]
    );
    if (!result.rowCount) return res.status(404).json({ success: false, message: "Enquiry not found for your properties." });
    res.json({ success: true, message: "Enquiry status updated.", enquiry: result.rows[0] });
  } catch (error) { next(error); }
});

// Update a viewing request belonging to one of the signed-in landlord's properties.
app.patch("/api/landlord/viewing-requests/:id/status", requireAuth, requireLandlord, async (req, res, next) => {
  const { id } = req.params;
  const status = typeof req.body.status === "string" ? req.body.status.trim().toLowerCase() : "";
  if (!isValidUuid(id)) return res.status(400).json({ success: false, message: "Invalid viewing request ID." });
  if (!["accepted", "declined", "completed", "cancelled"].includes(status)) return res.status(400).json({ success: false, message: "Choose a valid viewing request status." });
  try {
    const result = await pool.query(
      `UPDATE public.viewing_requests v SET status = $1
       FROM public.properties p
       WHERE v.id = $2 AND p.id = v.property_id AND p.landlord_id = $3
       RETURNING v.id, v.status`,
      [status, id, req.landlord.user_id]
    );
    if (!result.rowCount) return res.status(404).json({ success: false, message: "Viewing request not found for your properties." });
    res.json({ success: true, message: "Viewing request status updated.", viewing_request: result.rows[0] });
  } catch (error) { next(error); }
});

// Update the signed-in landlord's editable profile details
app.put(
  "/api/landlord/profile",
  requireAuth,
  requireLandlord,
  async (req, res, next) => {
    const fullName =
      typeof req.body.full_name === "string"
        ? req.body.full_name.trim()
        : "";

    const phone =
      typeof req.body.phone === "string"
        ? req.body.phone.trim()
        : "";

    const businessName =
      typeof req.body.business_name === "string"
        ? req.body.business_name.trim()
        : "";

    if (!fullName) {
      return res.status(400).json({
        success: false,
        message: "Please enter your full name."
      });
    }

    if (fullName.length > 120) {
      return res.status(400).json({
        success: false,
        message: "Your full name must be 120 characters or fewer."
      });
    }

    if (phone.length > 30) {
      return res.status(400).json({
        success: false,
        message: "Your phone number must be 30 characters or fewer."
      });
    }

    if (businessName.length > 150) {
      return res.status(400).json({
        success: false,
        message: "Your business name must be 150 characters or fewer."
      });
    }

    let client;

    try {
      client = await pool.connect();
      await client.query("BEGIN");

      await client.query(
        `UPDATE public.users
         SET full_name = $1,
             phone = $2,
             updated_at = NOW()
         WHERE id = $3`,
        [
          fullName,
          phone || null,
          req.landlord.user_id
        ]
      );

      await client.query(
        `UPDATE public.landlord_profiles
         SET business_name = $1
         WHERE id = $2
           AND user_id = $3`,
        [
          businessName || null,
          req.landlord.landlord_profile_id,
          req.landlord.user_id
        ]
      );

      await client.query("COMMIT");

      const updatedLandlord = {
        ...req.landlord,
        full_name: fullName,
        phone: phone || null,
        business_name: businessName || null
      };
      updatedLandlord.profile_photo_url = await createPhotoUrl(
        updatedLandlord.profile_photo_url
      );

      res.json({
        success: true,
        message: "Your profile has been updated successfully.",
        landlord: updatedLandlord
      });

    } catch (error) {
      if (client) {
        try {
          await client.query("ROLLBACK");
        } catch (rollbackError) {
          console.error("Profile update rollback failed:", rollbackError.message);
        }
      }

      next(error);

    } finally {
      if (client) client.release();
    }
  }
);

// Upload or replace landlord profile photo
app.post(
  "/api/landlord/profile-photo",
  requireAuth,
  requireLandlord,
  async (req, res, next) => {
    let newObjectKey;

    try {
      const { buffer, contentType } = readImage(req.body);

      const extensions = {
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp"
      };

      newObjectKey =
        `landlord-profile-photos/${req.landlord.landlord_profile_id}/` +
        `${crypto.randomUUID()}.${extensions[contentType]}`;

      await getS3Client().send(
        new PutObjectCommand({
          Bucket: BUCKET,
          Key: newObjectKey,
          Body: buffer,
          ContentType: contentType,
          CacheControl: "private, max-age=300"
        })
      );

      const previousKey = req.landlord.profile_photo_url;

      await pool.query(
        `UPDATE public.landlord_profiles
         SET profile_photo_url = $1
         WHERE id = $2`,
        [newObjectKey, req.landlord.landlord_profile_id]
      );

      // Delete the previous image after the new one is saved
      if (previousKey && previousKey !== newObjectKey) {
        try {
          await getS3Client().send(
            new DeleteObjectCommand({
              Bucket: BUCKET,
              Key: previousKey
            })
          );
        } catch (deleteError) {
          console.error(
            "Previous profile photo cleanup failed:",
            deleteError.message
          );
        }
      }

      const photoUrl = await createPhotoUrl(newObjectKey);

      res.json({
        success: true,
        message: "Profile photo uploaded successfully.",
        profile_photo_url: photoUrl
      });

    } catch (error) {
      // Clean up an uploaded object if the database update failed
      if (newObjectKey) {
        try {
          await getS3Client().send(
            new DeleteObjectCommand({
              Bucket: BUCKET,
              Key: newObjectKey
            })
          );
        } catch (cleanupError) {
          console.error("Photo cleanup failed:", cleanupError.message);
        }
      }

      next(error);
    }
  }
);

// Remove landlord profile photo
app.delete(
  "/api/landlord/profile-photo",
  requireAuth,
  requireLandlord,
  async (req, res, next) => {
    try {
      const previousKey = req.landlord.profile_photo_url;

      await pool.query(
        `UPDATE public.landlord_profiles
         SET profile_photo_url = NULL
         WHERE id = $1`,
        [req.landlord.landlord_profile_id]
      );

      if (previousKey) {
        try {
          await getS3Client().send(
            new DeleteObjectCommand({
              Bucket: BUCKET,
              Key: previousKey
            })
          );
        } catch (deleteError) {
          console.error(
            "Profile photo deletion from storage failed:",
            deleteError.message
          );
        }
      }

      res.json({
        success: true,
        message: "Profile photo removed successfully.",
        profile_photo_url: null
      });

    } catch (error) {
      next(error);
    }
  }
);

// ==========================================
// LANDLORD PROPERTY MANAGEMENT
// ==========================================

// Get all properties belonging to the signed-in landlord
app.get(
  "/api/landlord/properties",
  requireAuth,
  requireLandlord,
  async (req, res, next) => {
    try {
      const result = await pool.query(
        `SELECT *
         FROM public.properties
         WHERE landlord_id = $1
         ORDER BY created_at DESC`,
        [req.landlord.user_id]
      );

      res.json({
        success: true,
        properties: result.rows
      });

    } catch (error) {
      next(error);
    }
  }
);

 // Get property photographs
app.get(
  "/api/landlord/properties/:id/photos",
  requireAuth,
  requireLandlord,
  async (req, res, next) => {
    try {
      const propertyId = req.params.id;

      if (!isValidUuid(propertyId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid property ID."
        });
      }

      const propertyResult = await pool.query(
        `SELECT id
         FROM public.properties
         WHERE id = $1 AND landlord_id = $2`,
        [propertyId, req.landlord.user_id]
      );

      if (propertyResult.rows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "Property not found or you do not have permission."
        });
      }

      const mediaResult = await pool.query(
        `SELECT id, property_id, media_url, media_type, display_order, created_at
         FROM public.property_media
         WHERE property_id = $1
         ORDER BY media_type ASC, display_order ASC, created_at ASC`,
        [propertyId]
      );

      const photos = await Promise.all(
        mediaResult.rows.map(async photo => ({
          ...photo,
          photo_url: await createPhotoUrl(photo.media_url, 3600)
        }))
      );

      return res.json({
        success: true,
        photos
      });

    } catch (error) {
      next(error);
    }
  }
);

 // Reorder property photographs
app.put(
  "/api/landlord/properties/:id/photos/reorder",
  requireAuth,
  requireLandlord,
  async (req, res, next) => {
    const client = await pool.connect();

    try {
      const propertyId = req.params.id;
      const photoIds = req.body.photoIds;

      if (!isValidUuid(propertyId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid property ID."
        });
      }

      if (
        !Array.isArray(photoIds) ||
        photoIds.length > 25 ||
        photoIds.some(id => !isValidUuid(id)) ||
        new Set(photoIds).size !== photoIds.length
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid photograph order."
        });
      }

      await client.query("BEGIN");

      const propertyResult = await client.query(
        `SELECT id
         FROM public.properties
         WHERE id = $1 AND landlord_id = $2
         FOR UPDATE`,
        [propertyId, req.landlord.user_id]
      );

      if (propertyResult.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({
          success: false,
          message: "Property not found or you do not have permission."
        });
      }

      const mediaResult = await client.query(
        `SELECT id
         FROM public.property_media
         WHERE property_id = $1
         AND media_type IN ('image', 'parking')`,
        [propertyId]
      );

      const existingIds = mediaResult.rows
        .map(photo => photo.id)
        .sort();

      const submittedIds = [...photoIds].sort();

      if (
        existingIds.length !== submittedIds.length ||
        existingIds.some((id, index) => id !== submittedIds[index])
      ) {
        await client.query("ROLLBACK");
        return res.status(400).json({
          success: false,
          message: "The photograph list has changed. Refresh and try again."
        });
      }

      for (let index = 0; index < photoIds.length; index++) {
        await client.query(
          `UPDATE public.property_media
           SET display_order = $1
           WHERE id = $2 AND property_id = $3`,
          [index, photoIds[index], propertyId]
        );
      }

      await client.query("COMMIT");

      return res.json({
        success: true,
        message: "Photograph order updated successfully."
      });

    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      next(error);
    } finally {
      client.release();
    }
  }
);

 // Delete a property photograph
app.delete(
  "/api/landlord/properties/:id/photos/:photoId",
  requireAuth,
  requireLandlord,
  async (req, res, next) => {
    try {
      const propertyId = req.params.id;
      const photoId = req.params.photoId;
      if (!isValidUuid(propertyId) || !isValidUuid(photoId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid property or photo ID."
        });
      }

      const propertyResult = await pool.query(
        `SELECT id
         FROM public.properties
         WHERE id = $1 AND landlord_id = $2`,
        [propertyId, req.landlord.user_id]
      );

      if (propertyResult.rows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "Property not found or you do not have permission."
        });
      }

      const photoResult = await pool.query(
        `DELETE FROM public.property_media
         WHERE id = $1 AND property_id = $2
         AND media_type IN ('image', 'parking')
         RETURNING media_url`,
        [photoId, propertyId]
      );

      if (photoResult.rows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "Photograph not found."
        });
      }

      const objectKey = photoResult.rows[0].media_url;

      try {
        await getS3Client().send(
          new DeleteObjectCommand({
            Bucket: BUCKET,
            Key: objectKey
          })
        );
      } catch (storageError) {
        console.error(
          "Property photo storage deletion failed:",
          storageError.message
        );

        return res.status(500).json({
          success: false,
          message: "The photo record was deleted, but its stored image could not be deleted."
        });
      }

      return res.json({
        success: true,
        message: "Property photograph deleted successfully."
      });

    } catch (error) {
      next(error);
    }
  }
);

// Replace an existing property photograph
app.put(
  "/api/landlord/properties/:id/photos/:photoId",
  requireAuth,
  requireLandlord,
  async (req, res, next) => {
    let newObjectKey;
    let replacementSaved = false;

    try {
      const propertyId = req.params.id;
      const photoId = req.params.photoId;

      if (!isValidUuid(propertyId) || !isValidUuid(photoId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid property or photo ID."
        });
      }

      const propertyResult = await pool.query(
        `SELECT id
         FROM public.properties
         WHERE id = $1 AND landlord_id = $2`,
        [propertyId, req.landlord.user_id]
      );

      if (propertyResult.rows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "Property not found or you do not have permission."
        });
      }

      const photoResult = await pool.query(
        `SELECT id, media_url, media_type, display_order
         FROM public.property_media
         WHERE id = $1
           AND property_id = $2
           AND media_type IN ('image', 'parking')`,
        [photoId, propertyId]
      );

      if (photoResult.rows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "Photograph not found."
        });
      }

      const existingPhoto = photoResult.rows[0];

      const { buffer, contentType } = readImage(req.body);

      const extensions = {
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp"
      };

      newObjectKey =
        `property-photos/${propertyId}/${existingPhoto.media_type}/` +
        `${crypto.randomUUID()}.${extensions[contentType]}`;

      await getS3Client().send(
        new PutObjectCommand({
          Bucket: BUCKET,
          Key: newObjectKey,
          Body: buffer,
          ContentType: contentType,
          CacheControl: "private, max-age=300"
        })
      );

      const photoUrl = await createPhotoUrl(newObjectKey, 3600);

      const updateResult = await pool.query(
        `UPDATE public.property_media
         SET media_url = $1
         WHERE id = $2 AND property_id = $3
         RETURNING *`,
        [newObjectKey, photoId, propertyId]
      );

      if (updateResult.rows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "Photograph could not be replaced."
        });
      }

      replacementSaved = true;

      try {
        await getS3Client().send(
          new DeleteObjectCommand({
            Bucket: BUCKET,
            Key: existingPhoto.media_url
          })
        );
      } catch (storageError) {
        console.error(
          "Old photograph cleanup failed:",
          storageError.message
        );
      }

      return res.json({
        success: true,
        message: "Photograph replaced successfully.",
        photo: {
          ...updateResult.rows[0],
          photo_url: photoUrl
        }
      });

    } catch (error) {
      if (newObjectKey && !replacementSaved) {
        try {
          await getS3Client().send(
            new DeleteObjectCommand({
              Bucket: BUCKET,
              Key: newObjectKey
            })
          );
        } catch (cleanupError) {
          console.error(
            "Replacement photo cleanup failed:",
            cleanupError.message
          );
        }
      }

      next(error);
    }
  }
);

 // Upload a property photograph
app.post(
  "/api/landlord/properties/:id/photos",
  requireAuth,
  requireLandlord,
  async (req, res, next) => {
    let newObjectKey;

    try {
      const propertyId = req.params.id;
      const mediaType = req.body.mediaType;

      if (!isValidUuid(propertyId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid property ID."
        });
      }

      if (!["image", "parking"].includes(mediaType)) {
        return res.status(400).json({
          success: false,
          message: "Photo type must be image or parking."
        });
      }

      // Confirm that this property belongs to the logged-in landlord
      const propertyResult = await pool.query(
        `SELECT id
         FROM public.properties
         WHERE id = $1 AND landlord_id = $2`,
        [propertyId, req.landlord.user_id]
      );

      if (propertyResult.rows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "Property not found or you do not have permission."
        });
      }

      // Enforce separate photo limits
      const countResult = await pool.query(
        `SELECT COUNT(*)::int AS total
         FROM public.property_media
         WHERE property_id = $1 AND media_type = $2`,
        [propertyId, mediaType]
      );

      const photoLimit = mediaType === "image" ? 20 : 5;

      if (countResult.rows[0].total >= photoLimit) {
        return res.status(400).json({
          success: false,
          message: `You can upload a maximum of ${photoLimit} ${mediaType === "image" ? "property" : "parking"} photos.`
        });
      }

      const { buffer, contentType } = readImage(req.body);

      const extensions = {
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp"
      };

      newObjectKey =
        `property-photos/${propertyId}/${mediaType}/` +
        `${crypto.randomUUID()}.${extensions[contentType]}`;

      await getS3Client().send(
        new PutObjectCommand({
          Bucket: BUCKET,
          Key: newObjectKey,
          Body: buffer,
          ContentType: contentType,
          CacheControl: "private, max-age=300"
        })
      );

      const orderResult = await pool.query(
        `SELECT COALESCE(MAX(display_order), -1) + 1 AS next_order
         FROM public.property_media
         WHERE property_id = $1 AND media_type = $2`,
        [propertyId, mediaType]
      );

      const mediaResult = await pool.query(
        `INSERT INTO public.property_media (
          property_id,
          media_url,
          media_type,
          display_order
        )
        VALUES ($1, $2, $3, $4)
        RETURNING *`,
        [
          propertyId,
          newObjectKey,
          mediaType,
          orderResult.rows[0].next_order
        ]
      );

      const photoUrl = await createPhotoUrl(newObjectKey, 3600);

      return res.status(201).json({
        success: true,
        message: "Property photograph uploaded successfully.",
        photo: {
          ...mediaResult.rows[0],
          photo_url: photoUrl
        }
      });

    } catch (error) {
      if (newObjectKey) {
        try {
          await getS3Client().send(
            new DeleteObjectCommand({
              Bucket: BUCKET,
              Key: newObjectKey
            })
          );
        } catch (cleanupError) {
          console.error(
            "Property photo cleanup failed:",
            cleanupError.message
          );
        }
      }

      next(error);
    }
  }
);


// Create a property listing

app.post(
  "/api/landlord/properties",
  requireAuth,
  requireLandlord,
  async (req, res, next) => {
    const prepared = prepareProperty(req.body);

    if (prepared.error) {
      return res.status(400).json({
        success: false,
        message: prepared.error
      });
    }

    const property = prepared.data;

    try {
      const result = await pool.query(
        `INSERT INTO public.properties (
          landlord_id,
          title,
          description,
          property_type,
          monthly_rent,
          nightly_rate,
          weekly_rate,
          deposit,
          bedrooms,
          bathrooms,
          parking_spaces,
          street_address,
          suburb,
          city,
          province,
          listing_status,
          parking_type,
          parking_description,
          meal_options,
          max_guests,
          latitude,
          longitude,
          public_location_enabled,
          wifi_available,
          min_stay_days
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9,
          $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20,
          $21, $22, $23, $24, $25
        )
        RETURNING *`,
        [
          req.landlord.user_id,
          property.title,
          property.description,
          property.property_type,
          property.rental_price,
          property.nightly_rate,
          property.weekly_rate,
          property.deposit,
          property.bedrooms,
          property.bathrooms,
          property.parking_spaces,
          property.address,
          property.suburb,
          property.city,
          property.province,
          property.status,
          property.parking_type,
          property.parking_description,
          property.meal_options,
          property.max_guests,
          property.latitude,
          property.longitude,
          property.public_location_enabled,
          property.wifi_available,
          property.min_stay_days
        ]
      );

      return res.status(201).json({
        success: true,
        message: "Your property listing has been created successfully.",
        property: result.rows[0]
      });

    } catch (error) {
      next(error);
    }
  }
);


// Update a property belonging to the signed-in landlord

app.put(
  "/api/landlord/properties/:id",
  requireAuth,
  requireLandlord,
  async (req, res, next) => {
    if (!isValidUuid(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid property ID."
      });
    }

    const prepared = prepareProperty(req.body);

    if (prepared.error) {
      return res.status(400).json({
        success: false,
        message: prepared.error
      });
    }

    const property = prepared.data;

    try {
      const result = await pool.query(
        `UPDATE public.properties
         SET
           title = $1,
           description = $2,
           property_type = $3,
           monthly_rent = $4,
           nightly_rate = $5,
           weekly_rate = $6,
           deposit = $7,
           bedrooms = $8,
           bathrooms = $9,
           parking_spaces = $10,
           street_address = $11,
           suburb = $12,
           city = $13,
           province = $14,
           listing_status = $15,
           parking_type = $16,
           parking_description = $17,
           meal_options = $18,
max_guests = $19,
           latitude = $20,
           longitude = $21,
           public_location_enabled = $22,
           wifi_available = $23,
           min_stay_days = $24,
           updated_at = NOW()
         WHERE id = $25
  AND landlord_id = $26
         RETURNING *`,
        [
          property.title,
          property.description,
          property.property_type,
          property.rental_price,
          property.nightly_rate,
          property.weekly_rate,
          property.deposit,
          property.bedrooms,
          property.bathrooms,
          property.parking_spaces,
          property.address,
          property.suburb,
          property.city,
          property.province,
          property.status,
          property.parking_type,
          property.parking_description,
          property.meal_options,
property.max_guests,
property.latitude,
property.longitude,
property.public_location_enabled,
property.wifi_available,
property.min_stay_days,
req.params.id,
req.landlord.user_id
        ]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "Property not found or you do not have permission to update it."
        });
      }

      return res.status(200).json({
        success: true,
        message: "Your property listing has been updated successfully.",
        property: result.rows[0]
      });

    } catch (error) {
      next(error);
    }
  }
);


// Delete a property belonging to the signed-in landlord
app.delete(
  "/api/landlord/properties/:id",
  requireAuth,
  requireLandlord,
  async (req, res, next) => {
    if (!isValidUuid(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid property ID."
      });
    }

    try {
      const result = await pool.query(
        `DELETE FROM public.properties
         WHERE id = $1
           AND landlord_id = $2
         RETURNING id`,
        [
          req.params.id,
          req.landlord.user_id
        ]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "Property not found or you do not have permission to delete it."
        });
      }

      res.json({
        success: true,
        message: "Your property listing has been deleted successfully."
      });

    } catch (error) {
      next(error);
    }
  }
);

// Public, read-only property search for the marketplace homepage.
app.get("/api/properties", async (req, res, next) => {
  try {
    const location = typeof req.query.location === "string"
      ? req.query.location.trim().slice(0, 120)
      : "";
    const propertyType = typeof req.query.type === "string"
      ? req.query.type.trim().slice(0, 80)
      : "";
    const period = typeof req.query.period === "string"
      ? req.query.period.trim().toLowerCase()
      : "any";
    const allowedPeriods = ["any", "monthly", "weekly", "nightly"];

    if (!allowedPeriods.includes(period)) {
      return res.status(400).json({
        success: false,
        message: "Choose a valid rental period."
      });
    }

    const wifiOnly = req.query.wifiOnly === "true";

    const rawMinGuests = req.query.minGuests;
    const minGuests = rawMinGuests === undefined || rawMinGuests === ""
      ? null
      : Number(rawMinGuests);

    if (minGuests !== null && (!Number.isInteger(minGuests) || minGuests < 1 || minGuests > 100)) {
      return res.status(400).json({
        success: false,
        message: "Choose a guest number between 1 and 100."
      });
    }

    const rawMaxPrice = req.query.maxPrice;
    const maxPrice = rawMaxPrice === undefined || rawMaxPrice === ""
      ? null
      : Number(rawMaxPrice);

    if (maxPrice !== null && (!Number.isFinite(maxPrice) || maxPrice <= 0)) {
      return res.status(400).json({
        success: false,
        message: "Enter a valid maximum price."
      });
    }

    const result = await pool.query(
      `SELECT
         p.id,
         p.title,
         p.description,
         p.property_type,
         p.monthly_rent,
         p.weekly_rate,
         p.nightly_rate,
         p.min_stay_days,
         p.wifi_available,
         p.bedrooms,
         p.bathrooms,
         p.parking_spaces,
         p.parking_type,
         p.suburb,
         p.city,
         p.province,
         p.max_guests,
         p.meal_options,
         p.created_at
       FROM public.properties p
       WHERE LOWER(COALESCE(p.listing_status, '')) IN ('published', 'available')
         AND (
           $1::text = ''
           OR CONCAT_WS(' ', p.suburb, p.city, p.province)
             ILIKE '%' || $1 || '%'
         )
         AND ($2::text = '' OR p.property_type = $2)
         AND (NOT $5::boolean OR p.wifi_available = TRUE)
         AND ($6::integer IS NULL OR p.max_guests >= $6)
         AND (
           CASE $3::text
             WHEN 'monthly' THEN p.monthly_rent
             WHEN 'weekly' THEN p.weekly_rate
             WHEN 'nightly' THEN p.nightly_rate
             WHEN 'any' THEN COALESCE(p.monthly_rent, p.weekly_rate, p.nightly_rate)
           END
         ) IS NOT NULL
         AND (
           $4::numeric IS NULL
           OR CASE $3::text
                WHEN 'monthly' THEN p.monthly_rent
                WHEN 'weekly' THEN p.weekly_rate
                WHEN 'nightly' THEN p.nightly_rate
                WHEN 'any' THEN COALESCE(p.monthly_rent, p.weekly_rate, p.nightly_rate)
              END <= $4
         )
       ORDER BY p.created_at DESC
       LIMIT 24`,
      [location, propertyType, period, maxPrice, wifiOnly, minGuests]
    );

    const propertyIds = result.rows.map(property => property.id);
    let photosByProperty = {};

    if (propertyIds.length) {
      const mediaResult = await pool.query(
        `SELECT DISTINCT ON (property_id)
           property_id, media_url
         FROM public.property_media
         WHERE property_id = ANY($1::uuid[])
           AND media_type = 'image'
         ORDER BY property_id, display_order ASC, created_at ASC`,
        [propertyIds]
      );

      photosByProperty = Object.fromEntries(
        await Promise.all(mediaResult.rows.map(async photo => [
          photo.property_id,
          await createPhotoUrl(photo.media_url, 3600)
    ]))
      );
    }

    return res.json({
      success: true,
      properties: result.rows.map(property => ({
        ...property,
        photo_url: photosByProperty[property.id] || null
      })),
      count: result.rows.length,
      currency: "ZAR",
      period
    });
  } catch (error) {
    next(error);
  }
});

    // Public property detail lookup. Only published listings are exposed.
app.get("/api/properties/:id", async (req, res, next) => {
  try {
    if (!isValidUuid(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid property ID." });
    }
    const result = await pool.query(
      `SELECT p.id, p.title, p.description, p.property_type,
              p.monthly_rent, p.weekly_rate, p.nightly_rate,
              p.bedrooms, p.bathrooms, p.parking_spaces,
              p.parking_type, p.parking_description,
              p.suburb, p.city, p.province, p.max_guests,
              p.meal_options,
              p.min_stay_days,
              p.wifi_available,
              COALESCE(p.public_location_enabled, FALSE) AS public_location_enabled,
              CASE WHEN COALESCE(p.public_location_enabled, FALSE)
                   THEN p.street_address
                   ELSE NULL
              END AS street_address,
              CASE WHEN COALESCE(p.public_location_enabled, FALSE)
                   THEN p.latitude
                   ELSE ROUND(p.latitude::numeric, 3)
              END AS latitude,
              CASE WHEN COALESCE(p.public_location_enabled, FALSE)
                   THEN p.longitude
                   ELSE ROUND(p.longitude::numeric, 3)
              END AS longitude,
              p.created_at
       FROM public.properties p
       WHERE p.id = $1
         AND LOWER(COALESCE(p.listing_status, '')) IN ('published', 'available')
       LIMIT 1`,
      [req.params.id]
    );
    if (!result.rows.length) {
      return res.status(404).json({ success: false, message: "This property is not available." });
    }
    const property = result.rows[0];
    const media = await pool.query(
      `SELECT media_url FROM public.property_media
       WHERE property_id = $1 AND media_type = 'image'
       ORDER BY display_order ASC, created_at ASC LIMIT 12`,
      [property.id]
    );
    const photos = await Promise.all(media.rows.map(item => createPhotoUrl(item.media_url, 3600)));
    return res.json({ success: true, property: { ...property, photos, photo_url: photos[0] || null }, currency: "ZAR" });
  } catch (error) {
    next(error);
  }
});

// Return the signed-in member's application profile.
app.get("/api/account/me", requireAuth, async (req, res, next) => {
  try {
    const user = await getActiveAppUser(req.authUserId);
    if (!user) return res.status(404).json({ success: false, message: "Account setup is not complete." });
    return res.json({ success: true, account: user });
  } catch (error) {
    next(error);
  }
});

// Ensure the authenticated visitor has an application account.
app.post("/api/account/ensure", requireAuth, async (req, res, next) => {
  let client;
  try {
    const fullName = typeof req.body.full_name === "string"
      ? req.body.full_name.trim().slice(0, 120)
      : req.authName;
    const email = typeof req.authEmail === "string"
      ? req.authEmail.trim().toLowerCase().slice(0, 254)
      : "";
    const requestedRole = req.body.role === "landlord" ? "landlord" : "tenant";
    const requestedAccountType = ["individual", "agency"].includes(req.body.account_type)
      ? req.body.account_type
      : "individual";

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ success: false, message: "A valid email address is required." });
    }

    client = await pool.connect();
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [req.authUserId]);

    let account = await client.query(
      `SELECT id, full_name, email, role, account_status
       FROM public.users
       WHERE auth_user_id = $1
       LIMIT 1
       FOR UPDATE`,
      [req.authUserId]
    );

    if (account.rows.length > 0 && account.rows[0].account_status !== "active") {
      await client.query("ROLLBACK");
      return res.status(403).json({ success: false, message: "This account is not active. Please contact support." });
    }

    if (account.rows.length === 0) {
      if (!fullName) {
        await client.query("ROLLBACK");
        return res.status(400).json({ success: false, message: "Please provide your full name to create your account." });
      }

      account = await client.query(
        `INSERT INTO public.users
           (auth_user_id, full_name, email, role, account_status)
         VALUES ($1, $2, $3, $4, 'active')
         RETURNING id, full_name, email, role, account_status`,
        [req.authUserId, fullName, email, requestedRole]
      );
    }

    // Promote only the explicitly allowlisted, email-verified platform owner.
    const adminEmails = (process.env.ADMIN_EMAILS || "")
      .split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
    if (req.authEmailVerified && adminEmails.includes(email)) {
      account = await client.query(
        `UPDATE public.users
         SET role = 'admin', updated_at = NOW()
         WHERE auth_user_id = $1 AND email = $2 AND account_status = 'active'
         RETURNING id, full_name, email, role, account_status`,
        [req.authUserId, email]
      );
      if (!account.rows.length) {
        await client.query("ROLLBACK");
        return res.status(403).json({ success: false, message: "The administrator email could not be verified against this account." });
      }
    }

    // A landlord profile is created only for an account whose stored role is landlord.
    // Never trust a client request to change the role of an existing account.
    if (account.rows[0].role === "landlord") {
      await client.query(
        `INSERT INTO public.landlord_profiles (user_id, account_type, verification_status)
         VALUES ($1, $2, 'pending')
         ON CONFLICT (user_id) DO NOTHING`,
        [account.rows[0].id, requestedAccountType]
      );
    }

    await client.query("COMMIT");
    return res.json({ success: true, account: account.rows[0] });
  } catch (error) {
    if (client) {
      try { await client.query("ROLLBACK"); } catch (rollbackError) {
        console.error("Account sync rollback failed:", rollbackError.message);
      }
    }
    return next(error);
  } finally {
    if (client) client.release();
  }
});


// Public landlord/host contact form. Messages are visible only in the private Admin dashboard.
const landlordContactAttempts = new Map();
app.post("/api/landlord-contact", async (req, res, next) => {
  try {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const now = Date.now();
    const recent = (landlordContactAttempts.get(ip) || []).filter(time => now - time < 15 * 60 * 1000);
    if (recent.length >= 5) return res.status(429).json({ success: false, message: "Please wait a little before sending another message." });
    const name = typeof req.body.name === "string" ? req.body.name.trim().slice(0, 120) : "";
    const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase().slice(0, 254) : "";
    const phone = typeof req.body.phone === "string" ? req.body.phone.trim().slice(0, 40) : "";
    const message = typeof req.body.message === "string" ? req.body.message.trim().slice(0, 5000) : "";
    if (name.length < 2 || message.length < 10 || (!email && !phone)) {
      return res.status(400).json({ success: false, message: "Please provide your name, a phone number or email address, and a message of at least 10 characters." });
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ success: false, message: "Please enter a valid email address." });
    }
    recent.push(now);
    landlordContactAttempts.set(ip, recent);
    await pool.query(
      `INSERT INTO public.landlord_contact_messages (name, email, phone, message)
       VALUES ($1, $2, $3, $4)`,
      [name, email || null, phone || null, message]
    );
    return res.status(201).json({ success: true, message: "Your message has been sent to the RENTAL CONNECT SA Admin team." });
  } catch (error) { next(error); }
});

// Private Admin inbox for messages from prospective landlords and hosts.
app.get("/api/admin/landlord-contact-messages", requireOwnerAdmin, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT id, name, email, phone, message, status, created_at
       FROM public.landlord_contact_messages
       ORDER BY created_at DESC LIMIT 200`
    );
    return res.json({ success: true, messages: result.rows });
  } catch (error) { next(error); }
});
app.delete("/api/admin/landlord-contact-messages/:id", requireOwnerAdmin, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ success: false, message: "Invalid message ID." });
    const result = await pool.query(
      `DELETE FROM public.landlord_contact_messages WHERE id = $1 RETURNING id, name`,
      [id]
    );
    if (!result.rows.length) return res.status(404).json({ success: false, message: "Enquiry not found." });
    await recordAdminAudit("landlord_enquiry_deleted", "landlord_enquiry", result.rows[0].id, "Rejected Property Partner enquiry deleted from the Admin inbox.", { name: result.rows[0].name });
    return res.json({ success: true, deleted: true });
  } catch (error) { next(error); }
});

app.patch("/api/admin/landlord-contact-messages/:id/status", requireOwnerAdmin, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const status = typeof req.body.status === "string" ? req.body.status.trim().toLowerCase() : "";
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ success: false, message: "Invalid message ID." });
    if (!["new", "contacted", "invited_to_apply", "not_proceeding", "handled", "approved", "rejected"].includes(status)) return res.status(400).json({ success: false, message: "Choose a valid enquiry review status." });
    const result = await pool.query(
      `UPDATE public.landlord_contact_messages SET status = $1
       WHERE id = $2 RETURNING id, status`,
      [status, id]
    );
    if (!result.rows.length) return res.status(404).json({ success: false, message: "Contact message not found." });
    await recordAdminAudit("landlord_enquiry_reviewed", "landlord_enquiry", result.rows[0].id, "Prospective landlord enquiry review status updated.", { status: result.rows[0].status });
    return res.json({ success: true, contact_message: result.rows[0] });
  } catch (error) { next(error); }
});

// Administrator activity monitoring and moderation.
app.get("/api/admin/activity", requireOwnerAdmin, async (req, res, next) => {
  try {
    const [enquiries, viewings, stays, conversations] = await Promise.all([
      pool.query(`SELECT e.id, e.status, e.created_at, p.title AS property_title,
        u.full_name AS tenant_name, u.email AS tenant_email, l.full_name AS landlord_name
        FROM public.enquiries e
        JOIN public.properties p ON p.id = e.property_id
        JOIN public.users u ON u.id = e.tenant_id
        LEFT JOIN public.users l ON l.id = p.landlord_id
        ORDER BY e.created_at DESC LIMIT 100`),
      pool.query(`SELECT v.id, v.requested_at, v.status, v.created_at,
        p.title AS property_title, u.full_name AS tenant_name, u.email AS tenant_email,
        l.full_name AS landlord_name
        FROM public.viewing_requests v
        JOIN public.properties p ON p.id = v.property_id
        JOIN public.users u ON u.id = v.tenant_id
        LEFT JOIN public.users l ON l.id = p.landlord_id
        ORDER BY v.created_at DESC LIMIT 100`),
      pool.query(`SELECT r.id, r.check_in, r.check_out, r.guests, r.status, r.created_at,
        p.title AS property_title, u.full_name AS guest_name, u.email AS guest_email,
        l.full_name AS landlord_name
        FROM public.stay_requests r
        JOIN public.properties p ON p.id = r.property_id
        JOIN public.users u ON u.id = r.guest_id
        LEFT JOIN public.users l ON l.id = p.landlord_id
        ORDER BY r.created_at DESC LIMIT 100`),
      pool.query(`SELECT c.id, c.property_title, c.updated_at,
        t.full_name AS tenant_name, t.email AS tenant_email,
        l.full_name AS landlord_name,
        (SELECT COUNT(*)::int FROM public.messages m WHERE m.conversation_id = c.id) AS message_count,
        (SELECT MAX(m.created_at) FROM public.messages m WHERE m.conversation_id = c.id) AS last_message_at
        FROM public.conversations c
        JOIN public.users t ON t.id = c.tenant_id
        JOIN public.users l ON l.id = c.landlord_id
        ORDER BY c.updated_at DESC LIMIT 100`)
    ]);
    return res.json({ success: true, enquiries: enquiries.rows, viewing_requests: viewings.rows,
      stay_requests: stays.rows, conversations: conversations.rows });
  } catch (error) { next(error); }
});

// "Delete" is a reversible administrative archive: retain linked records for audit/history.
app.delete("/api/admin/users/:id", requireOwnerAdmin, async (req, res, next) => {
  try {
    if (!isValidUuid(req.params.id)) return res.status(400).json({ success: false, message: "Invalid member ID." });
    const result = await pool.query(`UPDATE public.users SET account_status = 'closed', updated_at = NOW()
      WHERE id = $1 AND role <> 'admin' RETURNING id, full_name, account_status`, [req.params.id]);
    if (!result.rows.length) return res.status(404).json({ success: false, message: "Member not found or protected administrator account." });
    await recordAdminAudit("member_closed", "member", result.rows[0].id, "Member account closed.", { account_status: result.rows[0].account_status });
    return res.json({ success: true, member: result.rows[0] });
  } catch (error) { next(error); }
});

app.delete("/api/admin/properties/:id", requireOwnerAdmin, async (req, res, next) => {
  try {
    if (!isValidUuid(req.params.id)) return res.status(400).json({ success: false, message: "Invalid property ID." });
    const result = await pool.query(`UPDATE public.properties SET listing_status = 'removed', updated_at = NOW()
      WHERE id = $1 RETURNING id, title, listing_status`, [req.params.id]);
    if (!result.rows.length) return res.status(404).json({ success: false, message: "Property not found." });
    await recordAdminAudit("property_removed", "property", result.rows[0].id, "Property listing removed from the marketplace.", { listing_status: result.rows[0].listing_status });
    return res.json({ success: true, property: result.rows[0] });
  } catch (error) { next(error); }
});

app.patch("/api/admin/stay-requests/:id/status", requireOwnerAdmin, async (req, res, next) => {
  try {
    if (!isValidUuid(req.params.id)) return res.status(400).json({ success: false, message: "Invalid stay request ID." });
    const status = typeof req.body.status === "string" ? req.body.status.trim().toLowerCase() : "";
    if (!["pending", "accepted", "declined", "cancelled", "completed"].includes(status))
      return res.status(400).json({ success: false, message: "Choose a valid stay request status." });
    const result = await pool.query(`UPDATE public.stay_requests SET status = $1, updated_at = NOW()
      WHERE id = $2 RETURNING id, status`, [status, req.params.id]);
    if (!result.rows.length) return res.status(404).json({ success: false, message: "Stay request not found." });
    await recordAdminAudit("stay_request_status_changed", "stay_request", result.rows[0].id, "Stay request status updated.", { status: result.rows[0].status });
    return res.json({ success: true, stay_request: result.rows[0] });
  } catch (error) { next(error); }
});

// Private audit history for administrator actions.
app.get("/api/admin/audit-log", requireOwnerAdmin, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT id, actor_label, action, entity_type, entity_id, summary, metadata, created_at
       FROM public.admin_audit_log
       ORDER BY created_at DESC
       LIMIT 250`
    );
    return res.json({ success: true, entries: result.rows });
  } catch (error) { next(error); }
});

// Administrator overview and platform management APIs.
app.get("/api/admin/overview", requireOwnerAdmin, async (req, res, next) => {
  try {
    const [counts, users, properties] = await Promise.all([
      pool.query(`SELECT
        (SELECT COUNT(*)::int FROM public.users) AS total_users,
        (SELECT COUNT(*)::int FROM public.users WHERE role = 'tenant') AS tenants,
        (SELECT COUNT(*)::int FROM public.users WHERE role = 'landlord') AS landlords,
        (SELECT COUNT(*)::int FROM public.users WHERE role = 'admin') AS admins,
        (SELECT COUNT(*)::int FROM public.users WHERE account_status = 'suspended') AS suspended_users,
        (SELECT COUNT(*)::int FROM public.properties) AS total_properties,
        (SELECT COUNT(*)::int FROM public.properties WHERE LOWER(COALESCE(listing_status, '')) IN ('published', 'available')) AS published_properties,
        (SELECT COUNT(*)::int FROM public.properties WHERE listing_status = 'pending') AS pending_properties,
        (SELECT COUNT(*)::int FROM public.enquiries) AS total_enquiries,
        (SELECT COUNT(*)::int FROM public.viewing_requests) AS total_viewing_requests,
        (SELECT COUNT(*)::int FROM public.stay_requests) AS total_stay_requests,
        (SELECT COUNT(*)::int FROM public.conversations) AS total_conversations`),
      pool.query(`SELECT id, full_name, email, role, account_status, created_at
        FROM public.users ORDER BY created_at DESC LIMIT 100`),
      pool.query(`SELECT p.id, p.title, p.city, p.suburb, p.listing_status,
          p.monthly_rent, p.weekly_rate, p.nightly_rate, p.created_at,
          u.full_name AS landlord_name, u.email AS landlord_email
        FROM public.properties p
        LEFT JOIN public.users u ON u.id = p.landlord_id
        ORDER BY p.created_at DESC LIMIT 100`)
    ]);
    res.json({ success: true, counts: counts.rows[0], users: users.rows, properties: properties.rows });
  } catch (error) { next(error); }
});

app.patch("/api/admin/users/:id/status", requireOwnerAdmin, async (req, res, next) => {
  try {
    if (!isValidUuid(req.params.id)) return res.status(400).json({ success:false, message:"Invalid user ID." });
    const status = req.body.status;
    if (!["active", "suspended", "closed"].includes(status)) {
      return res.status(400).json({ success:false, message:"Choose a valid account status." });
    }
    const result = await pool.query(
      `UPDATE public.users SET account_status = $1, updated_at = NOW()
       WHERE id = $2 AND role <> 'admin'
       RETURNING id, full_name, email, role, account_status`,
      [status, req.params.id]
    );
    if (!result.rows.length) return res.status(404).json({ success:false, message:"User not found or administrator accounts cannot be changed here." });
    await recordAdminAudit("member_status_changed", "member", result.rows[0].id, "Member account status changed.", { account_status: result.rows[0].account_status });
    res.json({ success:true, user:result.rows[0] });
  } catch (error) { next(error); }
});

app.patch("/api/admin/properties/:id/status", requireOwnerAdmin, async (req, res, next) => {
  try {
    if (!isValidUuid(req.params.id)) return res.status(400).json({ success:false, message:"Invalid property ID." });
    const status = req.body.status;
    if (!["draft", "pending", "published", "rented", "rejected", "removed"].includes(status)) {
      return res.status(400).json({ success:false, message:"Choose a valid listing status." });
    }
    const result = await pool.query(
      `UPDATE public.properties SET listing_status = $1, updated_at = NOW()
       WHERE id = $2 RETURNING id, title, listing_status`,
      [status, req.params.id]
    );
    if (!result.rows.length) return res.status(404).json({ success:false, message:"Property not found." });
    await recordAdminAudit("property_status_changed", "property", result.rows[0].id, "Property listing status changed.", { listing_status: result.rows[0].listing_status });
    res.json({ success:true, property:result.rows[0] });
  } catch (error) { next(error); }
});

app.get("/api/admin/property-partners", requireOwnerAdmin, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT u.id, u.full_name, u.email, lp.business_name, lp.account_type
       FROM public.users u
       INNER JOIN public.landlord_profiles lp ON lp.user_id = u.id
       WHERE u.role = 'landlord'
         AND u.account_status = 'active'
         AND lp.verification_status = 'verified'
       ORDER BY u.full_name ASC`
    );
    return res.json({ success: true, partners: result.rows });
  } catch (error) { next(error); }
});

// Remove only the Property Partner role. Keep the member as an active tenant,
// retain their profile/history, and immediately unpublish every owned property.
app.delete("/api/admin/property-partners/:id", requireOwnerAdmin, async (req, res, next) => {
  if (!isValidUuid(req.params.id)) return res.status(400).json({ success: false, message: "Invalid Property Partner ID." });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const partner = await client.query(
      `UPDATE public.users
       SET role = 'tenant', updated_at = NOW()
       WHERE id = $1 AND role = 'landlord' AND account_status = 'active'
       RETURNING id, full_name, email, role, account_status`,
      [req.params.id]
    );
    if (!partner.rowCount) {
      await client.query("ROLLBACK");
      return res.status(404).json({ success: false, message: "Active Property Partner not found." });
    }
    await client.query(
      `UPDATE public.landlord_profiles
       SET verification_status = 'rejected'
       WHERE user_id = $1`,
      [req.params.id]
    );
    const properties = await client.query(
      `UPDATE public.properties
       SET listing_status = 'removed', updated_at = NOW()
       WHERE landlord_id = $1 AND listing_status <> 'removed'
       RETURNING id`,
      [req.params.id]
    );
    await client.query("COMMIT");
    await recordAdminAudit(
      "property_partner_removed",
      "property_partner",
      partner.rows[0].id,
      "Property Partner role removed; tenant account retained and all property listings unpublished.",
      { role: "tenant", properties_removed: properties.rowCount }
    );
    return res.json({
      success: true,
      message: "Property Partner access removed. Tenant account retained; all properties removed from public listings.",
      partner: partner.rows[0],
      properties_removed: properties.rowCount
    });
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch (rollbackError) {
      console.error("Property Partner removal rollback failed:", rollbackError.message);
    }
    next(error);
  } finally {
    client.release();
  }
});

app.get("/api/admin/landlord-applications", requireOwnerAdmin, async (req, res, next) => {
  try {
    const result = await pool.query("SELECT u.id, u.full_name, u.email, u.created_at, lp.account_type, lp.business_name, lp.verification_status FROM public.users u INNER JOIN public.landlord_profiles lp ON lp.user_id = u.id WHERE u.role = 'landlord' AND u.account_status = 'active' AND lp.verification_status IN ('pending', 'unverified') ORDER BY u.created_at ASC LIMIT 100");
    return res.json({ success: true, applications: result.rows });
  } catch (error) { next(error); }
});

app.patch("/api/admin/landlord-applications/:id/status", requireOwnerAdmin, async (req, res, next) => {
  try {
    if (!isValidUuid(req.params.id)) return res.status(400).json({ success: false, message: "Invalid landlord account ID." });
    const status = req.body.status;
    if (!["approved", "rejected"].includes(status)) return res.status(400).json({ success: false, message: "Choose approve or reject." });
    const result = await pool.query(
      `UPDATE public.landlord_profiles lp SET verification_status = $1
       FROM public.users u WHERE lp.user_id = u.id AND u.id = $2 AND u.role = 'landlord'
       RETURNING lp.user_id, lp.verification_status`,
      [status === "approved" ? "verified" : "rejected", req.params.id]
    );
    if (!result.rows.length) return res.status(404).json({ success: false, message: "Landlord application not found." });
    await recordAdminAudit("landlord_application_decided", "landlord", result.rows[0].user_id, "Landlord application decision recorded.", { verification_status: result.rows[0].verification_status });
    return res.json({ success: true, application: result.rows[0] });
  } catch (error) { next(error); }
});

// Landlord availability calendar: manage blocked dates for properties owned by this landlord.
app.get("/api/landlord/properties/:id/availability", requireAuth, requireLandlord, async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidUuid(id)) return res.status(400).json({ success: false, message: "Invalid property ID." });
    const owned = await pool.query("SELECT id FROM public.properties WHERE id = $1 AND landlord_id = $2", [id, req.landlord.user_id]);
    if (!owned.rowCount) return res.status(404).json({ success: false, message: "Property not found." });
    const result = await pool.query(
      `SELECT unavailable_on::text AS date, note, 'blocked' AS source
       FROM public.property_unavailable_dates WHERE property_id = $1
       UNION ALL
       SELECT d::date::text AS date, NULL AS note, 'accepted_stay' AS source
       FROM public.stay_requests r
       CROSS JOIN LATERAL generate_series(r.check_in, r.check_out - 1, interval '1 day') d
       WHERE r.property_id = $1 AND r.status = 'accepted'
       ORDER BY date`,
      [id]
    );
    return res.json({ success: true, dates: result.rows });
  } catch (error) { next(error); }
});

app.post("/api/landlord/properties/:id/availability", requireAuth, requireLandlord, async (req, res, next) => {
  const { id } = req.params;
  const startDate = typeof req.body.start_date === "string" ? req.body.start_date : "";
  const endDate = typeof req.body.end_date === "string" ? req.body.end_date : startDate;
  const note = typeof req.body.note === "string" ? req.body.note.trim().slice(0, 240) : null;
  const validDate = value => /^\\d{4}-\\d{2}-\\d{2}$/.test(value) && !Number.isNaN(Date.parse(value + "T00:00:00Z"));
  if (!isValidUuid(id) || !validDate(startDate) || !validDate(endDate) || endDate < startDate) {
    return res.status(400).json({ success: false, message: "Choose a valid date range." });
  }
  if ((Date.parse(endDate + "T00:00:00Z") - Date.parse(startDate + "T00:00:00Z")) / 86400000 > 366) {
    return res.status(400).json({ success: false, message: "Please block no more than 366 days at a time." });
  }
  try {
    const result = await pool.query(
      `INSERT INTO public.property_unavailable_dates (property_id, unavailable_on, note)
       SELECT p.id, d::date, $4
       FROM public.properties p
       CROSS JOIN generate_series($2::date, $3::date, interval '1 day') d
       WHERE p.id = $1 AND p.landlord_id = $5
       ON CONFLICT (property_id, unavailable_on) DO UPDATE SET note = EXCLUDED.note
       RETURNING unavailable_on::text AS date`,
      [id, startDate, endDate, note, req.landlord.user_id]
    );
    if (!result.rowCount) return res.status(404).json({ success: false, message: "Property not found." });
    return res.json({ success: true, saved_count: result.rowCount, message: "Unavailable dates saved." });
  } catch (error) { next(error); }
});

app.delete("/api/landlord/properties/:id/availability", requireAuth, requireLandlord, async (req, res, next) => {
  const { id } = req.params;
  const startDate = typeof req.body.start_date === "string" ? req.body.start_date : "";
  const endDate = typeof req.body.end_date === "string" ? req.body.end_date : startDate;
  const validDate = value => /^\\d{4}-\\d{2}-\\d{2}$/.test(value) && !Number.isNaN(Date.parse(value + "T00:00:00Z"));
  if (!isValidUuid(id) || !validDate(startDate) || !validDate(endDate) || endDate < startDate) {
    return res.status(400).json({ success: false, message: "Choose a valid date range." });
  }
  try {
    const owned = await pool.query("SELECT id FROM public.properties WHERE id = $1 AND landlord_id = $2", [id, req.landlord.user_id]);
    if (!owned.rowCount) return res.status(404).json({ success: false, message: "Property not found." });
    const result = await pool.query(
      `DELETE FROM public.property_unavailable_dates u
       WHERE u.property_id = $1 AND u.unavailable_on BETWEEN $2::date AND $3::date
       RETURNING u.id`,
      [id, startDate, endDate]
    );
    const accepted = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM public.stay_requests
       WHERE property_id = $1 AND status = 'accepted'
         AND check_in < ($3::date + 1) AND check_out > $2::date`,
      [id, startDate, endDate]
    );
    return res.json({ success: true, removed_count: result.rowCount, accepted_stay_dates_remain: accepted.rows[0].count, message: "Manual unavailable dates removed. Accepted stays remain blocked." });
  } catch (error) { next(error); }
});

// Public availability lookup for a published property. Dates are returned as ISO strings.
app.get("/api/properties/:id/availability", async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidUuid(id)) return res.status(400).json({ success: false, message: "Invalid property ID." });
    const property = await pool.query(
      "SELECT id FROM public.properties WHERE id = $1 AND LOWER(COALESCE(listing_status,'')) IN ('published', 'available')",
      [id]
    );
    if (!property.rowCount) return res.status(404).json({ success: false, message: "Property not available." });
    const result = await pool.query(
      `SELECT unavailable_on::text AS date FROM public.property_unavailable_dates WHERE property_id = $1
       UNION
       SELECT d::date::text AS date
       FROM public.stay_requests r
       CROSS JOIN LATERAL generate_series(r.check_in, r.check_out - 1, interval '1 day') d
       WHERE r.property_id = $1 AND r.status IN ('accepted')
       ORDER BY date`,
      [id]
    );
    return res.json({ success: true, unavailable_dates: result.rows.map(row => row.date) });
  } catch (error) { next(error); }
});

// A signed-in guest can request dates; a request is not a confirmed booking.
app.post("/api/properties/:id/stay-requests", requireAuth, async (req, res, next) => {
  const { id } = req.params;
  const checkIn = typeof req.body.check_in === "string" ? req.body.check_in : "";
  const checkOut = typeof req.body.check_out === "string" ? req.body.check_out : "";
  const guests = Number(req.body.guests || 1);
  const message = typeof req.body.message === "string" ? req.body.message.trim().slice(0, 2000) : null;
  const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value + "T00:00:00Z"));
  if (!isValidUuid(id) || !validDate(checkIn) || !validDate(checkOut) || checkOut <= checkIn || !Number.isInteger(guests) || guests < 1 || guests > 50) {
    return res.status(400).json({ success: false, message: "Choose valid check-in and check-out dates and a guest count." });
  }
  try {
    const user = await getActiveAppUser(req.authUserId);
    if (!user || !["tenant", "landlord"].includes(user.role)) return res.status(403).json({ success: false, message: "Please sign in with a tenant or guest account to request a stay." });
    const result = await pool.query(
      `WITH target AS (
         SELECT p.id, p.landlord_id, p.max_guests, COALESCE(p.min_stay_days, 1) AS min_stay_days
         FROM public.properties p
         WHERE p.id = $1 AND LOWER(COALESCE(p.listing_status, '')) IN ('published', 'available')
           AND p.nightly_rate IS NOT NULL AND p.landlord_id <> $2
       )
       INSERT INTO public.stay_requests (property_id, guest_id, check_in, check_out, guests, message)
       SELECT id, $2, $3::date, $4::date, $5, $6 FROM target
       WHERE (target.max_guests IS NULL OR $5 <= target.max_guests)
         AND ($4::date - $3::date) >= target.min_stay_days
         AND NOT EXISTS (
           SELECT 1 FROM public.property_unavailable_dates u
           WHERE u.property_id = target.id AND u.unavailable_on >= $3::date AND u.unavailable_on < $4::date
         )
         AND NOT EXISTS (
           SELECT 1 FROM public.stay_requests r
           WHERE r.property_id = target.id AND r.status = 'accepted'
             AND r.check_in < $4::date AND r.check_out > $3::date
         )
       RETURNING id, property_id, check_in, check_out, guests, status, created_at`,
      [id, user.id, checkIn, checkOut, guests, message]
    );
    if (!result.rowCount) return res.status(409).json({ success: false, message: "Those dates are unavailable, the property may not accept short stays, or the guest limit was exceeded." });
    return res.status(201).json({ success: true, message: "Stay request sent. The host must confirm before it becomes a booking.", stay_request: result.rows[0] });
  } catch (error) { next(error); }
});

// Landlords can review stay requests for their own published listings.
app.get("/api/landlord/stay-requests", requireAuth, requireLandlord, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT r.id, r.property_id, r.check_in, r.check_out, r.guests, r.message, r.status, r.created_at,
              p.title AS property_title, p.city AS property_city,
              u.full_name AS guest_name, u.email AS guest_email, u.phone AS guest_phone
       FROM public.stay_requests r
       JOIN public.properties p ON p.id = r.property_id
       JOIN public.users u ON u.id = r.guest_id
       WHERE p.landlord_id = $1 ORDER BY r.check_in ASC, r.created_at DESC LIMIT 200`,
      [req.landlord.user_id]
    );
    return res.json({ success: true, stay_requests: result.rows });
  } catch (error) { next(error); }
});

app.patch("/api/landlord/stay-requests/:id/status", requireAuth, requireLandlord, async (req, res, next) => {
  const status = typeof req.body.status === "string" ? req.body.status.trim().toLowerCase() : "";
  if (!isValidUuid(req.params.id) || !["accepted", "declined", "cancelled", "completed"].includes(status)) {
    return res.status(400).json({ success: false, message: "Invalid stay request or status." });
  }
  try {
    const result = await pool.query(
      `UPDATE public.stay_requests r SET status = $1, updated_at = NOW()
       FROM public.properties p
       WHERE r.id = $2 AND p.id = r.property_id AND p.landlord_id = $3
       AND ( $1 <> 'accepted' OR NOT EXISTS (
         SELECT 1 FROM public.stay_requests other
         WHERE other.property_id = r.property_id AND other.id <> r.id AND other.status = 'accepted'
           AND other.check_in < r.check_out AND other.check_out > r.check_in
       ))
       RETURNING r.id, r.status`,
      [status, req.params.id, req.landlord.user_id]
    );
    if (!result.rowCount) return res.status(409).json({ success: false, message: "Request not found, or those dates overlap another confirmed stay." });
    return res.json({ success: true, stay_request: result.rows[0] });
  } catch (error) { next(error); }
});

// Start a property-specific conversation between a signed-in visitor and its owner.
app.post("/api/properties/:id/conversations", requireAuth, async (req, res, next) => {
  try {
    if (!isValidUuid(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid property ID." });
    }
    const user = await getActiveAppUser(req.authUserId);
    if (!user) {
      return res.status(403).json({ success: false, message: "Please complete your account setup before messaging." });
    }
    if (!["tenant", "landlord"].includes(user.role)) {
      return res.status(403).json({ success: false, message: "Only tenant accounts can start a conversation from a property listing." });
    }

    const result = await pool.query(
      `INSERT INTO public.conversations
         (property_id, property_title, tenant_id, landlord_id)
       SELECT p.id, p.title, $2, p.landlord_id
       FROM public.properties p
       WHERE p.id = $1
         AND LOWER(COALESCE(p.listing_status, '')) IN ('published', 'available')
         AND p.landlord_id <> $2
       ON CONFLICT (property_id, tenant_id)
         WHERE property_id IS NOT NULL
       DO UPDATE SET updated_at = public.conversations.updated_at
       RETURNING id, property_id, property_title`,
      [req.params.id, user.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({ success: false, message: "This listing is unavailable or cannot be contacted." });
    }
    return res.status(201).json({ success: true, conversation: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

// List conversations for the signed-in tenant or landlord.
app.get("/api/conversations", requireAuth, async (req, res, next) => {
  try {
    const user = await getActiveAppUser(req.authUserId);
    if (!user) return res.status(403).json({ success: false, message: "Please complete your account setup before messaging." });

    const result = await pool.query(
      `SELECT
         c.id,
         c.property_id,
         c.property_title,
         c.updated_at,
         other.full_name AS other_user_name,
         (SELECT m.body FROM public.messages m
          WHERE m.conversation_id = c.id
          ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_message,
         (SELECT m.created_at FROM public.messages m
          WHERE m.conversation_id = c.id
          ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_message_at,
         (SELECT COUNT(*)::int FROM public.messages m
          WHERE m.conversation_id = c.id
            AND m.sender_id <> $1
            AND m.read_at IS NULL) AS unread_count
       FROM public.conversations c
       JOIN public.users other
         ON other.id = CASE WHEN c.tenant_id = $1 THEN c.landlord_id ELSE c.tenant_id END
       WHERE c.tenant_id = $1 OR c.landlord_id = $1
       ORDER BY c.updated_at DESC
       LIMIT 100`,
      [user.id]
    );

    return res.json({ success: true, user_id: user.id, conversations: result.rows });
  } catch (error) {
    next(error);
  }
});

// Read messages only when the signed-in user is a conversation participant.
app.get("/api/conversations/:id/messages", requireAuth, async (req, res, next) => {
  try {
    if (!isValidUuid(req.params.id)) return res.status(400).json({ success: false, message: "Invalid conversation ID." });
    const user = await getActiveAppUser(req.authUserId);
    if (!user) return res.status(403).json({ success: false, message: "Please complete your account setup before messaging." });

    const access = await pool.query(
      `SELECT id FROM public.conversations
       WHERE id = $1 AND (tenant_id = $2 OR landlord_id = $2)`,
      [req.params.id, user.id]
    );
    if (!access.rows.length) return res.status(404).json({ success: false, message: "Conversation not found." });

    await pool.query(
      `UPDATE public.messages
       SET read_at = NOW()
       WHERE conversation_id = $1
         AND sender_id <> $2
         AND read_at IS NULL`,
      [req.params.id, user.id]
    );

    const result = await pool.query(
      `SELECT m.id, m.sender_id, m.body, m.created_at, m.read_at,
              u.full_name AS sender_name
       FROM public.messages m
       JOIN public.users u ON u.id = m.sender_id
       WHERE m.conversation_id = $1
       ORDER BY m.created_at DESC, m.id DESC
       LIMIT 100`,
      [req.params.id]
    );

    return res.json({ success: true, messages: result.rows.reverse() });
  } catch (error) {
    next(error);
  }
});

// Send a plain-text message after verifying conversation membership.
app.post("/api/conversations/:id/messages", requireAuth, async (req, res, next) => {
  try {
    if (!isValidUuid(req.params.id)) return res.status(400).json({ success: false, message: "Invalid conversation ID." });
    const user = await getActiveAppUser(req.authUserId);
    if (!user) return res.status(403).json({ success: false, message: "Please complete your account setup before messaging." });

    const body = typeof req.body.body === "string" ? req.body.body.trim() : "";
    if (!body || body.length > 4000) {
      return res.status(400).json({ success: false, message: "Messages must contain between 1 and 4,000 characters." });
    }

    const access = await pool.query(
      `SELECT id FROM public.conversations
       WHERE id = $1 AND (tenant_id = $2 OR landlord_id = $2)`,
      [req.params.id, user.id]
    );
    if (!access.rows.length) return res.status(404).json({ success: false, message: "Conversation not found." });

    const result = await pool.query(
      `WITH new_message AS (
         INSERT INTO public.messages (conversation_id, sender_id, body)
         VALUES ($1, $2, $3)
         RETURNING id, sender_id, body, created_at, read_at
       ),
       touched_conversation AS (
         UPDATE public.conversations
         SET updated_at = NOW()
         WHERE id = $1
         RETURNING id
       )
       SELECT new_message.*
       FROM new_message
       CROSS JOIN touched_conversation`,
      [req.params.id, user.id, body]
    );
    return res.status(201).json({ success: true, message: result.rows[0] });
  } catch (error) {
    next(error);
  }
});


// Private guest chat: a fresh room is created for every property enquiry.
function guestTokenHash(token) { return crypto.createHash("sha256").update(token).digest("hex"); }
function guestRoomToken(req) {
  const header=req.headers.authorization||"";
  return header.startsWith("Bearer ")?header.slice(7).trim():"";
}
function noStore(res) {
  res.set("Cache-Control","no-store, private");
  res.set("Referrer-Policy","no-referrer");
  res.set("X-Robots-Tag","noindex, nofollow, noarchive");
}
app.post("/api/guest-chat/rooms",async(req,res,next)=>{
  noStore(res);
  try {
    const propertyId=req.body.property_id;
    const name=typeof req.body.name==="string"?req.body.name.trim().slice(0,120):"";
    const email=typeof req.body.email==="string"?req.body.email.trim().toLowerCase().slice(0,254):"";
    const phone=typeof req.body.phone==="string"?req.body.phone.trim().slice(0,40):"";
    if(!isValidUuid(propertyId)||name.length<2||(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))
      return res.status(400).json({success:false,message:"Enter your name and a valid email address, or leave email blank."});
    const target=await pool.query(
      "SELECT p.id,p.title,p.landlord_id FROM public.properties p JOIN public.users u ON u.id=p.landlord_id AND u.role='landlord' AND u.account_status='active' JOIN public.landlord_profiles lp ON lp.user_id=u.id AND lp.verification_status='verified' WHERE p.id=$1 AND LOWER(COALESCE(p.listing_status,'')) IN ('published','available') LIMIT 1",[propertyId]);
    if(!target.rowCount) return res.status(404).json({success:false,message:"This property is not available for a new enquiry."});
    const token=crypto.randomBytes(32).toString("base64url");
    const room=await pool.query(
      "INSERT INTO public.guest_chat_rooms(property_id,landlord_id,property_title,visitor_name,visitor_email,visitor_phone,access_token_hash) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,property_title,created_at",
      [propertyId,target.rows[0].landlord_id,target.rows[0].title,name,email||null,phone||null,guestTokenHash(token)]);
    return res.status(201).json({success:true,room:room.rows[0],access_token:token});
  } catch(error){next(error);}
});
app.get("/api/guest-chat/room",async(req,res,next)=>{
  noStore(res);
  try {
    const token=guestRoomToken(req);
    if(!token||token.length<40) return res.status(401).json({success:false,message:"This private chat link is invalid."});
    const room=await pool.query("SELECT id,property_title,visitor_name,status,created_at FROM public.guest_chat_rooms WHERE access_token_hash=$1",[guestTokenHash(token)]);
    if(!room.rowCount) return res.status(404).json({success:false,message:"This private chat room could not be found."});
    return res.json({success:true,room:room.rows[0]});
  } catch(error){next(error);}
});
app.get("/api/guest-chat/room/messages",async(req,res,next)=>{
  noStore(res);
  try {
    const token=guestRoomToken(req);
    if(!token) return res.status(401).json({success:false,message:"Private chat link required."});
    const room=await pool.query("SELECT id,status FROM public.guest_chat_rooms WHERE access_token_hash=$1",[guestTokenHash(token)]);
    if(!room.rowCount) return res.status(404).json({success:false,message:"Chat room not found."});
    await pool.query("UPDATE public.guest_chat_messages SET read_at=NOW() WHERE room_id=$1 AND sender_type='property_partner' AND read_at IS NULL",[room.rows[0].id]);
    const messages=await pool.query("SELECT id,sender_type,body,created_at,edited_at,deleted_at FROM public.guest_chat_messages WHERE room_id=$1 ORDER BY created_at,id LIMIT 200",[room.rows[0].id]);
    return res.json({success:true,status:room.rows[0].status,messages:messages.rows});
  } catch(error){next(error);}
});
app.post("/api/guest-chat/room/messages",async(req,res,next)=>{
  noStore(res);
  try {
    const token=guestRoomToken(req),body=typeof req.body.body==="string"?req.body.body.trim():"";
    if(!token) return res.status(401).json({success:false,message:"Private chat link required."});
    if(!body||body.length>4000) return res.status(400).json({success:false,message:"Messages must contain between 1 and 4,000 characters."});
    const room=await pool.query("SELECT id,status FROM public.guest_chat_rooms WHERE access_token_hash=$1",[guestTokenHash(token)]);
    if(!room.rowCount||room.rows[0].status!=="open") return res.status(404).json({success:false,message:"This chat room is closed or unavailable."});
    const result=await pool.query("WITH msg AS (INSERT INTO public.guest_chat_messages(room_id,sender_type,body) VALUES($1,'visitor',$2) RETURNING id,sender_type,body,created_at) UPDATE public.guest_chat_rooms SET updated_at=NOW(),archived_at=NULL WHERE id=$1 RETURNING (SELECT row_to_json(msg) FROM msg) AS message",[room.rows[0].id,body]);
    return res.status(201).json({success:true,message:result.rows[0].message});
  } catch(error){next(error);}
});
app.patch("/api/guest-chat/room/messages/:messageId",async(req,res,next)=>{
  noStore(res);
  try {
    const token=guestRoomToken(req),messageId=Number(req.params.messageId),body=typeof req.body.body==="string"?req.body.body.trim():"";
    if(!token) return res.status(401).json({success:false,message:"Private chat link required."});
    if(!Number.isSafeInteger(messageId)||messageId<1) return res.status(400).json({success:false,message:"Invalid message."});
    if(!body||body.length>4000) return res.status(400).json({success:false,message:"Messages must contain between 1 and 4,000 characters."});
    const result=await pool.query("WITH target AS (SELECT id FROM public.guest_chat_rooms WHERE access_token_hash=$1 AND status='open') UPDATE public.guest_chat_messages m SET body=$3,edited_at=NOW() FROM target t WHERE m.id=$2 AND m.room_id=t.id AND m.sender_type='visitor' AND m.deleted_at IS NULL RETURNING m.id,m.sender_type,m.body,m.created_at,m.edited_at,m.deleted_at",[guestTokenHash(token),messageId,body]);
    if(!result.rowCount) return res.status(404).json({success:false,message:"Message not found or you cannot edit it."});
    await pool.query("UPDATE public.guest_chat_rooms SET updated_at=NOW() WHERE access_token_hash=$1",[guestTokenHash(token)]);
    return res.json({success:true,message:result.rows[0]});
  } catch(error){next(error);}
});
app.delete("/api/guest-chat/room/messages/:messageId",async(req,res,next)=>{
  noStore(res);
  try {
    const token=guestRoomToken(req),messageId=Number(req.params.messageId);
    if(!token) return res.status(401).json({success:false,message:"Private chat link required."});
    if(!Number.isSafeInteger(messageId)||messageId<1) return res.status(400).json({success:false,message:"Invalid message."});
    const result=await pool.query("WITH target AS (SELECT id FROM public.guest_chat_rooms WHERE access_token_hash=$1 AND status='open') UPDATE public.guest_chat_messages m SET body='This message was deleted.',deleted_at=NOW() FROM target t WHERE m.id=$2 AND m.room_id=t.id AND m.sender_type='visitor' AND m.deleted_at IS NULL RETURNING m.id,m.sender_type,m.body,m.created_at,m.edited_at,m.deleted_at",[guestTokenHash(token),messageId]);
    if(!result.rowCount) return res.status(404).json({success:false,message:"Message not found or you cannot delete it."});
    await pool.query("UPDATE public.guest_chat_rooms SET updated_at=NOW() WHERE access_token_hash=$1",[guestTokenHash(token)]);
    return res.json({success:true,message:result.rows[0]});
  } catch(error){next(error);}
});
app.post("/api/landlord/guest-chat/rooms/archive-all",requireAuth,requireLandlord,async(req,res,next)=>{
  noStore(res);
  try {
    const result=await pool.query(
      "UPDATE public.guest_chat_rooms SET archived_at=NOW() WHERE landlord_id=$1 AND archived_at IS NULL RETURNING id",
      [req.landlord.user_id]
    );
    return res.json({success:true,archived_count:result.rowCount});
  } catch(error){next(error);}
});
app.get("/api/landlord/guest-chat/rooms",requireAuth,requireLandlord,async(req,res,next)=>{
  noStore(res);
  try {
    const result=await pool.query("SELECT r.id,r.property_title,r.visitor_name,r.created_at,r.updated_at,r.status,(SELECT body FROM public.guest_chat_messages m WHERE m.room_id=r.id ORDER BY m.created_at DESC,m.id DESC LIMIT 1) AS last_message,(SELECT created_at FROM public.guest_chat_messages m WHERE m.room_id=r.id ORDER BY m.created_at DESC,m.id DESC LIMIT 1) AS last_message_at,(SELECT COUNT(*)::int FROM public.guest_chat_messages m WHERE m.room_id=r.id AND m.sender_type='visitor' AND m.read_at IS NULL) AS unread_count FROM public.guest_chat_rooms r WHERE r.landlord_id=$1 AND r.archived_at IS NULL ORDER BY r.updated_at DESC LIMIT 200",[req.landlord.user_id]);
    return res.json({success:true,rooms:result.rows});
  } catch(error){next(error);}
});
app.patch("/api/landlord/guest-chat/rooms/:id/messages/:messageId",requireAuth,requireLandlord,async(req,res,next)=>{
  noStore(res);
  try {
    if(!isValidUuid(req.params.id)) return res.status(400).json({success:false,message:"Invalid chat room."});
    const messageId=Number(req.params.messageId),body=typeof req.body.body==="string"?req.body.body.trim():"";
    if(!Number.isSafeInteger(messageId)||messageId<1) return res.status(400).json({success:false,message:"Invalid message."});
    if(!body||body.length>4000) return res.status(400).json({success:false,message:"Messages must contain between 1 and 4,000 characters."});
    const result=await pool.query("UPDATE public.guest_chat_messages m SET body=$4,edited_at=NOW() FROM public.guest_chat_rooms r WHERE m.id=$1 AND m.room_id=r.id AND r.id=$2 AND r.landlord_id=$3 AND r.status='open' AND m.sender_type='property_partner' AND m.deleted_at IS NULL RETURNING m.id,m.sender_type,m.body,m.created_at,m.edited_at,m.deleted_at",[messageId,req.params.id,req.landlord.user_id,body]);
    if(!result.rowCount) return res.status(404).json({success:false,message:"Message not found or you cannot edit it."});
    await pool.query("UPDATE public.guest_chat_rooms SET updated_at=NOW() WHERE id=$1 AND landlord_id=$2",[req.params.id,req.landlord.user_id]);
    return res.json({success:true,message:result.rows[0]});
  } catch(error){next(error);}
});
app.delete("/api/landlord/guest-chat/rooms/:id/messages/:messageId",requireAuth,requireLandlord,async(req,res,next)=>{
  noStore(res);
  try {
    if(!isValidUuid(req.params.id)) return res.status(400).json({success:false,message:"Invalid chat room."});
    const messageId=Number(req.params.messageId);
    if(!Number.isSafeInteger(messageId)||messageId<1) return res.status(400).json({success:false,message:"Invalid message."});
    const result=await pool.query("UPDATE public.guest_chat_messages m SET body='This message was deleted.',deleted_at=NOW() FROM public.guest_chat_rooms r WHERE m.id=$1 AND m.room_id=r.id AND r.id=$2 AND r.landlord_id=$3 AND r.status='open' AND m.sender_type='property_partner' AND m.deleted_at IS NULL RETURNING m.id,m.sender_type,m.body,m.created_at,m.edited_at,m.deleted_at",[messageId,req.params.id,req.landlord.user_id]);
    if(!result.rowCount) return res.status(404).json({success:false,message:"Message not found or you cannot delete it."});
    await pool.query("UPDATE public.guest_chat_rooms SET updated_at=NOW() WHERE id=$1 AND landlord_id=$2",[req.params.id,req.landlord.user_id]);
    return res.json({success:true,message:result.rows[0]});
  } catch(error){next(error);}
});
app.get("/api/landlord/guest-chat/rooms/:id/messages",requireAuth,requireLandlord,async(req,res,next)=>{
  noStore(res);
  try {
    if(!isValidUuid(req.params.id)) return res.status(400).json({success:false,message:"Invalid chat room."});
    const room=await pool.query("SELECT id,property_title,visitor_name,status FROM public.guest_chat_rooms WHERE id=$1 AND landlord_id=$2",[req.params.id,req.landlord.user_id]);
    if(!room.rowCount) return res.status(404).json({success:false,message:"Chat room not found."});
    await pool.query("UPDATE public.guest_chat_messages SET read_at=NOW() WHERE room_id=$1 AND sender_type='visitor' AND read_at IS NULL",[req.params.id]);
    const messages=await pool.query("SELECT id,sender_type,body,created_at,edited_at,deleted_at FROM public.guest_chat_messages WHERE room_id=$1 ORDER BY created_at,id LIMIT 200",[req.params.id]);
    return res.json({success:true,room:room.rows[0],messages:messages.rows});
  } catch(error){next(error);}
});
app.post("/api/landlord/guest-chat/rooms/:id/messages",requireAuth,requireLandlord,async(req,res,next)=>{
  noStore(res);
  try {
    if(!isValidUuid(req.params.id)) return res.status(400).json({success:false,message:"Invalid chat room."});
    const body=typeof req.body.body==="string"?req.body.body.trim():"";
    if(!body||body.length>4000) return res.status(400).json({success:false,message:"Messages must contain between 1 and 4,000 characters."});
    const result=await pool.query("WITH msg AS (INSERT INTO public.guest_chat_messages(room_id,sender_type,body) SELECT id,'property_partner',$2 FROM public.guest_chat_rooms WHERE id=$1 AND landlord_id=$3 AND status='open' RETURNING id,sender_type,body,created_at) UPDATE public.guest_chat_rooms SET updated_at=NOW() WHERE id=$1 AND landlord_id=$3 AND EXISTS(SELECT 1 FROM msg) RETURNING (SELECT row_to_json(msg) FROM msg) AS message",[req.params.id,body,req.landlord.user_id]);
    if(!result.rowCount||!result.rows[0].message) return res.status(404).json({success:false,message:"Chat room not found or closed."});
    return res.status(201).json({success:true,message:result.rows[0].message});
  } catch(error){next(error);}
});

// ==========================================
// WEBSITE
// ==========================================

// Exchange the private owner URL for a short-lived, HttpOnly browser session.
app.get("/owner/:token", (req, res) => {
  const expected = process.env.OWNER_ADMIN_SECRET;
  if (!expected || !constantTimeSecretMatch(req.params.token, expected)) {
    return res.status(404).send("Page not found.");
  }
  res.set("Cache-Control", "no-store");
  res.set("Referrer-Policy", "no-referrer");
  res.set("Set-Cookie", `rcsa_owner=${encodeURIComponent(expected)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=28800`);
  return res.redirect(302, "/admin");
});

app.post("/api/admin/logout", (req, res) => {
  res.set("Set-Cookie", "rcsa_owner=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0");
  res.json({ success: true });
});

// Serve public website
app.use(express.static(path.join(__dirname, "dist")));

app.get("/tenant", (req, res) => res.sendFile(path.join(__dirname, "dist", "index.html")));
app.get("/tenant/dashboard", (req, res) => res.sendFile(path.join(__dirname, "dist", "tenant-dashboard.html")));
app.get("/become-a-landlord", (req, res) => res.sendFile(path.join(__dirname, "dist", "landlord-portal.html")));
app.get("/landlord", (req, res) => res.redirect(302, "/landlord/sign-in"));
app.get("/landlord/sign-in", (req, res) =>
  res.redirect(302, "/?landlord-login=1")
);

app.get("/landlord/dashboard", (req, res) => res.sendFile(path.join(__dirname, "dist", "landlord-dashboard.html")));
app.get("/landlord-dashboard", (req, res) => res.redirect(301, "/landlord/dashboard"));
app.get("/admin", (req, res) => res.sendFile(path.join(__dirname, "dist", "admin.html")));
app.get("/guest-chat", (req,res) => res.sendFile(path.join(__dirname,"dist","guest-chat.html")));
app.get("/property-partner-messages", (req,res) => res.sendFile(path.join(__dirname,"dist","property-partner-messages.html")));
// Handle unknown routes
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "API route not found"
  });
});

// General error handler
app.use((error, req, res, next) => {
  console.error("Server error:", error.message);

  if (error.type === "entity.too.large") {
    return res.status(413).json({
      success: false,
      message: "The uploaded image is too large. Maximum size is 5 MB."
    });
  }

  const statusCode = Number.isInteger(error.statusCode) &&
    error.statusCode >= 400 && error.statusCode <= 599
      ? error.statusCode
      : 500;

  res.status(statusCode).json({
    success: false,
    message: statusCode === 503
      ? error.message
      : "An unexpected server error occurred."
  });
});

// Ensure the public landlord contact inbox exists before accepting requests.
pool.query(`CREATE TABLE IF NOT EXISTS public.landlord_contact_messages (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(254),
  phone VARCHAR(40),
  message TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'new',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.landlord_contact_messages
  DROP CONSTRAINT IF EXISTS landlord_contact_messages_status_check;
ALTER TABLE public.landlord_contact_messages
  ADD CONSTRAINT landlord_contact_messages_status_check
  CHECK (status IN ('new', 'contacted', 'invited_to_apply', 'not_proceeding', 'handled'));`).catch(error => console.error("Landlord contact inbox schema check failed:", error.message));

// Allow Property Partners to clear their inbox without deleting guest chat history.
pool.query("ALTER TABLE public.guest_chat_rooms ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;")
  .catch(error => console.error("Guest chat inbox archive schema check failed:", error.message));

// Ensure Wi-Fi and minimum-stay features exist on existing installations.
pool.query(`ALTER TABLE public.properties
  ADD COLUMN IF NOT EXISTS wifi_available BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.properties
  ADD COLUMN IF NOT EXISTS min_stay_days INTEGER NOT NULL DEFAULT 1;
ALTER TABLE public.properties
  ADD COLUMN IF NOT EXISTS public_location_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.properties
  DROP CONSTRAINT IF EXISTS properties_min_stay_days_check;
ALTER TABLE public.properties
  ADD CONSTRAINT properties_min_stay_days_check CHECK (min_stay_days BETWEEN 1 AND 365);`).catch(error => console.error("Property amenities and stay-duration schema check failed:", error.message));

// Ensure the private administrator audit log exists.
pool.query(`CREATE TABLE IF NOT EXISTS public.admin_audit_log (
  id BIGSERIAL PRIMARY KEY,
  actor_label VARCHAR(80) NOT NULL DEFAULT 'Private owner',
  action VARCHAR(80) NOT NULL,
  entity_type VARCHAR(60) NOT NULL,
  entity_id VARCHAR(100) NOT NULL,
  summary VARCHAR(240) NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS admin_audit_log_created_at_idx
  ON public.admin_audit_log (created_at DESC);`).catch(error => console.error("Admin audit log schema check failed:", error.message));

// Start server
const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`RENTAL CONNECT SA server running on port ${PORT}`);
});
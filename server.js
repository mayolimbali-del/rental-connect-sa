
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const path = require("path");
const { Pool } = require("pg");

const app = express();

app.use(helmet({
  contentSecurityPolicy: false
}));

app.use(cors());
app.use(express.json({ limit: "2mb" }));

// Neon PostgreSQL connection
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: {
    rejectUnauthorized: false
  }
});

// Cached authentication tools and signing keys
let joseModule;
let remoteJwks;

async function getJose() {
  if (!joseModule) {
    joseModule = await import("jose");
  }

  return joseModule;
}

// Verify the signed Neon Auth token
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
    issuer: issuer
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
        lp.verification_status
      FROM public.users u
      INNER JOIN public.landlord_profiles lp
        ON lp.user_id = u.id
      WHERE u.auth_user_id = $1
        AND u.role = 'landlord'
        AND u.account_status = 'active'
      LIMIT 1`,
      [req.authUserId]
    );

    if (result.rows.length === 0) {
      return res.status(403).json({
        success: false,
        message: "You do not have an active landlord account."
      });
    }

    req.landlord = result.rows[0];

    next();
  } catch (error) {
    console.error("Landlord verification error:", error.message);
    next(error);
  }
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

// Secure landlord dashboard account endpoint
app.get(
  "/api/landlord/me",
  requireAuth,
  requireLandlord,
  (req, res) => {
    res.json({
      success: true,
      landlord: req.landlord
    });
  }
);

// Serve the public website
app.use(express.static(path.join(__dirname, "dist")));

// Handle unknown routes
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "API route not found"
  });
});

// General error handler
app.use((error, req, res, next) => {
  console.error(error);

  res.status(500).json({
    success: false,
    message: "An unexpected server error occurred"
  });
});

// Start server
const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`RENTAL CONNECT SA server running on port ${PORT}`);
});

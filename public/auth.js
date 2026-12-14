
import { createAuthClient } from "@neon/auth";

const AUTH_URL = import.meta.env.VITE_NEON_AUTH_URL;

if (!AUTH_URL) {
  console.error("Neon Auth URL is missing.");
}

const auth = AUTH_URL ? createAuthClient(AUTH_URL) : null;
async function getAuthToken() {
  if (!auth) {
    throw new Error("Authentication is not available.");
  }

const result = await auth.token();

// Never log authentication responses or bearer tokens.

if (result.error) {
  throw new Error("Could not retrieve your authentication token.");
}

const token =
  result.data?.session?.token ||
  result.data?.token ||
  result.token ||
  result.data?.accessToken ||
  result.accessToken;

if (!token) {
  console.error("Token response did not contain a recognised token.");
  throw new Error("No authentication token was returned.");
}
return token;
}
let currentMode = "signin";
let currentEmail = "";
let currentFullName = "";
let requestedAccountRole = "tenant";
let requestedLandlordType = "individual";
let pendingPassword = "";
const LANDLORD_SIGNUP_INTENT_KEY = "rcsa_landlord_signup_intent";
try {
  const savedIntent = JSON.parse(sessionStorage.getItem(LANDLORD_SIGNUP_INTENT_KEY) || "null");
  if (savedIntent && typeof savedIntent === "object") {
    currentEmail = typeof savedIntent.email === "string" ? savedIntent.email : "";
    currentFullName = typeof savedIntent.fullName === "string" ? savedIntent.fullName : "";
    requestedAccountRole = savedIntent.role === "landlord" ? "landlord" : "tenant";
    requestedLandlordType = ["individual", "agency"].includes(savedIntent.accountType)
      ? savedIntent.accountType
      : "individual";
  }
} catch (error) {
  console.warn("Could not restore signup details:", error.message);
}

const styles = `
#rc-auth-overlay {
  position: fixed;
  inset: 0;
  z-index: 99999;
  background: rgba(0,0,0,.85);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  overflow-y: auto;
}
#rc-auth-box {
  background: #101b2d;
  color: white;
  width: 100%;
  max-width: 430px;
  padding: 30px;
  border: 1px solid #d6ad55;
  border-radius: 14px;
  position: relative;
  font-family: Arial, sans-serif;
}
#rc-auth-box h2 {
  color: #d6ad55;
  margin-top: 0;
  text-align: center;
}
#rc-auth-box p {
  color: #ddd;
  text-align: center;
  line-height: 1.5;
}
#rc-auth-box input {
  box-sizing: border-box;
  width: 100%;
  padding: 13px;
  margin: 8px 0;
  border: 1px solid #555;
  border-radius: 6px;
  background: #fff;
  color: #111;
  font-size: 15px;
}
#rc-auth-box select {
  box-sizing: border-box;
  width: 100%;
  padding: 13px;
  margin: 8px 0;
  border: 1px solid #555;
  border-radius: 6px;
  background: #fff;
  color: #111;
  font-size: 15px;
}
#rc-auth-role-help {
  margin: 2px 0 8px;
  color: #cbd5e1;
  font-size: 12px;
  text-align: left;
}
#rc-auth-box button {
  cursor: pointer;
  border: 0;
  border-radius: 6px;
  padding: 13px;
  font-weight: bold;
  font-size: 15px;
}
#rc-auth-submit {
  width: 100%;
  background: #d6ad55;
  color: #101010;
  margin-top: 12px;
}
#rc-auth-switch,
#rc-auth-resend,
#rc-auth-forgot,
#rc-reset-back {
  background: transparent;
  color: #d6ad55;
  width: 100%;
  margin-top: 12px;
}
#rc-auth-close {
  position: absolute;
  top: 10px;
  right: 12px;
  background: transparent;
  color: white;
  font-size: 25px;
}
#rc-auth-message {
  min-height: 35px;
  margin-top: 12px;
  font-size: 14px;
  line-height: 1.5;
  overflow-wrap: anywhere;
  text-align: center;
}
#rc-auth-code {
  text-align: center;
  letter-spacing: 8px;
  font-size: 24px !important;
}
`;

const styleElement = document.createElement("style");
styleElement.textContent = styles;
document.head.appendChild(styleElement);

function showMessage(message) {
  const element = document.getElementById("rc-auth-message");
  if (element) element.textContent = message;
}

function closeAuth() {
  document.getElementById("rc-auth-overlay")?.remove();
}

function createOverlay(content) {
  closeAuth();

  const overlay = document.createElement("div");
  overlay.id = "rc-auth-overlay";
  overlay.innerHTML = content;

  document.body.appendChild(overlay);

  document.getElementById("rc-auth-close")
    ?.addEventListener("click", closeAuth);

  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) closeAuth();
  });

  return overlay;
}

function renderAuth(mode = "signin") {
  currentMode = mode;

  const overlay = createOverlay(`
    <div id="rc-auth-box">
      <button id="rc-auth-close" type="button" aria-label="Close">×</button>

      <h2>RENTAL CONNECT SA</h2>

      <p>
        ${mode === "signin"
          ? "Welcome back. Sign in to your account."
          : "Create your Rental Connect SA account."}
      </p>

      <form id="rc-auth-form">
        ${
          mode === "signup"
            ? `
              <input id="rc-auth-name" type="text" placeholder="Full name" autocomplete="name" required minlength="2">
              <label for="rc-auth-role" style="display:block;text-align:left;color:#f8fafc;margin-top:8px;">I want to join as</label>
              <select id="rc-auth-role" required>
                <option value="tenant">Tenant / Guest — find accommodation</option>
                <option value="landlord">Apply as Property Partner</option>
              </select>
              <p id="rc-auth-role-help">You can contact property owners and manage your rental enquiries.</p>
              <div id="rc-landlord-type-wrap" hidden>
                <label for="rc-landlord-type" style="display:block;text-align:left;color:#f8fafc;margin-top:8px;">Property Partner account type</label>
                <select id="rc-landlord-type">
                  <option value="individual">Individual owner</option>
                  <option value="agency">Property agency</option>
                </select>
                <p id="rc-landlord-verification-help">Your application will be reviewed by the RENTAL CONNECT SA administrator before Property Partner access is activated.</p>
              </div>
            `
            : ""
        }

        <input
          id="rc-auth-email"
          type="email"
          placeholder="Email address"
          autocomplete="email"
          required
        >

        <input
          id="rc-auth-password"
          type="password"
          placeholder="Password"
          autocomplete="${mode === "signin" ? "current-password" : "new-password"}"
          required
          minlength="8"
        >

        <button id="rc-auth-submit" type="submit">
          ${mode === "signin" ? "SIGN IN" : "CREATE ACCOUNT"}
        </button>
      </form>

      <div id="rc-auth-message" role="status"></div>

      <button id="rc-auth-switch" type="button">
        ${mode === "signin"
          ? "New here? Create an account"
          : "Already registered? Sign in"}
      </button>
            ${mode === "signin"
        ? '<button id="rc-auth-forgot" type="button">Forgot password?</button>'
        : ""}
    </div>
  `);

  document.getElementById("rc-auth-switch")
    .addEventListener("click", () => {
      renderAuth(currentMode === "signin" ? "signup" : "signin");
    });

  const roleSelect = document.getElementById("rc-auth-role");
  const landlordTypeWrap = document.getElementById("rc-landlord-type-wrap");
  if (roleSelect && landlordTypeWrap) {
    roleSelect.addEventListener("change", () => {
      landlordTypeWrap.hidden = roleSelect.value !== "landlord";
    });
  }
  const forgotButton = document.getElementById("rc-auth-forgot");

  if (forgotButton) {
    forgotButton.addEventListener("click", () => {
      renderPasswordReset();
    });
  }
  document.getElementById("rc-auth-form")
    .addEventListener("submit", handleSubmit);
}

function renderVerification(message = "Enter the verification code sent to your email.") {
  const overlay = createOverlay(`
    <div id="rc-auth-box">
      <button id="rc-auth-close" type="button" aria-label="Close">×</button>

      <h2>VERIFY YOUR EMAIL</h2>

      <p>${message}</p>

      <p>
        Verification email: <strong id="rc-auth-email-display"></strong>
      </p>

      <form id="rc-auth-verify-form">
     <input
  id="rc-auth-code"
  type="text"
  inputmode="numeric"
  autocomplete="one-time-code"
  placeholder="Enter 6-digit code"
  required
>
        <button id="rc-auth-submit" type="submit">
          VERIFY EMAIL
        </button>
      </form>

      <div id="rc-auth-message" role="status"></div>

      <button id="rc-auth-resend" type="button">
        RESEND VERIFICATION CODE
      </button>
    </div>
  `);

  document.getElementById("rc-auth-email-display").textContent =
    currentEmail;

  document.getElementById("rc-auth-verify-form")
    .addEventListener("submit", handleVerification);

  document.getElementById("rc-auth-resend")
    .addEventListener("click", resendVerificationCode);
}

async function resendVerificationCode() {
  if (!auth) {
    showMessage("Authentication is not configured.");
    return;
  }

  const button = document.getElementById("rc-auth-resend");
  button.disabled = true;
  button.textContent = "SENDING...";

  try {
    const result = await auth.emailOtp.sendVerificationOtp({
      email: currentEmail,
      type: "email-verification"
    });

    if (result?.error) {
      throw new Error(result.error.message || "Could not send verification code.");
    }

    showMessage(
      "A verification request was submitted. Check your inbox and Spam/Junk folder."
    );
  } catch (error) {
    console.error("Verification email error:", error);
    showMessage(error.message || "Could not send the verification code.");
  } finally {
    button.disabled = false;
    button.textContent = "RESEND VERIFICATION CODE";
  }
}

async function handleVerification(event) {
  event.preventDefault();

  if (!auth) {
    showMessage("Authentication is not configured.");
    return;
  }

  const button = document.getElementById("rc-auth-submit");
  const otp = document.getElementById("rc-auth-code").value.trim();

  if (!/^[0-9]{6}$/.test(otp)) {
    showMessage("Please enter the six-digit verification code.");
    return;
  }

  button.disabled = true;
  button.textContent = "VERIFYING...";

  try {
    const result = await auth.emailOtp.verifyEmail({
      email: currentEmail,
      otp
    });

    if (result?.error) {
      throw new Error(result.error.message || "Verification failed.");
    }

    showMessage("Email verified successfully.");

    if (pendingPassword) {
      const loginResult = await auth.signIn.email({
        email: currentEmail,
        password: pendingPassword
      });

      if (loginResult?.error) {
        throw new Error(
          "Your email is verified. Please sign in with your password."
        );
      }

      const token = await getAuthToken();
      const accountResponse = await fetch("/api/account/ensure", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          full_name: currentFullName,
          role: requestedAccountRole,
          account_type: requestedLandlordType
        })
      });
      const accountData = await accountResponse.json();
      if (!accountResponse.ok || !accountData.success) {
        throw new Error(accountData.message || "Your account could not be prepared.");
      }

      let finalAccount = accountData.account;
      if (requestedAccountRole === "landlord" && finalAccount?.role !== "landlord") {
        const applicationResponse = await fetch("/api/landlord/apply", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({ account_type: requestedLandlordType })
        });
        const applicationData = await applicationResponse.json();
        if (!applicationResponse.ok || !applicationData.success) {
          throw new Error(applicationData.message || "Your Property Partner application could not be submitted.");
        }
        finalAccount = applicationData.account;
      }

      pendingPassword = "";
      try { sessionStorage.removeItem(LANDLORD_SIGNUP_INTENT_KEY); } catch {}
      await updateAuthNavigation();
      showMessage(finalAccount?.role === "landlord"
        ? "Email verified. Your Property Partner application is submitted and is pending Admin approval."
        : "Email verified. Your tenant account is ready.");
    } else {
      showMessage("Email verified. Please sign in with this same email and password to finish setting up your account.");
    }

    setTimeout(() => { closeAuth(); window.location.reload(); }, 1800);

  } catch (error) {
    console.error("Email verification error:", error);
    showMessage(error.message || "Verification failed. Check your code and try again.");

    button.disabled = false;
    button.textContent = "VERIFY EMAIL";
  }
}
function renderPasswordReset() {
  const overlay = createOverlay(`
    <div id="rc-auth-box">
      <button id="rc-auth-close" type="button" aria-label="Close">×</button>

      <h2>RESET PASSWORD</h2>

      <p>Enter your email, the verification code we send you, and your new password.</p>

      <form id="rc-password-reset-form">
        <input
          id="rc-reset-email"
          type="email"
          placeholder="Email address"
          autocomplete="email"
          required
        >

        <input
          id="rc-reset-otp"
          type="text"
          placeholder="Six-digit email code"
          inputmode="numeric"
          autocomplete="one-time-code"
          required
        >

        <input
          id="rc-reset-password"
          type="password"
          placeholder="New password (minimum 8 characters)"
          minlength="8"
          required
        >

        <input
          id="rc-reset-confirm"
          type="password"
          placeholder="Confirm new password"
          minlength="8"
          required
        >

        <button id="rc-reset-send" type="button">
          SEND RESET CODE
        </button>

        <button id="rc-reset-submit" type="submit">
          RESET PASSWORD
        </button>
      </form>

      <div id="rc-auth-message" role="status"></div>

      <button id="rc-reset-back" type="button">
        Back to Sign In
      </button>
    </div>
  `);

  // Set user-provided email as a DOM property, never inside an HTML string.
  document.getElementById("rc-reset-email").value = currentEmail;

  document.getElementById("rc-reset-back")
    .addEventListener("click", () => renderAuth("signin"));

  document.getElementById("rc-reset-send")
    .addEventListener("click", sendPasswordResetCode);

  document.getElementById("rc-password-reset-form")
    .addEventListener("submit", handlePasswordReset);
}
async function sendPasswordResetCode() {
  if (!auth) {
    showMessage("Authentication is not configured. Please try again later.");
    return;
  }

  const email = document.getElementById("rc-reset-email").value.trim();

  if (!email) {
    showMessage("Please enter your email address.");
    return;
  }

  try {
    const result = await auth.forgetPassword.emailOtp({ email });

    if (result?.error) {
      throw new Error(result.error.message || "Could not send reset code.");
    }

    currentEmail = email;
    showMessage("If an account exists for this email, a password reset code will be sent.");
  } catch (error) {
    console.error("Password reset code error:", error);
    showMessage(error.message || "Could not send reset code. Please try again.");
  }
}

async function handlePasswordReset(event) {
  event.preventDefault();

  if (!auth) {
    showMessage("Authentication is not configured. Please try again later.");
    return;
  }

  const email = document.getElementById("rc-reset-email").value.trim();
  const otp = document.getElementById("rc-reset-otp").value.trim();
  const password = document.getElementById("rc-reset-password").value;
  const confirmPassword = document.getElementById("rc-reset-confirm").value;

  if (!email || !otp || !password || !confirmPassword) {
    showMessage("Please complete all fields.");
    return;
  }

  if (password.length < 8) {
    showMessage("Your new password must contain at least 8 characters.");
    return;
  }

  if (password !== confirmPassword) {
    showMessage("The passwords do not match.");
    return;
  }

  try {
    const result = await auth.emailOtp.resetPassword({
      email,
      otp,
      password
    });

    if (result?.error) {
      throw new Error(result.error.message || "Password reset failed.");
    }

    showMessage("Your password has been changed successfully. Please sign in using your new password.");
  } catch (error) {
    console.error("Password reset error:", error);
    showMessage(error.message || "Password reset failed. Please check your code and try again.");
  }
}
async function handleSubmit(event) {
  event.preventDefault();

  if (!auth) {
    showMessage("Authentication is not configured. Please try again later.");
    return;
  }

  const button = document.getElementById("rc-auth-submit");

  currentEmail = document.getElementById("rc-auth-email")
    .value.trim().toLowerCase();

  pendingPassword = document.getElementById("rc-auth-password").value;

  button.disabled = true;
  button.textContent = "PLEASE WAIT...";

  try {
    let result;

    if (currentMode === "signup") {
      const name = document.getElementById("rc-auth-name").value.trim();
      currentFullName = name;
      requestedAccountRole = document.getElementById("rc-auth-role").value === "landlord"
        ? "landlord"
        : "tenant";
      requestedLandlordType = requestedAccountRole === "landlord"
        ? (document.getElementById("rc-landlord-type").value || "individual")
        : "individual";

      try {
        sessionStorage.setItem(LANDLORD_SIGNUP_INTENT_KEY, JSON.stringify({
          email: currentEmail,
          fullName: currentFullName,
          role: requestedAccountRole,
          accountType: requestedLandlordType
        }));
      } catch (storageError) {
        console.warn("Could not save signup details for verification:", storageError.message);
      }

      result = await auth.signUp.email({
        name,
        email: currentEmail,
        password: pendingPassword
      });

      if (result?.error) {
        throw new Error(result.error.message || "Account creation failed.");
      }

      renderVerification(
        "Your account has been created. Enter the six-digit email verification code. If it hasn't arrived, use Resend Verification Code."
      );

    } else {
      result = await auth.signIn.email({
        email: currentEmail,
        password: pendingPassword
      });

      if (result?.error) {
        throw new Error(result.error.message || "Sign-in failed.");
      }

      const sessionResult = await auth.getSession();
      const session = sessionResult?.data ?? sessionResult;
      if (session?.user) {
        pendingPassword = "";

        await updateAuthNavigation();

        try {
          const token = await getAuthToken();
          const accountResponse = await fetch("/api/account/ensure", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({
              full_name: session.user.name || session.user.full_name || session.user.displayName || currentFullName || "",
              email: session.user.email || currentEmail
            })
          });
          const accountData = await accountResponse.json();
          if (!accountResponse.ok || !accountData.success) {
            throw new Error(accountData.message || "Your account could not be prepared.");
          }

          await updateAuthNavigation();
          const role = accountData.account?.role;
          if (window.location.search.includes("landlord-login=1")) {
            const statusToken = await getAuthToken();
            const statusResponse = await fetch("/api/landlord/login-status", {
              headers: { Authorization: `Bearer ${statusToken}` }
            });
            const landlordStatus = await statusResponse.json();
            if (!statusResponse.ok || !landlordStatus.success) {
              throw new Error(landlordStatus.message || "We could not verify this Property Partner account.");
            }
            if (!landlordStatus.isLandlord) {
              showMessage("This email is currently set up as a tenant account. You can submit a Property Partner application for Admin review.");
              let applyButton = document.getElementById("rc-submit-landlord-application");
              if (!applyButton) {
                applyButton = document.createElement("button");
                applyButton.id = "rc-submit-landlord-application";
                applyButton.type = "button";
                applyButton.textContent = "SUBMIT PROPERTY PARTNER APPLICATION";
                applyButton.style.cssText = "width:100%;margin-top:12px;background:#d6ad55;color:#101010;";
                document.getElementById("rc-auth-box")?.appendChild(applyButton);
                applyButton.addEventListener("click", async () => {
                  const feedbackId = "rc-landlord-application-feedback";
                  let feedback = document.getElementById(feedbackId);
                  if (!feedback) {
                    feedback = document.createElement("div");
                    feedback.id = feedbackId;
                    feedback.setAttribute("role", "alert");
                    feedback.style.cssText = "display:block!important;visibility:visible!important;color:#fff;background:#263449;border:1px solid #d6ad55;border-radius:6px;padding:12px;margin-top:12px;font-size:14px;line-height:1.5;text-align:center;overflow-wrap:anywhere;";
                    applyButton.insertAdjacentElement("afterend", feedback);
                  }
                  feedback.textContent = "Submitting your Property Partner application. Please wait...";
                  applyButton.disabled = true;
                  applyButton.textContent = "SUBMITTING...";
                  try {
                    const applicationToken = await getAuthToken();
                    const applicationResponse = await fetch("/api/landlord/apply", {
                      method: "POST",
                      headers: {
                        "Content-Type": "application/json",
                        Authorization: `Bearer ${applicationToken}`
                      },
                      body: JSON.stringify({ account_type: "individual" })
                    });
                    const responseText = await applicationResponse.text();
                    let applicationData = {};
                    try { applicationData = responseText ? JSON.parse(responseText) : {}; }
                    catch { throw new Error(`The server returned an unreadable response (HTTP ${applicationResponse.status}). Please try again.`); }
                    if (!applicationResponse.ok || !applicationData.success) {
                      throw new Error(applicationData.message || `Your application could not be submitted (HTTP ${applicationResponse.status}).`);
                    }
                    feedback.style.background = "#16432d";
                    feedback.textContent = "Your Property Partner application has been submitted. Admin must approve it before you can use the Property Partner dashboard.";
                    applyButton.remove();
                    button.disabled = false;
                    button.textContent = "SIGN IN";
                  } catch (applicationError) {
                    console.error("Property Partner application submission failed:", applicationError);
                    feedback.style.background = "#652b2b";
                    feedback.textContent = applicationError?.message || "The application could not be submitted. Please try again.";
                    applyButton.disabled = false;
                    applyButton.textContent = "SUBMIT PROPERTY PARTNER APPLICATION";
                  }
                });
              }
              button.disabled = false;
              button.textContent = "SIGN IN";
              return;
            }
            if (!landlordStatus.approved) {
              showMessage("Your Property Partner account is signed in, but Admin approval is still pending. You will be able to open the Property Partner dashboard once approved.");
              button.disabled = false;
              button.textContent = "SIGN IN";
              return;
            }
            showMessage("Welcome back! Opening your Property Partner dashboard...");
            setTimeout(() => { window.location.href = "/landlord/dashboard"; }, 900);
          } else {
            showMessage(role === "landlord"
              ? "Welcome back! Your Property Partner dashboard is ready."
              : "Welcome! Your account is ready. You can now contact property owners.");
            setTimeout(() => { closeAuth(); window.dispatchEvent(new Event("rentalconnect:authenticated")); }, 1600);
          }
        } catch (accountError) {
          console.error("Account setup error:", accountError);
          showMessage(accountError.message || "Your account could not be prepared.");
          button.disabled = false;
          button.textContent = "SIGN IN";
        }

      } else {
        showMessage("Sign-in could not be confirmed. Please try again.");
        button.disabled = false;
        button.textContent = "SIGN IN";
      }
    }

  } catch (error) {
    console.error("Rental Connect authentication error:", error);

    const message = error.message || "Something went wrong.";

    if (
      currentMode === "signin" &&
      /verification|required|not verified|verify your email/i.test(message)
    ) {
      renderVerification(
        "Your email needs verification before you can sign in. Request a fresh code below."
      );

      await resendVerificationCode();
      return;
    }

    showMessage(message);

    button.disabled = false;
    button.textContent =
      currentMode === "signin" ? "SIGN IN" : "CREATE ACCOUNT";
  }
}



async function updateAuthNavigation() {
  if (!auth) return;

  const navButton = document.getElementById("sessionSignOut");
  const messagesNav = document.getElementById("messagesNav");
  const dashboardNav = document.getElementById("dashboardNav");
  const listPropertyBtn = document.getElementById("listPropertyBtn");
  const landlordJoinBtn = document.getElementById("landlordJoinBtn");

  try {
    const sessionResult = await auth.getSession();
    const session = sessionResult?.data ?? sessionResult;
    const isSignedIn = Boolean(session?.user);
    let accountRole = "";

    if (isSignedIn) {
      try {
        const token = await getAuthToken();
        const accountResponse = await fetch("/api/account/me", {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`
          }
        });
        if (accountResponse.ok) {
          const accountData = await accountResponse.json();
          accountRole = accountData.account?.role || "";
        }
      } catch (accountError) {
        console.warn("Could not load account role for navigation:", accountError.message);
      }
    }

    if (isSignedIn) {
      if (navButton) {
        navButton.hidden = false;
        navButton.textContent = "Sign Out";
        navButton.href = "#signout";
      }
      if (messagesNav) messagesNav.hidden = false;
      if (dashboardNav) {
        dashboardNav.hidden = false;
        dashboardNav.textContent = accountRole === "admin" ? "Admin dashboard" : accountRole === "landlord" ? "Property Partner dashboard" : "Tenant dashboard";
        dashboardNav.href = accountRole === "admin" ? "/admin" : accountRole === "landlord" ? "/landlord/dashboard" : "/tenant/dashboard";
      }

      if (listPropertyBtn) {
        listPropertyBtn.textContent = accountRole === "admin" ? "Open Admin Dashboard" : accountRole === "landlord" ? "Go to Property Partner Dashboard" : "My Tenant Dashboard";
        listPropertyBtn.href = accountRole === "admin" ? "/admin" : accountRole === "landlord" ? "/landlord/dashboard" : "/tenant/dashboard";
      }

      if (landlordJoinBtn) {
        landlordJoinBtn.textContent = accountRole === "admin" ? "Open Admin Dashboard" : accountRole === "landlord" ? "Go to Property Partner Dashboard" : "Apply to become a Property Partner";
        landlordJoinBtn.href = accountRole === "admin" ? "/admin" : accountRole === "landlord" ? "/landlord/dashboard" : "/landlord";
      }
    } else {
      if (navButton) {
        navButton.hidden = true;
        navButton.textContent = "Sign Out";
        navButton.href = "#account";
      }
      if (messagesNav) messagesNav.hidden = true;
      if (dashboardNav) dashboardNav.hidden = true;

      if (listPropertyBtn) {
        listPropertyBtn.textContent = "List Your Property";
        listPropertyBtn.href = "/landlord";
      }

      if (landlordJoinBtn) {
        landlordJoinBtn.textContent = "Join as a Property Partner";
        landlordJoinBtn.href = "/landlord";
      }
    }
  } catch (error) {
    console.error("Could not check login session:", error);
  }
}

document.addEventListener("click", async (event) => {
  const link = event.target.closest("a");
  if (!link) return;

  const text = link.textContent.trim().toLowerCase();
  const href = link.getAttribute("href");

  if (href === "#signout" || text === "sign out") {
    event.preventDefault();

    try {
      await auth.signOut();
      await updateAuthNavigation();
      alert("You have signed out successfully.");
    } catch (error) {
      console.error("Sign out error:", error);
      alert("Could not sign out. Please try again.");
    }

    return;
  }

  if (
    href === "#account" ||
    href === "#landlords" ||
    text.includes("sign in") ||
    text.includes("join as a Property Partner")
  ) {
    event.preventDefault();

    const mode = text.includes("sign in") ? "signin" : "signup";
    renderAuth(mode);
  }
});

updateAuthNavigation();
const authQuery = new URLSearchParams(window.location.search);
if (authQuery.get("landlord-login") === "1") {
  requestedAccountRole = "landlord";
  renderAuth("signin");
} else if (authQuery.get("role") === "landlord") {
  requestedAccountRole = "landlord";
  renderAuth("signup");
  const roleSelect = document.getElementById("rc-auth-role");
  const landlordTypeWrap = document.getElementById("rc-landlord-type-wrap");
  if (roleSelect) roleSelect.value = "landlord";
  if (landlordTypeWrap) landlordTypeWrap.hidden = false;
}
console.log("Rental Connect SA authentication interface loaded.");


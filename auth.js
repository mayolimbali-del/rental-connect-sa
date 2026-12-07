
import { createAuthClient } from "@neon/auth";

const AUTH_URL = import.meta.env.VITE_NEON_AUTH_URL;

if (!AUTH_URL) {
  console.error("Neon Auth URL is missing. Check Render environment variables.");
}

const auth = AUTH_URL ? createAuthClient(AUTH_URL) : null;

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
#rc-auth-switch {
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
  min-height: 22px;
  font-size: 14px;
  overflow-wrap: anywhere;
}
`;

const styleElement = document.createElement("style");
styleElement.textContent = styles;
document.head.appendChild(styleElement);

let currentMode = "signin";

function showMessage(message) {
  const element = document.getElementById("rc-auth-message");
  if (element) element.textContent = message;
}

function closeAuth() {
  document.getElementById("rc-auth-overlay")?.remove();
}

function renderAuth(mode = "signin") {
  currentMode = mode;
  closeAuth();

  const overlay = document.createElement("div");
  overlay.id = "rc-auth-overlay";

  overlay.innerHTML = `
    <div id="rc-auth-box">
      <button id="rc-auth-close" type="button" aria-label="Close">×</button>

      <h2>RENTAL CONNECT SA</h2>
      <p>${mode === "signin" ? "Welcome back. Sign in to your account." : "Create your Rental Connect SA account."}</p>

      <form id="rc-auth-form">
        ${
          mode === "signup"
            ? '<input id="rc-auth-name" type="text" placeholder="Full name" autocomplete="name" required minlength="2">'
            : ""
        }

        <input id="rc-auth-email" type="email" placeholder="Email address" autocomplete="email" required>

        <input id="rc-auth-password" type="password" placeholder="Password" autocomplete="${mode === "signin" ? "current-password" : "new-password"}" required minlength="8">

        <button id="rc-auth-submit" type="submit">
          ${mode === "signin" ? "SIGN IN" : "CREATE ACCOUNT"}
        </button>
      </form>

      <div id="rc-auth-message" role="status"></div>

      <button id="rc-auth-switch" type="button">
        ${mode === "signin" ? "New here? Create an account" : "Already registered? Sign in"}
      </button>
    </div>
  `;

  document.body.appendChild(overlay);

  document.getElementById("rc-auth-close").addEventListener("click", closeAuth);

  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) closeAuth();
  });

  document.getElementById("rc-auth-switch").addEventListener("click", () => {
    renderAuth(currentMode === "signin" ? "signup" : "signin");
  });

  document.getElementById("rc-auth-form").addEventListener("submit", handleSubmit);
}

async function handleSubmit(event) {
  event.preventDefault();

  if (!auth) {
    showMessage("Authentication is not configured. Please try again later.");
    return;
  }

  const button = document.getElementById("rc-auth-submit");
  const email = document.getElementById("rc-auth-email").value.trim();
  const password = document.getElementById("rc-auth-password").value;

  button.disabled = true;
  button.textContent = "PLEASE WAIT...";

  try {
    let result;

    if (currentMode === "signup") {
      const name = document.getElementById("rc-auth-name").value.trim();

      result = await auth.signUp.email({
        name,
        email,
        password
      });
    } else {
      result = await auth.signIn.email({
        email,
        password
      });
    }

    if (result?.error) {
      throw new Error(result.error.message || "Authentication failed.");
    }

    showMessage(
      currentMode === "signup"
        ? "Account created. Checking your sign-in..."
        : "Sign-in successful. Checking your account..."
    );

    const sessionResult = await auth.getSession();
    const session = sessionResult?.data ?? sessionResult;

    if (session?.user) {
      showMessage("Welcome, " + (session.user.name || session.user.email) + "!");

      setTimeout(closeAuth, 1800);
    } else {
      showMessage("Your request was received. Please check your email if verification is required.");
      button.disabled = false;
      button.textContent = currentMode === "signin" ? "SIGN IN" : "CREATE ACCOUNT";
    }
  } catch (error) {
    console.error("Rental Connect authentication error:", error);
    showMessage(error.message || "Something went wrong. Please try again.");

    button.disabled = false;
    button.textContent = currentMode === "signin" ? "SIGN IN" : "CREATE ACCOUNT";
  }
}

document.addEventListener("click", (event) => {
  const link = event.target.closest("a");

  if (!link) return;

  const text = link.textContent.trim().toLowerCase();
  const href = link.getAttribute("href");

  if (
    href === "#account" ||
    href === "#landlords" ||
    text.includes("sign in") ||
    text.includes("join as a landlord") ||
    text.includes("list your property")
  ) {
    event.preventDefault();

    const mode = text.includes("sign in") ? "signin" : "signup";
    renderAuth(mode);
  }
});

console.log("Rental Connect SA authentication interface loaded.");

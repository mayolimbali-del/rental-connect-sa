import { createAuthClient } from "@neon/auth";

const authUrl = import.meta.env.VITE_NEON_AUTH_URL;
const auth = authUrl ? createAuthClient(authUrl) : null;
const listingGrid = document.getElementById("listingGrid");
const notice = document.getElementById("marketplaceNotice");
let pendingChat = null;

function showNotice(button, message) {
  let inlineNotice = button.parentElement.querySelector(".chat-inline-notice");
  if (!inlineNotice) {
    inlineNotice = document.createElement("p");
    inlineNotice.className = "chat-inline-notice";
    inlineNotice.setAttribute("role", "status");
    inlineNotice.setAttribute("aria-live", "polite");
    inlineNotice.style.cssText = "grid-column:1/-1;margin:8px 0 0;padding:10px 12px;border-radius:8px;background:#fff7e5;color:#765b22;font-size:12px;line-height:1.5";
    button.insertAdjacentElement("afterend", inlineNotice);
  }
  inlineNotice.textContent = message;
}

async function tokenForMessaging() {
  if (!auth) throw new Error("Sign-in is not available right now.");

  let result;
  try {
    result = await auth.token();
  } catch (error) {
    // An expired or missing Neon Auth session must open the sign-in flow,
    // rather than leaving the raw provider "Unauthorized" message on the listing.
    if (/unauthorized|\b401\b|session/i.test(error?.message || "")) {
      throw new Error("Please sign in to contact the Property Partner.");
    }
    throw error;
  }

  if (result?.error) {
    throw new Error("Please sign in to contact the Property Partner.");
  }

  const token = result?.data?.token || result?.data?.session?.access_token ||
    result?.data?.session?.token || result?.token ||
    result?.data?.accessToken || result?.accessToken;

  if (!token) throw new Error("Please sign in to contact the Property Partner.");
  return token;
}

listingGrid?.addEventListener("click", async event => {
  const button = event.target.closest("[data-chat-property-id]");
  if (!button) return;

  button.disabled = true;
  const originalText = button.textContent;
  button.textContent = "Opening chat…";

  try {
    const token = await tokenForMessaging();
    const propertyId = button.dataset.chatPropertyId;
    const response = await fetch("/api/properties/" + encodeURIComponent(propertyId) + "/conversations", {
      method: "POST",
      headers: {
        Accept: "application/json",
        Authorization: "Bearer " + token
      }
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 || response.status === 403) {
      throw new Error(data.message || "Please sign in and complete your account setup before messaging.");
    }
    if (!response.ok || !data.success || !data.conversation?.id) {
      throw new Error(data.message || "We could not open a conversation for this property.");
    }
    window.location.href = "/messages.html?conversation=" + encodeURIComponent(data.conversation.id);
  } catch (error) {
    button.disabled = false;
    button.textContent = originalText;
    showNotice(button, error.message || "We could not open this conversation. Please try again.");
    if (/sign in|authentication|unauthorized|\b401\b/i.test(error.message)) {
      pendingChat = { button, propertyId: button.dataset.chatPropertyId };
      document.getElementById("chatAuthTrigger")?.click();
    }
  }
});


window.addEventListener("rentalconnect:authenticated", () => {
  if (!pendingChat) return;
  const nextChat = pendingChat;
  pendingChat = null;
  // Retry the selected listing after tenant sign-in completes.
  nextChat.button.click();
});

import { createAuthClient } from "@neon/auth";

const authUrl = import.meta.env.VITE_NEON_AUTH_URL;
const auth = authUrl ? createAuthClient(authUrl) : null;
const listingGrid = document.getElementById("listingGrid");

async function tokenForMessaging() {
  if (!auth) throw new Error("Sign-in is not available right now.");
  const result = await auth.token();
  if (result?.error) throw new Error("Please sign in again.");
  const token = result?.data?.session?.token || result?.data?.token ||
    result?.token || result?.data?.accessToken || result?.accessToken;
  if (!token) throw new Error("Please sign in to contact the property owner.");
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
    if (/sign in|account setup|authentication/i.test(error.message)) {
      document.getElementById("accountBtn")?.click();
      window.alert(error.message);
    } else {
      window.alert(error.message || "Please try again.");
    }
  }
});

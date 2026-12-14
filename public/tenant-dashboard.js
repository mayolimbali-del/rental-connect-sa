import { createAuthClient } from "@neon/auth";

const authUrl = import.meta.env.VITE_NEON_AUTH_URL;
const auth = authUrl ? createAuthClient(authUrl) : null;
const list = document.getElementById("conversationList");
const status = document.getElementById("status");
const firstName = document.getElementById("firstName");

async function getToken() {
  if (!auth) throw new Error("Sign-in is not configured.");
  const result = await auth.token();
  if (result?.error) throw new Error("Please sign in again.");
  const token = result?.data?.session?.token || result?.data?.token ||
    result?.token || result?.data?.accessToken || result?.accessToken;
  if (!token) throw new Error("Please sign in to view your dashboard.");
  return token;
}

async function api(path, token) {
  const response = await fetch(path, {
    headers: { Accept: "application/json", Authorization: "Bearer " + token }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) throw new Error(data.message || "Could not load your dashboard.");
  return data;
}

function safeText(value, fallback = "") {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function renderConversations(conversations) {
  list.replaceChildren();
  if (!Array.isArray(conversations) || conversations.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty";
    const icon = document.createElement("div");
    icon.className = "empty-icon";
    icon.textContent = "✉";
    const heading = document.createElement("strong");
    heading.textContent = "No conversations yet";
    const copy = document.createElement("p");
    copy.textContent = "When you contact an owner about a property, your conversation will appear here.";
    const link = document.createElement("a");
    link.className = "btn";
    link.href = "/#properties";
    link.textContent = "EXPLORE PROPERTIES";
    empty.append(icon, heading, copy, link);
    list.append(empty);
    return;
  }

  conversations.slice(0, 5).forEach((conversation) => {
    const row = document.createElement("div");
    row.className = "conversation";
    const details = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = safeText(conversation.other_user_name, "Property owner");
    const property = document.createElement("small");
    property.textContent = safeText(conversation.property_title, "Property conversation");
    const preview = document.createElement("small");
    preview.textContent = safeText(conversation.last_message, "Open the conversation to send a message.");
    details.append(name, property, preview);
    const link = document.createElement("a");
    link.className = "open-chat";
    link.href = "/messages.html?conversation=" + encodeURIComponent(conversation.id);
    link.textContent = Number(conversation.unread_count) > 0
      ? "OPEN · " + Number(conversation.unread_count) + " NEW"
      : "OPEN CHAT";
    row.append(details, link);
    list.append(row);
  });
}

let refreshHandle = null;

async function refreshConversations() {
  if (document.visibilityState !== "visible") return;
  try {
    const token = await getToken();
    const inbox = await api("/api/conversations", token);
    renderConversations(inbox.conversations || []);
  } catch (error) {
    status.textContent = error.message || "Could not refresh your conversations.";
  }
}

async function init() {
  try {
    const token = await getToken();
    const [account, inbox] = await Promise.all([
      api("/api/account/me", token),
      api("/api/conversations", token)
    ]);
    const name = safeText(account.account?.full_name, "");
    if (name) firstName.textContent = ", " + name.split(/\s+/)[0];
    renderConversations(inbox.conversations || []);
    status.textContent = "Your dashboard is up to date.";
    if (refreshHandle) clearInterval(refreshHandle);
    refreshHandle = setInterval(refreshConversations, 20000);
  } catch (error) {
    status.textContent = error.message || "Could not load your dashboard.";
    if (/sign in|authentication|token/i.test(error.message || "")) {
      const signIn = document.createElement("a");
      signIn.href = "/#account";
      signIn.className = "text-link";
      signIn.textContent = " SIGN IN";
      status.append(signIn);
    }
  }
}

init();

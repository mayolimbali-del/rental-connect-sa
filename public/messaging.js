import { createAuthClient } from "@neon/auth";

const authUrl = import.meta.env.VITE_NEON_AUTH_URL;
const auth = authUrl ? createAuthClient(authUrl) : null;
const messenger = document.getElementById("messenger");
const list = document.getElementById("conversationList");
const chatBody = document.getElementById("chatBody");
const title = document.getElementById("chatTitle");
const subtitle = document.getElementById("chatSubtitle");
const status = document.getElementById("messageStatus");
const input = document.getElementById("messageInput");
const sendButton = document.getElementById("sendButton");
const form = document.getElementById("messageForm");
const backButton = document.getElementById("backToInbox");

let token = null;
let currentUserId = null;
let activeConversation = null;
let refreshHandle = null;
let inboxRefreshHandle = null;

async function getToken() {
  if (!auth) throw new Error("Authentication is not configured.");
  const result = await auth.token();
  if (result?.error) throw new Error("Please sign in again.");
  const value = result?.data?.session?.token || result?.data?.token ||
    result?.token || result?.data?.accessToken || result?.accessToken;
  if (!value) throw new Error("Please sign in to view your messages.");
  return value;
}

async function api(url, options = {}) {
  // Ask Neon Auth for the current session token before each request so long-open inboxes can recover from token refreshes.
  token = await getToken();
  const response = await fetch(url, {
    ...options,
    headers: {
      Accept: "application/json",
      Authorization: "Bearer " + token,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) throw new Error(data.message || "Something went wrong.");
  return data;
}

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function formatTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "short" }).format(date);
}

function showError(message) {
  list.replaceChildren();
  const empty = node("div", "empty");
  empty.append(node("div", "icon", "✉"), node("h3", "", "Sign in to your messages"));
  empty.append(node("p", "", message));
  const link = node("a", "primary", "Sign in");
  link.href = "#account";
  empty.append(link);
  list.append(empty);
}

function renderConversationList(conversations) {
  list.replaceChildren();
  if (!conversations.length) {
    const empty = node("div", "empty");
    empty.append(node("div", "icon", "✉"), node("h3", "", "No conversations yet"));
    empty.append(node("p", "", "When you contact a property owner or receive an enquiry, your conversation will appear here."));
    const link = node("a", "primary", "Explore properties");
    link.href = "/";
    empty.append(link);
    list.append(empty);
    return;
  }

  conversations.forEach(conversation => {
    const button = node("button", "conversation" + (activeConversation?.id === conversation.id ? " active" : ""));
    button.type = "button";
    button.addEventListener("click", () => openConversation(conversation));
    const top = node("div", "conversation-top");
    const name = node("strong", "", conversation.other_user_name || "Property contact");
    if (Number(conversation.unread_count) > 0) {
      name.append(node("span", "unread", String(conversation.unread_count)));
    }
    top.append(name, node("time", "", formatTime(conversation.last_message_at || conversation.updated_at)));
    button.append(top);
    button.append(node("small", "", conversation.property_title || "Property conversation"));
    button.append(node("small", "", conversation.last_message || "No messages yet"));
    list.append(button);
  });
}

function renderMessages(messages) {
  chatBody.replaceChildren();
  if (!messages.length) {
    const empty = node("div", "empty");
    empty.append(node("div", "icon", "✉"), node("h3", "", "Start the conversation"));
    empty.append(node("p", "", "Introduce yourself and ask the owner any questions about this property."));
    chatBody.append(empty);
    return;
  }

  messages.forEach(message => {
    const mine = String(message.sender_id) === String(currentUserId);
    const row = node("div", "bubble-row" + (mine ? " mine" : ""));
    const bubble = node("div", "bubble");
    bubble.append(node("p", "", message.body));
    bubble.append(node("time", "", formatTime(message.created_at)));
    row.append(bubble);
    chatBody.append(row);
  });
  chatBody.scrollTop = chatBody.scrollHeight;
}

async function loadMessages(silent = false) {
  if (!activeConversation) return;
  try {
    const data = await api("/api/conversations/" + encodeURIComponent(activeConversation.id) + "/messages");
    renderMessages(data.messages || []);
    if (!silent) status.textContent = "";
  } catch (error) {
    status.textContent = error.message;
  }
}

async function openConversation(conversation) {
  activeConversation = conversation;
  title.textContent = conversation.other_user_name || "Property contact";
  subtitle.textContent = conversation.property_title || "Property conversation";
  input.disabled = false;
  sendButton.disabled = false;
  messenger.classList.add("chat-open");
  backButton.style.display = "inline-block";
  renderConversationList(window.rcConversations || []);
  await loadMessages();
  if (refreshHandle) clearInterval(refreshHandle);
  refreshHandle = setInterval(() => {
    if (document.visibilityState === "visible") loadMessages(true);
  }, 6000);
  const url = new URL(window.location.href);
  url.searchParams.set("conversation", conversation.id);
  history.replaceState({}, "", url);
}

async function refreshInbox() {
  if (document.visibilityState !== "visible" || !token) return;
  try {
    const data = await api("/api/conversations");
    window.rcConversations = data.conversations || [];
    renderConversationList(window.rcConversations);
  } catch (error) {
    status.textContent = error.message;
  }
}

async function loadInbox() {
  try {
    token = await getToken();
    const data = await api("/api/conversations");
    currentUserId = data.user_id;
    window.rcConversations = data.conversations || [];
    renderConversationList(window.rcConversations);

    const requestedId = new URLSearchParams(location.search).get("conversation");
    const selected = window.rcConversations.find(item => item.id === requestedId) ||
      (activeConversation && window.rcConversations.find(item => item.id === activeConversation.id));
    if (selected) await openConversation(selected);
    if (inboxRefreshHandle) clearInterval(inboxRefreshHandle);
    inboxRefreshHandle = setInterval(refreshInbox, 20000);
  } catch (error) {
    showError(error.message);
  }
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  const body = input.value.trim();
  if (!activeConversation || !body || sendButton.disabled) return;
  sendButton.disabled = true;
  status.textContent = "Sending…";
  try {
    await api("/api/conversations/" + encodeURIComponent(activeConversation.id) + "/messages", {
      method: "POST",
      body: JSON.stringify({ body })
    });
    input.value = "";
    await loadMessages();
    const refreshed = await api("/api/conversations");
    window.rcConversations = refreshed.conversations || [];
    renderConversationList(window.rcConversations);
  } catch (error) {
    status.textContent = error.message;
  } finally {
    sendButton.disabled = false;
    input.focus();
  }
});

input.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    form.requestSubmit();
  }
});

backButton.addEventListener("click", () => {
  messenger.classList.remove("chat-open");
  backButton.style.display = "none";
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    loadInbox();
  } else {
    if (refreshHandle) {
      clearInterval(refreshHandle);
      refreshHandle = null;
    }
  }
});

window.addEventListener("focus", () => {
  if (document.visibilityState === "visible") loadInbox();
});
loadInbox();

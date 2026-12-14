const listingGrid = document.getElementById("listingGrid");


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

listingGrid?.addEventListener("click", event => {
  const button = event.target.closest("[data-chat-property-id]");
  if (!button) return;
  const propertyId = button.dataset.chatPropertyId;
  if (!propertyId) return;
  button.dataset.chatOpening = "true";
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  button.dataset.chatOriginalLabel ||= button.textContent.trim() || "CHAT WITH PROPERTY PARTNER";
  button.textContent = "Opening private chat…";
  window.location.assign("/guest-chat.html?property=" + encodeURIComponent(propertyId));
  window.setTimeout(() => {
    if (!button.isConnected || window.location.pathname.includes("guest-chat")) return;
    button.disabled = false;
    button.removeAttribute("aria-busy");
    button.dataset.chatOpening = "false";
    button.textContent = button.dataset.chatOriginalLabel;
    showNotice(button, "The chat page did not open. Please try again.");
  }, 8000);
});


window.addEventListener("rentalconnect:authenticated", () => {
  if (!pendingChat) return;
  const nextChat = pendingChat;
  pendingChat = null;
  // Retry the selected listing after tenant sign-in completes.
  nextChat.button.click();
});


window.addEventListener("pageshow", () => {
  document.querySelectorAll("[data-chat-property-id][data-chat-opening]").forEach(button => {
    button.disabled = false;
    button.removeAttribute("aria-busy");
    button.dataset.chatOpening = "false";
    button.textContent = button.dataset.chatOriginalLabel || "CHAT WITH PROPERTY PARTNER";
  });
});

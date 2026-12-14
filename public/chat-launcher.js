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
  button.disabled = true;
  button.textContent = "Opening private chat…";
  window.location.href = "/guest-chat.html?property=" + encodeURIComponent(propertyId);
});


window.addEventListener("rentalconnect:authenticated", () => {
  if (!pendingChat) return;
  const nextChat = pendingChat;
  pendingChat = null;
  // Retry the selected listing after tenant sign-in completes.
  nextChat.button.click();
});

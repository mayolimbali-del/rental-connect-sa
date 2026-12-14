import { createAuthClient } from "@neon/auth";

const root = document.getElementById("propertyRoot");
const authUrl = import.meta.env.VITE_NEON_AUTH_URL;
const auth = authUrl ? createAuthClient(authUrl) : null;
const money = new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR", maximumFractionDigits: 0 });
let pendingChat = null;

function el(tag, className, value) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (value !== undefined) item.textContent = value;
  return item;
}

function showState(title, message) {
  root.replaceChildren();
  const panel = el("section", "state");
  panel.append(el("h1", "", title), el("p", "", message));
  const link = el("a", "back", "Browse available properties");
  link.href = "/";
  panel.append(link);
  root.append(panel);
}

function addPhoto(container, url, index) {
  const frame = el("div", "photo" + (url ? "" : " empty-photo"));
  if (url) {
    const image = document.createElement("img");
    image.src = url;
    image.alt = "Property photograph " + (index + 1);
    image.loading = index === 0 ? "eager" : "lazy";
    frame.append(image);
  } else {
    frame.textContent = "⌂";
  }
  container.append(frame);
}

function addPrice(container, label, value, suffix) {
  if (value === null || value === undefined || value === "") return;
  const row = el("div", "price-row");
  row.append(el("span", "", label), el("strong", "", money.format(Number(value)) + " " + suffix));
  container.append(row);
}

async function startChat(propertyId, button, notice) {
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  button.dataset.chatOpening = "true";
  button.dataset.chatOriginalLabel ||= "CHAT WITH PROPERTY PARTNER";
  button.textContent = "Opening private chat…";
  notice.hidden = true;
  window.location.assign("/guest-chat.html?property=" + encodeURIComponent(propertyId));
  window.setTimeout(() => {
    if (!button.isConnected || window.location.pathname.includes("guest-chat")) return;
    button.disabled = false;
    button.removeAttribute("aria-busy");
    button.dataset.chatOpening = "false";
    button.textContent = button.dataset.chatOriginalLabel;
    notice.hidden = false;
    notice.textContent = "The chat page did not open. Please try again.";
  }, 8000);
}

window.addEventListener("pageshow", () => {
  const button = document.querySelector("[data-chat-opening='true']");
  if (!button) return;
  button.disabled = false;
  button.removeAttribute("aria-busy");
  button.dataset.chatOpening = "false";
  button.textContent = button.dataset.chatOriginalLabel || "CHAT WITH PROPERTY PARTNER";
});

function render(property) {
  root.replaceChildren();
  const location = [property.suburb, property.city, property.province].filter(Boolean).join(", ");
  const photos = Array.isArray(property.photos) ? property.photos.filter(Boolean) : [];
  const gallery = el("section", "gallery");
  const galleryPhotos = photos.length ? photos : (property.photo_url ? [property.photo_url] : []);
  if (galleryPhotos.length) {
    const main = el("div", "gallery-main");
    const mainImage = document.createElement("img");
    mainImage.src = galleryPhotos[0];
    mainImage.alt = "Property photograph 1";
    mainImage.loading = "eager";
    main.append(mainImage);
    let activePhotoIndex = 0;
    let thumbnails = null;
    const photoCount = galleryPhotos.length;
    const photoCountLabel = el("span", "gallery-count", "1 / " + photoCount);
    const updateSelectedPhoto = nextIndex => {
      activePhotoIndex = (nextIndex + photoCount) % photoCount;
      mainImage.src = galleryPhotos[activePhotoIndex];
      mainImage.alt = "Property photograph " + (activePhotoIndex + 1);
      photoCountLabel.textContent = (activePhotoIndex + 1) + " / " + photoCount;
      if (thumbnails) {
        thumbnails.querySelectorAll(".gallery-thumb").forEach((button, buttonIndex) => {
          button.setAttribute("aria-pressed", buttonIndex === activePhotoIndex ? "true" : "false");
        });
      }
    };
    if (photoCount > 1) {
      const previous = el("button", "gallery-side-nav prev", "‹");
      previous.type = "button";
      previous.setAttribute("aria-label", "Previous property photo");
      const next = el("button", "gallery-side-nav next", "›");
      next.type = "button";
      next.setAttribute("aria-label", "Next property photo");
      previous.addEventListener("click", event => { event.stopPropagation(); updateSelectedPhoto(activePhotoIndex - 1); });
      next.addEventListener("click", event => { event.stopPropagation(); updateSelectedPhoto(activePhotoIndex + 1); });
      main.append(previous, next, photoCountLabel);
      let touchStartX = null;
      main.addEventListener("touchstart", event => {
        if (event.touches.length === 1) touchStartX = event.touches[0].clientX;
      }, {passive:true});
      main.addEventListener("touchend", event => {
        if (touchStartX === null || !event.changedTouches.length) return;
        const distance = event.changedTouches[0].clientX - touchStartX;
        touchStartX = null;
        if (Math.abs(distance) >= 45) updateSelectedPhoto(activePhotoIndex + (distance < 0 ? 1 : -1));
      }, {passive:true});
      main.addEventListener("keydown", event => {
        if (event.key === "ArrowRight") { event.preventDefault(); updateSelectedPhoto(activePhotoIndex + 1); }
        if (event.key === "ArrowLeft") { event.preventDefault(); updateSelectedPhoto(activePhotoIndex - 1); }
      });
    }
    const viewer = document.createElement("dialog");
    viewer.className = "photo-viewer";
    const closeViewer = document.createElement("button");
    closeViewer.type = "button";
    closeViewer.className = "photo-viewer-close";
    closeViewer.textContent = "Close photo";
    const enlargedImage = document.createElement("img");
    enlargedImage.alt = "Enlarged property photograph 1";
    viewer.append(closeViewer, enlargedImage);
    document.body.append(viewer);
    main.setAttribute("role", "button");
    main.setAttribute("tabindex", "0");
    main.setAttribute("aria-label", "Enlarge selected property photograph");
    const openViewer = () => {
      enlargedImage.src = mainImage.src;
      enlargedImage.alt = mainImage.alt;
      if (typeof viewer.showModal === "function") viewer.showModal();
    };
    main.addEventListener("click", openViewer);
    main.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openViewer();
      }
    });
    closeViewer.addEventListener("click", () => viewer.close());
    viewer.addEventListener("click", event => {
      if (event.target === viewer) viewer.close();
    });
    gallery.append(main);
    if (galleryPhotos.length > 1) {
      thumbnails = el("div", "gallery-thumbnails");
      galleryPhotos.forEach((url, index) => {
        const thumb = document.createElement("button");
        thumb.type = "button";
        thumb.className = "gallery-thumb";
        thumb.setAttribute("aria-label", "Show property photograph " + (index + 1));
        thumb.setAttribute("aria-pressed", index === 0 ? "true" : "false");
        const image = document.createElement("img");
        image.src = url;
        image.alt = "";
        image.loading = "lazy";
        thumb.append(image);
        thumb.addEventListener("click", () => updateSelectedPhoto(index));
        thumbnails.append(thumb);
      });
      gallery.append(thumbnails);
    }
  } else {
    const main = el("div", "gallery-main");
    main.textContent = "⌂";
    gallery.append(main);
  }
  const crumb = el("div", "crumb");
  const back = el("a", "", "All properties");
  back.href = "/#properties";
  crumb.append(back, document.createTextNode("  /  Property details"));
  const layout = el("div", "layout");
  const left = el("div");
  const summary = el("section", "content-card");
  summary.append(el("div", "type", property.property_type || "Accommodation"));
  summary.append(el("h1", "title", property.title || "Property listing"));
  summary.append(el("div", "location", location || "South Africa"));
  const facts = el("div", "facts");
  if (property.bedrooms) facts.append(el("span", "", "▦  " + property.bedrooms + " bedrooms"));
  if (property.bathrooms) facts.append(el("span", "", "◉  " + property.bathrooms + " bathrooms"));
  if (property.parking_spaces) facts.append(el("span", "", "⌑  " + property.parking_spaces + " parking"));
  if (property.max_guests) facts.append(el("span", "", "♧  Up to " + property.max_guests + " guests"));
  summary.append(facts, el("h2", "", "About this place"), el("p", "description", property.description || "The host has not added a description yet."));
  const amenities = el("div", "amenities");
  if (property.wifi_available === true) amenities.append(el("span", "amenity", "Wi-Fi available"));
  if (property.parking_type) amenities.append(el("span", "amenity", "Parking: " + property.parking_type));
  if (property.parking_description) amenities.append(el("span", "amenity", "Parking details: " + property.parking_description));
  if (Number(property.min_stay_days) > 1) amenities.append(el("span", "amenity", "Minimum stay: " + Number(property.min_stay_days) + " nights"));
  (Array.isArray(property.meal_options) ? property.meal_options : []).forEach(option => amenities.append(el("span", "amenity", option)));
  if (amenities.childElementCount) summary.append(amenities);
  left.append(gallery, summary);

  const hasGpsPin = property.latitude !== null && property.latitude !== undefined &&
    property.longitude !== null && property.longitude !== undefined &&
    Number.isFinite(Number(property.latitude)) && Number.isFinite(Number(property.longitude)) &&
    Math.abs(Number(property.latitude)) <= 90 && Math.abs(Number(property.longitude)) <= 180;
  const exactLocationShared = property.public_location_enabled === true && hasGpsPin;
  const mapSearch = exactLocationShared
    ? Number(property.latitude) + "," + Number(property.longitude)
    : [property.suburb, property.city, property.province, "South Africa"].filter(Boolean).join(", ");
  if (mapSearch) {
    const mapPanel = el("section", "content-card");
    mapPanel.append(el("h2", "", "Find this property"));
    mapPanel.append(el("p", "trust", exactLocationShared
      ? "Exact property location shared by the Property Partner. Open Google Maps for driving directions and voice navigation."
      : "Approximate area shown to protect the property's exact address. Google Maps will guide you to the suburb or town; contact the Property Partner for the exact meeting point."));
    const map = document.createElement("iframe");
    map.src = "https://www.google.com/maps?q=" + encodeURIComponent(mapSearch) + "&output=embed";
    map.title = "Map showing " + (property.title || "the property") + " in " + (location || "South Africa");
    map.loading = "lazy";
    map.referrerPolicy = "no-referrer-when-downgrade";
    map.style.cssText = "width:100%;height:300px;border:0;border-radius:12px";
    const directions = el("a", "chat", "GET DRIVING DIRECTIONS");
    directions.href = "https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent(mapSearch) + "&travelmode=driving";
    directions.target = "_blank";
    directions.rel = "noopener noreferrer";
    directions.setAttribute("aria-label", "Get driving directions to " + (property.title || "this property") + " using Google Maps");
    mapPanel.append(map, directions);
    left.append(mapPanel);
  }

  const card = el("aside", "booking-card");
  const firstPrice = property.monthly_rent ?? property.weekly_rate ?? property.nightly_rate;
  const firstSuffix = property.monthly_rent !== null && property.monthly_rent !== undefined ? "/ month" :
    property.weekly_rate !== null && property.weekly_rate !== undefined ? "/ week" : "/ night";
  card.append(el("div", "price", firstPrice !== null && firstPrice !== undefined ? money.format(Number(firstPrice)) : "Contact host"));
  const priceSmall = el("small", "", firstPrice !== null && firstPrice !== undefined ? firstSuffix : " for rates");
  card.lastChild.append(priceSmall);
  addPrice(card, "Monthly", property.monthly_rent, "/ month");
  addPrice(card, "Weekly", property.weekly_rate, "/ week");
  addPrice(card, "Nightly", property.nightly_rate, "/ night");
  const button = el("button", "chat", "CHAT WITH PROPERTY PARTNER");
  button.type = "button";
  const notice = el("div", "notice");
  notice.hidden = true;
  button.addEventListener("click", () => startChat(property.id, button, notice));
  card.append(button, notice, el("p", "trust", "Start a private chat without creating a Tenant account. Only you and this property’s Property Partner can see the conversation."));
  if (property.nightly_rate !== null && property.nightly_rate !== undefined) {
    const stay = el("form", "stay-request");
    stay.style.cssText = "margin-top:18px;padding-top:18px;border-top:1px solid #e5e9ef;display:grid;gap:10px";
    stay.append(el("h2", "", "Request a stay"));
    stay.append(el("p", "trust", "Choose your dates. Your request is not confirmed until the host accepts it."));
    const dateFields = el("div");
    dateFields.style.cssText = "display:grid;grid-template-columns:1fr 1fr;gap:8px";
    const checkIn = document.createElement("input"); checkIn.type = "date"; checkIn.required = true; checkIn.setAttribute("aria-label","Check-in date");
    const checkOut = document.createElement("input"); checkOut.type = "date"; checkOut.required = true; checkOut.setAttribute("aria-label","Check-out date");
    [checkIn,checkOut].forEach(input => input.style.cssText = "width:100%;min-width:0;padding:11px;border:1px solid #dce2ea;border-radius:8px;font:12px 'DM Sans'");
    const today = new Date(); const todayIso = new Date(today.getTime()-today.getTimezoneOffset()*60000).toISOString().slice(0,10);
    let unavailableDates = new Set();
    const availabilityNotice = el("p", "trust", "Checking available dates…");
    availabilityNotice.setAttribute("role","status");
    availabilityNotice.setAttribute("aria-live","polite");
    dateFields.after(availabilityNotice);
    fetch("/api/properties/" + encodeURIComponent(property.id) + "/availability", {headers:{Accept:"application/json"}})
      .then(response => response.json().then(data => ({response,data})))
      .then(({response,data}) => {
        if (!response.ok || !data.success) throw new Error(data.message || "Availability could not be loaded.");
        unavailableDates = new Set(data.unavailable_dates || []);
        if (checkIn.value && checkOut.value && rangeHasUnavailableDate(checkIn.value, checkOut.value)) {
          availabilityNotice.textContent = "Your selected dates include an unavailable day. Please choose another range.";
        } else {
          availabilityNotice.textContent = unavailableDates.size
          ? "Some dates are unavailable. Choose a different date range; unavailable dates include accepted stays and dates blocked by the host."
          : "No unavailable dates are currently marked. Your request still needs host approval.";
        }
      })
      .catch(() => { availabilityNotice.textContent = "Live availability could not be checked. The server will validate your dates when you submit."; });
    const rangeHasUnavailableDate = (start, end) => {
      if (!start || !end || end <= start) return false;
      const cursor = new Date(start + "T00:00:00Z");
      const last = new Date(end + "T00:00:00Z");
      while (cursor < last) {
        const iso = cursor.toISOString().slice(0,10);
        if (unavailableDates.has(iso)) return true;
        cursor.setUTCDate(cursor.getUTCDate()+1);
      }
      return false;
    };
    const validateAvailability = () => {
      if (rangeHasUnavailableDate(checkIn.value, checkOut.value)) {
        availabilityNotice.textContent = "Those dates include an unavailable day. Please choose another range.";
        return false;
      }
      return true;
    };
    checkIn.addEventListener("change", validateAvailability);
    checkOut.addEventListener("change", validateAvailability);
    checkIn.min = todayIso; checkOut.min = todayIso;
    checkIn.addEventListener("change",()=>{checkOut.min=checkIn.value || todayIso;if(checkOut.value && checkOut.value<=checkIn.value)checkOut.value="";});
    dateFields.append(checkIn,checkOut);
    const guests = document.createElement("input"); guests.type="number"; guests.min="1"; guests.max=String(property.max_guests || 50); guests.value="1"; guests.required=true; guests.setAttribute("aria-label","Number of guests"); guests.style.cssText="width:100%;padding:11px;border:1px solid #dce2ea;border-radius:8px;font:12px 'DM Sans'";
    const message = document.createElement("textarea"); message.maxLength=2000; message.rows=3; message.placeholder="Message to the host (optional)"; message.style.cssText="width:100%;padding:11px;border:1px solid #dce2ea;border-radius:8px;font:12px 'DM Sans';resize:vertical";
    const submit = el("button","chat","REQUEST THESE DATES"); submit.type="submit";
    const status = el("p","trust"); status.setAttribute("role","status"); status.setAttribute("aria-live","polite");
    stay.append(dateFields,guests,message,submit,status);
    stay.addEventListener("submit",async event=>{
      event.preventDefault();
      if(!checkIn.value || !checkOut.value || checkOut.value<=checkIn.value){status.textContent="Please choose a check-out date after check-in.";return;}
      const requestedNights = Math.round((Date.parse(checkOut.value + "T00:00:00Z") - Date.parse(checkIn.value + "T00:00:00Z")) / 86400000);
      const minimumNights = Math.max(1, Number(property.min_stay_days) || 1);
      if (requestedNights < minimumNights) { status.textContent = "This property requires a minimum stay of " + minimumNights + " nights."; return; }
      if (!validateAvailability()) { status.textContent = "Your selected dates include an unavailable day. Please choose different dates."; return; }
      submit.disabled=true;submit.textContent="SENDING REQUEST…";status.textContent="";
      try{
        const token=await getToken();
        const response=await fetch("/api/properties/"+encodeURIComponent(property.id)+"/stay-requests",{method:"POST",headers:{Accept:"application/json","Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({check_in:checkIn.value,check_out:checkOut.value,guests:Number(guests.value),message:message.value})});
        const data=await response.json().catch(()=>({}));
        if(!response.ok||!data.success)throw new Error(data.message||"Could not send your stay request.");
        status.textContent="Request sent. The host must accept it before your stay is confirmed.";
        stay.reset();guests.value="1";
      }catch(error){status.textContent=error.message;if(/sign in|authentication/i.test(error.message))document.querySelector(".nav a:last-child")?.click();}
      finally{submit.disabled=false;submit.textContent="REQUEST THESE DATES";}
    });
    card.append(stay);
  }
  layout.append(left, card);
  root.append(crumb, layout);
}

async function load() {
  const id = new URLSearchParams(window.location.search).get("id");
  if (!id) return showState("Property not found", "This property link is missing its listing ID.");
  try {
    const response = await fetch("/api/properties/" + encodeURIComponent(id), { headers: { Accept: "application/json" } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.success || !data.property) {
      throw new Error(data.message || "This listing may have been removed or is no longer published.");
    }
    document.title = data.property.title + " | RENTAL CONNECT SA";
    render(data.property);
  } catch (error) {
    showState("We could not load this property", error.message);
  }
}

load();


window.addEventListener("rentalconnect:authenticated", () => {
  if (!pendingChat) return;
  const nextChat = pendingChat;
  pendingChat = null;
  startChat(nextChat.propertyId, nextChat.button, nextChat.notice);
});

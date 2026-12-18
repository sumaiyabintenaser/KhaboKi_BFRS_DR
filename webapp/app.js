/* KhaboKi frontend: Google-Maps-style map, review mood detector, About drawer. Animations: anime.js v3. */
const BRAND = "KhaboKi";
const TAGLINE = "Shall I eat here? Read the mood of Bangla, English & Banglish food reviews";

// Edit the team here (name, student ID, role). Initials and colours are generated automatically.
const TEAM = [
  { name: "Sumaiya Binte Naser", id: "2022-2-60-155", role: "Team member" },
  { name: "Samiha Sultana", id: "2022-3-60-059", role: "Team member" },
  { name: "Saima Sultana", id: "2023-1-60-094", role: "Team member" },
  { name: "Akib Hossain Daiyan", id: "2023-1-60-086", role: "Team member" },
];
const SUPERVISOR = { name: "Dr. Farhana Huq", title: "Assistant Professor", dept: "Department of Computer Science & Engineering" };

const EXAMPLES = [
  { lang: "Banglish", text: "khabar ta khub valo chilo, delivery o fast" },
  { lang: "English", text: "food was cold and late, very disappointed" },
  { lang: "Mixed", text: "packaging valo chilo kintu khabar thanda" },
  { lang: "Banglish", text: "ekdom baje khabar, taka noshto" },
  { lang: "English", text: "the burger was amazing, will order again" },
  { lang: "Mixed", text: "delivery boy was rude but food was good" },
  { lang: "English", text: "average taste nothing special" },
  { lang: "Banglish", text: "kacchi ta osadharon, porimane o onek" },
  { lang: "English", text: "order came late and the chicken was raw" },
  { lang: "Mixed", text: "price beshi but taste worth it" },
  { lang: "Banglish", text: "biriyani motamoti, ar ektu jhal hole valo hoto" },
  { lang: "English", text: "best kacchi in dhanmondi!!!" },
];

const CLASS_ORDER = ["Very Bad", "Bad", "Neutral", "Good", "Very Good"];
const COLORS = { "Very Bad": "#d93025", "Bad": "#f29900", "Neutral": "#9aa0a6", "Good": "#34a853", "Very Good": "#188038" };
const FACES = { "Very Bad": "😣", "Bad": "🙁", "Neutral": "😐", "Good": "🙂", "Very Good": "😍" };
const SCORE = { "Very Bad": 1, "Bad": 2, "Neutral": 3, "Good": 4, "Very Good": 5 };

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ease = "cubicBezier(.2,.8,.2,1)";

/* ---------------------------------------------------------------- branding + splash */
function applyBrand() {
  document.title = `${BRAND} · Review Mood`;
  const palette = ["#4285f4", "#ea4335", "#fbbc04", "#4285f4", "#34a853", "#ea4335", "#4285f4"];
  $(".splash-title").innerHTML = [...BRAND].map((ch, i) => `<span style="color:${palette[i % palette.length]}">${esc(ch)}</span>`).join("");
  $(".splash-sub").textContent = TAGLINE;
  $$("[data-brand]").forEach(el => (el.textContent = el.dataset.brandPrefix ? `${el.dataset.brandPrefix} ${BRAND}` : BRAND));
}

function playSplash() {
  const path = $(".pin-path");
  const length = path.getTotalLength();
  path.style.strokeDasharray = length;
  path.style.strokeDashoffset = length;
  return anime.timeline({ easing: ease })
    .add({ targets: path, strokeDashoffset: [length, 0], duration: 900 })
    .add({ targets: ".pin-dot", scale: [0, 1.25, 1], duration: 500 }, "-=250")
    .add({ targets: ".splash-title span", opacity: [0, 1], translateY: [24, 0], delay: anime.stagger(60), duration: 500 }, "-=200")
    .add({ targets: ".splash-sub", opacity: [0, 1], translateY: [10, 0], duration: 400 }, "-=250")
    .add({ targets: "#splash", opacity: [1, 0], duration: 450, delay: 650, complete: () => $("#splash").remove() })
    .finished;
}

/* ---------------------------------------------------------------- map */
let map, userMarker;
let locationRequestId = 0;
function initMap() {
  map = L.map("map", { zoomControl: false, attributionControl: true }).setView([23.7808, 90.4079], 13);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);
  map.on("click", e => dropPin(e.latlng, "Selected point"));
  $("#zoom-in").onclick = () => map.zoomIn();
  $("#zoom-out").onclick = () => map.zoomOut();
  $("#locate").onclick = locateMe;
}

function dropPin(latlng, label) {
  locationRequestId++;
  if (userMarker) map.removeLayer(userMarker);
  const icon = L.divIcon({ className: "", html: '<div class="user-pulse"></div><div class="user-dot"></div>', iconSize: [18, 18], iconAnchor: [9, 9] });
  userMarker = L.marker(latlng, { icon }).addTo(map);
  const el = userMarker.getElement();
  anime({ targets: el.querySelector(".user-dot"), translateY: [-40, 0], scale: [.6, 1], duration: 700, easing: "easeOutBounce" });
  anime({ targets: el.querySelector(".user-pulse"), scale: [.4, 1.6], opacity: [.9, 0], duration: 1600, easing: "easeOutSine", loop: true });
  showPlaceLabel(`${label} · ${latlng.lat.toFixed(4)}, ${latlng.lng.toFixed(4)}`);
  loadRestaurants(latlng);
}

function showPlaceLabel(text) {
  const el = $("#place-label");
  el.textContent = text;
  el.classList.remove("hidden");
  anime({ targets: el, opacity: [0, 1], translateY: [16, 0], duration: 400, easing: ease });
}

function locateMe() {
  const requestId = ++locationRequestId;
  const initial = !selectedPoint;
  const unavailable = () => {
    if (requestId !== locationRequestId) return;
    if (initial) {
      dropPin(L.latLng(23.7808, 90.4079), "Dhaka (fallback)");
      toast("Location unavailable. Showing Dhaka; click the map to choose your location.");
    } else toast("Could not get your location. Click the map to drop a pin instead.");
  };
  if (initial) $("#restaurant-status").textContent = "Finding your location… Allow location access when prompted.";
  if (!navigator.geolocation) return unavailable();
  anime({ targets: "#locate", rotate: "1turn", duration: 800, easing: ease });
  navigator.geolocation.getCurrentPosition(
    pos => {
      if (requestId !== locationRequestId) return;
      const ll = L.latLng(pos.coords.latitude, pos.coords.longitude);
      map.flyTo(ll, 16, { duration: 1.2 });
      dropPin(ll, "You are here");
    },
    unavailable,
    { enableHighAccuracy: true, timeout: 10000 },
  );
}

async function searchPlace() {
  const q = $("#place-query").value.trim();
  if (!q) return;
  try {
    const res = await fetch(`/api/geocode?q=${encodeURIComponent(q)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || "Search failed");
    const ll = L.latLng(+data.lat, +data.lng);
    map.flyTo(ll, 15, { duration: 1.2 });
    dropPin(ll, data.label.split(",").slice(0, 2).join(","));
  } catch (err) {
    toast(err.message);
  }
}

/* ---------------------------------------------------------------- live restaurants */
let restaurants = [], restaurantLayers, listingRequest, reviewRequest;
let selectedPoint;
let listingMessage = "";
const restaurantKey = r => `${r.provider}:${r.id}`;

async function apiGet(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("Open this app through the Python server at http://localhost:4173.");
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || "The request failed. Please try again.");
  return data;
}

async function loadRestaurants(point = selectedPoint) {
  selectedPoint = point;
  listingRequest?.abort();
  const request = listingRequest = new AbortController();
  closeRestaurant();
  restaurants = [];
  restaurantLayers.clearLayers();
  $("#restaurant-list").replaceChildren();
  $("#restaurant-status").textContent = "Finding nearby restaurants…";
  $("#restaurants").setAttribute("aria-busy", "true");
  try {
    const data = await apiGet(`/api/restaurants/nearby?${new URLSearchParams({ lat: point.lat, lng: point.lng })}`, request.signal);
    if (request !== listingRequest) return;
    restaurants = Array.isArray(data.restaurants) ? data.restaurants : [];
    const notices = Object.entries(data.providers || {}).flatMap(([name, status]) =>
      status.status === "error" ? [`${name} unavailable: ${status.message}`] :
        status.status === "empty" ? [`${name} returned no restaurants.`] : []);
    listingMessage = data.source === "providers_disabled" ? data.message : notices.join(" ");
    renderRestaurants();
  } catch (err) {
    if (request !== listingRequest || err.name === "AbortError") return;
    $("#restaurant-status").textContent = `${err.message} Use Refresh to retry.`;
  } finally {
    if (request === listingRequest) $("#restaurants").setAttribute("aria-busy", "false");
  }
}

function restaurantMeta(r) {
  return [r.provider, r.rating != null ? `★ ${Number(r.rating).toFixed(1)}` : "No rating",
    restaurantNumber(r.ratingCount) != null ? `${Number(r.ratingCount).toLocaleString()} ratings/reviews` : "Review count unavailable",
    r.distance != null ? `${Number(r.distance).toFixed(1)} km` : "",
    r.deliveryMin != null ? `${Math.round(r.deliveryMin)} min` : "", r.availability].filter(Boolean).join(" · ");
}

// Listing metadata only: filtering and sorting must never request review inference.
function restaurantNumber(value) {
  return value == null || String(value).trim() === "" || !Number.isFinite(Number(value)) ? null : Number(value);
}

function filteredRestaurants() {
  const query = $("#restaurant-query").value.trim().toLocaleLowerCase();
  const provider = $("#restaurant-provider").value;
  const constraints = [
    ["rating", "#restaurant-min-rating", true],
    ["ratingCount", "#restaurant-min-reviews", true],
    ["distance", "#restaurant-max-distance", false],
    ["deliveryMin", "#restaurant-max-delivery", false],
  ];
  const filtered = restaurants.filter(r => (!provider || r.provider === provider) &&
    `${r.name} ${(r.cuisines || []).join(" ")}`.toLocaleLowerCase().includes(query) &&
    constraints.every(([field, selector, minimum]) => {
      const limit = restaurantNumber($(selector).value);
      const value = restaurantNumber(r[field]);
      return limit == null || (value != null && (minimum ? value >= limit : value <= limit));
    }));
  const sort = $("#restaurant-sort").value;
  const numericSort = { reviews: ["ratingCount", -1], rating: ["rating", -1], distance: ["distance", 1], delivery: ["deliveryMin", 1] }[sort];
  if (sort === "name") filtered.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
  else if (numericSort) {
    const [field, direction] = numericSort;
    filtered.sort((a, b) => {
      const left = restaurantNumber(a[field]), right = restaurantNumber(b[field]);
      if (left == null) return right == null ? 0 : 1;
      if (right == null) return -1;
      return (left - right) * direction;
    });
  }
  return filtered;
}

function renderRestaurants() {
  const filtered = filteredRestaurants();
  $("#restaurant-status").textContent = `${filtered.length} restaurant${filtered.length === 1 ? "" : "s"}${restaurants.length ? ` of ${restaurants.length}` : " near this pin"}. ${listingMessage}${!filtered.length ? " Try another pin or change your filters." : ""}`;
  $("#restaurant-list").innerHTML = filtered.map(r => `<button class="restaurant-card" data-restaurant="${esc(restaurantKey(r))}">
    <strong>${esc(r.name || "Restaurant")}</strong><span>${esc((r.cuisines || []).filter(Boolean).join(" · "))}</span>
    <span>${esc(restaurantMeta(r))}</span></button>`).join("");
  restaurantLayers.clearLayers();
  filtered.forEach(r => {
    if (r.latitude == null || r.longitude == null || !Number.isFinite(+r.latitude) || !Number.isFinite(+r.longitude)) return;
    L.circleMarker([+r.latitude, +r.longitude], { bubblingMouseEvents: false, radius: 7, color: "#fff", weight: 2, fillColor: r.provider === "Foodi" ? "#ea4335" : "#d70f64", fillOpacity: .95 })
      .bindTooltip(esc(r.name || "Restaurant")).on("click", () => openRestaurant(r)).addTo(restaurantLayers);
  });
}

let activeRestaurantReviews = [];

function resetReviewFilters() {
  ["#review-query", "#review-mood", "#review-stars", "#review-sort"].forEach(id => {
    $(id).value = id === "#review-sort" ? "default" : "";
  });
}

function reviewDate(review) {
  const timestamp = review.createdAt ? Date.parse(review.createdAt) : NaN;
  return Number.isFinite(timestamp) ? timestamp : null;
}

function filteredReviews() {
  const query = $("#review-query").value.trim().toLocaleLowerCase();
  const mood = $("#review-mood").value;
  const stars = $("#review-stars").value;
  const rows = activeRestaurantReviews.filter(r => (!mood || r.label === mood) &&
    (!stars || restaurantNumber(r.stars) === Number(stars)) &&
    String(r.text || "").toLocaleLowerCase().includes(query));
  const sort = $("#review-sort").value;
  const value = r => sort === "newest" || sort === "oldest" ? reviewDate(r) :
    sort === "confidence" ? restaurantNumber(r.confidence) : restaurantNumber(SCORE[r.label]);
  if (sort !== "default") rows.sort((a, b) => {
    const left = value(a), right = value(b);
    if (left == null) return right == null ? 0 : 1;
    if (right == null) return -1;
    return (left - right) * (["oldest", "negative"].includes(sort) ? 1 : -1);
  });
  return rows;
}

function renderRestaurantReviews() {
  const rows = filteredReviews();
  const box = $("#restaurant-reviews");
  box.innerHTML = `<p class="muted">Showing ${rows.length} of ${activeRestaurantReviews.length} analyzed reviews. Mood reflects these comments, not the provider star rating.</p>` +
    (rows.length ? rows.map(review => {
      const stars = restaurantNumber(review.stars);
      const meta = stars != null && stars >= 1 && stars <= 5
        ? `<p class="review-meta" aria-label="${stars} out of 5 stars">${"⭐".repeat(Math.round(stars))}</p>` : "";
      return `<div class="restaurant-review" data-review-index="${activeRestaurantReviews.indexOf(review)}" tabindex="-1">${meta}${resultCard(review.text, review)}</div>`;
    }).join("") : `<p>${activeRestaurantReviews.length ? "No reviews match these filters. Try another mood or reset the filters." : "No written reviews available to analyze."}</p>`);
  animateCards(box);
}

function closeRestaurant() {
  reviewRequest?.abort();
  $("#restaurant-detail").classList.add("hidden");
}

async function openRestaurant(r) {
  closeDetector();
  reviewRequest?.abort();
  const request = reviewRequest = new AbortController();
  activeRestaurantReviews = [];
  $("#restaurant-insights").classList.add("hidden");
  $("#restaurant-insights").replaceChildren();
  resetReviewFilters();
  $("#review-filters").classList.add("hidden");
  $("#restaurant-name").textContent = r.name || "Restaurant";
  $("#restaurant-info").innerHTML = `<p>${esc(restaurantMeta(r))}</p><p>${esc((r.cuisines || []).filter(Boolean).join(" · "))}</p>`;
  if (r.url && /^https:\/\/(foodibd\.com|www\.foodpanda\.com\.bd)\//.test(r.url)) {
    $("#restaurant-info").insertAdjacentHTML("beforeend", `<a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">Open on ${esc(r.provider)}</a>`);
  }
  $("#restaurant-detail").classList.remove("hidden");
  const box = $("#restaurant-reviews");
  if (!["Foodi", "foodpanda"].includes(r.provider)) {
    box.textContent = "Review mood is unavailable for this provider. Provider stars are shown separately.";
    return;
  }
  box.textContent = "Loading and analyzing up to 10 recent written reviews…";
  try {
    const data = await apiGet(`/api/restaurant-reviews?${new URLSearchParams({ provider: r.provider, id: r.id, limit: 10 })}`, request.signal);
    if (request !== reviewRequest || request.signal.aborted) return;
    activeRestaurantReviews = data.reviews || [];
    renderRestaurantInsights();
    if (activeRestaurantReviews.length) $("#review-filters").classList.remove("hidden");
    renderRestaurantReviews();
  } catch (err) {
    if (request === reviewRequest && err.name !== "AbortError") box.textContent = `Review mood unavailable: ${err.message}`;
  }
}

function initRestaurants() {
  initRestaurantInsights();
  $("#review-query").addEventListener("input", renderRestaurantReviews);
  ["#review-mood", "#review-stars", "#review-sort"].forEach(id => $(id).addEventListener("change", renderRestaurantReviews));
  $("#reset-review-filters").onclick = () => { resetReviewFilters(); renderRestaurantReviews(); };
  restaurantLayers = L.layerGroup().addTo(map);
  $("#restaurant-query").addEventListener("input", renderRestaurants);
  $("#restaurant-provider").addEventListener("change", renderRestaurants);
  const filterIds = ["#restaurant-sort", "#restaurant-min-rating", "#restaurant-min-reviews", "#restaurant-max-distance", "#restaurant-max-delivery"];
  filterIds.forEach(id => $(id).addEventListener("change", renderRestaurants));
  $("#reset-restaurant-filters").onclick = () => {
    ["#restaurant-query", "#restaurant-provider", ...filterIds].forEach(id => { $(id).value = id === "#restaurant-sort" ? "default" : ""; });
    renderRestaurants();
  };
  $("#refresh-restaurants").onclick = () => selectedPoint ? loadRestaurants() : locateMe();
  $("#close-restaurant").onclick = closeRestaurant;
  $("#restaurant-list").addEventListener("click", event => {
    const card = event.target.closest("[data-restaurant]");
    const restaurant = restaurants.find(r => restaurantKey(r) === card?.dataset.restaurant);
    if (restaurant) openRestaurant(restaurant);
  });
  locateMe();
}

/* ---------------------------------------------------------------- panels */
// The detector only animates when its state actually changes, so calling open/close on a panel that is
// already open/closed (for example when a restaurant is selected) no longer makes it pop in and out.
let detectorOpen = false;
document.getElementById("detector").style.transform = "translateX(105%)"; // anime.js reads the start from inline style
function openDetector(tab) {
  closeRestaurant();
  if (tab) switchTab(tab);
  if (detectorOpen) return;
  detectorOpen = true;
  document.body.classList.add("panel-open");
  anime.remove("#detector");
  anime({ targets: "#detector", translateX: "0%", duration: 520, easing: ease });
  anime({ targets: "#detector .tab-pane.active > *, #detector .example", opacity: [0, 1], translateX: [24, 0], delay: anime.stagger(25, { start: 160 }), duration: 420, easing: ease });
}
function closeDetector() {
  if (!detectorOpen) return;
  detectorOpen = false;
  document.body.classList.remove("panel-open");
  anime.remove("#detector");
  anime({ targets: "#detector", translateX: "105%", duration: 380, easing: "easeInCubic" });
}

function openAbout() {
  $("#scrim").classList.add("on");
  anime({ targets: "#scrim", opacity: [0, 1], duration: 300, easing: "linear" });
  anime({ targets: "#about", translateX: ["-105%", "0%"], duration: 560, easing: ease });
  anime({ targets: "#about .about-body > section", opacity: [0, 1], translateY: [20, 0], delay: anime.stagger(70, { start: 200 }), duration: 500, easing: ease });
  anime({ targets: ".member", opacity: [0, 1], scale: [.85, 1], delay: anime.stagger(80, { start: 450 }), duration: 500, easing: "easeOutBack" });
  $$(".stat-num").forEach(el => {
    const target = parseFloat(el.dataset.count);
    const decimals = el.dataset.decimals !== undefined ? +el.dataset.decimals : 2;
    const obj = { v: 0 };
    anime({ targets: obj, v: target, duration: 1400, delay: 300, easing: "easeOutExpo",
      update: () => (el.textContent = obj.v.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) + (el.dataset.suffix || "")) });
  });
}
function closeAbout() {
  anime({ targets: "#about", translateX: ["0%", "-105%"], duration: 380, easing: "easeInCubic" });
  anime({ targets: "#scrim", opacity: [1, 0], duration: 300, easing: "linear", complete: () => $("#scrim").classList.remove("on") });
}

function switchTab(name) {
  $$(".tab").forEach((t, i) => {
    const on = t.dataset.tab === name;
    t.classList.toggle("active", on);
    if (on) anime({ targets: ".tab-ink", translateX: `${i * 100}%`, duration: 380, easing: ease });
  });
  $$(".tab-pane").forEach(p => p.classList.toggle("active", p.dataset.pane === name));
  anime({ targets: `.tab-pane[data-pane="${name}"] > *`, opacity: [0, 1], translateY: [10, 0], delay: anime.stagger(40), duration: 360, easing: ease });
}

/* ---------------------------------------------------------------- team + examples */
function renderTeam() {
  const colors = ["#4285f4", "#ea4335", "#fbbc04", "#34a853", "#a142f4", "#12b5cb"];
  const initials = name => name.replace(/^(Dr|Prof|Mr|Ms|Mrs)\.?\s+/i, "").split(/\s+/).map(w => w[0] || "").join("").slice(0, 2).toUpperCase();
  $("#team-grid").innerHTML = TEAM.map((p, i) => `<div class="member"><div class="avatar" style="background:${colors[i % colors.length]}">${esc(initials(p.name))}</div>
      <b>${esc(p.name)}</b><span>ID: ${esc(p.id)}</span><span>${esc(p.role)}</span></div>`).join("") +
    `<div class="member supervisor"><span class="sup-badge">Supervisor</span><div class="avatar">${esc(initials(SUPERVISOR.name))}</div>
      <b>${esc(SUPERVISOR.name)}</b><span>${esc(SUPERVISOR.title)}</span><span>${esc(SUPERVISOR.dept)}</span></div>`;
}

function renderExamples() {
  $("#example-list").innerHTML = EXAMPLES.map((ex, i) => `
    <div class="example" data-i="${i}" title="Use this example">
      <span class="lang">${esc(ex.lang)}</span><span class="ex-text">${esc(ex.text)}</span>
      <button class="copy-btn" data-copy="${i}" aria-label="Copy example"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg></button>
    </div>`).join("");
  $("#example-list").addEventListener("click", async e => {
    const copy = e.target.closest("[data-copy]");
    if (copy) {
      e.stopPropagation();
      const text = EXAMPLES[+copy.dataset.copy].text;
      try { await navigator.clipboard.writeText(text); } catch { fallbackCopy(text); }
      anime({ targets: copy, scale: [1, 1.35, 1], duration: 380, easing: "easeOutBack" });
      return toast("Copied to clipboard");
    }
    const row = e.target.closest(".example");
    if (!row) return;
    const text = EXAMPLES[+row.dataset.i].text;
    if ($(".tab.active").dataset.tab === "single") {
      typeInto($("#single-input"), text);
    } else {
      const box = $("#multi-input");
      box.value = (box.value.trim() ? box.value.trim() + "\n" : "") + text;
      updateCount();
      anime({ targets: box, backgroundColor: ["#e8f0fe", "#ffffff"], duration: 600, easing: "easeOutQuad" });
    }
  });
}

function fallbackCopy(text) {
  const t = document.createElement("textarea");
  t.value = text; document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove();
}

function typeInto(el, text) {
  const obj = { n: 0 };
  anime({ targets: obj, n: text.length, duration: Math.min(900, 25 * text.length), easing: "linear", round: 1,
    update: () => (el.value = text.slice(0, obj.n)) });
  el.focus();
}

/* ---------------------------------------------------------------- detection */
async function analyze(texts, explain) {
  const res = await fetch("/api/reviews/analyze", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reviews: texts.map(text => ({ text })), explain }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || "The model could not analyze these reviews.");
  return data;
}

function highlight(text, explanation) {
  if (!explanation || !explanation.words) return esc(text);
  const effects = new Map(explanation.words.filter(w => Math.abs(w.effect) >= 0.02).map(w => [w.word.toLowerCase(), w.effect]));
  return text.split(/(\s+)/).map(tok => {
    const key = tok.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").toLowerCase();
    if (!effects.has(key)) return esc(tok);
    return `<mark class="${effects.get(key) > 0 ? "mark-pos" : "mark-neg"}">${esc(tok)}</mark>`;
  }).join("");
}

function resultCard(text, r) {
  const probs = CLASS_ORDER.map(c => [c, r.probabilities[c] || 0]);
  const words = r.explanation?.words?.filter(w => Math.abs(w.effect) >= 0.02).slice(0, 6) || [];
  return `<article class="result-card">
    <div class="result-top">
      <span class="mood-pill" style="background:${COLORS[r.label]}"><span class="mood-face">${FACES[r.label]}</span>${esc(r.label)}</span>
      <span class="conf">${(r.confidence * 100).toFixed(1)}% confident</span>
    </div>
    <p class="review-text">${highlight(text, r.explanation)}</p>
    <div class="bars">${probs.map(([c, p]) => `<div class="bar-row"><span>${c}</span><div class="bar-track"><div class="bar-fill" data-w="${(p * 100).toFixed(1)}" style="background:${COLORS[c]}"></div></div><span>${(p * 100).toFixed(1)}%</span></div>`).join("")}</div>
    ${words.length ? `<div class="words">${words.map(w => `<span class="word ${w.effect > 0 ? "pos" : "neg"}" title="Removing this word changes the ${esc(r.label)} probability by ${(w.effect * 100).toFixed(1)} points">${esc(w.word)}</span>`).join("")}</div>` : ""}
  </article>`;
}

function animateCards(container) {
  anime({ targets: $$(".result-card", container), opacity: [0, 1], translateY: [18, 0], delay: anime.stagger(70), duration: 480, easing: ease });
  $$(".bar-fill", container).forEach((bar, i) =>
    anime({ targets: bar, width: [0, `${bar.dataset.w}%`], duration: 800, delay: 150 + Math.floor(i / 5) * 70 + (i % 5) * 40, easing: "easeOutCubic" }));
}

async function withBusy(button, fn) {
  button.disabled = true;
  const label = button.querySelector("span");
  const original = label.textContent;
  label.textContent = "Reading reviews…";
  const pulse = anime({ targets: button, opacity: [1, .75], direction: "alternate", loop: true, duration: 500, easing: "easeInOutSine" });
  try { await fn(); } catch (err) { toast(err.message); } finally {
    pulse.pause(); button.style.opacity = 1; button.disabled = false; label.textContent = original;
  }
}

async function runSingle() {
  const text = $("#single-input").value.trim();
  if (!text) return shake($("#single-input"), "Write a review first.");
  await withBusy($("#run-single"), async () => {
    const data = await analyze([text], $("#single-explain").checked);
    const box = $("#single-result");
    box.innerHTML = resultCard(text, data.results[0]);
    animateCards(box);
  });
}

function lines() {
  return $("#multi-input").value.split(/\n+/).map(s => s.trim()).filter(Boolean);
}
function updateCount() {
  const n = lines().length;
  $("#multi-count").textContent = `${n} review${n === 1 ? "" : "s"}`;
}

async function runMulti() {
  const texts = lines();
  if (!texts.length) return shake($("#multi-input"), "Paste at least one review, one per line.");
  if (texts.length > 100) return shake($("#multi-input"), "Please paste at most 100 reviews at a time.");
  await withBusy($("#run-multi"), async () => {
    const explain = $("#multi-explain").checked && texts.length <= 30;
    const data = await analyze(texts, explain);
    renderSummary(data.results);
    const box = $("#multi-result");
    box.innerHTML = data.results.map((r, i) => resultCard(texts[i], r)).join("");
    animateCards(box);
  });
}

function renderSummary(results) {
  const counts = Object.fromEntries(CLASS_ORDER.map(c => [c, 0]));
  results.forEach(r => counts[r.label]++);
  const n = results.length;
  const mean = results.reduce((s, r) => s + SCORE[r.label], 0) / n;
  const positive = (counts["Good"] + counts["Very Good"]) / n;
  $("#multi-summary").innerHTML = `<div class="summary-card">
      <h4>Overall mood of ${n} review${n === 1 ? "" : "s"}</h4>
      <div class="stack">${CLASS_ORDER.map(c => `<span data-w="${(100 * counts[c] / n).toFixed(2)}" style="background:${COLORS[c]}" title="${c}: ${counts[c]}"></span>`).join("")}</div>
      <div class="legend">${CLASS_ORDER.map(c => `<span><i style="background:${COLORS[c]}"></i>${c} ${counts[c]}</span>`).join("")}</div>
      <div class="score-line"><span class="score-big" id="mood-score">0.0</span><span class="muted">/ 5 average mood · ${(positive * 100).toFixed(0)}% positive</span></div>
    </div>`;
  anime({ targets: ".summary-card", opacity: [0, 1], scale: [.96, 1], duration: 450, easing: ease });
  $$(".stack span").forEach((s, i) => anime({ targets: s, width: [0, `${s.dataset.w}%`], duration: 900, delay: 200 + i * 90, easing: "easeOutCubic" }));
  const obj = { v: 0 };
  anime({ targets: obj, v: mean, duration: 1100, delay: 250, easing: "easeOutExpo", update: () => ($("#mood-score").textContent = obj.v.toFixed(1)) });
}

function shake(el, message) {
  anime({ targets: el, translateX: [0, -8, 8, -6, 6, 0], duration: 420, easing: "easeInOutSine" });
  toast(message);
}

/* ---------------------------------------------------------------- misc UI */
let toastAnim;
function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  if (toastAnim) toastAnim.pause();
  toastAnim = anime.timeline({ easing: ease })
    .add({ targets: el, translateY: [120, 0], translateX: "-50%", duration: 380 })
    .add({ targets: el, translateY: [0, 120], translateX: "-50%", duration: 380, delay: 2400 });
}

function ripple(e) {
  const btn = e.currentTarget;
  const rect = btn.getBoundingClientRect();
  const dot = document.createElement("span");
  dot.className = "ripple";
  dot.style.left = `${e.clientX - rect.left - 5}px`;
  dot.style.top = `${e.clientY - rect.top - 5}px`;
  btn.appendChild(dot);
  anime({ targets: dot, scale: [0, 40], opacity: [.6, 0], duration: 650, easing: "easeOutQuad", complete: () => dot.remove() });
}

async function pollModel() {
  const el = $("#model-status");
  for (let i = 0; i < 120; i++) {
    try {
      const s = await (await fetch("/api/model-status")).json();
      if (s.ready) { el.textContent = `BFRS-DR ready · ${s.device && s.device.startsWith("cuda") ? "GPU" : "CPU"}`; return; }
      el.textContent = s.error ? "Model unavailable on this server" : "Loading the model…";
    } catch { el.textContent = "Server not reachable"; }
    await new Promise(r => setTimeout(r, 2000));
  }
}

/* ---------------------------------------------------------------- boot */
document.addEventListener("DOMContentLoaded", async () => {
  applyBrand();
  initMap();
  initRestaurants();
  renderTeam();
  renderExamples();
  $("#menu-button").onclick = openAbout;
  $("#close-about").onclick = closeAbout;
  $("#scrim").onclick = closeAbout;
  $("#open-detector").onclick = () => openDetector();
  $("#close-detector").onclick = closeDetector;
  $("#place-search").onclick = searchPlace;
  $("#place-query").addEventListener("keydown", e => e.key === "Enter" && searchPlace());
  $$(".tab").forEach(t => (t.onclick = () => switchTab(t.dataset.tab)));
  $("#run-single").onclick = runSingle;
  $("#run-multi").onclick = runMulti;
  $$(".primary-btn").forEach(b => b.addEventListener("click", ripple));
  $("#multi-input").addEventListener("input", updateCount);
  $("#single-input").addEventListener("keydown", e => (e.ctrlKey || e.metaKey) && e.key === "Enter" && runSingle());
  $("#load-all-examples").onclick = () => {
    switchTab("multiple");
    $("#multi-input").value = EXAMPLES.map(e => e.text).join("\n");
    updateCount();
    toast(`${EXAMPLES.length} examples added to Multiple`);
  };
  $$(".chip").forEach(c => (c.onclick = () => {
    const a = c.dataset.action;
    if (a === "locate") locateMe();
    else if (a === "about") openAbout();
    else if (a === "examples") { openDetector("multiple"); $("#load-all-examples").click(); }
    else openDetector("single");
  }));
  pollModel();
  await playSplash();
  anime({ targets: ".search-card", translateY: [-30, 0], opacity: [0, 1], duration: 600, easing: ease });
  anime({ targets: ".chip", translateY: [-12, 0], opacity: [0, 1], delay: anime.stagger(80, { start: 150 }), duration: 450, easing: ease });
  anime({ targets: ".map-controls > *", scale: [0, 1], delay: anime.stagger(90, { start: 250 }), duration: 500, easing: "easeOutBack" });
});

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
let map, selectedMarker, mainMarkers = [];
let selectedPoint = null, selectedLabel = "", restaurants = [];
let providerStatuses = {};
const reviewAnalysisByRestaurant = new Map();
const reviewAnalysisQueue = [];
const pendingReviewAnalyses = new Map();
const renderedRestaurantCards = new Set();
const renderedWordCards = new Set();
let activeReviewAnalysisRequests = 0;
let listingLoadSerial = 0;
let reviewWaveSerial = 0;
let reviewWaveFrame = 0;
let reviewWaveLayer = null;
let reviewWaveTailLayer = null;
let reviewWaveState = null;
let queryText = "", cuisineFilter = "All", providerFilter = "both";
let detailRequestSerial = 0;
const dhaka = [23.78, 90.395];
const toast = $("#toast");
let toastTimer;

function notify(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 3300);
}
function safeText(value, fallback = "Not provided") {
  return value === null || value === undefined || value === "" ? fallback : String(value);
}
function distanceText(value) {
  const n = Number(value);
  return Number.isFinite(n) ? `${n.toFixed(1)} km` : "Distance not listed";
}
function ratingText(r) {
  const n = Number(r.rating);
  return r.rating !== null && r.rating !== undefined && r.rating !== "" && Number.isFinite(n) ? n.toFixed(1) : "Not rated";
}
function friendlyMood(label) {
  return ({
    "Very Bad": "Very negative",
    Bad: "Negative",
    Neutral: "Mixed",
    Good: "Positive",
    "Very Good": "Very positive",
  })[label] || String(label || "Unclear");
}
function moodSlug(label) {
  return ({
    "Very Bad": "very-negative",
    Bad: "negative",
    Neutral: "neutral",
    Good: "positive",
    "Very Good": "very-positive",
  })[label] || "neutral";
}
function ratingCountText(r) {
  const n = Number(r.ratingCount);
  return r.ratingCount !== null && r.ratingCount !== undefined && Number.isFinite(n) ? n.toLocaleString() : "Not listed";
}
function priceText(r) {
  return r.priceRange || r.priceLevel || "Price not listed";
}
function cuisineText(r) {
  const values = (r.cuisines || []).filter(Boolean);
  if (r.primaryCuisine && !values.includes(r.primaryCuisine)) values.unshift(r.primaryCuisine);
  return values.slice(0, 3).join(" · ") || "Cuisine not listed";
}
function sourceColor(provider) {
  return provider === "Foodi" ? "#1c8156" : "#d7763d";
}
function hasCoordinates(r) {
  return r.latitude !== null && r.latitude !== undefined && r.longitude !== null && r.longitude !== undefined
    && Number.isFinite(Number(r.latitude)) && Number.isFinite(Number(r.longitude));
}
function pinIcon(provider, isSelected = false) {
  const klass = isSelected ? "selected-pin" : `ruchi-pin ${provider === "Foodi" ? "foodi-pin" : "panda-pin"}`;
  const html = isSelected ? "" : `<span>${provider === "Foodi" ? "F" : "P"}</span>`;
  return L.divIcon({ className: "", html: `<div class="${klass}">${html}</div>`, iconSize: isSelected ? [33, 33] : [28, 28], iconAnchor: isSelected ? [16, 16] : [14, 25] });
}
function clearMarkers(target, markers) {
  markers.forEach(marker => target.removeLayer(marker));
  markers.length = 0;
}
function initializeMaps() {
  if (!window.L) {
    $("#map").innerHTML = '<div class="map-fallback">Map tiles could not load. You can still use the saved area buttons below.</div>';
    return;
  }
  map = L.map("map", { zoomControl: false, scrollWheelZoom: true }).setView(dhaka, 12);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
  }).addTo(map);
  map.on("click", e => setPin(e.latlng, "Pinned location"));
}
function setPin(point, label) {
  selectedPoint = [Number(point.lat), Number(point.lng)];
  selectedLabel = label;
  if (map) {
    if (selectedMarker) map.removeLayer(selectedMarker);
    selectedMarker = L.marker(selectedPoint, { icon: pinIcon(null, true), draggable: true, title: "Selected delivery area", zIndexOffset: 1000 }).addTo(map);
    selectedMarker.on("dragend", () => {
      const p = selectedMarker.getLatLng();
      selectedPoint = [p.lat, p.lng];
      selectedLabel = "Pinned location";
      loadListings();
    });
    map.setView(selectedPoint, Math.max(map.getZoom(), 14));
  }
  $("#selected-location-label").textContent = label;
  $("#area-heading").textContent = label;
  $("#restaurant-results").classList.remove("hidden");
  loadListings();
}
function haversine(a, b) {
  const rad = n => n * Math.PI / 180;
  const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}
function reviewAnalysisConcurrency() {
  if (document.visibilityState === "hidden") return 0;
  const cores = Number(navigator.hardwareConcurrency) || 4;
  const memory = Number(navigator.deviceMemory) || 4;
  if (cores <= 2 || memory <= 2) return 1;
  if (cores >= 8 && memory >= 8) return 3;
  return 2;
}
async function loadListings() {
  if (!selectedPoint) return;
  const loadSerial = ++listingLoadSerial;
  reviewAnalysisQueue.splice(0).forEach(job => {
    if (pendingReviewAnalyses.get(job.key) === job) {
      pendingReviewAnalyses.delete(job.key);
      if (reviewAnalysisByRestaurant.get(job.key)?.status === 'queued') {
        reviewAnalysisByRestaurant.set(job.key, { status: 'idle' });
      }
      job.resolve(null);
    }
  });
  clearReviewShockwave();
  renderRestaurantSkeletons();
  try {
    const url = `/api/restaurants/nearby?lat=${encodeURIComponent(selectedPoint[0])}&lng=${encodeURIComponent(selectedPoint[1])}`;
    const response = await fetch(url);
    const data = await response.json();
    if (loadSerial !== listingLoadSerial) return;
    restaurants = Array.isArray(data.restaurants) ? data.restaurants : [];
    providerStatuses = data.providers || {};
    $('#restaurant-results').classList.remove('hidden');
    $('#area-heading').textContent = selectedLabel;
    $('#snapshot-note').textContent = 'Live restaurant listings for this area.';
    const selectedStatuses = Object.entries(providerStatuses).filter(([name]) => providerFilter === 'both' || name.toLowerCase() === providerFilter.toLowerCase());
    const availableProviders = selectedStatuses.filter(([, status]) => status.status === 'live').map(([name]) => name);
    const emptyProviders = selectedStatuses.filter(([, status]) => status.status === 'empty').map(([name]) => name);
    const failedProviders = selectedStatuses.filter(([, status]) => status.status === 'error').map(([name]) => name);
    $('#source-note').textContent = availableProviders.length
      ? `Showing listings from ${availableProviders.join(' and ')}${emptyProviders.length ? `. ${emptyProviders.join(' and ')} sent no listings for this pin.` : ''}${failedProviders.length ? `. ${failedProviders.join(' and ')} listings are unavailable right now.` : '.'}`
      : emptyProviders.length && !failedProviders.length
        ? `${emptyProviders.join(' and ')} sent no nearby listings for this pin. Try moving the pin to another area.`
        : 'Restaurant listings are unavailable right now. Please try another area.';
    renderResults();
    renderMaps(providerStatuses);
    startReviewShockwave(loadSerial);
    updateReviewAnalysisProgress();
  } catch (error) {
    if (loadSerial !== listingLoadSerial) return;
    $('#restaurant-list').innerHTML = '<div class="source-empty"><span class="source-icon">!</span><h3>Restaurants could not be loaded</h3><p>Please try again or choose another area.</p></div>';
  }
}

function renderRestaurantSkeletons() {
  $('#restaurant-list').innerHTML = `<div class="restaurant-skeleton-list" role="status" aria-live="polite" aria-label="Loading nearby restaurants">${Array.from({ length: 4 }, (_, index) => `
    <div class="restaurant-skeleton" style="--card-order:${index}"><span class="skeleton-art"></span><div class="skeleton-copy"><i class="skeleton-line wide"></i><i class="skeleton-line medium"></i><i class="skeleton-tags"><b></b><b></b><b></b></i></div><div class="skeleton-score"><i></i><i></i></div></div>`).join('')}</div>`;
}

function enqueueRestaurantReviewAnalysis(restaurant, loadSerial, priority = false, deferStart = false) {
  const key = `${restaurant.provider}:${restaurant.id}`;
  const cached = reviewAnalysisByRestaurant.get(key);
  if (cached?.status === 'loaded') return Promise.resolve(cached.data);
  if (pendingReviewAnalyses.has(key)) {
    const job = pendingReviewAnalyses.get(key);
    if (priority && !job.started) {
      const index = reviewAnalysisQueue.indexOf(job);
      if (index >= 0) {
        reviewAnalysisQueue.splice(index, 1);
        reviewAnalysisQueue.unshift(job);
      }
    }
    return job.promise;
  }
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  const job = { key, restaurant, loadSerial, resolve, promise, started: false };
  pendingReviewAnalyses.set(key, job);
  if (priority) reviewAnalysisQueue.unshift(job); else reviewAnalysisQueue.push(job);
  reviewAnalysisByRestaurant.set(key, { status: 'queued' });
  updateReviewAnalysisProgress();
  if (!deferStart) runReviewAnalysisQueue();
  return promise;
}

function runReviewAnalysisQueue() {
  const concurrency = reviewAnalysisConcurrency();
  while (activeReviewAnalysisRequests < concurrency && reviewAnalysisQueue.length) {
    const job = reviewAnalysisQueue.shift();
    if (pendingReviewAnalyses.get(job.key) !== job) continue;
    job.started = true;
    activeReviewAnalysisRequests += 1;
    reviewAnalysisByRestaurant.set(job.key, { status: 'loading' });
    const card = $$('.restaurant-card').find(item => item.dataset.id === job.key);
    if (card) {
      const count = card.querySelector('.score-review');
      if (count) { count.textContent = 'Checking reviews…'; count.classList.add('score-review-loading'); }
    }
    processReviewAnalysisJob(job);
  }
  updateReviewAnalysisProgress();
}

function clearReviewShockwave() {
  if (reviewWaveFrame) cancelAnimationFrame(reviewWaveFrame);
  reviewWaveFrame = 0;
  if (map && reviewWaveLayer) map.removeLayer(reviewWaveLayer);
  if (map && reviewWaveTailLayer) map.removeLayer(reviewWaveTailLayer);
  reviewWaveLayer = null;
  reviewWaveTailLayer = null;
  reviewWaveState = null;
}

function startReviewShockwave(loadSerial) {
  clearReviewShockwave();
  if (!map || !selectedPoint || loadSerial !== listingLoadSerial) return;
  const jobs = getFiltered()
    .filter(row => row.provider === 'Foodi' && hasCoordinates(row))
    .map(row => ({
      restaurant: row,
      distance: haversine(selectedPoint, [Number(row.latitude), Number(row.longitude)]),
      key: `${row.provider}:${row.id}`,
    }))
    .filter(job => (reviewAnalysisByRestaurant.get(job.key)?.status || 'idle') === 'idle')
    .sort((a, b) => a.distance - b.distance);
  if (!jobs.length) {
    updateReviewAnalysisProgress();
    return;
  }

  const maxDistance = Math.max(0.25, ...jobs.map(job => job.distance));
  const duration = Math.min(18000, Math.max(7000, 6000 + jobs.length * 180));
  const serial = ++reviewWaveSerial;
  const startedAt = performance.now();
  reviewWaveState = { serial, loadSerial, jobs, maxDistance, duration, startedAt, nextIndex: 0, finished: false, lastProgressAt: 0 };
  reviewWaveLayer = L.circle(selectedPoint, {
    radius: 1, color: '#1d8c60', weight: 3, opacity: 0.86,
    fillColor: '#4bb982', fillOpacity: 0.035, interactive: false,
  }).addTo(map);
  reviewWaveTailLayer = L.circle(selectedPoint, {
    radius: 1, color: '#a6dfbd', weight: 2, opacity: 0.68,
    fill: false, interactive: false,
  }).addTo(map);

  const animate = now => {
    const wave = reviewWaveState;
    if (!wave || wave.serial !== serial || wave.loadSerial !== listingLoadSerial) return;
    const progress = Math.min(1, Math.max(0, (now - wave.startedAt) / wave.duration));
    const eased = 1 - (1 - progress) ** 2;
    const radiusKm = wave.maxDistance * eased;
    reviewWaveLayer?.setRadius(radiusKm * 1000);
    reviewWaveTailLayer?.setRadius(Math.max(10, radiusKm * 1000 - 100));

    while (wave.nextIndex < wave.jobs.length && wave.jobs[wave.nextIndex].distance <= radiusKm) {
      const job = wave.jobs[wave.nextIndex++];
      enqueueRestaurantReviewAnalysis(job.restaurant, loadSerial);
    }
    if (now - wave.lastProgressAt >= 350) {
      wave.lastProgressAt = now;
      updateReviewAnalysisProgress();
    }

    if (progress < 1) {
      reviewWaveFrame = requestAnimationFrame(animate);
      return;
    }
    while (wave.nextIndex < wave.jobs.length) {
      const job = wave.jobs[wave.nextIndex++];
      enqueueRestaurantReviewAnalysis(job.restaurant, loadSerial);
    }
    wave.finished = true;
    if (map && reviewWaveLayer) map.removeLayer(reviewWaveLayer);
    if (map && reviewWaveTailLayer) map.removeLayer(reviewWaveTailLayer);
    reviewWaveLayer = null;
    reviewWaveTailLayer = null;
    reviewWaveFrame = 0;
    updateReviewAnalysisProgress();
  };
  reviewWaveFrame = requestAnimationFrame(animate);
}

async function processReviewAnalysisJob(job) {
  try {
    const response = await fetch(`/api/restaurant-reviews?provider=Foodi&id=${encodeURIComponent(job.restaurant.id)}&limit=10`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || 'Foodi did not return review data.');
    reviewAnalysisByRestaurant.set(job.key, { status: 'loaded', data, summary: summarizeCardAnalysis(data) });
    job.resolve(data);
  } catch (error) {
    reviewAnalysisByRestaurant.set(job.key, { status: 'error', message: error.message || 'Recent reviews are unavailable.' });
    job.resolve(null);
  } finally {
    if (pendingReviewAnalyses.get(job.key) === job) pendingReviewAnalyses.delete(job.key);
    activeReviewAnalysisRequests = Math.max(0, activeReviewAnalysisRequests - 1);
    renderResults();
    updateReviewAnalysisProgress();
    runReviewAnalysisQueue();
  }
}

function summarizeCardAnalysis(data) {
  const reviews = data.reviews || [];
  const classes = data.class_order || ['Very Bad', 'Bad', 'Neutral', 'Good', 'Very Good'];
  const validCount = Number(data.valid_review_count ?? data.analyzed_count ?? reviews.length) || 0;
  if (!validCount) return { validCount: 0, reviewMoodRating: null, positiveShare: null, goodWords: [], badWords: [], topWords: [] };
  const classPositions = reviews.map(row => classes.indexOf(row.label)).filter(index => index >= 0);
  const reviewMoodRating = classPositions.length
    ? classPositions.reduce((sum, index) => sum + index + 1, 0) / classPositions.length
    : null;
  const positiveShare = reviews.filter(row => ['Good', 'Very Good'].includes(row.label)).length / reviews.length;
  const goodSignals = new Map();
  const badSignals = new Map();
  for (const review of reviews) {
    const negativeReview = ['Very Bad', 'Bad'].includes(review.label);
    const positiveReview = ['Good', 'Very Good'].includes(review.label);
    if (!negativeReview && !positiveReview) continue;
    for (const item of review.explanation?.words || []) {
      const effect = Number(item.effect);
      if (!Number.isFinite(effect) || !item.word) continue;
      const word = String(item.word).trim();
      const belongsInGood = (positiveReview && effect >= 0) || (negativeReview && effect < 0);
      const signals = belongsInGood ? goodSignals : badSignals;
      const mood = belongsInGood ? 'positive' : 'negative';
      const key = word.toLocaleLowerCase();
      const signal = signals.get(key) || { word, mood, weight: 0, hits: 0 };
      signal.weight += Math.abs(effect);
      signal.hits += 1;
      signals.set(key, signal);
    }
  }
  const rankWords = words => [...words.values()].sort((a, b) => b.weight - a.weight || b.hits - a.hits);
  const goodWords = rankWords(goodSignals).slice(0, 5);
  const badWords = rankWords(badSignals).slice(0, 5);
  const topWords = [...goodWords, ...badWords].sort((a, b) => b.weight - a.weight || b.hits - a.hits).slice(0, 3);
  return { validCount, reviewMoodRating, positiveShare, goodWords, badWords, topWords };
}

function updateReviewAnalysisProgress() {
  if (!restaurants.length) return;
  const foodiRows = restaurants.filter(row => row.provider === 'Foodi');
  const states = foodiRows.map(row => reviewAnalysisByRestaurant.get(`${row.provider}:${row.id}`)?.status || 'idle');
  const checked = states.filter(status => ['loaded', 'error'].includes(status)).length;
  const active = states.filter(status => ['queued', 'loading'].includes(status)).length;
  const wave = reviewWaveState;
  if (wave && wave.loadSerial === listingLoadSerial) {
    const waveChecked = wave.jobs.filter(job => ['loaded', 'error'].includes(reviewAnalysisByRestaurant.get(job.key)?.status)).length;
    const waiting = wave.jobs.filter(job => ['queued', 'loading'].includes(reviewAnalysisByRestaurant.get(job.key)?.status)).length;
    if (!wave.finished) {
      $('#snapshot-note').textContent = `Review wave moving outward · ${waveChecked} of ${wave.jobs.length} checked · ${waiting} waiting`;
      $('#map-caption').textContent = `Review wave checking nearby Foodi restaurants · ${waveChecked} of ${wave.jobs.length}`;
      return;
    }
    if (waiting) {
      $('#snapshot-note').textContent = `Review wave reached every Foodi restaurant · ${waveChecked} of ${wave.jobs.length} checked · ${waiting} waiting`;
      $('#map-caption').textContent = `Review wave reached the nearby restaurants · ${waveChecked} checked`;
      return;
    }
    $('#snapshot-note').textContent = `Automatic review check complete · ${waveChecked} Foodi restaurant${waveChecked === 1 ? '' : 's'} checked`;
    $('#map-caption').textContent = `Review wave complete · ${waveChecked} Foodi restaurant${waveChecked === 1 ? '' : 's'} checked`;
    return;
  }
  if (!active && !checked) {
    $('#snapshot-note').textContent = 'Nearby Foodi review checks start automatically as the map wave reaches them.';
    return;
  }
  $('#snapshot-note').textContent = active
    ? `Checking up to 10 recent reviews for the selected restaurant${active > 1 ? 's' : ''}…`
    : checked
      ? `Recent reviews checked for ${checked} restaurant${checked === 1 ? '' : 's'}. Select another restaurant to check its reviews.`
      : 'Select a restaurant to check up to 10 recent written reviews.';
}

function getFiltered() {
  let rows = restaurants.filter(r => {
    const allCuisine = [r.primaryCuisine, ...(r.cuisines || [])].filter(Boolean).join(' ').toLowerCase();
    const cuisineOk = cuisineFilter === 'All' || allCuisine.includes(cuisineFilter.toLowerCase());
    const providerOk = providerFilter === 'both' || r.provider.toLowerCase() === providerFilter.toLowerCase();
    const q = queryText.toLowerCase().trim();
    const searchOk = !q || [r.name, r.provider, r.area, r.primaryCuisine, ...(r.cuisines || [])].filter(Boolean).join(' ').toLowerCase().includes(q);
    return providerOk && cuisineOk && searchOk;
  });
  const sort = $('#sort').value;
  if (sort === 'rating') {
    rows.sort((a, b) => (reviewAnalysisByRestaurant.get(`${b.provider}:${b.id}`)?.summary?.reviewMoodRating || 0)
      - (reviewAnalysisByRestaurant.get(`${a.provider}:${a.id}`)?.summary?.reviewMoodRating || 0));
  }
  if (sort === 'reviews') {
    rows.sort((a, b) => {
      const count = row => {
        const record = reviewAnalysisByRestaurant.get(`${row.provider}:${row.id}`);
        if (record?.status === 'loaded') return record.summary?.validCount || 0;
        if (row.provider === 'foodpanda' || record?.status === 'error') return 0;
        return -1;
      };
      return count(b) - count(a);
    });
  }
  if (sort === 'distance') rows.sort((a, b) => (Number(a.distance) || 999) - (Number(b.distance) || 999));
  return rows;
}
function renderResults() {
  const list = $('#restaurant-list');
  const rows = getFiltered();
  $('#result-count').textContent = rows.length;
  if (!rows.length) {
    const failed = Object.entries(providerStatuses).filter(([, status]) => status.status === 'error');
    const empty = Object.entries(providerStatuses).filter(([, status]) => status.status === 'empty');
    const title = failed.length ? 'Restaurant listings are unavailable' : 'No restaurants found nearby';
    const details = [];
    if (failed.length) details.push(`${failed.map(([name]) => name).join(' and ')} listings are unavailable right now.`);
    if (empty.length) details.push(`${empty.map(([name]) => name).join(' and ')} sent no listings for this pin.`);
    const detail = details.length ? `${details.join(' ')} Try moving the pin to another nearby area.` : 'Try moving the pin to another nearby area.';
    list.innerHTML = `<div class="source-empty"><span class="source-icon">!</span><h3>${escapeHtml(title)}</h3><p>${escapeHtml(detail)}</p></div>`;
    return;
  }
  list.innerHTML = rows.map((r, index) => {
    const delivery = r.provider === 'Foodi'
      ? (r.deliveryMin ? `~${Math.round(Number(r.deliveryMin))} min` : 'Delivery time unavailable')
      : (r.deliveryMin ? `${r.deliveryMin}-${r.deliveryMax || r.deliveryMin} min` : 'Delivery time unavailable');
    const analysis = reviewAnalysisByRestaurant.get(`${r.provider}:${r.id}`)
      || (r.provider === 'foodpanda' ? { status: 'unavailable' } : { status: 'idle' });
    const cardKey = `${r.provider}:${r.id}`;
    const entering = !renderedRestaurantCards.has(cardKey);
    renderedRestaurantCards.add(cardKey);
    const summary = analysis.summary;
    const validCount = summary?.validCount;
    const reviewMoodRating = Number.isFinite(summary?.reviewMoodRating) ? summary.reviewMoodRating.toFixed(1) : '&mdash;';
    const countLabel = analysis.status === 'loaded' ? `${validCount} written reviews`
      : analysis.status === 'loading' ? 'Checking reviews…'
      : analysis.status === 'error' ? 'Reviews unavailable'
      : analysis.status === 'unavailable' ? 'No written reviews available'
      : analysis.status === 'idle' ? 'Select to check reviews'
      : 'Checking reviews…';
    const hue = Number.isFinite(summary?.reviewMoodRating) ? Math.round(5 + ((summary.reviewMoodRating - 1) / 4) * 137) : null;
    const moodStyle = hue === null ? '' : `--review-mood-hue:${hue};background:linear-gradient(115deg,hsl(${hue} 62% 93%),#fff 84%);border-color:hsl(${hue} 32% 84%)`;
    const cardStyle = [moodStyle, entering ? `--card-order:${Math.min(index, 10)}` : ''].filter(Boolean).join(';');
    const tags = (r.cuisines || []).filter(Boolean).slice(0, 3).map(t => `<span>${escapeHtml(t)}</span>`).join('');
    const topWords = (summary?.topWords || []).map((item, wordIndex) => {
      const symbol = item.mood === 'positive' ? '+' : item.mood === 'negative' ? '-' : '~';
      const animateWord = !renderedWordCards.has(cardKey);
      return `<span class="card-sentiment-word ${animateWord ? 'card-word-enter' : ''} ${item.mood}" style="--word-order:${wordIndex}" title="Words linked to customer review mood">${symbol} ${escapeHtml(item.word)}</span>`;
    }).join('');
    if (topWords) renderedWordCards.add(cardKey);
    const availability = r.availability && r.availability !== 'Listed' ? ` / ${String(r.availability).toLowerCase()}` : '';
    const moodCopy = analysis.status === 'loaded' && summary?.reviewMoodRating !== null
      ? `${Math.round((summary.positiveShare || 0) * 100)}% positive`
      : analysis.status === 'unavailable' ? 'Reviews unavailable'
      : analysis.status === 'error' ? 'Reviews unavailable'
      : analysis.status === 'idle' ? 'Review mood'
      : 'Review mood';
    return `<article class="restaurant-card ${analysis.status === 'loaded' ? 'has-review-mood' : ''} ${['queued', 'loading'].includes(analysis.status) ? 'analysis-loading' : ''} ${entering ? 'card-enter' : ''}" style="${cardStyle}" data-id="${escapeHtml(`${r.provider}:${r.id}`)}" tabindex="0" role="button" aria-label="Open ${escapeHtml(r.name)} and customer reviews">
      <div class="restaurant-art ${r.provider === 'Foodi' ? 'foodi-art' : 'panda-art'}">${r.provider === 'Foodi' ? 'F' : 'P'}</div>
      <div class="restaurant-main">
        <div class="restaurant-title-row"><b class="restaurant-title">${escapeHtml(r.name)}</b><span class="provider-tag ${r.provider === 'Foodi' ? 'foodi-tag' : 'panda-tag'}">${escapeHtml(r.provider)}</span></div>
        <div class="restaurant-meta">${escapeHtml(cuisineText(r))} / ${escapeHtml(priceText(r))}</div>
        <div class="restaurant-tags">${tags}</div>
        ${topWords ? `<div class="card-sentiment-words"><small>Words people use</small>${topWords}</div>` : ''}
        <div class="match-reason">${distanceText(r.distance)} away / ${delivery}${availability}</div>
      </div><div class="restaurant-score"><div class="score-value ${analysis.status === 'loaded' ? 'mood-score-ready' : ''}">${['loading', 'queued'].includes(analysis.status) ? '<span class="card-analysis-loader" role="img" aria-label="Checking reviews"><i></i><i></i><i></i></span>' : `&#9733; ${reviewMoodRating}`}</div><span class="score-label">${escapeHtml(moodCopy)} / 5</span><div class="score-review ${['loading', 'queued'].includes(analysis.status) ? 'score-review-loading' : ''}">${escapeHtml(countLabel)}</div></div>
    </article>`;
  }).join('');
  $$('.restaurant-card', list).forEach(card => {
    card.addEventListener('click', () => openListing(card.dataset.id));
    card.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openListing(card.dataset.id); }
    });
  });
}
function renderMaps(providerStatus) {
  if (!map || !selectedPoint) return;
  if (selectedMarker) map.removeLayer(selectedMarker);
  selectedMarker = L.marker(selectedPoint, { icon: pinIcon(null, true), draggable: true, title: "Selected delivery area", zIndexOffset: 1000 }).addTo(map);
  selectedMarker.on("dragend", () => {
    const p = selectedMarker.getLatLng();
    selectedPoint = [p.lat, p.lng]; selectedLabel = "Pinned location"; loadListings();
  });
  clearMarkers(map, mainMarkers);
  const rows = getFiltered();
  const exact = rows.filter(hasCoordinates);
  exact.forEach(r => {
    const position = [Number(r.latitude), Number(r.longitude)];
    const marker = L.marker(position, { icon: pinIcon(r.provider), title: `${r.name} · ${r.provider}` }).addTo(map).on("click", () => openListing(`${r.provider}:${r.id}`));
    mainMarkers.push(marker);
  });
  const available = Object.entries(providerStatus)
    .filter(([name, status]) => status.status === "live" && (providerFilter === "both" || name.toLowerCase() === providerFilter.toLowerCase()))
    .map(([name]) => name);
  $("#map-result-count").textContent = rows.length
    ? `${exact.length} map pins · ${available.length ? available.join(" + ") : "live listings"}`
    : "No nearby listings yet";
  $("#mobile-result-count").textContent = String(rows.length);
  $("#map-caption").textContent = !rows.length
    ? "Choose an area to find nearby restaurants"
    : exact.length === rows.length
    ? "Map pins show restaurant locations"
    : "Some restaurants appear in the list without an exact map pin";
  if (exact.length) {
    const bounds = L.latLngBounds([selectedPoint, ...exact.map(r => [Number(r.latitude), Number(r.longitude)])]);
    map.fitBounds(bounds.pad(0.12), { maxZoom: 15 });
  } else map.setView(selectedPoint, 14);
}
async function findArea() {
  const query = $("#location-query").value.trim();
  if (!query) { $("#location-query").focus(); return; }
  const button = $("#location-search-button"); button.disabled = true; button.textContent = "Finding…";
  try {
    const response = await fetch(`/api/geocode?q=${encodeURIComponent(query)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || "Area search is unavailable.");
    setPin({ lat: Number(data.lat), lng: Number(data.lng) }, data.label || query);
  } catch (error) { notify(error.message || "Search an area or drop a pin on the map."); }
  finally { button.disabled = false; button.innerHTML = 'Find area <span>↗</span>'; }
}
$("#location-search-button").addEventListener("click", findArea);
$("#location-query").addEventListener("keydown", e => { if (e.key === "Enter") findArea(); });
$("#locate").addEventListener("click", () => {
  if (!navigator.geolocation) { notify("This browser does not provide location access."); return; }
  notify("Getting your location…");
  navigator.geolocation.getCurrentPosition(({ coords }) => setPin({ lat: coords.latitude, lng: coords.longitude }, "Your location"),
    () => notify("Location permission was unavailable. You can still search an area or drop a map pin."),
    { enableHighAccuracy: false, timeout: 9000, maximumAge: 300000 });
});
$("#search-button").addEventListener("click", () => { queryText = $("#query").value; renderResults(); if (selectedPoint) renderMaps(providerStatuses); });
$("#query").addEventListener("input", () => { queryText = $("#query").value; renderResults(); if (selectedPoint) renderMaps(providerStatuses); });
$("#query").addEventListener("keydown", e => { if (e.key === "Enter") $("#search-button").click(); });
$$("[data-query]").forEach(button => button.addEventListener("click", () => {
  $("#query").value = button.dataset.query; queryText = button.dataset.query; renderResults(); if (selectedPoint) renderMaps(providerStatuses);
}));
$$("[data-cuisine]").forEach(button => button.addEventListener("click", () => {
  $$("[data-cuisine]").forEach(item => item.classList.toggle("active", item === button));
  cuisineFilter = button.dataset.cuisine; renderResults(); if (selectedPoint) renderMaps(providerStatuses);
}));
$$('[data-provider]').forEach(button => button.addEventListener('click', () => {
  $$('[data-provider]').forEach(item => item.classList.toggle('active', item === button));
  providerFilter = button.dataset.provider;
  renderResults();
  if (selectedPoint) renderMaps(providerStatuses);
}));
$("#sort").addEventListener("change", () => { renderResults(); if (selectedPoint) renderMaps(providerStatuses); });
$("#zoom-in").addEventListener("click", () => map?.zoomIn());
$("#zoom-out").addEventListener("click", () => map?.zoomOut());
$("#collapse-results").addEventListener("click", () => {
  $(".map-app").classList.toggle("results-collapsed");
  const collapsed = $(".map-app").classList.contains("results-collapsed");
  $("#collapse-results").textContent = collapsed ? "⌄" : "⌃";
  $("#mobile-results-toggle").classList.toggle("hidden", !collapsed || window.innerWidth > 720);
});
$("#mobile-results-toggle").addEventListener("click", () => {
  $(".map-app").classList.remove("results-collapsed");
  $("#mobile-results-toggle").classList.add("hidden");
  $("#collapse-results").textContent = "⌃";
});

function openReviewChecker() {
  closeDetail();
  $("#review-check-root").classList.remove("hidden");
  $("#review-check-status").textContent = "";
  document.addEventListener("keydown", closeReviewCheckerOnEscape);
  setTimeout(() => $("#raw-review-input").focus(), 60);
}
function closeReviewChecker() {
  $("#review-check-root").classList.add("hidden");
  document.removeEventListener("keydown", closeReviewCheckerOnEscape);
}
function closeReviewCheckerOnEscape(event) {
  if (event.key === "Escape") closeReviewChecker();
}
$("#review-check-open").addEventListener("click", openReviewChecker);
$("#review-check-close").addEventListener("click", closeReviewChecker);
$("#review-check-backdrop").addEventListener("click", closeReviewChecker);
$("#raw-review-input").addEventListener("input", () => {
  $("#review-check-status").textContent = "";
  $("#review-check-results").innerHTML = "";
  $("#review-check-results").classList.add("hidden");
});
$("#review-check-submit").addEventListener("click", async () => {
  const reviews = $("#raw-review-input").value.split(/\r?\n/).map(text => text.trim()).filter(Boolean);
  const status = $("#review-check-status");
  const button = $("#review-check-submit");
  const output = $("#review-check-results");
  if (!reviews.length) { status.textContent = "Paste at least one review first."; return; }
  if (reviews.length > 100) { status.textContent = "Please enter up to 100 reviews at a time."; return; }
  const longIndex = reviews.findIndex(text => text.length > 4000);
  if (longIndex >= 0) { status.textContent = `Review ${longIndex + 1} is too long. Please shorten it and try again.`; return; }
  button.disabled = true;
  status.textContent = "Checking each review…";
  output.classList.add("hidden");
  try {
    const response = await fetch("/api/reviews/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reviews: reviews.map(text => ({ text })) }),
    });
    const data = await response.json();
    if (!response.ok || !Array.isArray(data.results)) throw new Error("Review check failed");
    output.innerHTML = `<h3>Results · ${data.results.length} ${data.results.length === 1 ? "review" : "reviews"}</h3>${data.results.map((row, index) => `<article class="raw-review-result"><div class="raw-review-result-head"><span>Review ${index + 1}</span><b class="review-mood-pill ${moodSlug(row.label)}">${escapeHtml(friendlyMood(row.label))}</b></div><p>${escapeHtml(reviews[index])}</p></article>`).join("")}`;
    output.classList.remove("hidden");
    status.textContent = "Each review has its own result.";
  } catch (error) {
    status.textContent = "We could not check these reviews right now. Please try again.";
  } finally {
    button.disabled = false;
  }
});

function openListing(key) {
  closeReviewChecker();
  const r = restaurants.find(item => `${item.provider}:${item.id}` === key);
  if (!r) return;
  const delivery = r.provider === "Foodi"
    ? (r.deliveryMin ? `About ${Math.round(Number(r.deliveryMin))} minutes` : "Not listed")
    : (r.deliveryMin ? `${r.deliveryMin}–${r.deliveryMax || r.deliveryMin} minutes` : "Not listed");
  const coords = hasCoordinates(r)
    ? '<div class="detail-field"><span>Map pin</span><b>Exact restaurant location</b></div>'
    : '<div class="detail-field"><span>Map pin</span><b>Exact location not available</b></div>';
  const sourceUrl = r.url || "#";
  const requestId = ++detailRequestSerial;
  $("#detail-root").innerHTML = `<div class="detail-backdrop"></div><aside class="detail-panel" role="dialog" aria-modal="true" aria-label="${escapeHtml(r.name)} listing"><div class="detail-top"><small>LISTING DETAILS</small><button class="close-detail" aria-label="Close listing details">×</button></div><div class="detail-content"><div class="detail-hero"><div class="detail-art ${r.provider === "Foodi" ? "foodi-art" : "panda-art"}">${r.provider === "Foodi" ? "F" : "P"}</div><div><h2>${escapeHtml(r.name)}</h2><p>${escapeHtml(r.provider)} · ${escapeHtml(r.area || "Nearby listing")}</p><span class="detail-provider">${escapeHtml(cuisineText(r))}</span></div></div><div class="provider-rating-card"><div class="provider-rating-number">★ ${ratingText(r)}</div><div><b>${escapeHtml(r.provider)} rating</b><small>${ratingCountText(r)} ratings</small></div></div><section class="detail-section"><div class="detail-section-head"><h3>Listing details</h3><small>${escapeHtml(r.provider)}</small></div><div class="detail-fields"><div class="detail-field"><span>Distance</span><b>${distanceText(r.distance)}</b></div><div class="detail-field"><span>Delivery estimate</span><b>${delivery}</b></div><div class="detail-field"><span>Price level</span><b>${escapeHtml(priceText(r))}</b></div><div class="detail-field"><span>Availability</span><b>${escapeHtml(safeText(r.availability, "Not listed"))}</b></div>${coords}</div></section><section class="detail-section" id="restaurant-review-analysis"><div class="detail-section-head"><h3>Customer reviews</h3><small>${r.provider === "Foodi" ? "Recent written reviews" : "Reviews unavailable"}</small></div><p class="analysis-unavailable">${r.provider === "Foodi" ? "Getting recent written reviews…" : "Written reviews are not currently available for this restaurant."}</p></section><a class="provider-link" href="${escapeHtml(sourceUrl)}" target="_blank" rel="noreferrer">Open this listing on ${escapeHtml(r.provider)} <span>↗</span></a></div></aside>`;
  $(".detail-backdrop").addEventListener("click", closeDetail);
  $(".close-detail").addEventListener("click", closeDetail);
  document.addEventListener("keydown", closeOnEscape);
  if (r.provider === "Foodi") loadRestaurantReviewAnalysis(r, requestId);
}
async function loadRestaurantReviewAnalysis(restaurant, requestId) {
  const box = $('#restaurant-review-analysis');
  if (!box) return;
  try {
    const data = await enqueueRestaurantReviewAnalysis(restaurant, listingLoadSerial, true);
    if (requestId !== detailRequestSerial || !$('#restaurant-review-analysis')) return;
    if (!data) {
      const record = reviewAnalysisByRestaurant.get(`${restaurant.provider}:${restaurant.id}`);
      throw new Error(record?.message || 'Review analysis could not be loaded.');
    }
    renderRestaurantReviewAnalysis(data);
  } catch (error) {
    if (requestId !== detailRequestSerial || !$('#restaurant-review-analysis')) return;
    $('#restaurant-review-analysis').innerHTML = `<div class="detail-section-head"><h3>Customer reviews</h3></div><p class="analysis-unavailable">Could not get recent reviews right now. Please try again later.</p>`;
  }
}
function renderRestaurantReviewAnalysis(data) {
  const box = $("#restaurant-review-analysis");
  if (!box) return;
  const reviews = data.reviews || [];
  const classes = data.class_order || ["Very Bad", "Bad", "Neutral", "Good", "Very Good"];
  if (!reviews.length) {
    box.innerHTML = `<div class="detail-section-head"><h3>Customer reviews</h3></div><p class="analysis-unavailable">Foodi has ratings for this restaurant, but no written reviews were available.</p>`;
    return;
  }
  const counts = Object.fromEntries(classes.map(label => [label, 0]));
  reviews.forEach(row => counts[row.label] = (counts[row.label] || 0) + 1);
  const positiveCount = (counts["Good"] || 0) + (counts["Very Good"] || 0);
  const negativeCount = (counts["Bad"] || 0) + (counts["Very Bad"] || 0);
  const positivePct = Math.round(positiveCount * 100 / reviews.length);
  const negativePct = Math.round(negativeCount * 100 / reviews.length);
  const mismatchRows = reviews.filter(row => {
    if (row.stars === null || row.stars === undefined || row.stars === "") return false;
    const stars = Number(row.stars);
    return Number.isFinite(stars) && ((stars >= 4 && ["Very Bad", "Bad"].includes(row.label)) || (stars <= 2 && ["Good", "Very Good"].includes(row.label)));
  });
  const moodScore = Math.round(reviews.reduce((sum, row) => sum + Math.max(0, classes.indexOf(row.label)), 0) / reviews.length * 25);
  const distribution = classes.map(label => {
    const count = counts[label] || 0;
    const pct = Math.round(count * 100 / reviews.length);
    return `<div class="mood-row"><span>${escapeHtml(friendlyMood(label))}</span><div class="mood-track"><i style="width:${pct}%"></i></div><b>${pct}%</b></div>`;
  }).join("");
  const wordSummary = summarizeCardAnalysis(data);
  const wordList = words => words.length
    ? words.map(item => `<span class="review-insight-word">${escapeHtml(item.word)}</span>`).join("")
    : '<small class="review-insight-empty">Not enough clear reviews yet.</small>';
  const wordInsights = `<div class="inference-section"><h3>Words customers use</h3><div class="review-word-columns"><section class="review-word-group good"><h4>Top good words</h4><div>${wordList(wordSummary.goodWords)}</div></section><section class="review-word-group bad"><h4>Top bad words</h4><div>${wordList(wordSummary.badWords)}</div></section></div><p class="trend-caption">These words are commonly linked to positive or negative feedback in the reviews checked.</p></div>`;
  const snippets = reviews.slice(0, 8).map((row, index) => {
    const negative = ["Very Bad", "Bad"].includes(row.label);
    const positive = ["Good", "Very Good"].includes(row.label);
    const stars = Number(row.stars);
    const mismatch = row.stars !== null && row.stars !== undefined && row.stars !== "" && Number.isFinite(stars) && ((stars >= 4 && negative) || (stars <= 2 && positive));
    const date = row.createdAt ? new Date(row.createdAt).toLocaleDateString() : "Date unavailable";
    const shownStars = row.stars === null || row.stars === undefined || row.stars === "" ? "not provided" : row.stars;
    return `<article class="inference-review"><div class="inference-review-head"><span>Review ${index + 1} | ${escapeHtml(date)} | ${escapeHtml(shownStars)} stars</span><b class="class-label ${negative ? "negative" : positive ? "positive" : ""}">${escapeHtml(friendlyMood(row.label))}</b></div><p>${escapeHtml(row.text)}</p>${mismatch ? '<small>The written review does not seem to match its star rating.</small>' : ""}</article>`;
  }).join("");
  const monthGroups = new Map();
  reviews.forEach(row => {
    if (!row.createdAt) return;
    const date = new Date(row.createdAt);
    if (!Number.isFinite(date.getTime())) return;
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    if (!monthGroups.has(key)) monthGroups.set(key, { total: 0, positive: 0 });
    const group = monthGroups.get(key);
    group.total += 1;
    if (["Good", "Very Good"].includes(row.label)) group.positive += 1;
  });
  const trend = [...monthGroups.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-6);
  const trendHtml = trend.length > 1 ? `<div class="inference-section"><h3>Recent feedback over time</h3><div class="review-trend">${trend.map(([month, group]) => {
    const pct = Math.round(group.positive * 100 / group.total);
    const label = new Date(`${month}-01T00:00:00`).toLocaleDateString(undefined, { month: "short", year: "2-digit" });
    return `<div class="review-trend-item"><div class="review-trend-bar" style="height:${Math.max(12, pct)}%" title="${pct}% positive; ${group.total} reviews"><b>${pct}%</b></div><small>${escapeHtml(label)}</small><small>${group.total} reviews</small></div>`;
  }).join("")}</div><p class="trend-caption">Share of written reviews with a positive mood for each month.</p></div>` : "";
  const average = Number(data.rating_summary?.averageRating);
  box.innerHTML = `<div class="detail-section-head"><h3>Customer reviews</h3><small>${reviews.length} recent written reviews</small></div><div class="inference-summary"><div class="inference-summary-kpi"><span>Foodi star rating</span><b>${Number.isFinite(average) ? average.toFixed(2) : "?"} &#9733;</b></div><div class="inference-summary-kpi"><span>Reviews checked</span><b>${reviews.length}</b></div><div class="inference-summary-kpi"><span>Positive reviews</span><b>${positivePct}%</b></div><div class="inference-summary-kpi"><span>Star rating differences</span><b>${mismatchRows.length}</b></div><div class="inference-summary-kpi"><span>Overall review mood</span><b>${moodScore}/100</b></div><div class="inference-summary-kpi"><span>Negative reviews</span><b>${negativePct}%</b></div></div><div class="inference-section"><h3>Review mood breakdown</h3><div class="mood-rows">${distribution}</div></div>${wordInsights}${trendHtml}<div class="inference-section"><h3>Recent written reviews</h3><div class="inference-review-list">${snippets}</div></div><div class="inference-footnote">This summary uses recent written reviews from Foodi. Its star rating is shown separately. Review text is only used to prepare this view and is not saved.</div>`;
}

function closeOnEscape(e) { if (e.key === "Escape") closeDetail(); }
function closeDetail() { detailRequestSerial += 1; $("#detail-root").innerHTML = ""; document.removeEventListener("keydown", closeOnEscape); }

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') runReviewAnalysisQueue();
});

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}
initializeMaps();
setPin({ lat: dhaka[0], lng: dhaka[1] }, "Dhaka starting point");

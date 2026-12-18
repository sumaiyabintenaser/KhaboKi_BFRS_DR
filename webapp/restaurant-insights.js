/* Summaries of the loaded review sample only. No network requests or inference. */
const COMPLAINT_THEMES = {
  "Taste": ["taste", "tasty", "bland", "salty", "salt", "spicy", "raw", "stale", "cold", "thanda", "jhal", "lobon", "স্বাদ", "ঠান্ডা", "লবণ", "কাঁচা"],
  "Delivery and time": ["delivery", "late", "slow", "delay", "time", "deri", "দেরি", "ডেলিভারি", "সময়", "সময়"],
  "Price": ["price", "expensive", "cost", "money", "overpriced", "taka", "dam", "দাম", "টাকা"],
  "Packaging": ["packaging", "package", "packed", "packet", "leak", "leaking", "spilled", "প্যাকেট", "প্যাকেজিং"],
  "Quantity": ["quantity", "portion", "small", "size", "kom", "poriman", "পরিমাণ", "কম"],
  "Service": ["service", "staff", "rude", "behavior", "behaviour", "missing", "wrong", "সার্ভিস", "ব্যবহার"],
};

function calculateRestaurantInsights(reviews) {
  const valid = reviews.filter(r => SCORE[r.label]);
  const counts = Object.fromEntries(CLASS_ORDER.map(label => [label, 0]));
  const liked = new Map(), complaints = new Map();
  const themes = Object.fromEntries(Object.keys(COMPLAINT_THEMES).map(theme => [theme, 0]));
  let mismatches = 0, rated = 0, explained = 0;
  valid.forEach(review => {
    counts[review.label]++;
    const score = SCORE[review.label], stars = restaurantNumber(review.stars);
    if (stars != null && stars >= 1 && stars <= 5) {
      rated++;
      if ((stars >= 4 && score <= 2) || (stars <= 2 && score >= 4)) mismatches++;
    }
    const explanation = review.explanation;
    if (!explanation || explanation.target !== review.label || !Array.isArray(explanation.words)) return;
    explained++;
    // Effect is support for the TARGET class, not a positive/negative sentiment score.
    // Positive effects on a Bad/Very Bad prediction are complaint signals.
    if (score === 3) return;
    const words = new Set(explanation.words.filter(w => Number(w.effect) >= .02)
      .map(w => String(w.word || "").toLocaleLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
      .filter(Boolean));
    const counter = score >= 4 ? liked : complaints;
    words.forEach(word => counter.set(word, (counter.get(word) || 0) + 1));
    if (score <= 2) Object.entries(COMPLAINT_THEMES).forEach(([theme, keywords]) => {
      if (keywords.some(word => words.has(word))) themes[theme]++;
    });
  });
  const n = valid.length, positive = counts.Good + counts["Very Good"], negative = counts.Bad + counts["Very Bad"];
  const dated = valid.filter(r => reviewDate(r) != null).sort((a, b) => reviewDate(a) - reviewDate(b));
  let trend = "Not enough dated reviews", delta = null;
  const half = Math.floor(dated.length / 2);
  if (half >= 3 && reviewDate(dated[half - 1]) < reviewDate(dated[dated.length - half])) {
    const mean = rows => rows.reduce((sum, r) => sum + SCORE[r.label], 0) / rows.length;
    delta = mean(dated.slice(-half)) - mean(dated.slice(0, half));
    trend = delta > .25 ? "Improving" : delta < -.25 ? "Getting worse" : "Stable";
  }
  const rankWords = counter => [...counter].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6);
  const priority = reviews.map((review, index) => ({ review, index }))
    .filter(({ review }) => SCORE[review.label] <= 2 && Number(review.confidence) >= .7)
    .sort((a, b) => SCORE[a.review.label] - SCORE[b.review.label] || b.review.confidence - a.review.confidence).slice(0, 3);
  return { n, counts, positive, negative, mean: n ? valid.reduce((sum, r) => sum + SCORE[r.label], 0) / n : null,
    liked: rankWords(liked), complaints: rankWords(complaints), themes, mismatches, rated, explained,
    trend, delta, dated: dated.length, half, priority,
    topics: extractReviewTopics(reviews),
    disagreements: reviews.map((review, index) => ({review, index})).filter(({review}) => {
      const stars = restaurantNumber(review.stars), score = SCORE[review.label];
      return stars >= 1 && stars <= 5 && ((stars >= 4 && score <= 2) || (stars <= 2 && score >= 4));
    }) };
}

function renderRestaurantInsights() {
  const root = $("#restaurant-insights");
  const s = calculateRestaurantInsights(activeRestaurantReviews);
  if (!s.n) { root.classList.add("hidden"); root.replaceChildren(); return; }
  const words = items => items.length ? `<div class="insight-words">${items.map(([word, count]) => `<span>${esc(word)} <small>×${count}</small></span>`).join("")}</div>` : `<p class="muted">Not enough explanation evidence in this sample.</p>`;
  const verdict = s.positive > s.n / 2 ? `Mostly positive feedback — ${s.positive} of ${s.n} reviews are positive.` :
    s.negative > s.n / 2 ? `Mostly unhappy feedback — ${s.negative} of ${s.n} reviews are negative.` :
      `No clear consensus — ${s.positive} positive, ${s.negative} negative and ${s.counts.Neutral} neutral reviews.`;
  const quote = (index, excerpt) => `<blockquote>${esc(excerpt.length > 220 ? excerpt.slice(0, 220) + '…' : excerpt)}</blockquote><button class="text-btn" data-show-review="${index}">Show review</button>`;
  const topics = (items, owner = false) => items.length ? items.slice(0, 3).map(topic => `<article class="feedback-topic"><div class="feedback-topic-title"><strong>${esc(topic.name)}</strong><span>${topic.evidence.length} of ${s.n} reviews</span></div>${owner ? `<p><b>Suggested check:</b> ${esc(topic.action)}</p>` : ''}${quote(topic.evidence[0].index, topic.evidence[0].excerpt)}${topic.evidence.length > 1 ? `<details><summary>See ${topic.evidence.length - 1} more supporting review${topic.evidence.length > 2 ? 's' : ''}</summary>${topic.evidence.slice(1).map(e => quote(e.index, e.excerpt)).join('')}</details>` : ''}</article>`).join('') : `<p class="muted">No clear topic could be identified. Read the comments below before drawing conclusions.</p>`;
  const trend = s.delta == null ? "Not enough dated feedback to compare yet." : s.trend === "Improving" ? "Newer reviews sound more positive." : s.trend === "Getting worse" ? "Newer reviews sound less positive." : "Newer and older reviews sound similar.";
  const signals = `<details class="insight-details"><summary>Words behind the mood predictions</summary><h4>In positive reviews</h4>${words(s.liked)}<h4>In negative reviews</h4>${words(s.complaints)}<button class="text-btn" data-insight-about>How to read these words</button></details>`;
  const generalFeedback = positive => {
    const index = activeRestaurantReviews.findIndex(r => positive ? SCORE[r.label] >= 4 : SCORE[r.label] <= 2);
    return index < 0 ? '' : `<article class="feedback-topic"><strong>${positive ? 'A positive comment' : 'An unhappy comment'}</strong>${quote(index, String(activeRestaurantReviews[index].text))}</article>`;
  };
  root.innerHTML = `<div class="insight-tabs" role="tablist" aria-label="Review insights">
    <button id="customer-insight-tab" role="tab" aria-selected="true" aria-controls="customer-insight" data-insight-tab="customer">🍽️ For customers</button>
    <button id="owner-insight-tab" role="tab" aria-selected="false" aria-controls="owner-insight" data-insight-tab="owner" tabindex="-1">📊 For restaurant owners</button>
  </div>
  <section id="customer-insight" class="insight-card customer-insight" role="tabpanel" aria-labelledby="customer-insight-tab">
    <h3>What are customers saying?</h3><div><strong class="insight-score" aria-label="${s.mean.toFixed(1)} out of 5"><span id="insight-score-value" aria-hidden="true">${s.mean.toFixed(1)}</span></strong> <span>/ 5 text-based review score</span></div>
    <p>${esc(verdict)}</p>
    <div class="insight-stack" aria-label="Mood breakdown">${CLASS_ORDER.map(c => `<span data-share="${100 * s.counts[c] / s.n}" style="width:${100 * s.counts[c] / s.n}%;background:${COLORS[c]}" title="${c}: ${s.counts[c]}"></span>`).join("")}</div>
    <div class="legend">${CLASS_ORDER.map(c => `<span><i style="background:${COLORS[c]}"></i>${c}: ${s.counts[c]}</span>`).join("")}</div>
    <h4>What people liked</h4>${topics(s.topics.praise)}${!s.topics.praise.length ? generalFeedback(true) : ''}
    <h4>What to watch for</h4>${topics(s.topics.concern)}${!s.topics.concern.length ? generalFeedback(false) : ''}
    <h4>Is feedback changing?</h4><p>${trend}</p>${s.delta != null ? `<p class="insight-note">Comparing the ${s.half} newest with the ${s.half} oldest dated reviews in this sample.</p>` : ''}
    ${signals}
  </section>
  <section id="owner-insight" class="insight-card owner-insight hidden" role="tabpanel" aria-labelledby="owner-insight-tab">
    <h3>Where should I focus?</h3><div><strong class="insight-score">${s.negative} of ${s.n}</strong> reviews sound unhappy (${Math.round(100 * s.negative / s.n)}%).</div>
    <h4>Issues to check first</h4><p class="insight-note">Most-mentioned concerns first, including concerns within otherwise positive reviews.</p>${topics(s.topics.concern, true)}
    <h4>Keep doing well</h4>${topics(s.topics.praise.slice(0, 1))}
    <h4>Reviews to respond to first</h4>${s.priority.length ? `<ol class="insight-priority">${s.priority.map(({review, index}) => `<li><span>${SCORE[review.label] === 1 ? 'Strongly unhappy feedback' : 'Unhappy feedback'}</span>${quote(index, String(review.text))}</li>`).join("")}</ol>` : `<p class="muted">No clearly negative reviews were selected for this list. You can still check all comments below.</p>`}
    <details class="insight-details"><summary>When stars and words disagree (${s.mismatches})</summary><p>${s.rated ? `${s.mismatches} of ${s.rated} rated reviews have opposing stars and text. Read both before deciding how to respond.` : 'No provider star ratings are available to compare.'}</p>${s.disagreements.map(({review,index}) => `<p><strong>${'⭐'.repeat(Math.round(Number(review.stars)))} · ${SCORE[review.label] <= 2 ? 'Unhappy words despite high stars' : 'Positive words despite low stars'}</strong></p>${quote(index,String(review.text))}`).join('')}</details>
    ${signals}
  </section>`;
  root.classList.remove("hidden");
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const score = { value: 0 }, scoreElement = $("#insight-score-value");
    anime({ targets: score, value: s.mean, duration: 850, easing: "easeOutExpo", update: () => { scoreElement.textContent = score.value.toFixed(1); } });
    $$(".insight-stack span", root).forEach(el => anime({ targets: el, width: [0, `${el.dataset.share}%`], duration: 700, easing: "easeOutCubic" }));
  }
}

function selectInsightTab(name) {
  $$("[data-insight-tab]").forEach(button => {
    const selected = button.dataset.insightTab === name;
    button.setAttribute("aria-selected", String(selected)); button.tabIndex = selected ? 0 : -1;
  });
  $("#customer-insight").classList.toggle("hidden", name !== "customer");
  $("#owner-insight").classList.toggle("hidden", name !== "owner");
}

function initRestaurantInsights() {
  const root = $("#restaurant-insights");
  root.addEventListener("click", event => {
    if (event.target.closest("[data-insight-about]")) openAbout();
    const tab = event.target.closest("[data-insight-tab]");
    if (tab) selectInsightTab(tab.dataset.insightTab);
    const show = event.target.closest("[data-show-review]");
    if (!show) return;
    const index = Number(show.dataset.showReview), review = activeRestaurantReviews[index];
    if (!review) return;
    resetReviewFilters();
    // Use the selected review's mood so Bad reviews are not hidden by Very Bad.
    $("#review-mood").value = review.label;
    $("#review-sort").value = "negative";
    $("#review-mood").dispatchEvent(new Event("change", { bubbles: true }));
    const target = $(`[data-review-index="${index}"]`, $("#restaurant-reviews"));
    target?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" }); target?.focus({ preventScroll: true });
  });
  root.addEventListener("keydown", event => {
    if (!event.target.matches("[data-insight-tab]") || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const name = event.key === "Home" ? "customer" : event.key === "End" ? "owner" : event.target.dataset.insightTab === "customer" ? "owner" : "customer";
    selectInsightTab(name); $(`[data-insight-tab="${name}"]`).focus();
  });
}

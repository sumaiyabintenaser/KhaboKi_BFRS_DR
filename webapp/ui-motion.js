/* KhaboKi motion layer. Loaded after app.js; presentation only.
   Native <select> elements stay the source of truth: the custom dropdowns write to them and dispatch the
   normal "change" event, so every filter handler in app.js keeps working unchanged. */
(() => {
  "use strict";
  const ease = "cubicBezier(.2, .8, .2, 1)";
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const clearInline = els => [].concat(els).forEach(el => { el.style.transform = ""; el.style.opacity = ""; });

  /* ---------------- animated custom dropdowns ---------------- */
  const valueDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  let openMenu = null;

  function closeMenu(instant) {
    if (!openMenu) return;
    const { menu, wrap } = openMenu;
    openMenu = null;
    wrap.classList.remove("open");
    wrap.querySelector(".kk-trigger").setAttribute("aria-expanded", "false");
    if (instant || reduced) { menu.remove(); return; }
    anime.remove(menu);
    anime({ targets: menu, opacity: [1, 0], scaleY: [1, .85], translateY: [0, -6], duration: 160, easing: "easeInQuad", complete: () => menu.remove() });
  }

  function enhanceSelect(sel) {
    if (sel.dataset.kk) return;
    sel.dataset.kk = "1";
    const wrap = document.createElement("div");
    wrap.className = "kk-select";
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "kk-trigger";
    trigger.setAttribute("aria-haspopup", "listbox");
    trigger.setAttribute("aria-expanded", "false");
    trigger.setAttribute("aria-label", sel.getAttribute("aria-label") || sel.closest("label")?.firstChild?.textContent?.trim() || "Choose");
    trigger.innerHTML = '<span class="kk-label"></span><span class="kk-chevron" aria-hidden="true">▾</span>';
    sel.parentNode.insertBefore(wrap, sel);
    wrap.append(sel, trigger);
    sel.classList.add("kk-select-native");
    sel.tabIndex = -1;

    const sync = () => {
      const opt = sel.options[sel.selectedIndex];
      trigger.querySelector(".kk-label").textContent = opt ? opt.text : "";
      wrap.classList.toggle("active", !!sel.value && sel.value !== "default");
    };
    // Reflect programmatic changes (e.g. the reset buttons in app.js assign .value directly).
    Object.defineProperty(sel, "value", {
      configurable: true,
      get() { return valueDesc.get.call(this); },
      set(v) { valueDesc.set.call(this, v); sync(); }
    });
    sel.addEventListener("change", sync);
    sync();

    function choose(i) {
      if (sel.selectedIndex !== i) {
        sel.selectedIndex = i;
        sync();
        sel.dispatchEvent(new Event("change", { bubbles: true }));
        if (!reduced) anime({ targets: trigger, scale: [.96, 1], duration: 380, easing: "easeOutBack" });
      }
      closeMenu();
      trigger.focus();
    }

    function open() {
      if (openMenu && openMenu.wrap === wrap) { closeMenu(); return; }
      closeMenu(true);
      const menu = document.createElement("div");
      menu.className = "kk-menu";
      menu.setAttribute("role", "listbox");
      [...sel.options].forEach((o, i) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "kk-option";
        b.setAttribute("role", "option");
        b.setAttribute("aria-selected", String(i === sel.selectedIndex));
        if (sel.id === "review-mood" && o.value) b.dataset.mood = o.value;
        if (sel.id === "restaurant-provider" && o.value) b.dataset.provider = o.value;
        b.innerHTML = '<span class="kk-dot"></span><span></span>';
        b.lastChild.textContent = o.text;
        b.addEventListener("click", e => { e.stopPropagation(); choose(i); });
        menu.append(b);
      });
      document.body.append(menu);
      const r = trigger.getBoundingClientRect();
      const below = window.innerHeight - r.bottom;
      menu.style.minWidth = `${Math.max(r.width, 180)}px`;
      menu.style.left = `${Math.min(r.left, window.innerWidth - Math.max(r.width, 180) - 8)}px`;
      if (below < 220 && r.top > below) { menu.style.bottom = `${window.innerHeight - r.top + 6}px`; menu.style.transformOrigin = "bottom center"; }
      else menu.style.top = `${r.bottom + 6}px`;
      wrap.classList.add("open");
      trigger.setAttribute("aria-expanded", "true");
      openMenu = { menu, wrap, choose, focus: Math.max(sel.selectedIndex, 0) };
      const opts = $$(".kk-option", menu);
      opts[openMenu.focus]?.classList.add("kk-focus");
      opts[openMenu.focus]?.scrollIntoView({ block: "nearest" });
      if (reduced) { menu.style.opacity = 1; opts.forEach(o => (o.style.opacity = 1)); return; }
      anime({ targets: menu, opacity: [0, 1], scaleY: [.7, 1], translateY: [-8, 0], duration: 320, easing: ease });
      anime({ targets: opts, opacity: [0, 1], translateX: [-10, 0], delay: anime.stagger(28, { start: 60 }), duration: 300, easing: ease });
    }

    trigger.addEventListener("click", e => { e.stopPropagation(); open(); });
    trigger.addEventListener("keydown", e => {
      if (!openMenu || openMenu.wrap !== wrap) {
        if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); open(); }
        return;
      }
      const opts = $$(".kk-option", openMenu.menu);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        opts[openMenu.focus]?.classList.remove("kk-focus");
        openMenu.focus = (openMenu.focus + (e.key === "ArrowDown" ? 1 : -1) + opts.length) % opts.length;
        opts[openMenu.focus].classList.add("kk-focus");
        opts[openMenu.focus].scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(openMenu.focus); }
      else if (e.key === "Escape" || e.key === "Tab") closeMenu();
    });
  }

  document.addEventListener("click", () => closeMenu());
  window.addEventListener("resize", () => closeMenu(true));
  document.addEventListener("scroll", e => { if (openMenu && !openMenu.menu.contains(e.target)) closeMenu(true); }, true);
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeMenu(); });

  /* ---------------- "More filters" disclosure: animated height ---------------- */
  function animateDetails(details) {
    const summary = details.querySelector("summary");
    const body = [...details.children].filter(c => c !== summary);
    summary.addEventListener("click", e => {
      if (reduced) return;
      e.preventDefault();
      if (details.dataset.busy) return;
      details.dataset.busy = "1";
      const start = details.offsetHeight;
      const opening = !details.open;
      if (opening) details.open = true;
      const end = opening ? details.scrollHeight : summary.offsetHeight + 12;
      details.style.overflow = "hidden";
      anime({
        targets: details, height: [start, end], duration: opening ? 380 : 300, easing: opening ? ease : "easeInQuad",
        complete: () => {
          if (!opening) details.open = false;
          details.style.height = ""; details.style.overflow = ""; delete details.dataset.busy;
        }
      });
      if (opening) anime({ targets: body.flatMap(b => b.matches(".restaurant-filter-grid") ? [...b.children] : [b]),
        opacity: [0, 1], translateY: [10, 0], delay: anime.stagger(55, { start: 80 }), duration: 380, easing: ease,
        complete: a => clearInline(a.animatables.map(x => x.target)) });
    });
  }

  /* ---------------- list entry animations ---------------- */
  function staggerIn(container, selector, from = 16) {
    const items = $$(selector, container).slice(0, 30);
    if (!items.length || reduced) return;
    anime.remove(items);
    anime({ targets: items, opacity: [0, 1], translateY: [from, 0], scale: [.97, 1], delay: anime.stagger(40), duration: 420, easing: ease,
      complete: () => clearInline(items) });
  }

  function watchList(id, selector) {
    const el = document.getElementById(id);
    if (!el) return;
    let queued = false;
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; staggerIn(el, selector); });
    }).observe(el, { childList: true });
  }

  /* status pill: small pop whenever its text changes */
  function watchStatus(id) {
    const el = document.getElementById(id);
    if (!el) return;
    new MutationObserver(() => {
      el.style.display = el.textContent.trim() ? "" : "none";
      if (!reduced && el.textContent.trim()) anime({ targets: el, scale: [.9, 1], opacity: [.4, 1], duration: 380, easing: "easeOutBack" });
    }).observe(el, { childList: true, characterData: true, subtree: true });
    el.style.display = el.textContent.trim() ? "" : "none";
  }

  /* panels revealed by removing .hidden slide/fade in */
  function watchReveal(id, fromX) {
    const el = document.getElementById(id);
    if (!el) return;
    let wasHidden = el.classList.contains("hidden");
    new MutationObserver(() => {
      const hidden = el.classList.contains("hidden");
      if (wasHidden && !hidden && !reduced) {
        anime.remove(el);
        anime({ targets: el, opacity: [0, 1], translateX: [fromX, 0], duration: 460, easing: ease, complete: () => clearInline(el) });
        const parts = $$(":scope > *", el);
        anime({ targets: parts, opacity: [0, 1], translateY: [12, 0], delay: anime.stagger(60, { start: 120 }), duration: 380, easing: ease,
          complete: () => clearInline(parts) });
      }
      wasHidden = hidden;
    }).observe(el, { attributes: true, attributeFilter: ["class"] });
  }

  function watchFilters(id) {
    const el = document.getElementById(id);
    if (!el) return;
    let wasHidden = el.classList.contains("hidden");
    new MutationObserver(() => {
      const hidden = el.classList.contains("hidden");
      if (wasHidden && !hidden && !reduced) {
        const parts = [el, ...$$(".restaurant-filter-grid > label, .review-search", el)];
        anime({ targets: parts, opacity: [0, 1], translateY: [10, 0], delay: anime.stagger(50), duration: 360, easing: ease, complete: () => clearInline(parts) });
      }
      wasHidden = hidden;
    }).observe(el, { attributes: true, attributeFilter: ["class"] });
  }

  /* button press feedback for every text button / chip / fab */
  function pressFeedback() {
    document.addEventListener("pointerdown", e => {
      const b = e.target.closest(".text-btn, .chip, .fab, .icon-btn, .kk-trigger");
      if (!b || reduced) return;
      anime.remove(b);
      anime({ targets: b, scale: [1, .93, 1], duration: 320, easing: "easeOutQuad", complete: () => (b.style.transform = "") });
    });
  }

  /* left panel entrance after the splash */
  function entrance() {
    const panel = $("#restaurants");
    if (!panel || reduced) return;
    panel.style.opacity = "0";
    const go = () => {
      anime({ targets: panel, opacity: [0, 1], translateX: [-40, 0], duration: 620, delay: 200, easing: ease, complete: () => clearInline(panel) });
      const parts = $$(":scope > *:not(#restaurant-list)", panel);
      anime({ targets: parts, opacity: [0, 1], translateY: [12, 0], delay: anime.stagger(60, { start: 360 }), duration: 420, easing: ease,
        complete: () => clearInline(parts) });
    };
    const t0 = Date.now();
    (function wait() {
      const s = document.getElementById("splash");
      const gone = !s || !s.isConnected || getComputedStyle(s).display === "none" || getComputedStyle(s).visibility === "hidden" || +getComputedStyle(s).opacity < .05;
      if (gone || Date.now() - t0 > 6000) go(); else setTimeout(wait, 80);
    })();
  }


  /* Provider text sometimes carries U+FFFC (object replacement) or broken surrogate halves where an emoji/sticker was
     stripped upstream; they render as empty boxes. Remove them from what is displayed (the analysed text is unchanged). */
  const JUNK = /[￼�]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
  function cleanText(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (JUNK.test(n.nodeValue)) { JUNK.lastIndex = 0; n.nodeValue = n.nodeValue.replace(JUNK, ""); }
      JUNK.lastIndex = 0;
    }
  }
  function watchText(id) {
    const el = document.getElementById(id);
    if (!el) return;
    cleanText(el);
    new MutationObserver(() => cleanText(el)).observe(el, { childList: true, subtree: true });
  }

  function init() {
    if (!window.anime) return;
    $$(".restaurant-panel select, .restaurant-detail select").forEach(enhanceSelect);
    $$("details.restaurant-more-filters").forEach(animateDetails);
    watchList("restaurant-list", ".restaurant-card");
    watchStatus("restaurant-status");
    ["restaurant-reviews", "restaurant-list", "single-result", "multi-result"].forEach(watchText);
    watchReveal("restaurant-detail", 40);
    watchFilters("review-filters");
    pressFeedback();
    entrance();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

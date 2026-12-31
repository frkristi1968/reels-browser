/* Reels Browser — local DOM filter. No network requests or credential access.
 * Detection is intentionally conservative and depends on the web layout.
 */
(function () {
  "use strict";
  if (window.__reelsBrowserV1 && window.__reelsBrowserV1.version === 1) return;
  const AD_LABELS = new Set([
    "sponsored", "sponset", "sponsede", "annonse", "advertisement",
    "gesponsert", "sponsorisé", "patrocinado", "sponsrad",
    "sponsoreret", "sponsoroitu", "sponsorizzato", "gesponsord"
  ]);
  const ROOT_SELECTOR = 'article,[role="article"],[data-testid="reel-card"],[data-testid="feed-post"]';
  const EXCLUDED = '[data-testid*="caption" i],[data-testid*="comment" i],[aria-label="Comments"],[role="dialog"],textarea,input,[contenteditable="true"]';
  const MARKERS = 'span,a,button,div,[aria-label],[data-sponsored],[data-ad]';
  const STYLE_ID = "rb_local_filter_style_v1";
  const CLASS_REEL = "rb-v1-reel-ad";
  const CLASS_FEED = "rb-v1-feed-ad";
  const CLASS_NAV = "rb-v1-distraction";
  const session = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  const counted = new Set();
  const serial = new WeakMap();
  const attempts = new WeakMap();
  const feedMedia = new WeakMap();
  let serialCounter = 0, count = 0, skipCount = 0;
  let enabled = true, hideMenus = true, scheduled = 0;
  let route = "", activeRoots = new Set(), navRoots = new Set();
  let lastScroll = 0;
  let observer = null;

  const normalized = value => String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
  function authVisible() {
    // Inspect only whether a visible authentication input exists. Do not read
    // usernames, passwords, codes, form values, cookies or stored credentials.
    const inputSelector = 'input[type="password"],input[autocomplete="one-time-code"],input[name="verificationCode" i],input[name="security_code" i],input[name="approvals_code" i],input[name="confirmationCode" i]';
    return [...document.querySelectorAll(inputSelector)].some(input => {
      const rect = input.getBoundingClientRect();
      const style = getComputedStyle(input);
      return rect.width > 0 && rect.height > 0 &&
        style.display !== "none" && style.visibility !== "hidden" &&
        !input.hidden;
    });
  }
  function mode() {
    // Some sign-in and challenge dialogs appear over the Reels/feed route.
    // Restore existing hidden elements instead of touching that dialog.
    if (authVisible()) return "other";
    const path = location.pathname.toLowerCase();
    if (/^\/reels(?:\/|$)/.test(path) || /^\/reel(?:\/|$)/.test(path)) return "reels";
    if (path === "/" || /^\/feed(?:\/|$)/.test(path)) return "feed";
    return "other";
  }
  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent =
      "." + CLASS_REEL + "{visibility:hidden!important;pointer-events:none!important;}" +
      "." + CLASS_FEED + "{display:none!important;}" +
      "." + CLASS_NAV + "{display:none!important;}";
    (document.head || document.documentElement).appendChild(style);
  }
  function hasExplicitFlag(el) {
    return /^(true|1|sponsored)$/i.test(el.getAttribute("data-sponsored") || "") ||
      /^(true|1|sponsored)$/i.test(el.getAttribute("data-ad") || "");
  }
  function label(el) {
    let matched = hasExplicitFlag(el) || AD_LABELS.has(normalized(el.getAttribute("aria-label")));
    // Only short, exact labels; never search the entire post or caption text.
    if (!matched && el.childElementCount === 0) {
      const text = el.textContent || "";
      matched = text.length < 40 && AD_LABELS.has(normalized(text));
    }
    return matched && !el.closest(EXCLUDED);
  }
  function videoCount(root) {
    return root.querySelectorAll("video").length;
  }
  function acceptableReel(root) {
    if (!root || root.matches('html,body,main,[role="main"],nav,[role="navigation"],[role="dialog"]')) return false;
    if (videoCount(root) !== 1) return false;
    const r = root.getBoundingClientRect();
    return r.width >= Math.min(window.innerWidth * .45, 260) &&
      r.height >= Math.min(window.innerHeight * .46, 350);
  }
  function reelRoot(marker) {
    const explicit = marker.closest(ROOT_SELECTOR);
    if (explicit && videoCount(explicit) === 1) return explicit;
    for (let p = marker.parentElement, i = 0; p && i < 13; p = p.parentElement, i++) {
      if (acceptableReel(p)) return p;
      if (p.matches('html,body,main,[role="main"]') || videoCount(p) > 1) break;
    }
    return null;
  }
  function rootFor(marker, kind) {
    if (kind === "reels") return reelRoot(marker);
    const root = marker.closest(ROOT_SELECTOR);
    if (!root) return null;
    if (hasExplicitFlag(marker) || marker.closest("header")) return root;
    // In the normal feed, only accept a label before the post's first media.
    // Captions/comments after the media are not ad labels.
    const media = root.querySelector("video,img,canvas");
    const remembered = feedMedia.get(root);
    const meaningfulMedia = [...root.querySelectorAll("video,img,canvas")].find(el =>
      el.tagName === "VIDEO" || el.tagName === "CANVAS" ||
      (el.getAttribute("width") && Number(el.getAttribute("width")) > 100) ||
      (el.naturalWidth > 100 && el.getBoundingClientRect().width > 100) ||
      (el.getBoundingClientRect().width > 100)
    ) || (remembered && root.contains(remembered) ? remembered : media);
    if (meaningfulMedia) feedMedia.set(root, meaningfulMedia);
    if (meaningfulMedia && (marker.compareDocumentPosition(meaningfulMedia) & Node.DOCUMENT_POSITION_FOLLOWING)) return root;
    // Some layouts expose the ad label via accessibility metadata.
    if (AD_LABELS.has(normalized(marker.getAttribute("aria-label")))) return root;
    return null;
  }
  function rootKey(root) {
    for (const a of root.querySelectorAll('a[href*="/reel/"],a[href*="/p/"]')) {
      try {
        const url = new URL(a.getAttribute("href"), location.href);
        if (/^\/(?:reel|p)\/[^/]+\/?$/.test(url.pathname)) return "post:" + url.pathname.replace(/\/$/, "");
      } catch (_) {}
    }
    const stable = root.getAttribute("data-post-id") || root.getAttribute("data-media-id");
    if (stable) return "media:" + stable;
    const video = root.querySelector("video");
    const src = video && (video.getAttribute("src") || video.currentSrc);
    if (src && !src.startsWith("blob:") && !src.startsWith("data:")) return "video:" + src.split("?")[0];
    if (!serial.has(root)) serial.set(root, ++serialCounter);
    return "element:" + serial.get(root);
  }
  function clearAd(root) {
    root.classList.remove(CLASS_REEL, CLASS_FEED);
    attempts.delete(root);
  }
  function pause(root) {
    for (const video of root.querySelectorAll("video")) {
      try { if (!video.paused) video.pause(); } catch (_) {}
    }
  }
  function mark(root, kind) {
    const key = rootKey(root);
    if (!counted.has(key)) {
      counted.add(key);
      count++;
    }
    root.classList.toggle(CLASS_REEL, kind === "reels");
    root.classList.toggle(CLASS_FEED, kind === "feed");
    pause(root);
  }
  function visibleReel(root) {
    const r = root.getBoundingClientRect();
    const midpoint = window.innerHeight * .5;
    return r.height > 0 && r.top < midpoint && r.bottom > midpoint && r.right > 0 && r.left < window.innerWidth;
  }
  function findScrollable(root) {
    for (let p = root.parentElement; p && p !== document.body; p = p.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight + 4) return p;
    }
    return document.scrollingElement || document.documentElement;
  }
  function cardForVideo(video) {
    const explicit = video.closest(ROOT_SELECTOR);
    if (explicit && videoCount(explicit) === 1) return explicit;
    for (let p = video.parentElement, i = 0; p && i < 12; p = p.parentElement, i++) {
      if (acceptableReel(p)) return p;
      if (p.matches('main,[role="main"],body,html') || videoCount(p) > 1) break;
    }
    return video;
  }
  function skip(root) {
    const now = Date.now();
    if (now - lastScroll < 900) return;
    const previous = attempts.get(root) || { key: rootKey(root), count: 0, time: 0 };
    const key = rootKey(root);
    const attempt = previous.key === key ? previous : { key, count: 0, time: 0 };
    if (attempt.count >= 3 || now - attempt.time < 1000) return;
    const box = root.getBoundingClientRect();
    const scroller = findScrollable(root);
    const isDocument = scroller === document.scrollingElement || scroller === document.documentElement;
    const remaining = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
    const next = [...document.querySelectorAll("video")]
      .filter(v => !root.contains(v) && ![...activeRoots].some(ad => ad.contains(v)))
      .map(cardForVideo)
      .filter((r, i, arr) => arr.indexOf(r) === i &&
        !activeRoots.has(r) &&
        (isDocument || scroller.contains(r)) &&
        r.getBoundingClientRect().top > box.top + 30)
      .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0];
    // Do not count a skip when there is nowhere to scroll (e.g. a lone Reel).
    if (!next && remaining < 4) return;
    lastScroll = now;
    attempts.set(root, { key, count: attempt.count + 1, time: now });
    if (attempt.count === 0) skipCount++;
    if (next) {
      next.scrollIntoView({ behavior: "auto", block: "start", inline: "nearest" });
    } else {
      const step = Math.max(100, Math.min(box.height, scroller.clientHeight || window.innerHeight));
      if (isDocument) window.scrollBy({ top: step, left: 0, behavior: "auto" });
      else scroller.scrollBy({ top: step, left: 0, behavior: "auto" });
    }
  }
  function updateNav(kind) {
    const next = new Set();
    if (hideMenus && (kind === "reels" || kind === "feed")) {
      for (const nav of document.querySelectorAll('nav,[role="navigation"]')) {
        if (nav.closest(ROOT_SELECTOR) || nav.querySelector("video,article,form,input")) continue;
        const links = [...nav.querySelectorAll("a[href]")].map(a => {
          try { return new URL(a.getAttribute("href"), location.href).pathname; } catch (_) { return ""; }
        });
        const targets = ["/explore", "/direct", "/reels", "/accounts", "/notifications"];
        if (targets.filter(t => links.some(path => path === t || path.startsWith(t + "/"))).length >= 2) next.add(nav);
      }
    }
    for (const nav of navRoots) if (!next.has(nav)) nav.classList.remove(CLASS_NAV);
    for (const nav of next) nav.classList.add(CLASS_NAV);
    navRoots = next;
  }
  function scan() {
    if (!document.documentElement) return;
    if (location.pathname !== route) {
      for (const root of activeRoots) clearAd(root);
      activeRoots.clear();
      route = location.pathname;
    }
    ensureStyle();
    const kind = mode();
    updateNav(kind);
    const next = new Set();
    if (enabled && kind !== "other") {
      // Scan exact labels using the live DOM. This is a fallback heuristic,
      // not a claim to detect every ad or match Instagram's private API.
      for (const marker of document.querySelectorAll(MARKERS)) {
        if (!label(marker)) continue;
        const root = rootFor(marker, kind);
        if (root) next.add(root);
      }
    }
    for (const root of activeRoots) if (!next.has(root)) clearAd(root);
    for (const root of next) mark(root, kind);
    activeRoots = next;
    if (enabled && kind === "reels") {
      const current = [...next].find(visibleReel);
      if (current) skip(current);
    }
  }
  function schedule() {
    if (scheduled) return;
    scheduled = window.setTimeout(() => {
      scheduled = 0;
      try { scan(); } catch (_) { /* fail open; keep the web page usable */ }
    }, 180);
  }
  function configure(options) {
    if (!options) return;
    const newEnabled = options.enabled !== false;
    const newMenus = options.hideMenus !== false;
    if (newEnabled !== enabled || newMenus !== hideMenus) {
      enabled = newEnabled;
      hideMenus = newMenus;
      if (!enabled) {
        for (const root of activeRoots) clearAd(root);
        activeRoots.clear();
      }
      scan();
    }
  }
  function report() {
    return { version: 1, session, count, skipCount, mode: mode(), authVisible: authVisible(), active: enabled, hidden: activeRoots.size };
  }
  function start() {
    if (observer) return;
    observer = new MutationObserver(schedule);
    observer.observe(document.documentElement, {
      subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ["aria-label", "data-ad", "data-sponsored", "src", "href", "type", "autocomplete", "name", "hidden"]
    });
    window.addEventListener("scroll", schedule, { passive: true, capture: true });
    window.addEventListener("popstate", schedule);
    // Stop an automatically restarted hidden video.
    document.addEventListener("play", event => {
      if (enabled && event.target instanceof HTMLVideoElement &&
          event.target.closest("." + CLASS_REEL + ",." + CLASS_FEED)) {
        try { event.target.pause(); } catch (_) {}
      }
    }, true);
    window.setInterval(schedule, 900);
    schedule();
  }
  window.__reelsBrowserV1 = { version: 1, configure, report, scan };
  if (document.documentElement) start();
  else document.addEventListener("DOMContentLoaded", start, { once: true });
})();

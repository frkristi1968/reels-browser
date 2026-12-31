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
  // Exact disclosure phrases only: not generic hashtags, creator names or
  // discussion of AI. Meta may label AI-generated OR AI-assisted media.
  const AI_LABELS = new Set([
    "ai info", "ai-info", "ai information", "made with ai",
    "created with ai", "generated with ai", "imagined with ai",
    "ai-generated", "ai generated", "ki-info", "ki info", "ki-informasjon",
    "informasjon om ki", "laget med ki", "generert med ki", "ki-generert",
    "ki generert", "laget med kunstig intelligens", "generert med kunstig intelligens",
    "laget med ai", "ai-generert", "ai-informasjon", "ai-information",
    "ki-information", "ki-innhold", "ki innhold", "ai-innhold", "ai content", "info om ki", "info om ai", "ki-generert innhold",
    "ai-generert innhold", "ai-generated content", "ai generated content",
    "laget ved hjelp av ki", "laget ved hjelp av kunstig intelligens",
    "generert av ki", "opprettet med ki", "merket som ki-generert",
    "ki-merking", "ai label", "ai-merking", "ai details", "ki-detaljer",
    "skapat med ai", "gjort med ai", "lavet med ai",
    "mit ki erstellt", "créé avec l’ia", "créé avec l'ia", "creado con ia"
  ]);
  const ROOT_SELECTOR = 'article,[role="article"],[data-testid="reel-card"],[data-testid="feed-post"]';
  const EXCLUDED = '[data-testid*="caption" i],[data-testid*="comment" i],[aria-label="Comments"],[role="dialog"],textarea,input,[contenteditable="true"]';
  const MARKERS = 'span,a,button,div,[aria-label],[data-sponsored],[data-ad]';
  const AI_MARKERS = 'span,a,button,div,label,small,[aria-label],[title],[data-ai-generated],[data-testid]';
  const AI_EXCLUDED = EXCLUDED + ',nav,[role="navigation"],[aria-label="Kommentarer"],[aria-label="Comments"],[data-testid*="description" i],form';
  const STYLE_ID = "rb_local_filter_style_v1";
  const CLASS_REEL = "rb-v1-reel-ad";
  const CLASS_FEED = "rb-v1-feed-ad";
  const CLASS_AI_REEL = "rb-v1-reel-ai";
  const CLASS_AI_FEED = "rb-v1-feed-ai";
  const CLASS_NAV = "rb-v1-distraction";
  const session = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  const counted = new Set();
  const aiCounted = new Set();
  const serial = new WeakMap();
  const attempts = new WeakMap();
  const feedMedia = new WeakMap();
  let serialCounter = 0, count = 0, aiCount = 0, skipCount = 0;
  let enabled = true, aiEnabled = false, hideMenus = true, scheduled = 0;
  let route = "", activeRoots = new Set(), navRoots = new Set();
  let lastScroll = 0;
  let observer = null;
  let aiInspection = { candidates: 0, mapped: 0, unresolved: 0, hidden: 0 };
  // The diagnostic report exports only counts, never page text or post IDs.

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
      "." + CLASS_REEL + ",." + CLASS_AI_REEL + "{visibility:hidden!important;pointer-events:none!important;}" +
      "." + CLASS_FEED + ",." + CLASS_AI_FEED + "{display:none!important;}" +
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
  function aiFlag(el) {
    return /^(true|1)$/i.test(el.getAttribute("data-ai-generated") || "");
  }
  function normalizeAI(value) {
    // Invisible formatting, narrow no-break spaces and typographic dashes
    // occur in compact localized disclosure chips.
    return String(value || "").normalize("NFKC")
      .replace(/[\u200B-\u200F\u2060\uFEFF]/gu, "")
      .replace(/[\u2010-\u2015\u2212]/gu, "-")
      .replace(/\s+/gu, " ").trim().toLowerCase()
      .replace(/^[·•: ]+|[·•: .!?]+$/gu, "");
  }
  function labelPhrase(value) {
    if (!value || String(value).length > 150) return false;
    const text = normalizeAI(value);
    if (AI_LABELS.has(text)) return true;
    // Some screen-reader labels append a standard "learn more" action.
    const clean = text.replace(/(?:[.,:;·•-]+\s*|\s+)(?:learn more|see more|more information|more info|les mer|se mer|finn ut mer|mer informasjon|trykk for mer informasjon|tap for more information|button|knapp)$/u, "");
    return clean !== text && AI_LABELS.has(clean);
  }
  function aiTestId(el) {
    return /^(?:(?:ai|ki)[-_](?:info|label|badge|disclosure|generated)|(?:ai|ki)[-_]info[-_](?:button|label|badge))$/i.test(el.getAttribute("data-testid") || "");
  }
  function shortLabelText(el) {
    // Bounded traversal avoids repeatedly reading entire feed containers.
    if (!el.childNodes) return [el.textContent || ""];
    const stack = [el], pieces = [];
    let visited = 0, length = 0;
    while (stack.length) {
      const n = stack.pop();
      if (++visited > 24) return null;
      if (n.nodeType === 3) {
        const value = n.textContent || "";
        length += value.length;
        if (length > 150) return null;
        pieces.push(value);
      } else if (n.nodeType === 1) {
        if (n !== el && (n.matches('video,img,article,input,textarea,[contenteditable],p') ||
            n.matches(AI_EXCLUDED))) return null;
        if (n.tagName.toLowerCase() === "svg") continue;
        if (n.childNodes.length > 24) return null;
        for (let i = n.childNodes.length - 1; i >= 0; i--) stack.push(n.childNodes[i]);
      }
    }
    return pieces;
  }
  function aiLabel(el) {
    if (el.closest(AI_EXCLUDED)) return false;
    if (aiFlag(el) || aiTestId(el) ||
        labelPhrase(el.getAttribute("aria-label")) ||
        labelPhrase(el.getAttribute("title"))) return true;
    // Read only short disclosure candidates, including chips split across
    // inline spans or containing an icon. Never read input values.
    if (el.matches(ROOT_SELECTOR + ',html,body,main,[role="main"],header,footer,section,article')) return false;
    if (el.childElementCount > 5) return false;
    const pieces = shortLabelText(el);
    if (!pieces) return false;
    return labelPhrase(pieces.join("")) || labelPhrase(pieces.join(" "));
  }
  function aiMetadata(marker) {
    if (aiFlag(marker) || aiTestId(marker) ||
        labelPhrase(marker.getAttribute("aria-label")) ||
        labelPhrase(marker.getAttribute("title"))) return true;
    const button = marker.closest('button,[role="button"]');
    return !!button && aiLabel(button);
  }
  function compactDisclosure(marker, root) {
    // A short standalone chip is often a plain div/span AFTER the video.
    // Exclude known caption/comment areas, prose paragraphs and user links.
    if (marker.closest(AI_EXCLUDED)) return false;
    const paragraph = marker.closest('p');
    if (paragraph && root.contains(paragraph)) return false;
    const link = marker.closest('a[href]');
    if (link && !aiMetadata(marker) && !["#", ""].includes(link.getAttribute("href") || "")) return false;
    let r = marker.getBoundingClientRect();
    // Hidden feed cards have zero geometry on later scans; retain only
    // still-present exact labels within previously filtered cards.
    if ((r.width === 0 || r.height === 0) && activeRoots.has(root)) return true;
    return r.width > 0 && r.height > 0 &&
      r.height <= 96 && r.width <= window.innerWidth + 4;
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
  function mediaFor(root) {
    const media = root.querySelector("video,img,canvas");
    const remembered = feedMedia.get(root);
    const meaningfulMedia = [...root.querySelectorAll("video,img,canvas")].find(el =>
      el.tagName === "VIDEO" || el.tagName === "CANVAS" ||
      (el.getAttribute("width") && Number(el.getAttribute("width")) > 100) ||
      (el.naturalWidth > 100 && el.getBoundingClientRect().width > 100) ||
      (el.getBoundingClientRect().width > 100)
    ) || (remembered && root.contains(remembered) ? remembered : media);
    if (meaningfulMedia) feedMedia.set(root, meaningfulMedia);
    return meaningfulMedia;
  }
  function safeFeedRoot(marker) {
    const explicit = marker.closest(ROOT_SELECTOR);
    if (explicit) return explicit;
    // Conservative fallback for div-based mobile feed cards. Require a
    // unique Instagram post permalink plus actual media, never a feed wrapper.
    for (let p = marker.parentElement, i = 0; p && i < 11; p = p.parentElement, i++) {
      if (p.matches('html,body,main,[role="main"],nav,[role="navigation"],[role="dialog"]')) break;
      const links = new Set();
      for (const a of p.querySelectorAll('a[href*="/reel/"],a[href*="/p/"]')) {
        try {
          const url = new URL(a.getAttribute("href"), location.href);
          if (url.origin === location.origin && /^\/(?:reel|p)\/[^/]+\/?$/.test(url.pathname)) links.add(url.pathname.replace(/\/$/, ""));
        } catch (_) {}
      }
      if (links.size > 1 || p.querySelectorAll("video").length > 1) break;
      if (links.size !== 1) continue;
      const media = mediaFor(p);
      if (media && (media.tagName === "VIDEO" || media.tagName === "CANVAS" ||
          Number(media.getAttribute("width")) > 100 || media.getBoundingClientRect().width > 100 ||
          (activeRoots.has(p) && feedMedia.get(p) === media))) return p;
    }
    return null;
  }
  function detachedReelRoot(marker) {
    // Some layouts put the disclosure chip in a sibling overlay rather than
    // inside the video card. Map it only to a unique visible Reel near it.
    if (!marker.closest('main,[role="main"]') || marker.closest(AI_EXCLUDED)) return null;
    const box = marker.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0 || box.height > 96 ||
        box.bottom <= 0 || box.top >= window.innerHeight ||
        box.right <= 0 || box.left >= window.innerWidth) return null;
    const candidates = new Set();
    for (const video of document.querySelectorAll("video")) {
      const card = cardForVideo(video);
      if (!card || card === video || card.contains(marker)) continue;
      const r = card.getBoundingClientRect();
      const overlap = Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0);
      if (overlap < Math.min(300, window.innerHeight * .5)) continue;
      if (r.width < Math.min(220, window.innerWidth * .45)) continue;
      // Label must overlap or be immediately adjacent to this card.
      if (box.bottom < r.top - 20 || box.top > r.bottom + 20 ||
          box.right < r.left - 30 || box.left > r.right + 30) continue;
      candidates.add(card);
    }
    return candidates.size === 1 ? [...candidates][0] : null;
  }
  function rootFor(marker, kind, reason) {
    const root = kind === "reels" ? reelRoot(marker) :
      (reason === "ai" ? safeFeedRoot(marker) : marker.closest(ROOT_SELECTOR));
    if (!root) {
      return reason === "ai" && kind === "reels" ? detachedReelRoot(marker) : null;
    }
    if (kind === "reels" && reason === "ad") return root;
    if (marker.closest("header") || (reason === "ad" ? hasExplicitFlag(marker) : aiMetadata(marker))) return root;
    const media = mediaFor(root);
    if (media && (marker.compareDocumentPosition(media) & Node.DOCUMENT_POSITION_FOLLOWING)) return root;
    if (reason === "ai" && media && compactDisclosure(marker, root)) return root;
    if (reason === "ad" && AD_LABELS.has(normalized(marker.getAttribute("aria-label")))) return root;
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
    root.classList.remove(CLASS_REEL, CLASS_FEED, CLASS_AI_REEL, CLASS_AI_FEED);
    attempts.delete(root);
  }
  function pause(root) {
    for (const video of root.querySelectorAll("video")) {
      try { if (!video.paused) video.pause(); } catch (_) {}
    }
  }
  function mark(root, kind, reasons) {
    const key = rootKey(root);
    if (reasons.ad && !counted.has(key)) {
      counted.add(key);
      count++;
    }
    if (reasons.ai && !aiCounted.has(key)) {
      aiCounted.add(key);
      aiCount++;
    }
    root.classList.toggle(CLASS_REEL, kind === "reels" && reasons.ad);
    root.classList.toggle(CLASS_FEED, kind === "feed" && reasons.ad);
    root.classList.toggle(CLASS_AI_REEL, kind === "reels" && reasons.ai);
    root.classList.toggle(CLASS_AI_FEED, kind === "feed" && reasons.ai);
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
    const next = new Map();
    const inspection = { candidates: 0, mapped: 0, unresolved: 0, hidden: 0 };
    function add(root, reason) {
      if (!root) return;
      // Prefer already-chosen enclosing cards. Avoid counting the same
      // physical video twice due to overlapping ad and AI wrapper choices.
      for (const [existing, flags] of next) {
        if (existing === root || existing.contains(root)) {
          flags[reason] = true;
          return;
        }
      }
      const flags = { ad: false, ai: false };
      for (const [existing, reasons] of next) {
        if (root.contains(existing)) {
          flags.ad = flags.ad || reasons.ad;
          flags.ai = flags.ai || reasons.ai;
          next.delete(existing);
        }
      }
      flags[reason] = true;
      next.set(root, flags);
    }
    if (enabled && kind !== "other") {
      for (const marker of document.querySelectorAll(MARKERS)) {
        if (label(marker)) add(rootFor(marker, kind, "ad"), "ad");
      }
    }
    if (aiEnabled && kind !== "other") {
      const seen = new Set();
      for (const marker of document.querySelectorAll(AI_MARKERS)) {
        if (!aiLabel(marker)) continue;
        // Several nested elements can represent one badge. Keep the most
        // useful candidate and bounded counters for local diagnostics.
        if ([...seen].some(previous => previous.contains(marker))) continue;
        inspection.candidates++;
        const root = rootFor(marker, kind, "ai");
        if (root) {
          inspection.mapped++;
          seen.add(marker);
          add(root, "ai");
        } else inspection.unresolved++;
      }
    }
    inspection.hidden = [...next.values()].filter(flags => flags.ai).length;
    aiInspection = inspection;
    for (const root of activeRoots) if (!next.has(root)) clearAd(root);
    for (const [root, reasons] of next) mark(root, kind, reasons);
    activeRoots = new Set(next.keys());
    if ((enabled || aiEnabled) && kind === "reels") {
      const current = [...activeRoots].find(visibleReel);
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
    const newEnabled = typeof options.enabled === "boolean" ? options.enabled : enabled;
    const newAI = typeof options.aiEnabled === "boolean" ? options.aiEnabled : aiEnabled;
    const newMenus = typeof options.hideMenus === "boolean" ? options.hideMenus : hideMenus;
    if (newEnabled !== enabled || newAI !== aiEnabled || newMenus !== hideMenus) {
      enabled = newEnabled;
      aiEnabled = newAI;
      hideMenus = newMenus;
      scan();
    }
  }
  function report() {
    return { version: 1, session, count, aiCount, skipCount, mode: mode(), authVisible: authVisible(), active: enabled, aiActive: aiEnabled, hidden: activeRoots.size,
      aiCandidates: aiInspection.candidates, aiMapped: aiInspection.mapped, aiUnresolved: aiInspection.unresolved, aiHidden: aiInspection.hidden };
  }
  function start() {
    if (observer) return;
    observer = new MutationObserver(schedule);
    observer.observe(document.documentElement, {
      subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ["aria-label", "title", "data-testid", "data-ad", "data-sponsored", "data-ai-generated", "src", "href", "type", "autocomplete", "name", "hidden"]
    });
    window.addEventListener("scroll", schedule, { passive: true, capture: true });
    window.addEventListener("popstate", schedule);
    // Stop an automatically restarted hidden video.
    document.addEventListener("play", event => {
      if ((enabled || aiEnabled) && event.target instanceof HTMLVideoElement &&
          event.target.closest("." + CLASS_REEL + ",." + CLASS_FEED + ",." + CLASS_AI_REEL + ",." + CLASS_AI_FEED)) {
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

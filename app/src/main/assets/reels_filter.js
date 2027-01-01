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
  const CLASS_PREVIEW = "rb-v1-ai-preview";
  const CLASS_PREVIEW_MEDIA = "rb-v1-ai-preview-media";
  const PREVIEW_ID = "rb-v1-ai-curtain";
  const PREVIEW_LIMIT = 4; // Current plus the next three loaded cards.
  const PREVIEW_MAX_MS = 2200; // Fail open if Instagram cannot advance.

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
  let aiInspection = { candidates: 0, mapped: 0, unresolved: 0, hidden: 0, visible: 0 };
  let fallbackEpisode = null, fallbackSerial = 0, swipeSerial = 0;
  let fallbackAttempts = 0, fallbackSuccess = 0, nextKnownAI = 0, aheadCheckedTotal = 0;
  let advanceAllowed = true, touching = false, manualUntil = 0, touchStarted = 0;
  let markerCache = { ad: [], ai: [] }, cacheDirty = true, lastCollect = 0, lastScan = 0;
  let scanVideoCounts = new WeakMap(), pendingMappedAI = null, lastScanMs = 0;
  let lastScrollEvent = 0;
  const previewCards = new Map();
  let previewCurtain = null, previewEpisode = null, previewFrame = 0;
  let previewMutations = [], lastPreview = 0, previewVisible = 0;

  const fallbackCounted = new Set();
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
      "." + CLASS_REEL + "{visibility:hidden!important;pointer-events:none!important;}" +
      "." + CLASS_FEED + ",." + CLASS_AI_FEED + "{display:none!important;}" +
      "." + CLASS_NAV + "{display:none!important;}" +
      // A positioned, verified card receives a purely visual cover. No
      // display/visibility/pointer changes; video and snap geometry survive.
      "." + CLASS_PREVIEW + "::after{content:''!important;position:absolute!important;inset:0!important;background:#080a0b!important;z-index:2147483646!important;pointer-events:none!important;}" +
      "." + CLASS_PREVIEW_MEDIA + " video,." + CLASS_PREVIEW_MEDIA + " canvas,." + CLASS_PREVIEW_MEDIA + " img{filter:brightness(0)!important;}" +
      "#" + PREVIEW_ID + "{position:fixed!important;z-index:2147483647!important;pointer-events:none!important;background:#080a0b!important;margin:0!important;padding:0!important;border:0!important;}";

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
    if (scanVideoCounts.has(root)) return scanVideoCounts.get(root);
    const n = root.querySelectorAll("video").length;
    scanVideoCounts.set(root, n);
    return n;
  }
  function acceptableReel(root) {
    if (!root || root.matches('html,body,main,[role="main"],nav,[role="navigation"],[role="dialog"]')) return false;
    if (videoCount(root) !== 1) return false;
    const r = root.getBoundingClientRect();
    return r.width >= Math.min(window.innerWidth * .45, 260) &&
      r.height >= Math.min(window.innerHeight * .46, 350) &&
      r.height <= window.innerHeight * 1.45 && r.width <= window.innerWidth * 1.45;
  }
  function reelRoot(marker) {
    const explicit = marker.closest(ROOT_SELECTOR);
    if (explicit && acceptableReel(explicit)) return explicit;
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
      return reason === "ai" && kind === "reels" && visibleDisclosure(marker) ? detachedReelRoot(marker) : null;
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
    if (kind === "feed" && reasons.ai && !aiCounted.has(key)) {
      aiCounted.add(key);
      aiCount++;
    }
    root.classList.toggle(CLASS_REEL, kind === "reels" && reasons.ad);
    root.classList.toggle(CLASS_FEED, kind === "feed" && reasons.ad);
    root.classList.toggle(CLASS_AI_REEL, kind === "reels" && reasons.ai);
    root.classList.toggle(CLASS_AI_FEED, kind === "feed" && reasons.ai);
    // Never pause a reusable Reel player for the KI filter. A lightweight
    // class is only a local marker; Instagram retains playback and gestures.
    if (kind === "feed" || reasons.ad) pause(root);
  }
  function visibleReel(root) {
    const r = root.getBoundingClientRect();
    const midpoint = window.innerHeight * .5;
    return r.height > 0 && r.height <= window.innerHeight * 1.45 &&
      r.top < midpoint && r.bottom > midpoint && r.right > 0 && r.left < window.innerWidth;
  }
  function findScrollable(root) {
    for (let p = root.parentElement; p && p !== document.body; p = p.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight + 4) return p;
    }
    return document.scrollingElement || document.documentElement;
  }
  function cardForVideo(video) {
    const explicit = video.closest(ROOT_SELECTOR);
    if (explicit && acceptableReel(explicit)) return explicit;
    for (let p = video.parentElement, i = 0; p && i < 12; p = p.parentElement, i++) {
      if (acceptableReel(p)) return p;
      if (p.matches('main,[role="main"],body,html') || videoCount(p) > 1) break;
    }
    return video;
  }
  function skip(root) {
    const now = Date.now();
    const isAI = root.classList.contains(CLASS_AI_REEL);
    if (now - lastScroll < 950 || (isAI && pendingMappedAI)) return;
    const previous = attempts.get(root) || { key: rootKey(root), count: 0, time: 0 };
    const key = rootKey(root);
    const attempt = previous.key === key ? previous : { key, count: 0, time: 0 };
    if (attempt.count >= 3 || now - attempt.time < 1000) return;
    const box = root.getBoundingClientRect();
    const scroller = findScrollable(root);
    const isDocument = scroller === document.scrollingElement || scroller === document.documentElement;
    const remaining = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
    const next = [...document.querySelectorAll("video")]
      .filter(v => !root.contains(v) && (isAI || ![...activeRoots].some(ad => ad.contains(v))))
      .map(cardForVideo)
      .filter((r, i, arr) => arr.indexOf(r) === i &&
        (isAI || !activeRoots.has(r)) &&
        (isDocument || scroller.contains(r)) &&
        r.getBoundingClientRect().top > box.top + 30)
      .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0];
    // Do not count a skip when there is nowhere to scroll (e.g. a lone Reel).
    // Never estimate a KI Reel position from the entire screen height.
    // A full-card target is required; unknown layouts use the visible-label
    // fallback/native gesture instead of jumping into the middle of a card.
    if (isAI && (!next || next === root ||
        next.getBoundingClientRect().top - box.top > window.innerHeight * 1.45)) return;
    if (!next && remaining < 4) return;
    lastScroll = now;
    attempts.set(root, { key, count: attempt.count + 1, time: now });
    if (attempt.count === 0) skipCount++;
    if (isAI) pendingMappedAI = { root, key, scroller, scroll: scroller.scrollTop, at: now };
    if (next) {
      if (isAI) alignCard(scroller, next);
      else next.scrollIntoView({ behavior: "auto", block: "start", inline: "nearest" });
    } else {
      const step = Math.max(100, Math.min(box.height, scroller.clientHeight || window.innerHeight));
      if (isDocument) window.scrollBy({ top: step, left: 0, behavior: "auto" });
      else scroller.scrollBy({ top: step, left: 0, behavior: "auto" });
    }
  }
  function finishMappedAI(kind) {
    const pending = pendingMappedAI;
    if (!pending) return;
    if (kind !== "reels" || !aiEnabled) { pendingMappedAI = null; return; }
    const now = Date.now();
    const moved = Math.abs(pending.scroller.scrollTop - pending.scroll) > window.innerHeight * .38;
    if (moved || pending.root.isConnected === false || !visibleReel(pending.root)) {
      if (!aiCounted.has(pending.key)) { aiCounted.add(pending.key); aiCount++; }
      pendingMappedAI = null;
    } else if (now - pending.at > 1800) {
      pendingMappedAI = null;
    }
  }
  // In the real mobile layout many off-screen Reels may be in the DOM
  // while their videos and attribution labels live in separate structures.
  // A visible disclosure can safely request one next-Reel action even when
  // we cannot identify a card to hide. Never hide a shared feed wrapper.
  function visibleDisclosure(marker) {
    if (!marker || marker.isConnected === false || marker.closest(AI_EXCLUDED) ||
        marker.closest("p") || !aiLabel(marker)) return null;
    const r = marker.getBoundingClientRect();
    const w = window.innerWidth, h = window.innerHeight;
    if (!(r.width > 0 && r.height > 0) || r.height > 96 || r.width > w + 4 ||
        r.left >= w || r.right <= 0 || r.top >= h || r.bottom <= 0) return null;
    const x = Math.max(1, Math.min(w - 1, (r.left + r.right) / 2));
    const y = Math.max(1, Math.min(h - 1, (r.top + r.bottom) / 2));
    // Attribution chips are on the visible Reel, generally below the
    // midpoint. A strong accessibility/disclosure marker may occur higher.
    if (y < h * .30 && !aiMetadata(marker)) return null;
    for (let el = marker, depth = 0; el && depth < 40; el = el.parentElement, depth++) {
      const st = getComputedStyle(el);
      if (el.hidden || st.display === "none" || st.visibility === "hidden" ||
          st.visibility === "collapse" || (st.opacity !== "" && st.opacity !== undefined && Number(st.opacity) < .05)) return null;
      if (el !== marker && el !== document.body &&
          /hidden|clip|auto|scroll/.test(st.overflowY || "")) {
        const box = el.getBoundingClientRect();
        if (y < box.top - 2 || y > box.bottom + 2) return null;
      }
    }
    // Hit testing distinguishes active content from preloaded overlapping
    // cards. Pointer-transparent overlay text can still be visibly rendered.
    let hit = false;
    if (typeof document.elementsFromPoint === "function") {
      const hits = document.elementsFromPoint(x, y), top = hits[0];
      hit = !!top && (top === marker || marker.contains(top) ||
        (top.contains(marker) && top.getBoundingClientRect().height <= 96));
      // Do NOT treat a preloaded label behind the current video as visible.
      // A noninteractive chip may have pointer-events:none, in which case
      // allow the exact phrase only when no unrelated covering UI hides it.
      if (!hit) {
        let transparent = false;
        for (let p = marker, i = 0; p && i < 5; p = p.parentElement, i++) {
          if (getComputedStyle(p).pointerEvents === "none") transparent = true;
        }
        const exact = /^(?:ki[- ]innhold|ai[- ]content|ai[- ]info|ki[- ]info(?:rmasjon)?|laget med ki|made with ai)$/.test(normalizeAI(marker.textContent || ""));
        if (!transparent || !exact || !top ||
            (!top.contains(marker) && !hits.some(el => el.contains(marker) && el.getBoundingClientRect().height <= 96))) return null;
      }
    }
    return { marker, x, y, hit, area: r.width * r.height };
  }
  function fallbackScroller(marker) {
    const candidates = [];
    const addAncestors = start => {
      for (let p = start, i = 0; p && i < 25; p = p.parentElement, i++) {
        if (p === document.documentElement || p === document.body) continue;
        const st = getComputedStyle(p), r = p.getBoundingClientRect();
        if (r.height >= window.innerHeight * .40 && r.width >= window.innerWidth * .45 &&
            /auto|scroll|overlay/.test(st.overflowY || "") &&
            p.scrollHeight > p.clientHeight + 20 && !candidates.includes(p)) candidates.push(p);
      }
    };
    addAncestors(marker);
    if (typeof document.elementFromPoint === "function")
      addAncestors(document.elementFromPoint(window.innerWidth * .5, window.innerHeight * .5));
    const doc = document.scrollingElement || document.documentElement;
    if (doc && doc.scrollHeight > doc.clientHeight + 20) candidates.push(doc);
    return candidates.find(el => el.scrollHeight - el.clientHeight - el.scrollTop > 12) || candidates[0] || null;
  }
  function viewportMedia() {
    let chosen = null, best = 0;
    for (const el of document.querySelectorAll("video,canvas")) {
      const r = el.getBoundingClientRect(), st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) === 0) continue;
      const overlap = Math.max(0, Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0)) *
        Math.max(0, Math.min(r.right, window.innerWidth) - Math.max(r.left, 0));
      if (overlap > best && overlap >= window.innerHeight * window.innerWidth * .18) {
        chosen = el; best = overlap;
      }
    }
    return chosen;
  }
  function viewSnapshot(marker) {
    const scroller = fallbackScroller(marker), media = viewportMedia();
    return { marker, path: location.pathname, scroller,
      scroll: scroller ? scroller.scrollTop : 0,
      media, source: media && media.tagName === "VIDEO" ? (media.currentSrc || media.getAttribute("src") || "") : "" };
  }
  function viewChanged(before, after) {
    if (before.path !== after.path) return true;
    if (before.scroller && before.scroller === after.scroller &&
        Math.abs(before.scroll - after.scroll) > window.innerHeight * .38) return true;
    if (before.media && after.media &&
        (before.media !== after.media || (before.source && after.source && before.source !== after.source))) return true;
    return false;
  }
  function finishFallback(episode, now) {
    if (!episode || !episode.actionAt || now - episode.actionAt > 5000) return;
    // Only count a fallback if the marked view advanced or its visible
    // marker disappeared after an attempted action. Never count a request.
    if (!fallbackCounted.has(episode.id)) {
      fallbackCounted.add(episode.id);
      // Count prechecked consecutive labels only when the scroll distance
      // actually passed their expected viewport(s).
      const moved = episode.snapshot.scroller ?
        Math.abs(episode.snapshot.scroller.scrollTop - episode.snapshot.scroll) : 0;
      const steps = episode.plannedStep > 0 ? Math.floor((moved + episode.plannedStep * .15) / episode.plannedStep) : 0;
      const confirmed = 1 + Math.min(episode.extraPlanned || 0, Math.max(0, steps - 1));
      fallbackSuccess += confirmed;
      aiCount += confirmed;
    }
  }
  function noteFallbackAction(episode, now) {
    if (episode.attempts === 0) skipCount++;
    episode.attempts++;
    episode.actionAt = now;
    episode.request = 0;
    fallbackAttempts++;
    lastScroll = now;
  }
  function blockSnapAlign(el) {
    const value = getComputedStyle(el).scrollSnapAlign || "";
    const first = value.split(/\s+/)[0];
    return ["start","center","end"].includes(first) ? first : "";
  }
  function isSnapCard(el, scroller) {
    if (!el || el === scroller || !blockSnapAlign(el)) return false;
    const r = el.getBoundingClientRect();
    const viewport = scroller.clientHeight || window.innerHeight;
    return r.height >= viewport * .55 && r.height <= viewport * 1.45 &&
      r.width >= window.innerWidth * .45;
  }
  function snapCardFor(marker, scroller) {
    if (!scroller || !scroller.contains(marker)) return null;
    let current = marker;
    for (let i = 0; current && current !== scroller && i < 15; i++, current = current.parentElement) {
      if (isSnapCard(current, scroller)) break;
    }
    return current && current !== scroller && isSnapCard(current, scroller) ? current : null;
  }
  function nextSnapCard(marker, scroller) {
    const current = snapCardFor(marker, scroller);
    if (!current) return null;
    let candidate = current.nextElementSibling;
    for (let i = 0; candidate && i < 6; i++, candidate = candidate.nextElementSibling) {
      if (isSnapCard(candidate, scroller)) return candidate;
      // Some layouts use one extra wrapper around each snap target.
      for (const child of [...candidate.children].slice(0, 4))
        if (isSnapCard(child, scroller)) return child;
    }
    return null;
  }
  // Local preview buffer: only disclosure state and DOM references, never
  // downloads, video data, cookies or undisplayed server responses.
  function removePreviewCard(card) {
    card.classList.remove(CLASS_PREVIEW, CLASS_PREVIEW_MEDIA);
  }
  function hideCurtain() {
    if (previewCurtain) previewCurtain.style.display = "none";
  }
  function clearPreviews() {
    for (const card of previewCards.keys()) removePreviewCard(card);
    previewCards.clear();
    previewEpisode = null;
    previewVisible = 0;
    hideCurtain();
  }
  function preparePreviews(kind, mapped, unresolved) {
    if (!aiEnabled || kind !== "reels") { clearPreviews(); return; }
    const next = new Map();
    const h = window.innerHeight;
    const consider = (card, marker) => {
      if (!card || !marker || !card.contains(marker) || !aiLabel(marker) ||
          marker.closest("p") || !compactDisclosure(marker, card)) return;
      const r = card.getBoundingClientRect();
      if (r.bottom <= 0 || r.top >= h * 4.2 || r.height <= 0 ||
          r.height > h * 1.45 || r.width < window.innerWidth * .45 ||
          r.left >= window.innerWidth || r.right <= 0) return;
      if (!next.has(card)) next.set(card, marker);
    };
    for (const [card, markers] of mapped)
      for (const marker of markers) consider(card, marker);
    // Some Reels have no video element accessible to the filter, but their
    // actual scrolling slot may be identifiable: that is a safe cover too.
    for (const marker of unresolved.slice(0, 64)) {
      const box = marker.getBoundingClientRect();
      if (box.bottom <= 0 || box.top >= h*4.2 || marker.closest("p")) continue;
      const card = snapCardFor(marker, findScrollable(marker));
      if (card) consider(card, marker);
    }
    const selected = [...next].sort((a,b) => a[0].getBoundingClientRect().top -
      b[0].getBoundingClientRect().top).slice(0, PREVIEW_LIMIT);
    const keep = new Set(selected.map(entry => entry[0]));
    for (const [card] of previewCards) {
      if (!keep.has(card)) { removePreviewCard(card); previewCards.delete(card); }
    }
    for (const [card, marker] of selected) {
      const old = previewCards.get(card);
      if (old && old.marker === marker) continue;
      removePreviewCard(card);
      previewCards.set(card, { marker, entered: 0 });
    }
  }
  function applyPreviewCards(now) {
    let masked = 0;
    for (const [card, state] of previewCards) {
      // Recycled cards must be released at the next visual check, not at
      // the next expensive page scan.
      if (card.isConnected === false || state.marker.isConnected === false ||
          !card.contains(state.marker) || !aiLabel(state.marker)) {
        removePreviewCard(card); previewCards.delete(card); continue;
      }
      const r = card.getBoundingClientRect();
      const visible = r.bottom > 0 && r.top < window.innerHeight &&
        r.right > 0 && r.left < window.innerWidth;
      if (visible && !state.entered) state.entered = now;
      if (!visible) state.entered = 0;
      const mask = !state.entered || now - state.entered < PREVIEW_MAX_MS;
      const positioned = /^(?:relative|absolute|fixed|sticky)$/.test(getComputedStyle(card).position || "");
      card.classList.toggle(CLASS_PREVIEW, mask && positioned);
      card.classList.toggle(CLASS_PREVIEW_MEDIA, mask && !positioned);
      if (visible && mask) masked++;
    }
    return masked;
  }
  function curtainRect(marker) {
    // Prefer the actual visible scroll slot/viewport, not the Android
    // screen. Keep the browser navigation and all gestures operable.
    const scroller = fallbackScroller(marker);
    const media = viewportMedia();
    const main = marker.closest('main,[role="main"]');
    const doc = document.documentElement;
    const safeCard = scroller ? snapCardFor(marker, scroller) : null;
    const target = safeCard || (scroller && scroller !== doc && scroller !== document.scrollingElement
      ? scroller : (main || media));
    const r = target ? target.getBoundingClientRect() :
      {left:0, top:0, right:window.innerWidth, bottom:window.innerHeight};
    let left = Math.max(0, r.left), top = Math.max(0, r.top);
    let right = Math.min(window.innerWidth, r.right), bottom = Math.min(window.innerHeight, r.bottom);
    if (right-left < window.innerWidth*.45 || bottom-top < window.innerHeight*(safeCard ? .12 : .40)) return null;
    for (const nav of document.querySelectorAll('nav,[role="navigation"]')) {
      const n = nav.getBoundingClientRect();
      if (n.top > window.innerHeight*.65 && n.top < bottom && n.bottom >= bottom-4 &&
          n.width >= window.innerWidth*.6 && n.height < window.innerHeight*.25) bottom = n.top;
    }
    return {left, top, width:right-left, height:bottom-top};
  }
  function updatePreview(now = Date.now()) {
    // The inexpensive preview pass does not walk the page or scroll it.
    if (!aiEnabled || mode() !== "reels") { clearPreviews(); return; }
    lastPreview = now;
    previewVisible = applyPreviewCards(now);
    // Unmapped attribution overlays cannot safely be attached to a card.
    // A hit-tested visible exact label enables a temporary pointer-through
    // curtain; it disappears as soon as that label leaves the viewport.
    let chosen = null;
    for (const marker of markerCache.ai.slice(0, 128)) {
      if (marker.isConnected === false) continue;
      const r = marker.getBoundingClientRect();
      if (r.top >= window.innerHeight || r.bottom <= 0 || r.right <= 0 ||
          r.left >= window.innerWidth) continue;
      const visible = visibleDisclosure(marker);
      if (visible && (!chosen || visible.y > chosen.y)) chosen = visible;
    }
    if (!chosen) { previewEpisode = null; hideCurtain(); return; }
    const marker = chosen.marker;
    if ([...previewCards].some(([card, state]) =>
      card.contains(marker) && state.entered &&
      (now-state.entered >= PREVIEW_MAX_MS || card.classList.contains(CLASS_PREVIEW)))) {
      previewEpisode = null; hideCurtain(); return;
    }
    if (!previewEpisode || (previewEpisode.marker !== marker &&
        !previewEpisode.marker.contains(marker) && !marker.contains(previewEpisode.marker))) {
      previewEpisode = {marker, start:now};
    }
    if (now-previewEpisode.start >= PREVIEW_MAX_MS) { hideCurtain(); return; }
    const r = curtainRect(marker);
    if (!r || !document.body || typeof window.requestAnimationFrame !== "function") { hideCurtain(); return; }
    if (!previewCurtain) {
      previewCurtain = document.createElement("div");
      previewCurtain.id = PREVIEW_ID;
      previewCurtain.setAttribute("aria-hidden", "true");
      document.body.appendChild(previewCurtain);
    }
    Object.assign(previewCurtain.style, {display:"block", left:r.left+"px", top:r.top+"px",
      width:r.width+"px", height:r.height+"px"});
    previewVisible++;
  }
  // Small incremental search at mutations: do not wait for the batched
  // full collector when a newly loaded disclosure appears. Cap work per
  // frame even when React inserts a large subtree.
  function collectPreviewMutations(records) {
    if (typeof document.createTreeWalker !== "function" || typeof NodeFilter === "undefined") return;
    const known = new Set(markerCache.ai);
    let budget = 112;
    function inspect(element) {
      for (let ex=element, i=0; ex && i<3 && budget>0; ex=ex.parentElement, i++) {
        budget--;
        if (ex.isConnected !== false && !known.has(ex) && aiLabel(ex)) known.add(ex);
      }
    }
    for (const record of records) {
      if (budget <= 0) break;
      inspect(record.target.nodeType === 1 ? record.target : record.target.parentElement);
      for (const node of [...(record.addedNodes || [])].slice(0, 10)) {
        if (budget <= 0) break;
        if (node.nodeType === 3) { inspect(node.parentElement); continue; }
        if (node.nodeType !== 1 || node.id === PREVIEW_ID) continue;
        inspect(node);
        const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
        let child;
        while (budget > 0 && (child=walk.nextNode())) {
          if (child.nodeType === 3) {
            if (child.nodeValue && child.nodeValue.length < 150 &&
                /ai|ki|ia|innhold|info|content|made|laget|generated|generert/i.test(child.nodeValue))
              inspect(child.parentElement);
            else budget--;
          } else {
            budget--;
            if (aiFlag(child) || aiTestId(child) || labelPhrase(child.getAttribute("aria-label")) ||
                labelPhrase(child.getAttribute("title"))) inspect(child);
          }
        }
      }
    }
    markerCache.ai = [...known].filter(marker => marker.isConnected !== false).slice(0, 192);
  }
  function schedulePreview(records) {
    if (!aiEnabled || typeof window.requestAnimationFrame !== "function") return;
    if (records && previewMutations.length < 32) previewMutations.push(...records.slice(0, 32-previewMutations.length));
    if (previewFrame) return;
    previewFrame = window.requestAnimationFrame(() => {
      previewFrame = 0;
      const now = Date.now();
      const pending = previewMutations; previewMutations = [];
      if (mode() !== "reels" || !aiEnabled) { clearPreviews(); return; }
      // Do the preview work at most ~20 times/second, including mutation
      // bursts and scrolling. Retry once the interval has passed.
      if (now-lastPreview < 50) {
        if (pending.length) previewMutations = pending.concat(previewMutations).slice(0,32);
        window.setTimeout(() => schedulePreview(), 50-(now-lastPreview));
        return;
      }
      if (pending.length) collectPreviewMutations(pending);
      updatePreview(now);
    });
  }
  function alignCard(scroller, card) {
    const isDocument = scroller === document.scrollingElement || scroller === document.documentElement;
    const outer = scroller.getBoundingClientRect(), r = card.getBoundingClientRect();
    const style = getComputedStyle(scroller);
    const padTop = parseFloat(style.scrollPaddingTop) || 0;
    const padBottom = parseFloat(style.scrollPaddingBottom) || 0;
    const top = isDocument ? 0 : outer.top + (scroller.clientTop || 0);
    const h = isDocument ? window.innerHeight : (scroller.clientHeight || window.innerHeight);
    const marginTop = parseFloat(getComputedStyle(card).scrollMarginTop) || 0;
    const marginBottom = parseFloat(getComputedStyle(card).scrollMarginBottom) || 0;
    const boxTop = r.top - marginTop, boxBottom = r.bottom + marginBottom;
    const viewTop = top + padTop, viewBottom = top + h - padBottom;
    const mode = blockSnapAlign(card) || "start";
    const delta = mode === "center" ? (boxTop + boxBottom - viewTop - viewBottom) / 2 :
      (mode === "end" ? boxBottom - viewBottom : boxTop - viewTop);
    if (!Number.isFinite(delta) || delta < 10) return false;
    // Scroll to a real card's alignment point, not an estimated page height.
    // CSS snap will settle the site at its own position.
    if (typeof scroller.scrollBy === "function")
      scroller.scrollBy({ top: delta, left: 0, behavior: "auto" });
    else if (typeof card.scrollIntoView === "function")
      card.scrollIntoView({ block: mode, inline: "nearest", behavior: "auto" });
    return true;
  }
  function precheckNext(candidates, next) {
    nextKnownAI = candidates.some(marker => next.contains(marker)) ? 1 : 0;
    aheadCheckedTotal += nextKnownAI;
  }
  function processFallback(candidates, kind, mappedCurrent) {
    if (!aiEnabled || kind !== "reels") { fallbackEpisode = null; nextKnownAI = 0; return 0; }
    const visible = candidates.map(visibleDisclosure).filter(Boolean);
    // Prefer real hit-tested text and the compact lower-screen chip.
    visible.sort((a, b) => Number(b.hit) - Number(a.hit) || b.y - a.y || a.area - b.area);
    const selected = visible[0], now = Date.now();
    if (!selected) {
      if (fallbackEpisode && !visibleDisclosure(fallbackEpisode.marker)) finishFallback(fallbackEpisode, now);
      fallbackEpisode = null;
      nextKnownAI = 0;
      return 0;
    }
    const snapshot = viewSnapshot(selected.marker);
    const previous = fallbackEpisode;
    if (previous && (viewChanged(previous.snapshot, snapshot) ||
        (!previous.marker.contains(selected.marker) && !selected.marker.contains(previous.marker) &&
         !visibleDisclosure(previous.marker)))) {
      finishFallback(previous, now);
      fallbackEpisode = null;
    }
    if (!fallbackEpisode) {
      fallbackEpisode = { id: ++fallbackSerial, marker: selected.marker, snapshot,
        attempts: 0, actionAt: 0, request: 0, triedScroll: false };
    }
    const ep = fallbackEpisode;
    // Rebind to a nested equivalent badge if React replaced a wrapper.
    ep.marker = selected.marker;
    if (mappedCurrent) ep.request = 0;
    if (mappedCurrent || !advanceAllowed || touching || now < manualUntil ||
        (typeof document.visibilityState === "string" && document.visibilityState !== "visible") ||
        now - lastScroll < 950 || ep.attempts >= 2 || ep.nativeTried || ep.request) return visible.length;
    if (!ep.triedScroll) {
      ep.triedScroll = true;
      const target = snapshot.scroller;
      const next = nextSnapCard(selected.marker, target);
      if (target && next && target.scrollHeight - target.clientHeight - target.scrollTop > 12) {
        ep.snapshot = snapshot;
        ep.plannedStep = 0;
        ep.extraPlanned = 0;
        precheckNext(candidates, next);
        try {
          if (alignCard(target, next)) {
            noteFallbackAction(ep, now);
            return visible.length;
          }
        } catch (_) {}
      }
    }
    // No useful scroll container, or ordinary scroll did not advance.
    // Native code will perform a single bounded upward swipe in its own
    // WebView, only after it revalidates this request and user inactivity.
    ep.request = ++swipeSerial;
    return visible.length;
  }
  function claimAiSwipe(token) {
    const ep = fallbackEpisode;
    if (!aiEnabled || !advanceAllowed || mode() !== "reels" || touching ||
        Date.now() < manualUntil || !ep || ep.request !== token || ep.attempts >= 2 || ep.nativeTried ||
        !visibleDisclosure(ep.marker)) return false;
    const current = viewSnapshot(ep.marker);
    if (viewChanged(ep.snapshot, current)) { ep.request = 0; schedule(); return false; }
    ep.snapshot = current;
    ep.nativeTried = true;
    ep.plannedStep = 0;
    ep.extraPlanned = 0;
    noteFallbackAction(ep, Date.now());
    return true;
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
  function collectMarkers() {
    // A live Instagram page contains thousands of divs and spans. Search
    // small text nodes and explicit metadata once, then reuse candidate refs.
    const ad = new Set(), ai = new Set();
    if (typeof document.createTreeWalker !== "function" || typeof NodeFilter === "undefined") {
      return {
        ad: enabled ? [...document.querySelectorAll(MARKERS)].filter(label) : [],
        ai: aiEnabled ? [...document.querySelectorAll(AI_MARKERS)].filter(aiLabel) : []
      };
    }
    if (enabled) {
      for (const el of document.querySelectorAll('[aria-label],[data-sponsored],[data-ad]'))
        if (label(el)) ad.add(el);
    }
    if (aiEnabled) {
      for (const el of document.querySelectorAll('[aria-label],[title],[data-ai-generated],[data-testid*="ai" i],[data-testid*="ki" i]')) {
        if (aiFlag(el) || aiTestId(el) || labelPhrase(el.getAttribute("aria-label")) ||
            labelPhrase(el.getAttribute("title"))) {
          if (aiLabel(el)) ai.add(el);
        }
      }
    }
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const text = node.nodeValue || "";
      if (!text.trim() || text.length > 150) continue;
      const parent = node.parentElement;
      if (!parent) continue;
      if (enabled && AD_LABELS.has(normalized(text)) && label(parent)) ad.add(parent);
      // Include a few nearby inline ancestors for split disclosure chips.
      if (aiEnabled && /ai|ki|ia|innhold|info|content|made|laget|generated|generert/i.test(text) &&
          (labelPhrase(text) ||
          /(?:^|[^a-z])(?:ai|ki|ia|innhold|info|content|made|laget|generated|generert)(?:[^a-z]|$)/i.test(text))) {
        for (let el = parent, i = 0; el && i < 3; el = el.parentElement, i++) {
          if (el.matches('html,body,main,[role="main"],article')) break;
          if (aiLabel(el)) ai.add(el);
        }
      }
    }
    return { ad: [...ad], ai: [...ai] };
  }
  function nearViewport(marker) {
    const r = marker.getBoundingClientRect();
    return r.bottom >= -window.innerHeight * .55 && r.top <= window.innerHeight * 2.8 &&
      r.right > 0 && r.left < window.innerWidth;
  }
  function scan(force = true) {
    if (!document.documentElement) return;
    const started = Date.now();
    if (touching && started - touchStarted > 4000) touching = false;
    // Don't do layout-heavy scanning during a real swipe or its inertial
    // scroll. Abort only scheduled work; preserve immediate settings/route checks.
    if (!force && (touching || started - lastScrollEvent < 170)) { schedule(); return; }
    lastScan = started;
    scanVideoCounts = new WeakMap();
    if (location.pathname !== route) {
      for (const root of activeRoots) clearAd(root);
      activeRoots.clear();
      clearPreviews();
      route = location.pathname;
      cacheDirty = true;
      force = true;
    }
    ensureStyle();
    const kind = mode();
    const rebuild = force || !lastCollect || (cacheDirty && started - lastCollect >= 1300) || started - lastCollect >= 3200;
    if (kind === "other") {
      markerCache = { ad: [], ai: [] };
      cacheDirty = true;
      updateNav(kind);
    } else if (rebuild) {
      markerCache = collectMarkers();
      lastCollect = started;
      cacheDirty = false;
      updateNav(kind);
    }
    finishMappedAI(kind);
    const next = new Map();
    const inspection = { candidates: 0, mapped: 0, unresolved: 0, hidden: 0, visible: 0 };
    const unresolved = [];
    const mappedMarkers = new Map();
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
      for (const marker of markerCache.ad) {
        if (marker.isConnected !== false && label(marker))
          add(rootFor(marker, kind, "ad"), "ad");
      }
    }
    if (aiEnabled && kind !== "other") {
      const seen = new Set();
      for (const marker of markerCache.ai) {
        if (marker.isConnected === false || !aiLabel(marker)) continue;
        // Several nested elements can represent one badge. Keep the most
        // useful candidate and bounded counters for local diagnostics.
        if ([...seen].some(previous => previous.contains(marker))) continue;
        inspection.candidates++;
        // Keep farther labels for precheck, but do not repeatedly traverse
        // large offscreen ancestors to find their players.
        const root = kind === "reels" && !nearViewport(marker) ? null : rootFor(marker, kind, "ai");
        if (root) {
          inspection.mapped++;
          seen.add(marker);
          add(root, "ai");
          if (kind === "reels") {
            if (!mappedMarkers.has(root)) mappedMarkers.set(root, []);
            mappedMarkers.get(root).push(marker);
          }
        } else {
          inspection.unresolved++;
          if (kind === "reels") unresolved.push(marker);
        }
      }
    }
    inspection.hidden = kind === "feed" ? [...next.values()].filter(flags => flags.ai).length : 0;
    for (const root of activeRoots) if (!next.has(root)) clearAd(root);
    for (const [root, reasons] of next) mark(root, kind, reasons);
    activeRoots = new Set(next.keys());
    preparePreviews(kind, mappedMarkers, unresolved);
    if (aiEnabled && kind === "reels") updatePreview(started);
    const scrollAt = lastScroll;
    const current = kind === "reels" ? [...activeRoots].find(visibleReel) : null;
    let currentHandled = !!current;
    if (current && advanceAllowed && !touching && Date.now() >= manualUntil) {
      // Prefer a definite next card. When the current card was mapped but
      // its successor is not identifiable, allow the same exact visible
      // badge to request a single native gesture, never a guessed offset.
      const old = lastScroll;
      skip(current);
      if (current.classList.contains(CLASS_AI_REEL) && !current.classList.contains(CLASS_REEL) &&
          !pendingMappedAI && old === lastScroll && Date.now() - lastScroll >= 950) {
        const list = mappedMarkers.get(current);
        if (list && list.length) {
          unresolved.push(...list);
          currentHandled = false;
        }
      }
    }
    inspection.visible = processFallback(unresolved, kind, currentHandled);
    // Clear a detached curtain on a synchronous hop before painting the
    // next ordinary Reel. Scroll/DOM events handle asynchronous movement.
    if (lastScroll !== scrollAt && aiEnabled && kind === "reels") updatePreview();
    else schedulePreview();
    aiInspection = inspection;
    lastScanMs = Math.max(0, Math.min(100000, Date.now() - started));
  }
  function schedule() {
    if (scheduled) return;
    const now = Date.now();
    const delay = Math.max(260, 560 - (now - lastScan), 190 - (now - lastScrollEvent));
    scheduled = window.setTimeout(() => {
      scheduled = 0;
      try { scan(false); } catch (_) { /* fail open; keep the web page usable */ }
    }, delay);
  }
  function configure(options) {
    if (!options) return;
    const newEnabled = typeof options.enabled === "boolean" ? options.enabled : enabled;
    const newAI = typeof options.aiEnabled === "boolean" ? options.aiEnabled : aiEnabled;
    const newMenus = typeof options.hideMenus === "boolean" ? options.hideMenus : hideMenus;
    const newAdvance = typeof options.advanceAllowed === "boolean" ? options.advanceAllowed : advanceAllowed;
    const filtersChanged = newEnabled !== enabled || newAI !== aiEnabled || newMenus !== hideMenus;
    const advanceChanged = newAdvance !== advanceAllowed;
    enabled = newEnabled;
    aiEnabled = newAI;
    hideMenus = newMenus;
    advanceAllowed = newAdvance;
    if (!advanceAllowed && fallbackEpisode) fallbackEpisode.request = 0;
    if (!aiEnabled) { pendingMappedAI = null; clearPreviews(); }
    if (filtersChanged) {
      cacheDirty = true;
      scan();
    } else if (advanceChanged) schedule();
  }
  function report() {
    return { version: 1, session, count, aiCount, skipCount, mode: mode(), authVisible: authVisible(), active: enabled, aiActive: aiEnabled, hidden: activeRoots.size,
      aiCandidates: aiInspection.candidates, aiMapped: aiInspection.mapped, aiUnresolved: aiInspection.unresolved, aiHidden: aiInspection.hidden,
      aiVisible: aiInspection.visible, aiFallbackAttempts: fallbackAttempts, aiFallbackSuccess: fallbackSuccess, aiNextKnown: aheadCheckedTotal,
      aiSwipeRequest: aiEnabled && advanceAllowed && fallbackEpisode ? fallbackEpisode.request : 0,
      scanMs: lastScanMs, aiPreviewPrepared: previewCards.size, aiPreviewVisible: previewVisible };
  }
  function start() {
    if (observer) return;
    observer = new MutationObserver(records => { cacheDirty = true; schedulePreview(records); schedule(); });
    observer.observe(document.documentElement, {
      subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ["aria-label", "title", "data-testid", "data-ad", "data-sponsored", "data-ai-generated", "src", "href", "type", "autocomplete", "name", "hidden"]
    });
    window.addEventListener("scroll", () => {
      lastScrollEvent = Date.now();
      // Detached curtain should not remain on an ordinary Reel during
      // inertial movement. Prepared card covers move with the cards.
      if (previewEpisode && !visibleDisclosure(previewEpisode.marker)) hideCurtain();
      schedulePreview(); schedule();
    }, { passive: true, capture: true });
    window.addEventListener("popstate", () => { clearPreviews(); schedule(); });
    window.addEventListener("touchstart", () => { touching = true; touchStarted = Date.now(); manualUntil = touchStarted + 700; }, { passive: true, capture: true });
    const touchEnd = () => { touching = false; manualUntil = Date.now() + 700; schedule(); };
    window.addEventListener("touchend", touchEnd, { passive: true, capture: true });
    window.addEventListener("touchcancel", touchEnd, { passive: true, capture: true });
    // Stop an automatically restarted hidden video.
    document.addEventListener("play", event => {
      if ((enabled || aiEnabled) && event.target instanceof HTMLVideoElement &&
          event.target.closest("." + CLASS_REEL + ",." + CLASS_FEED + ",." + CLASS_AI_FEED)) {
        try { event.target.pause(); } catch (_) {}
      }
    }, true);
    window.setInterval(schedule, 1100);
    schedule();
  }
  window.__reelsBrowserV1 = { version: 1, configure, report, scan, claimAiSwipe };
  if (document.documentElement) start();
  else document.addEventListener("DOMContentLoaded", start, { once: true });
})();

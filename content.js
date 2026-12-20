(function () {
  "use strict";

  if (window.__YTAS_INITIALIZED__) {
    return;
  }
  window.__YTAS_INITIALIZED__ = true;

  const YTAS = window.YTAS;

  const SELECTORS = {
    player: "#movie_player, .html5-video-player",
    skipButtons: [
      ".ytp-skip-ad-button",
      ".ytp-ad-skip-button",
      ".ytp-ad-skip-button-modern",
      ".videoAdUiSkipButton",
      "button[id^='skip-button']"
    ],
    overlayClose: [
      ".ytp-ad-overlay-close-button",
      ".ytp-ad-overlay-close-container button"
    ],
    watchChannelLinks: [
      "ytd-watch-metadata ytd-video-owner-renderer #channel-name a",
      "ytd-video-owner-renderer #channel-name a",
      "#upload-info ytd-channel-name a",
      "ytd-watch-metadata ytd-channel-name a"
    ],
    shortsChannelLinks: [
      "ytd-reel-video-renderer[is-active] ytd-channel-name a",
      "ytd-reel-video-renderer[is-active] #channel-name a"
    ],
    shortsNextButtons: [
      "#navigation-button-down button",
      "ytd-shorts button[aria-label='Next video']",
      "ytd-shorts button[aria-label*='Next' i]"
    ]
  };

  let settings = YTAS.mergeSettings(null);
  let lastUrl = "";
  let currentVideoId = "";
  let currentPageType = "other";
  let currentChannelName = "";
  let currentChannelKey = "";

  let segments = [];
  let segmentsLoadedForVideoId = "";
  let segmentFetchInFlightFor = "";
  const skippedSegmentIds = new Set();

  let wasAdPlaying = false;
  let savedMuted = false;
  let savedPlaybackRate = 1;
  let appliedMute = false;
  let appliedSpeedUp = false;
  let lastAdSkipClickAt = 0;
  let adStartedAt = 0;
  let adStartDuration = 0;
  let adCounted = false;

  let lastAdvancedShortId = "";
  let shortAdvanceCooldownUntil = 0;

  let toastEl = null;
  let toastHideTimer = null;
  let toastHovering = false;
  let channelRetryTimers = [];
  let mutationScheduled = false;
  const boundVideos = new WeakSet();

  function parsePageInfo(urlString) {
    try {
      const url = new URL(urlString);
      const path = url.pathname || "/";
      if (path === "/watch") {
        const v = url.searchParams.get("v") || "";
        return { pageType: "watch", videoId: v };
      }
      const shortsMatch = path.match(/^\/shorts\/([a-zA-Z0-9_-]+)/);
      if (shortsMatch) {
        return { pageType: "shorts", videoId: shortsMatch[1] };
      }
      const liveMatch = path.match(/^\/live\/([a-zA-Z0-9_-]+)/);
      if (liveMatch) {
        return { pageType: "live", videoId: liveMatch[1] };
      }
      return { pageType: "other", videoId: "" };
    } catch (_) {
      return { pageType: "other", videoId: "" };
    }
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function getPlayer() {
    return document.querySelector(SELECTORS.player);
  }

  function getPrimaryVideo() {
    if (currentPageType === "shorts") {
      const activeShortVideo = document.querySelector("ytd-reel-video-renderer[is-active] video");
      if (activeShortVideo) return activeShortVideo;
    }
    const player = getPlayer();
    if (player) {
      const playerVideo = player.querySelector("video.html5-main-video, video");
      if (playerVideo) return playerVideo;
    }
    return document.querySelector("video");
  }

  function isCurrentlyActive() {
    if (!settings.enabled) return false;
    if (YTAS.isChannelAllowlisted(settings, currentChannelKey, currentChannelName)) {
      return false;
    }
    return true;
  }

  function safeSendMessage(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          resolve(response || null);
        });
      } catch (_) {
        resolve(null);
      }
    });
  }

  function recordSkip(kind, secondsSaved) {
    safeSendMessage({
      type: "RECORD_SKIP",
      kind,
      secondsSaved: Math.max(0, Math.round(Number(secondsSaved) || 0))
    });
  }

  function dismissToast() {
    if (toastHideTimer) {
      clearTimeout(toastHideTimer);
      toastHideTimer = null;
    }
    if (toastEl) {
      toastEl.classList.remove("ytas-toast-visible");
    }
  }

  function scheduleToastHide(delayMs) {
    if (toastHideTimer) clearTimeout(toastHideTimer);
    toastHideTimer = setTimeout(() => {
      if (!toastHovering) {
        dismissToast();
      }
    }, delayMs);
  }

  function showToast(text, onUndo) {
    if (!settings.showToast) return;

    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.className = "ytas-toast";
      toastEl.setAttribute("role", "status");
      toastEl.setAttribute("aria-live", "polite");

      toastEl.addEventListener("mouseenter", () => {
        toastHovering = true;
        if (toastHideTimer) clearTimeout(toastHideTimer);
      });
      toastEl.addEventListener("mouseleave", () => {
        toastHovering = false;
        scheduleToastHide(1800);
      });
    }

    const player = getPlayer();
    const mountTarget = player && isVisible(player) ? player : document.body;
    if (toastEl.parentElement !== mountTarget) {
      mountTarget.appendChild(toastEl);
    }
    toastEl.classList.toggle("ytas-toast-fixed", mountTarget === document.body);

    toastEl.textContent = "";
    const dot = document.createElement("span");
    dot.className = "ytas-toast-dot";
    const label = document.createElement("span");
    label.className = "ytas-toast-text";
    label.textContent = text;
    toastEl.appendChild(dot);
    toastEl.appendChild(label);

    if (typeof onUndo === "function") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ytas-toast-undo";
      btn.textContent = "Undo";
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        onUndo();
        dismissToast();
      });
      toastEl.appendChild(btn);
    }

    requestAnimationFrame(() => {
      if (toastEl) toastEl.classList.add("ytas-toast-visible");
    });
    scheduleToastHide(onUndo ? 4500 : 3000);
  }

  function detectChannelInfo() {
    const selectors =
      currentPageType === "shorts" ? SELECTORS.shortsChannelLinks : SELECTORS.watchChannelLinks;

    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const text = (el.textContent || "").trim().replace(/\s+/g, " ");
      const href = el.getAttribute("href") || "";
      const handleMatch = href.match(/\/(@[^/?#]+)/);
      const key = handleMatch ? handleMatch[1].toLowerCase() : YTAS.normalizeChannel(text);
      if (text || key) {
        currentChannelName = text || key;
        currentChannelKey = key;
        return true;
      }
    }
    return false;
  }

  function clearChannelRetries() {
    for (const id of channelRetryTimers) {
      clearTimeout(id);
    }
    channelRetryTimers = [];
  }

  function scheduleChannelDetection() {
    clearChannelRetries();
    if (detectChannelInfo()) return;
    for (const delay of [350, 900, 1800, 3200]) {
      channelRetryTimers.push(
        setTimeout(() => {
          if (detectChannelInfo() && !isCurrentlyActive()) {
            restoreAdOverrides(getPrimaryVideo());
          }
        }, delay)
      );
    }
  }

  async function maybeFetchSegments(force) {
    if (currentPageType !== "watch" && currentPageType !== "live") return;
    if (!currentVideoId) return;
    if (YTAS.getEnabledCategories(settings).length === 0) return;
    if (!force && segmentsLoadedForVideoId === currentVideoId) return;
    if (segmentFetchInFlightFor === currentVideoId) return;

    const targetVideoId = currentVideoId;
    segmentFetchInFlightFor = targetVideoId;
    const res = await safeSendMessage({
      type: "FETCH_SPONSOR_SEGMENTS",
      videoId: targetVideoId
    });
    if (segmentFetchInFlightFor === targetVideoId) {
      segmentFetchInFlightFor = "";
    }
    if (targetVideoId !== currentVideoId) return;

    if (res && res.ok && Array.isArray(res.segments)) {
      segments = res.segments;
      segmentsLoadedForVideoId = targetVideoId;
      checkSponsorSegments(getPrimaryVideo());
    }
  }

  function setSafePlaybackRate(video, preferredRates) {
    for (const rate of preferredRates) {
      try {
        video.playbackRate = rate;
        return true;
      } catch (_) {
        // Try next lower rate
      }
    }
    return false;
  }

  function restoreAdOverrides(video) {
    if (video) {
      if (appliedMute) {
        video.muted = savedMuted;
      }
      if (appliedSpeedUp) {
        setSafePlaybackRate(video, [savedPlaybackRate || 1, 1]);
      }
    }
    appliedMute = false;
    appliedSpeedUp = false;
    wasAdPlaying = false;
    adStartedAt = 0;
    adStartDuration = 0;
    adCounted = false;
  }

  function isAdActive(player) {
    if (!player) return false;
    return (
      player.classList.contains("ad-showing") ||
      player.classList.contains("ad-interrupting")
    );
  }

  function closeOverlayAds() {
    if (!settings.closeOverlayAds) return;
    for (const sel of SELECTORS.overlayClose) {
      const btn = document.querySelector(sel);
      if (btn && isVisible(btn)) {
        btn.click();
      }
    }
  }

  function handleAds() {
    const player = getPlayer();
    const video = getPrimaryVideo();
    if (!player || !video) return;

    if (!isCurrentlyActive() || !settings.skipAds) {
      if (wasAdPlaying || appliedMute || appliedSpeedUp) {
        restoreAdOverrides(video);
      }
      return;
    }

    closeOverlayAds();

    if (!isAdActive(player)) {
      if (wasAdPlaying) {
        const elapsed = adStartedAt > 0 ? (Date.now() - adStartedAt) / 1000 : 0;
        const estimatedSaved =
          !adCounted && appliedSpeedUp && adStartDuration > 0
            ? Math.min(180, Math.max(0, adStartDuration - elapsed))
            : 0;
        if (!adCounted && appliedSpeedUp && estimatedSaved >= 2) {
          recordSkip("ad", estimatedSaved);
          showToast("Fast-forwarded ad (" + YTAS.formatDuration(estimatedSaved) + " saved)");
        }
        restoreAdOverrides(video);
      }
      return;
    }

    // Ad is currently showing
    if (!wasAdPlaying) {
      wasAdPlaying = true;
      savedMuted = video.muted;
      savedPlaybackRate = video.playbackRate || 1;
      appliedMute = false;
      appliedSpeedUp = false;
      adStartedAt = Date.now();
      adStartDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
      adCounted = false;
    } else if (adStartDuration === 0 && Number.isFinite(video.duration) && video.duration > 0) {
      adStartDuration = video.duration;
    }

    if (settings.muteAds && !video.muted) {
      video.muted = true;
      appliedMute = true;
    }

    if (settings.speedUpAds && video.playbackRate < 2) {
      if (setSafePlaybackRate(video, [16, 8, 4, 2])) {
        appliedSpeedUp = true;
      }
    }

    const now = Date.now();
    if (now - lastAdSkipClickAt < 400) return;

    for (const sel of SELECTORS.skipButtons) {
      const btn = player.querySelector(sel);
      if (btn && isVisible(btn)) {
        const remaining =
          Number.isFinite(video.duration) && video.duration > video.currentTime
            ? Math.min(180, Math.max(0, video.duration - video.currentTime))
            : 0;
        lastAdSkipClickAt = now;
        btn.click();
        if (!adCounted) {
          adCounted = true;
          recordSkip("ad", remaining);
          showToast(
            remaining >= 2
              ? "Skipped ad (" + YTAS.formatDuration(remaining) + " saved)"
              : "Skipped ad"
          );
        }
        return;
      }
    }
  }

  function checkSponsorSegments(video) {
    if (!video || !isCurrentlyActive()) return;
    if (currentPageType !== "watch" && currentPageType !== "live") return;
    if (segments.length === 0) return;

    const player = getPlayer();
    if (isAdActive(player)) return;

    const currentTime = video.currentTime;
    if (!Number.isFinite(currentTime)) return;

    const enabledCategories = YTAS.getEnabledCategories(settings);
    if (enabledCategories.length === 0) return;

    for (const seg of segments) {
      if (skippedSegmentIds.has(seg.uuid)) continue;
      if (!enabledCategories.includes(seg.category)) continue;

      if (currentTime >= seg.start && currentTime < seg.end - 0.35) {
        const maxEnd =
          Number.isFinite(video.duration) && video.duration > 0
            ? video.duration - 0.1
            : seg.end;
        const target = Math.min(seg.end, maxEnd);
        if (target <= currentTime + 0.2) continue;

        const fromTime = currentTime;
        const savedSeconds = target - fromTime;
        skippedSegmentIds.add(seg.uuid);
        video.currentTime = target;

        const catLabel = YTAS.CATEGORY_LABELS[seg.category] || seg.category;
        recordSkip("segment", savedSeconds);
        showToast(
          "Skipped " + catLabel + " (" + YTAS.formatDuration(savedSeconds) + ")",
          () => {
            video.currentTime = fromTime;
          }
        );
        return;
      }
    }
  }

  function advanceShort() {
    const now = Date.now();
    if (now < shortAdvanceCooldownUntil) return;
    if (currentVideoId && lastAdvancedShortId === currentVideoId) return;

    lastAdvancedShortId = currentVideoId || "unknown";
    shortAdvanceCooldownUntil = now + 1800;

    let clicked = false;
    for (const sel of SELECTORS.shortsNextButtons) {
      const btn = document.querySelector(sel);
      if (btn && isVisible(btn) && !btn.disabled) {
        btn.click();
        clicked = true;
        break;
      }
    }

    if (!clicked) {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowDown",
          code: "ArrowDown",
          keyCode: 40,
          which: 40,
          bubbles: true
        })
      );
    }

    recordSkip("short", 0);
    showToast("Auto-advanced to next Short");
  }

  function checkShorts(video) {
    if (!video || !isCurrentlyActive() || !settings.autoAdvanceShorts) return;
    if (currentPageType !== "shorts") return;
    if (!Number.isFinite(video.duration) || video.duration <= 0) return;

    if (video.currentTime >= video.duration - 0.25) {
      advanceShort();
    }
  }

  function bindVideoListeners(video) {
    if (!video || boundVideos.has(video)) return;
    boundVideos.add(video);

    video.addEventListener("timeupdate", () => {
      handleAds();
      checkSponsorSegments(video);
      checkShorts(video);
    });
    video.addEventListener("play", () => {
      handleAds();
      checkSponsorSegments(video);
    });
    video.addEventListener("seeked", () => {
      checkSponsorSegments(video);
    });
    video.addEventListener("ended", () => {
      checkShorts(video);
    });
  }

  function handleNavigation(force) {
    const href = window.location.href;
    if (!force && href === lastUrl) return;
    lastUrl = href;

    const info = parsePageInfo(href);
    const videoChanged = info.videoId !== currentVideoId || info.pageType !== currentPageType;

    currentPageType = info.pageType;
    currentVideoId = info.videoId;

    if (videoChanged) {
      currentChannelName = "";
      currentChannelKey = "";
      segments = [];
      segmentsLoadedForVideoId = "";
      segmentFetchInFlightFor = "";
      skippedSegmentIds.clear();
      lastAdvancedShortId = "";
      restoreAdOverrides(getPrimaryVideo());
      dismissToast();
    }

    scheduleChannelDetection();
    bindVideoListeners(getPrimaryVideo());

    if (currentPageType === "watch" || currentPageType === "live") {
      maybeFetchSegments(false);
    }
    handleAds();
  }

  function tick() {
    if (window.location.href !== lastUrl) {
      handleNavigation(false);
      return;
    }
    if (!currentChannelKey && (currentPageType === "watch" || currentPageType === "shorts")) {
      detectChannelInfo();
    }
    const video = getPrimaryVideo();
    if (video) {
      bindVideoListeners(video);
    }
    handleAds();
  }

  function startObserver() {
    const observer = new MutationObserver(() => {
      if (mutationScheduled) return;
      mutationScheduled = true;
      setTimeout(() => {
        mutationScheduled = false;
        tick();
      }, 250);
    });

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "is-active"]
    });
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.type !== "GET_PAGE_INFO") {
      return false;
    }
    detectChannelInfo();
    sendResponse({
      url: window.location.href,
      pageType: currentPageType,
      videoId: currentVideoId,
      channelName: currentChannelName,
      channelKey: currentChannelKey,
      allowlisted: YTAS.isChannelAllowlisted(settings, currentChannelKey, currentChannelName),
      segmentCount: segments.length
    });
    return true;
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "sync") return;
    const prevEnabledCategories = YTAS.getEnabledCategories(settings).join(",");
    const nextPatch = {};
    for (const [key, change] of Object.entries(changes)) {
      nextPatch[key] = change.newValue;
    }
    settings = YTAS.mergeSettings(Object.assign({}, settings, nextPatch));
    const nextEnabledCategories = YTAS.getEnabledCategories(settings).join(",");

    if (!isCurrentlyActive() || !settings.skipAds) {
      restoreAdOverrides(getPrimaryVideo());
    }
    if (nextEnabledCategories && nextEnabledCategories !== prevEnabledCategories) {
      maybeFetchSegments(false);
    }
    handleAds();
    checkSponsorSegments(getPrimaryVideo());
  });

  async function init() {
    try {
      const stored = await chrome.storage.sync.get(null);
      settings = YTAS.mergeSettings(stored);
    } catch (_) {
      settings = YTAS.mergeSettings(null);
    }

    handleNavigation(true);
    startObserver();
    setInterval(tick, 750);

    document.addEventListener("yt-navigate-finish", () => handleNavigation(true));
    document.addEventListener("yt-page-data-updated", () => {
      detectChannelInfo();
      tick();
    });
    window.addEventListener("popstate", () => handleNavigation(false));
  }

  init();
})();

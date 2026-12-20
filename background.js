"use strict";

importScripts("defaults.js");

const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 100;
const sponsorCache = new Map();
let statsQueue = Promise.resolve();

function updateBadge(enabled) {
  try {
    if (enabled) {
      chrome.action.setBadgeText({ text: "" });
    } else {
      chrome.action.setBadgeText({ text: "OFF" });
      chrome.action.setBadgeBackgroundColor({ color: "#52525b" });
    }
  } catch (_) {
    // Ignore badge errors in contexts without action API.
  }
}

async function ensureDefaults() {
  const existingSync = await chrome.storage.sync.get(null);
  const nextSettings = self.YTAS.mergeSettings(existingSync);
  const missingKeys = Object.keys(self.YTAS.DEFAULT_SETTINGS).filter(
    (key) => !(key in existingSync)
  );
  if (missingKeys.length > 0) {
    const patch = {};
    for (const key of missingKeys) {
      patch[key] = nextSettings[key];
    }
    await chrome.storage.sync.set(patch);
  }

  const existingLocal = await chrome.storage.local.get("stats");
  if (!existingLocal.stats) {
    await chrome.storage.local.set({ stats: self.YTAS.mergeStats(null) });
  }

  updateBadge(nextSettings.enabled);
}

chrome.runtime.onInstalled.addListener(() => {
  ensureDefaults();
});

chrome.runtime.onStartup.addListener(async () => {
  const data = await chrome.storage.sync.get("enabled");
  updateBadge(data.enabled !== false);
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "sync" && changes.enabled) {
    updateBadge(changes.enabled.newValue !== false);
  }
});

async function sha256HexPrefix(text, length) {
  const data = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const bytes = new Uint8Array(hashBuffer);
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, "0");
    if (hex.length >= length) break;
  }
  return hex.slice(0, length);
}

function pruneCache() {
  const now = Date.now();
  for (const [key, entry] of sponsorCache.entries()) {
    if (now - entry.fetchedAt > CACHE_TTL_MS) {
      sponsorCache.delete(key);
    }
  }
  while (sponsorCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = sponsorCache.keys().next().value;
    sponsorCache.delete(oldestKey);
  }
}

async function fetchSponsorSegments(videoId) {
  if (typeof videoId !== "string" || !/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
    return { ok: false, error: "Invalid video ID", segments: [] };
  }

  const cached = sponsorCache.get(videoId);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return { ok: true, segments: cached.segments, cached: true };
  }

  const prefix = await sha256HexPrefix(videoId, 4);
  const categories = encodeURIComponent(JSON.stringify(self.YTAS.SPONSOR_CATEGORIES));
  const actionTypes = encodeURIComponent(JSON.stringify(["skip"]));
  const url =
    "https://sponsor.ajay.app/api/skipSegments/" +
    prefix +
    "?categories=" +
    categories +
    "&actionTypes=" +
    actionTypes;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(url, {
      method: "GET",
      signal: controller.signal
    });

    let segments = [];
    if (res.status === 404) {
      segments = [];
    } else if (!res.ok) {
      return { ok: false, error: "HTTP " + res.status, segments: [] };
    } else {
      const payload = await res.json();
      if (Array.isArray(payload)) {
        const match = payload.find((item) => item && item.videoID === videoId);
        if (match && Array.isArray(match.segments)) {
          segments = match.segments
            .filter(
              (seg) =>
                seg &&
                Array.isArray(seg.segment) &&
                seg.segment.length === 2 &&
                Number.isFinite(seg.segment[0]) &&
                Number.isFinite(seg.segment[1]) &&
                seg.segment[1] > seg.segment[0] + 0.4
            )
            .map((seg) => ({
              uuid: String(seg.UUID || seg.segment.join("-")),
              category: String(seg.category || "sponsor"),
              start: Number(seg.segment[0]),
              end: Number(seg.segment[1])
            }))
            .sort((a, b) => a.start - b.start);
        }
      }
    }

    sponsorCache.set(videoId, { fetchedAt: Date.now(), segments });
    pruneCache();
    return { ok: true, segments };
  } catch (err) {
    return {
      ok: false,
      error: err && err.name === "AbortError" ? "Request timed out" : "Network error",
      segments: []
    };
  } finally {
    clearTimeout(timer);
  }
}

function recordSkip(kind, secondsSaved) {
  const safeSeconds = Math.max(0, Math.min(3600, Number(secondsSaved) || 0));
  statsQueue = statsQueue
    .then(async () => {
      const data = await chrome.storage.local.get("stats");
      const stats = self.YTAS.mergeStats(data.stats);
      if (kind === "ad") {
        stats.adsSkipped += 1;
      } else if (kind === "segment") {
        stats.segmentsSkipped += 1;
      } else if (kind === "short") {
        stats.shortsSkipped += 1;
      }
      stats.timeSavedSeconds += Math.round(safeSeconds);
      await chrome.storage.local.set({ stats });
      return stats;
    })
    .catch(() => {});
  return statsQueue;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== "string") {
    return false;
  }

  if (message.type === "FETCH_SPONSOR_SEGMENTS") {
    fetchSponsorSegments(message.videoId).then(sendResponse);
    return true;
  }

  if (message.type === "RECORD_SKIP") {
    recordSkip(message.kind, message.secondsSaved).then(() => sendResponse({ ok: true }));
    return true;
  }

  return false;
});

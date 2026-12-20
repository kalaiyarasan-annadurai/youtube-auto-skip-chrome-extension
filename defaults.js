(function (global) {
  "use strict";

  const YTAS_DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    skipAds: true,
    muteAds: true,
    speedUpAds: true,
    closeOverlayAds: true,
    skipSponsors: true,
    skipSelfPromo: true,
    skipIntro: false,
    skipOutro: false,
    skipInteraction: false,
    autoAdvanceShorts: false,
    showToast: true,
    allowlist: []
  });

  const YTAS_DEFAULT_STATS = Object.freeze({
    adsSkipped: 0,
    segmentsSkipped: 0,
    shortsSkipped: 0,
    timeSavedSeconds: 0
  });

  const YTAS_SPONSOR_CATEGORIES = Object.freeze([
    "sponsor",
    "selfpromo",
    "intro",
    "outro",
    "interaction"
  ]);

  const YTAS_CATEGORY_SETTING_MAP = Object.freeze({
    sponsor: "skipSponsors",
    selfpromo: "skipSelfPromo",
    intro: "skipIntro",
    outro: "skipOutro",
    interaction: "skipInteraction"
  });

  const YTAS_CATEGORY_LABELS = Object.freeze({
    sponsor: "sponsor",
    selfpromo: "self-promo",
    intro: "intro",
    outro: "outro",
    interaction: "reminder"
  });

  function normalizeChannel(value) {
    if (typeof value !== "string") return "";
    return value.trim().toLowerCase().replace(/\s+/g, " ");
  }

  function mergeSettings(raw) {
    const merged = Object.assign({}, YTAS_DEFAULT_SETTINGS, raw || {});
    merged.allowlist = Array.isArray(merged.allowlist)
      ? Array.from(new Set(merged.allowlist.map(normalizeChannel).filter(Boolean)))
      : [];
    return merged;
  }

  function mergeStats(raw) {
    const src = raw || {};
    return {
      adsSkipped: Number.isFinite(src.adsSkipped) ? src.adsSkipped : 0,
      segmentsSkipped: Number.isFinite(src.segmentsSkipped) ? src.segmentsSkipped : 0,
      shortsSkipped: Number.isFinite(src.shortsSkipped) ? src.shortsSkipped : 0,
      timeSavedSeconds: Number.isFinite(src.timeSavedSeconds) ? src.timeSavedSeconds : 0
    };
  }

  function getEnabledCategories(settings) {
    return YTAS_SPONSOR_CATEGORIES.filter((cat) => Boolean(settings[YTAS_CATEGORY_SETTING_MAP[cat]]));
  }

  function formatDuration(totalSeconds) {
    const s = Math.max(0, Math.round(Number(totalSeconds) || 0));
    if (s < 60) return s + "s";
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    if (h > 0) return m > 0 ? h + "h " + m + "m" : h + "h";
    return rem > 0 ? m + "m " + rem + "s" : m + "m";
  }

  function isChannelAllowlisted(settings, channelKey, channelName) {
    if (!settings || !Array.isArray(settings.allowlist) || settings.allowlist.length === 0) {
      return false;
    }
    const keyNorm = normalizeChannel(channelKey);
    const nameNorm = normalizeChannel(channelName);
    return settings.allowlist.some(
      (entry) => (keyNorm && entry === keyNorm) || (nameNorm && entry === nameNorm)
    );
  }

  const api = {
    DEFAULT_SETTINGS: YTAS_DEFAULT_SETTINGS,
    DEFAULT_STATS: YTAS_DEFAULT_STATS,
    SPONSOR_CATEGORIES: YTAS_SPONSOR_CATEGORIES,
    CATEGORY_SETTING_MAP: YTAS_CATEGORY_SETTING_MAP,
    CATEGORY_LABELS: YTAS_CATEGORY_LABELS,
    normalizeChannel,
    mergeSettings,
    mergeStats,
    getEnabledCategories,
    formatDuration,
    isChannelAllowlisted
  };

  global.YTAS = api;
})(typeof self !== "undefined" ? self : window);

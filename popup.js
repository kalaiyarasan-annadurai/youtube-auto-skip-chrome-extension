(function () {
  "use strict";

  const YTAS = window.YTAS;

  const appEl = document.getElementById("app");
  const enabledEl = document.getElementById("enabled");
  const statusTextEl = document.getElementById("statusText");
  const adSubRowsEl = document.getElementById("adSubRows");

  const statAdsEl = document.getElementById("statAds");
  const statSegmentsEl = document.getElementById("statSegments");
  const statTimeEl = document.getElementById("statTime");
  const resetStatsBtn = document.getElementById("resetStats");

  const channelCardEl = document.getElementById("channelCard");
  const channelNameEl = document.getElementById("channelName");
  const channelToggleBtn = document.getElementById("channelToggleBtn");

  const allowlistSectionEl = document.getElementById("allowlistSection");
  const allowlistChipsEl = document.getElementById("allowlistChips");
  const segmentBadgeEl = document.getElementById("segmentBadge");

  const settingInputs = Array.from(document.querySelectorAll("input[data-setting]"));

  let settings = YTAS.mergeSettings(null);
  let activePageInfo = null;

  function renderSettings() {
    enabledEl.checked = Boolean(settings.enabled);
    appEl.classList.toggle("is-disabled", !settings.enabled);
    adSubRowsEl.classList.toggle("is-dimmed", !settings.skipAds);

    for (const input of settingInputs) {
      const key = input.dataset.setting;
      input.checked = Boolean(settings[key]);
    }

    const pausedHere =
      activePageInfo &&
      (activePageInfo.channelKey || activePageInfo.channelName) &&
      YTAS.isChannelAllowlisted(
        settings,
        activePageInfo.channelKey,
        activePageInfo.channelName
      );

    if (!settings.enabled) {
      statusTextEl.textContent = "Paused globally";
    } else if (pausedHere) {
      statusTextEl.textContent = "Paused on this channel";
    } else {
      statusTextEl.textContent = "Active on YouTube";
    }

    renderChannelCard();
    renderAllowlist();
  }

  function renderStats(rawStats) {
    const stats = YTAS.mergeStats(rawStats);
    statAdsEl.textContent = String(stats.adsSkipped);
    statSegmentsEl.textContent = String(stats.segmentsSkipped);
    statTimeEl.textContent = YTAS.formatDuration(stats.timeSavedSeconds);
  }

  function renderChannelCard() {
    if (!activePageInfo || (!activePageInfo.channelKey && !activePageInfo.channelName)) {
      channelCardEl.classList.add("hidden");
      return;
    }

    const label = activePageInfo.channelName || activePageInfo.channelKey;
    const paused = YTAS.isChannelAllowlisted(
      settings,
      activePageInfo.channelKey,
      activePageInfo.channelName
    );

    channelCardEl.classList.remove("hidden");
    channelNameEl.textContent = label;
    channelToggleBtn.textContent = paused ? "Resume here" : "Pause here";
    channelToggleBtn.classList.toggle("is-paused", paused);
  }

  function renderAllowlist() {
    const list = settings.allowlist || [];
    if (list.length === 0) {
      allowlistSectionEl.classList.add("hidden");
      allowlistChipsEl.textContent = "";
      return;
    }

    allowlistSectionEl.classList.remove("hidden");
    allowlistChipsEl.textContent = "";

    for (const entry of list) {
      const chip = document.createElement("span");
      chip.className = "allow-chip";

      const name = document.createElement("span");
      name.textContent = entry;

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.textContent = "×";
      removeBtn.setAttribute("aria-label", "Resume skipping on " + entry);
      removeBtn.addEventListener("click", () => {
        const next = settings.allowlist.filter((item) => item !== entry);
        saveSetting("allowlist", next);
      });

      chip.appendChild(name);
      chip.appendChild(removeBtn);
      allowlistChipsEl.appendChild(chip);
    }
  }

  async function saveSetting(key, value) {
    settings = YTAS.mergeSettings(Object.assign({}, settings, { [key]: value }));
    renderSettings();
    await chrome.storage.sync.set({ [key]: settings[key] });
  }

  async function queryActiveYouTubeTab() {
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const tab = tabs && tabs[0];
      if (!tab || !tab.id || !tab.url || !tab.url.includes("youtube.com")) {
        activePageInfo = null;
        segmentBadgeEl.textContent = "Open YouTube to control channel";
        renderSettings();
        return;
      }

      chrome.tabs.sendMessage(tab.id, { type: "GET_PAGE_INFO" }, (response) => {
        if (chrome.runtime.lastError || !response) {
          activePageInfo = null;
          segmentBadgeEl.textContent = "Refresh YouTube tab to sync";
          renderSettings();
          return;
        }
        activePageInfo = response;
        if (response.pageType === "watch" || response.pageType === "live") {
          const count = Number(response.segmentCount) || 0;
          segmentBadgeEl.textContent =
            count > 0 ? count + " SponsorBlock segment" + (count === 1 ? "" : "s") : "No segments loaded";
        } else if (response.pageType === "shorts") {
          segmentBadgeEl.textContent = "Shorts page";
        } else {
          segmentBadgeEl.textContent = "YouTube ready";
        }
        renderSettings();
      });
    } catch (_) {
      activePageInfo = null;
      renderSettings();
    }
  }

  function bindEvents() {
    enabledEl.addEventListener("change", () => {
      saveSetting("enabled", enabledEl.checked);
    });

    for (const input of settingInputs) {
      input.addEventListener("change", () => {
        saveSetting(input.dataset.setting, input.checked);
      });
    }

    resetStatsBtn.addEventListener("click", async () => {
      const empty = YTAS.mergeStats(null);
      await chrome.storage.local.set({ stats: empty });
      renderStats(empty);
    });

    channelToggleBtn.addEventListener("click", () => {
      if (!activePageInfo) return;
      const key = YTAS.normalizeChannel(activePageInfo.channelKey || activePageInfo.channelName);
      if (!key) return;

      const nameNorm = YTAS.normalizeChannel(activePageInfo.channelName);
      const isPaused = YTAS.isChannelAllowlisted(settings, key, nameNorm);

      let nextList;
      if (isPaused) {
        nextList = settings.allowlist.filter((entry) => entry !== key && entry !== nameNorm);
      } else {
        nextList = settings.allowlist.concat(key);
      }
      saveSetting("allowlist", nextList);
    });

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === "local" && changes.stats) {
        renderStats(changes.stats.newValue);
      }
    });
  }

  async function init() {
    const [syncData, localData] = await Promise.all([
      chrome.storage.sync.get(null),
      chrome.storage.local.get("stats")
    ]);
    settings = YTAS.mergeSettings(syncData);
    renderSettings();
    renderStats(localData.stats);
    bindEvents();
    queryActiveYouTubeTab();
  }

  init();
})();

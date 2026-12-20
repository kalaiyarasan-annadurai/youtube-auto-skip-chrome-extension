# YouTube Auto Skip — Developer Guide

This guide documents the architecture, contracts, internal mechanics, maintenance workflows, and testing approach for **YouTube Auto Skip** (`v1.0.0`, Manifest V3).

---

## Table of Contents

1. [Architecture Overview](#architecture-overview)
2. [Project Structure](#project-structure)
3. [Manifest & Permissions](#manifest--permissions)
4. [Shared Module (`defaults.js`)](#shared-module-defaultsjs)
5. [Background Service Worker (`background.js`)](#background-service-worker-backgroundjs)
6. [Content Script (`content.js` & `content.css`)](#content-script-contentjs--contentcss)
7. [Popup UI (`popup.*`)](#popup-ui-popup)
8. [Message & Storage Contracts](#message--storage-contracts)
9. [Updating YouTube Selectors](#updating-youtube-selectors)
10. [Local Development & Debugging](#local-development--debugging)
11. [Verification & Testing](#verification--testing)
12. [Common Extension Recipes](#common-extension-recipes)
13. [Coding Guidelines](#coding-guidelines)

---

## Architecture Overview

The extension uses plain HTML, CSS, and JavaScript with zero build step. It follows a standard three-context Manifest V3 architecture plus one shared classic script:

```text
┌─────────────────────────┐        chrome.storage.sync         ┌────────────────────────┐
│       Popup UI          │◄──────────────────────────────────►│   Background Worker    │
│  popup.html/css/js      │        chrome.storage.local        │     background.js      │
│  (loads defaults.js)    │                                    │ (importScripts         │
└───────────┬─────────────┘                                    │   defaults.js)         │
            │                                                  └───────────▲────────────┘
            │ chrome.tabs.sendMessage                                      │
            │   { type: "GET_PAGE_INFO" }                                  │ chrome.runtime.sendMessage
            ▼                                                              │   FETCH_SPONSOR_SEGMENTS
┌─────────────────────────┐                                                │   RECORD_SKIP
│     Content Script      │────────────────────────────────────────────────┘
│  content.js/css         │
│  (runs on youtube.com)  │◄─── SponsorBlock fetch happens in background.js
│  (loads defaults.js)    │     (avoids page CSP/CORS issues + enables caching)
└─────────────────────────┘
```

### Design Choices
- **No bundler:** Classic scripts let you edit a file and hit Reload in `chrome://extensions`.
- **Single source of truth (`defaults.js`):** Attaches `YTAS` to `self` / `window` so it works identically in the service worker (`importScripts`), content script (`manifest.json`), and popup (`<script>`).
- **Network requests in the service worker:** Calling SponsorBlock from `background.js` avoids YouTube page CSP interference and keeps a shared in-memory TTL cache across tabs.
- **Idempotent initialization:** `content.js` guards against double injection with `window.__YTAS_INITIALIZED__` and tracks bound `<video>` elements with a `WeakSet`.

---

## Project Structure

```text
├── manifest.json       # MV3 manifest, permissions, scripts, and icons
├── defaults.js         # Shared defaults, SponsorBlock categories, helper functions
├── background.js       # Service worker: defaults init, badge, SponsorBlock API, stats queue
├── content.js          # YouTube SPA observer, ad skipper, segment skipper, Shorts advancer
├── content.css         # Toast overlay styles injected alongside content.js
├── popup.html          # Popup DOM structure (336px dark layout)
├── popup.css           # Popup styles and toggle switches
├── popup.js            # Popup bindings, stats rendering, allowlist UI
├── icons/
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
├── README.md           # Repository overview and quick start
├── USER_MANUAL.md      # End-user guide
└── DEVELOPER_GUIDE.md  # This document
```

---

## Manifest & Permissions

Key fields in `manifest.json`:
- `"manifest_version": 3`
- `"permissions": ["storage", "tabs"]`
  - `storage` — `chrome.storage.sync` (settings) and `chrome.storage.local` (stats).
  - `tabs` — lets `popup.js` inspect the active tab URL and send `GET_PAGE_INFO`.
- `"host_permissions": ["https://sponsor.ajay.app/*"]` — allows service worker fetches to SponsorBlock.
- `"content_scripts"`:
  - Matches `https://www.youtube.com/*` and `https://m.youtube.com/*`.
  - Loads `["defaults.js", "content.js"]` and `["content.css"]` at `"document_idle"`.

---

## Shared Module (`defaults.js`)

Exposes `global.YTAS` with:

| Symbol | Description |
| --- | --- |
| `DEFAULT_SETTINGS` | Frozen object with all default toggles and `allowlist: []`. |
| `DEFAULT_STATS` | Frozen object `{ adsSkipped: 0, segmentsSkipped: 0, shortsSkipped: 0, timeSavedSeconds: 0 }`. |
| `SPONSOR_CATEGORIES` | `["sponsor", "selfpromo", "intro", "outro", "interaction"]`. |
| `CATEGORY_SETTING_MAP` | Maps each SponsorBlock category string to its setting key (e.g. `sponsor` → `skipSponsors`). |
| `CATEGORY_LABELS` | Human-readable toast labels (e.g. `selfpromo` → `"self-promo"`). |
| `normalizeChannel(value)` | Trims, lowercases, and collapses whitespace. |
| `mergeSettings(raw)` | Fills missing keys from `DEFAULT_SETTINGS` and deduplicates/normalizes `allowlist`. |
| `mergeStats(raw)` | Safely coerces invalid/missing stat counters to `0`. |
| `getEnabledCategories(settings)` | Returns the subset of `SPONSOR_CATEGORIES` currently enabled. |
| `formatDuration(totalSeconds)` | Formats seconds into `45s`, `3m 12s`, `1h`, or `1h 2m`. |
| `isChannelAllowlisted(settings, key, name)` | Matches either normalized channel handle (`@foo`) or channel display name. |

---

## Background Service Worker (`background.js`)

Loaded with `importScripts("defaults.js")`.

### Responsibilities
1. **Default Initialization (`ensureDefaults`)**
   - On `chrome.runtime.onInstalled`, populates only *missing* keys in `chrome.storage.sync` so existing user settings are never overwritten.
   - Initializes `stats` in `chrome.storage.local` if absent.
2. **Action Badge (`updateBadge`)**
   - Clears the badge when `enabled !== false`.
   - Sets text `"OFF"` with background `#52525b` when `enabled === false`.
   - Reacts to `chrome.runtime.onStartup` and `chrome.storage.onChanged`.
3. **SponsorBlock Lookup (`fetchSponsorSegments`)**
   - Validates `videoId` with `/^[a-zA-Z0-9_-]{6,20}$/`.
   - Checks an in-memory `Map` cache (`CACHE_TTL_MS = 10 min`, `MAX_CACHE_ENTRIES = 100`).
   - Computes SHA-256 of `videoId` using `crypto.subtle.digest` and takes the first **4 hex characters**.
   - Fetches **all** supported categories in one request (`actionTypes=["skip"]`) so toggling a category in the popup works immediately against cached segments without refetching.
   - Uses a `5000ms` `AbortController` timeout.
   - Treats HTTP `404` as a valid empty segment list (cached to prevent repeat misses).
   - Filters out malformed or ultra-short (`<= 0.4s`) segments and sorts ascending by `start`.
4. **Serialized Stats Queue (`recordSkip`)**
   - Chains writes onto `statsQueue` (`Promise`) so rapid back-to-back skips cannot clobber each other with stale reads.
   - Clamps `secondsSaved` to `[0, 3600]`.

> **Note:** In MV3, the service worker may go idle and clear the in-memory `sponsorCache`. That is safe—it simply re-fetches on demand when needed.

---

## Content Script (`content.js` & `content.css`)

### Navigation & Channel Detection
YouTube is a single-page app (SPA). Navigation is tracked through:
- `yt-navigate-finish` event (primary).
- `yt-page-data-updated` event (triggers channel re-detection and a tick).
- `popstate` event (browser Back/Forward).
- URL comparison inside `tick()` (`setInterval(..., 750)` + `250ms` throttled `MutationObserver`).

`parsePageInfo(urlString)` recognizes:
- `/watch?v=<id>` → `pageType: "watch"`
- `/shorts/<id>` → `pageType: "shorts"`
- `/live/<id>` → `pageType: "live"`
- Anything else → `pageType: "other"`

When `videoId` or `pageType` changes, `content.js` resets channel info, loaded segments, `skippedSegmentIds`, ad overrides, and Shorts guards, then retries `detectChannelInfo()` at `[350, 900, 1800, 3200] ms` because YouTube hydrates owner DOM asynchronously.

Channel keys prefer the `@handle` extracted from the link `href` (lowercased), falling back to the normalized channel name.

### Ad Handling & Safe State Restoration
- Active ad check: player element has class `ad-showing` or `ad-interrupting`.
- Entering ad state (`!wasAdPlaying`): snapshots `video.muted` and `video.playbackRate` once.
- Uses separate `appliedMute` and `appliedSpeedUp` flags so exiting an ad **only restores properties the extension modified** (e.g., if the user had already muted the video, it stays muted after the ad).
- Speed-up tries `[16, 8, 4, 2]` inside `try/catch` to handle browser rate limits gracefully.
- Skip button clicks are throttled to once per `400ms`.
- Time saved estimates are capped at `180s` per ad.
- If the extension is disabled or the current channel is allowlisted, `restoreAdOverrides()` runs immediately.

### SponsorBlock Segment Skipping
- Fetches segments only on `watch` / `live` pages when at least one category is enabled.
- Guards against stale async responses (`if (targetVideoId !== currentVideoId) return;`).
- Skips only when no ad is playing and `currentTime >= seg.start && currentTime < seg.end - 0.35`.
- Clamps target to `video.duration - 0.1` when duration is finite.
- Records `seg.uuid` in `skippedSegmentIds` *before* seeking.
- Shows toast with **Undo** button; Undo seeks back to `fromTime` while keeping `seg.uuid` in `skippedSegmentIds` so it won't re-skip on the next `timeupdate`.

### Shorts Auto-Advance
- Active only on `pageType === "shorts"` when `autoAdvanceShorts` is `true`.
- Targets `ytd-reel-video-renderer[is-active] video` first.
- Fires on `ended` or `timeupdate` when `currentTime >= duration - 0.25`.
- Guarded by `lastAdvancedShortId` and an `1800ms` cooldown (`shortAdvanceCooldownUntil`) so looping Shorts only advance once.
- Clicks a visible Next button from `SELECTORS.shortsNextButtons`, falling back to dispatching an `ArrowDown` `KeyboardEvent`.

### Toast UI (`content.css`)
- Appended inside `#movie_player` (absolute, bottom-left above the scrubber) when visible, or `document.body` (`ytas-toast-fixed`, bottom-right) as fallback.
- Uses `textContent` (no `innerHTML`) to avoid XSS issues.
- Pauses hide timer on `mouseenter`, hides `1800ms` after `mouseleave`.

---

## Popup UI (`popup.*`)

- `popup.html` binds toggles using `data-setting="<settingKey>"` attributes, allowing `popup.js` to wire every switch generically.
- Loads `chrome.storage.sync` and `chrome.storage.local` in parallel on `init()`.
- Subscribes to `chrome.storage.onChanged` (`areaName === "local"`) so skip counters update live while the popup is open.
- Sends `GET_PAGE_INFO` to the active tab if its URL includes `youtube.com` to display:
  - **Current channel** card (`Pause here` / `Resume here`).
  - Footer status (`N SponsorBlock segments`, `No segments loaded`, `Shorts page`, `YouTube ready`, or `Refresh YouTube tab to sync`).

---

## Message & Storage Contracts

### `chrome.runtime.sendMessage` (Content → Background)

| Message | Request | Response |
| --- | --- | --- |
| Fetch segments | `{ type: "FETCH_SPONSOR_SEGMENTS", videoId: string }` | `{ ok: true, segments: Array<{ uuid, category, start, end }>, cached?: true }` or `{ ok: false, error: string, segments: [] }` |
| Record skip | `{ type: "RECORD_SKIP", kind: "ad" \| "segment" \| "short", secondsSaved: number }` | `{ ok: true }` |

### `chrome.tabs.sendMessage` (Popup → Content)

| Message | Request | Response |
| --- | --- | --- |
| Active page info | `{ type: "GET_PAGE_INFO" }` | `{ url, pageType, videoId, channelName, channelKey, allowlisted, segmentCount }` |

### Storage Areas

| Area | Keys | Managed By |
| --- | --- | --- |
| `chrome.storage.sync` | All keys from `YTAS.DEFAULT_SETTINGS` | `background.js` (init), `popup.js` (write), `content.js` (read/watch) |
| `chrome.storage.local` | `stats` (`YTAS.DEFAULT_STATS` shape) | `background.js` (init & serialized updates), `popup.js` (read/watch/reset) |

---

## Updating YouTube Selectors

All YouTube DOM selectors live in one object at the top of `content.js`:

```js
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
  watchChannelLinks: [ /* ... */ ],
  shortsChannelLinks: [ /* ... */ ],
  shortsNextButtons: [ /* ... */ ]
};
```

When YouTube changes its DOM:
1. Right-click the element in YouTube → **Inspect**.
2. Add the new selector to the matching array in `SELECTORS` (keep older selectors as fallbacks if YouTube is A/B testing).
3. Reload the extension in `chrome://extensions` and refresh YouTube.

---

## Local Development & Debugging

| Context | How to Inspect |
| --- | --- |
| **Content script** | Open DevTools (`F12` / `Cmd+Opt+I`) on the YouTube tab. Select **YouTube Auto Skip** in the Console execution context dropdown to inspect extension errors. |
| **Background service worker** | Open `chrome://extensions` → click **service worker** on the extension card to open its dedicated DevTools console and Network tab (useful for inspecting SponsorBlock API calls). |
| **Popup** | Right-click the extension toolbar icon → **Inspect popup**. |

### Quick Inspection Commands
Run in the **service worker** or **popup** DevTools console:
```js
// View saved settings
chrome.storage.sync.get(null, console.log);

// View saved stats
chrome.storage.local.get("stats", console.log);

// Clear allowlist
chrome.storage.sync.set({ allowlist: [] });
```

---

## Verification & Testing

### Automated Checks (Node.js)
You can verify syntax, manifest asset integrity, helper logic, background caching/stats, and content-script flows using Node's built-in `vm`, `assert`, and `crypto` modules (no npm dependencies needed).

### Manual QA Checklist (Chrome)
1. **Fresh load:** Load unpacked in `chrome://extensions`, confirm zero errors on the card.
2. **Pre-roll / mid-roll ad:** Verify mute, speed-up, auto-click, toast, and exact restoration of prior `muted` state and `playbackRate`.
3. **Pre-muted video:** Mute a video manually, let an ad play and finish, confirm the video stays muted.
4. **SponsorBlock segment:** Open a video with known sponsor segments, verify jump, toast **Undo** seeks back and does not re-skip.
5. **SPA navigation:** Click between multiple videos without refreshing; confirm channel card and segment count update.
6. **Allowlist:** Click **Pause here** on a channel, confirm skipping stops and resumes after clicking **Resume here** or `×`.
7. **Master toggle:** Turn off globally, confirm `OFF` badge appears and active ad overrides restore immediately.
8. **Shorts:** Enable **Auto-advance Shorts**, play a Short to completion, confirm it advances exactly once.

---

## Common Extension Recipes

### Adding a New Toggle Setting
1. Add the key and default value to `YTAS.DEFAULT_SETTINGS` in `defaults.js`.
2. Add a `<label class="row">` with `<input type="checkbox" data-setting="yourKey" />` in `popup.html`. `popup.js` binds it automatically.
3. Read `settings.yourKey` in `content.js` (and react to live changes in the `chrome.storage.onChanged` listener if needed).

### Adding a New SponsorBlock Category
1. Add the category string to `YTAS.SPONSOR_CATEGORIES` in `defaults.js`.
2. Add entries in `YTAS.CATEGORY_SETTING_MAP`, `YTAS.CATEGORY_LABELS`, and `YTAS.DEFAULT_SETTINGS`.
3. Add a matching toggle in `popup.html`. Because `background.js` fetches `YTAS.SPONSOR_CATEGORIES` directly, no service worker changes are needed.

### Regenerating Icons
Icons live in `icons/` at `16×16`, `48×48`, and `128×128` PNG. Replace those files and update `manifest.json` only if filenames or sizes change.

---

## Coding Guidelines

- Keep extension scripts dependency-free and Manifest V3 compliant.
- Use `textContent` and DOM APIs instead of `innerHTML` for any dynamic text (channel names, toast messages, allowlist chips).
- Guard async operations in `content.js` against stale `currentVideoId` after SPA navigation.
- Always restore any `<video>` property (`muted`, `playbackRate`) only if the extension changed it.
- Keep YouTube DOM selectors isolated in `SELECTORS` in `content.js`.

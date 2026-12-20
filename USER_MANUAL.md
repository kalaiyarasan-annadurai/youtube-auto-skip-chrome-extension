# YouTube Auto Skip — User Manual

Welcome to **YouTube Auto Skip** (`v1.0.0`), a lightweight Chrome extension that automatically skips YouTube ads, sponsored segments, and (optionally) Shorts.

---

## Table of Contents

1. [Installation](#installation)
2. [Pinning the Extension Icon](#pinning-the-extension-icon)
3. [Updating the Extension](#updating-the-extension)
4. [Using the Popup Controls](#using-the-popup-controls)
5. [Default Settings Reference](#default-settings-reference)
6. [Per-Channel Allowlist](#per-channel-allowlist)
7. [On-Screen Toast & Undo](#on-screen-toast--undo)
8. [Skip Statistics](#skip-statistics)
9. [Privacy & Permissions](#privacy--permissions)
10. [Troubleshooting](#troubleshooting)
11. [Uninstalling](#uninstalling)

---

## Installation

1. Download or clone this repository to a folder on your computer.
2. Open Google Chrome (or any Chromium browser such as Brave or Edge) and go to:
   ```text
   chrome://extensions
   ```
3. Turn on **Developer mode** using the switch in the top-right corner.
4. Click **Load unpacked**.
5. Select the folder containing `manifest.json`.
6. Refresh any already-open YouTube tabs so the extension attaches to them.

> **Tip:** Keep the repository folder in a permanent location (do not delete or move it after loading), because Chrome reads unpacked extensions directly from that folder.

---

## Pinning the Extension Icon

1. Click the puzzle-piece **Extensions** icon next to Chrome's address bar.
2. Click the **pin** icon beside **YouTube Auto Skip**.
3. The red skip icon will remain visible for quick access.

When the extension is turned **off** globally, a gray **`OFF`** badge appears on the toolbar icon.

---

## Updating the Extension

If you pull new changes from Git or edit the files locally:

1. Open `chrome://extensions`.
2. Click the circular **Reload** icon on the **YouTube Auto Skip** card.
3. Refresh open YouTube tabs.

Your saved settings and statistics are preserved across reloads.

---

## Using the Popup Controls

Click the extension icon to open the control panel. Changes apply immediately to open YouTube tabs—no page refresh needed.

### Master Switch (Header)
- Toggles the entire extension **On** or **Off**.
- When turned **Off**, the status subtitle reads **"Paused globally"**, the controls dim, any active ad mute/speed-up is immediately restored, and the toolbar icon displays **`OFF`**.

### Ads
| Toggle | What it does |
| --- | --- |
| **Auto-skip ads** | Master switch for all ad handling. Automatically clicks visible **Skip Ad** buttons when they appear. |
| **Mute during ads** | Mutes the video while an ad plays. If you had already muted the video yourself before the ad, it stays muted afterward. |
| **Speed up unskippable ads** | Plays ads faster (up to `16x`, or the highest rate Chrome allows) and restores your original playback speed (e.g., `1.25x`) when the video resumes. |
| **Close overlay banners** | Automatically dismisses overlay ad banners with visible close buttons. |

When **Auto-skip ads** is off, the three sub-options are dimmed and inactive.

### SponsorBlock Segments
Uses community-submitted timestamps from the public [SponsorBlock](https://sponsor.ajay.app/) database. Only active on regular watch pages and live pages (not Shorts).

| Toggle | Category | What it skips |
| --- | --- | --- |
| **Sponsors** | `sponsor` | Paid promotions and ad reads inside the video. |
| **Self-promotion** | `selfpromo` | Unpaid or creator-owned promos (merch, courses, other channels). |
| **Intros** | `intro` | Intro animations or cold-open title sequences. |
| **Outros / Endcards** | `outro` | Outro cards, credits, and end-screen promos. |
| **Interaction reminders** | `interaction` | "Like, comment, subscribe" reminders. |

The popup footer shows how many SponsorBlock segments were loaded for the active video (for example, `3 SponsorBlock segments` or `No segments loaded`).

### Playback & UI
| Toggle | What it does |
| --- | --- |
| **Auto-advance Shorts** | When watching YouTube Shorts (`/shorts/...`), automatically advances to the next Short when the current one finishes playing. |
| **Show skip toast with Undo** | Displays a small notification pill inside the bottom-left of the video player whenever something is auto-skipped. |

---

## Default Settings Reference

| Setting | Storage Key | Default |
| --- | --- | --- |
| Extension Enabled | `enabled` | On |
| Auto-skip ads | `skipAds` | On |
| Mute during ads | `muteAds` | On |
| Speed up unskippable ads | `speedUpAds` | On |
| Close overlay banners | `closeOverlayAds` | On |
| Sponsors | `skipSponsors` | On |
| Self-promotion | `skipSelfPromo` | On |
| Intros | `skipIntro` | Off |
| Outros / Endcards | `skipOutro` | Off |
| Interaction reminders | `skipInteraction` | Off |
| Auto-advance Shorts | `autoAdvanceShorts` | Off |
| Show skip toast with Undo | `showToast` | On |
| Paused channels | `allowlist` | `[]` (none) |

Settings are saved in `chrome.storage.sync`, so Chrome can sync them across your signed-in browsers.

---

## Per-Channel Allowlist

To disable auto-skipping for a specific creator (for example, to support their ads or sponsor reads):

1. Open a video or Short from that channel.
2. Click the extension icon.
3. In the **Current channel** card, click **Pause here**.
4. The button changes to **Resume here**, and the subtitle reads **"Paused on this channel"**.

All paused channels appear under **Paused Channels** at the bottom of the popup. Click the **`×`** next to any channel to resume skipping on it immediately.

---

## On-Screen Toast & Undo

When **Show skip toast with Undo** is enabled:
- A compact dark notification appears in the bottom-left corner of the YouTube player (or bottom-right of the viewport if the player isn't visible).
- For **SponsorBlock segments**, the toast includes an **Undo** button:
  - Hovering over the toast pauses the auto-hide timer.
  - Clicking **Undo** jumps playback right back to where the skip happened.
  - That segment will **not** be auto-skipped again for the current video load, so you can watch it without getting bounced forward.
- Ad and Shorts toasts auto-dismiss after 3 seconds; segment toasts with Undo stay for 4.5 seconds.

---

## Skip Statistics

At the top of the popup, the stats card tracks:
- **Ads** — Number of ads skipped or fast-forwarded.
- **Segments** — Number of SponsorBlock segments skipped.
- **Saved** — Estimated total time saved (formatted as `45s`, `3m 12s`, `1h 5m`, etc.).

Statistics are stored locally on your device (`chrome.storage.local`) and update live even while the popup is open. Click **Reset** to clear all counters back to zero.

---

## Privacy & Permissions

The extension requests only minimal permissions:

| Permission | Purpose |
| --- | --- |
| `storage` | Saves your settings (`chrome.storage.sync`) and skip counters (`chrome.storage.local`). |
| `tabs` | Reads the active tab's URL to communicate with the YouTube content script for the **Current channel** control and segment count. |
| `https://sponsor.ajay.app/*` | Fetches SponsorBlock segment timestamps from the background service worker. |

**How SponsorBlock lookup protects privacy:**  
Instead of sending the full YouTube video ID to SponsorBlock, the extension hashes the video ID locally with **SHA-256** and sends only the first **4 hex characters** of the hash. The API returns matching candidates and the extension filters for your video locally in the browser.

No analytics, telemetry, or third-party tracking scripts are included.

---

## Troubleshooting

### Popup says "Refresh YouTube tab to sync"
- YouTube was already open before you installed or reloaded the extension. Refresh the YouTube tab once.

### Ads are not being skipped
- Verify the master toggle and **Auto-skip ads** are both enabled.
- Check that the current channel is not listed under **Paused Channels**.
- YouTube occasionally changes its player button markup. See the **Updating Selectors** section in [DEVELOPER_GUIDE.md](DEVELOPER_GUIDE.md).

### SponsorBlock segments are not skipping
- Confirm at least one category toggle (e.g., **Sponsors**) is enabled.
- Not every YouTube video has community-submitted segments yet (the footer will show `No segments loaded`).
- Segments are intentionally paused while a YouTube ad is playing so ad playback doesn't trigger a false seek.
- Regular watch pages (`/watch?v=...`) and live pages (`/live/...`) are supported; Shorts do not use SponsorBlock.

### Playback speed or mute seems stuck after an ad
- Toggle the extension **Off** then **On** (or refresh the tab) to force restoration. If you manually changed speed or mute while an ad was playing, your manual change is respected on the next ad cycle.

### Shorts aren't auto-advancing
- **Auto-advance Shorts** is **Off** by default—turn it on under **Playback & UI**.
- It triggers once per Short when playback reaches the final 0.25 seconds (or `ended`).

---

## Uninstalling

1. Open `chrome://extensions`.
2. Click **Remove** on the **YouTube Auto Skip** card and confirm.

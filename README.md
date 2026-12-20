# YouTube Auto Skip (Chrome Extension)

A lightweight **Manifest V3** Chrome extension for personal use that automatically skips YouTube ads, SponsorBlock segments, and Shorts — with live controls, a per-channel allowlist, skip stats, and an **Undo** toast.

No build step or bundler required: plain HTML, CSS, and JavaScript.

## Features

- **Ad Auto-Skip** — Automatically clicks visible Skip Ad buttons, closes overlay banners, mutes during ads, and speeds up unskippable ads (up to `16x`), restoring your original mute state and playback speed afterward.
- **SponsorBlock Integration** — Privacy-preserving SHA-256 prefix lookup against the public SponsorBlock API for sponsors, self-promotion, intros, outros, and interaction reminders.
- **On-Screen Toast + Undo** — Non-intrusive notification inside the player when something is skipped, with an **Undo** button for SponsorBlock segments.
- **Shorts Auto-Advance** — Optionally advances to the next YouTube Short when the current one finishes (disabled by default).
- **Per-Channel Allowlist** — Pause or resume skipping for the current YouTube channel directly from the popup.
- **Live Stats & Sync** — Tracks ads skipped, segments skipped, and estimated time saved in the popup; settings sync live to open YouTube tabs without refreshing.

## Quick Install

1. Open `chrome://extensions` in Google Chrome.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select this repository folder.
4. Open or refresh a YouTube tab and click the extension icon in the toolbar.

## Documentation

- **[User Manual](USER_MANUAL.md)** — Installation, every popup setting explained, defaults, allowlist usage, privacy notes, and troubleshooting.
- **[Developer Guide](DEVELOPER_GUIDE.md)** — Architecture, file layout, message/storage contracts, YouTube SPA & ad-restoration design, updating selectors, debugging, and testing.

## File Overview

```text
├── manifest.json       # Chrome Manifest V3 configuration
├── defaults.js         # Shared settings, stats, categories, and helpers
├── background.js       # Service worker (SponsorBlock API, cache, badge, stats)
├── content.js          # YouTube SPA watcher and auto-skip engine
├── content.css         # In-player toast notification styling
├── popup.html          # Extension popup markup
├── popup.css           # Dark theme popup styling
├── popup.js            # Popup state, live sync, and channel controls
├── icons/              # 16px, 48px, and 128px PNG extension icons
├── USER_MANUAL.md      # End-user guide
└── DEVELOPER_GUIDE.md  # Architecture and maintenance guide
```

## License

For personal use. Modify and adapt freely.

# DSH Browser Stream

**Real-time Chrome tab streaming and CDP control for DeepSeek Harness (DSH).**

A DSH host plugin plus a companion Chrome MV3 extension. The extension streams one dedicated tab as JPEG frames over a loopback WebSocket, while DSH tools observe the latest frame and drive the page with CDP.

English | [简体中文](README_CN.md)

## Why

- **No Chrome restart, no debug port** — uses the installed Chrome session and its signed-in tabs.
- **Latest-frame cache** — `Page.startScreencast` frames flow continuously; `browser_observe` returns the newest frame without a fresh screenshot round trip.
- **Direct CDP actions** — click, type, key, scroll, navigate, and DOM snapshot over one persistent WebSocket.
- **No external dependencies** — Node.js >= 18 standard library only; no MCP subprocess, no Native Messaging host, no Unix socket chain.
- **Dedicated tab only** — the plugin opens its own tab in a `DSH Stream` group and never touches other tabs.
- **Local only** — WebSocket binds to `127.0.0.1` and authenticates with a per-install token.

## Quick start

```bash
git clone https://github.com/Xsw1m/dsh-browser-stream.git ~/.dsh/plugins/dsh-browser-stream
bash ~/.dsh/plugins/dsh-browser-stream/install.sh
```

The installer:

1. copies the plugin to `~/.dsh/plugins/dsh-browser-stream` (if run from another checkout);
2. generates a local token at `~/.dsh/browser-stream-token` (`0600`, never committed);
3. writes `extension/local-config.js` for the companion extension;
4. runs the host plugin smoke test;
5. adds the bundle to the `desktop` DSH profile using the DSH CLI (`dsh plugin --profile desktop add ...`), falling back to GUI instructions if `dsh` is unavailable.

Then load the Chrome extension once:

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and choose `~/.dsh/plugins/dsh-browser-stream/extension`.
4. Click the extension icon; it should say **Connected to DSH plugin**.

If DSH Desktop was already running during the CLI install, restart it (or install from **Plugins > Add plugin** and choose `~/.dsh/plugins/dsh-browser-stream`) before using the tools in a new session.

### Install from DSH UI instead of CLI

Open **Plugins > Add plugin** and choose the local directory:

```text
~/.dsh/plugins/dsh-browser-stream
```

The DSH CLI can also do the same profile package operation:

```bash
dsh plugin --profile desktop add ~/.dsh/plugins/dsh-browser-stream
```

## Tools

| Tool | Purpose |
| --- | --- |
| `browser_stream_status` | Connection, active tab, frame seq and FPS stats |
| `browser_stream_start` | Open a dedicated tab, attach the debugger, start the JPEG stream |
| `browser_stream_stop` | Stop streaming, detach the debugger, optionally close the tab |
| `browser_observe` | Latest cached frame as an image plus metadata |
| `browser_wait_for_change` | Wait for a newer frame; optional `include_image` |
| `browser_click` | Click by CSS selector, visible text, or `x`/`y` in frame-image pixels |
| `browser_type` | Insert text; optionally focus a selector or frame point first |
| `browser_key` | Enter/Escape/Tab/arrows/PageUp/PageDown/Home/End/Space or a character |
| `browser_scroll` | Wheel scroll at viewport center or frame coordinates |
| `browser_snapshot` | Visible interactive elements with text, rect, and CSS selectors |
| `browser_navigate` | Navigate the dedicated stream tab |

## Typical flow

```text
browser_stream_status
browser_stream_start { "url": "https://example.com" }
browser_wait_for_change { "timeout_ms": 5000, "include_image": true }
browser_observe
browser_click { "selector": "a" }
browser_stream_stop { "close_tab": true }
```

## Architecture

```text
DSH Host plugin (127.0.0.1:17893/ws, token auth)
  │  JSON control + binary JPEG frames
  ▼
Companion Chrome MV3 extension (loopback WebSocket)
  │  chrome.debugger + Page.startScreencast
  │  Input.dispatchMouseEvent / insertText / dispatchKeyEvent
  ▼
Dedicated Chrome tab (DSH Stream group)
```

No WebRTC is used in the current version: for a local single-agent setup with no audio, loopback WebSocket plus CDP screencast has lower complexity and adequate latency. WebRTC remains a future option for remote realtime models or high-fps audio/video.

## Project layout

```text
dsh-browser-stream/
├── index.js                 # DSH host plugin: WS server, frame cache, 11 tools
├── cordis.patch.yml         # DSH bundle patch
├── package.json             # DSH bundle manifest
├── locale/                  # Plugin Manager display metadata (en/zh)
├── icon.svg                 # Plugin Manager icon
├── extension/               # Companion Chrome MV3 extension
│   ├── manifest.json
│   ├── background.js        # CDP screencast + actions
│   ├── popup.html / .js     # Connection status and token settings
├── test/smoke.mjs           # Host component test (no Chrome needed)
├── install.sh               # Quick installer
├── README.md
└── README_CN.md
```

## Safety and limitations

- The server binds only to `127.0.0.1` and compares the token in constant time.
- Token path: `~/.dsh/browser-stream-token` (`0600`, gitignored). The extension stores/ships only `extension/local-config.js`, which is generated locally and gitignored. If you installed without `install.sh`, paste the token into the extension popup.
- Chrome permits only one debugger owner per tab. Use the dedicated tab created by `browser_stream_start`; do not attach another debugger (for example agy-chrome) to the same tab.
- `chrome.debugger` shows Chrome's debugging infobar. Cancelling it detaches the debugger and stops the stream.
- One stream tab at a time; actions are serialized; frames are JPEG quality 60 at max 1024px.
- The current version does not support audio or WebRTC.
- Requires DSH Desktop or a DSH profile with the plugin enabled, plus Chrome/Chromium with Manifest V3 extension support.

## Development

```bash
node --check index.js
node --check extension/background.js
node test/smoke.mjs
```

## License

MIT. See [LICENSE](LICENSE).

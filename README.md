<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/banner-light.svg" />
  <img alt="DSH Browser Stream" src="assets/banner-dark.svg" width="100%" />
</picture>

<br />
<br />

**Give DeepSeek Harness (DSH) live Chrome tab streaming & CDP control — zero debug port, real login state, batch actions, and instant Stop HUD.**

<p>
  <a href="https://github.com/Xsw1m/dsh-browser-stream/releases"><img src="https://img.shields.io/badge/version-v1.3.0-4F46E5?style=flat-square" alt="Version" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-16A34A?style=flat-square" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D18-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js >= 18" />
  <img src="https://img.shields.io/badge/chrome-Manifest%20V3-4285F4?style=flat-square&logo=googlechrome&logoColor=white" alt="Chrome MV3" />
  <img src="https://img.shields.io/badge/DSH-15%20Tools-6366F1?style=flat-square" alt="15 DSH Tools" />
  <img src="https://img.shields.io/badge/dependencies-zero-10B981?style=flat-square" alt="Zero Dependencies" />
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-475569?style=flat-square" alt="macOS & Linux" />
</p>

<p>
  <strong>English</strong> &nbsp;·&nbsp; <a href="./README_CN.md">简体中文</a>
</p>

<p>
  <a href="#why-dsh-browser-stream">Comparison</a> &nbsp;·&nbsp;
  <a href="#highlights">Highlights</a> &nbsp;·&nbsp;
  <a href="#architecture">Architecture</a> &nbsp;·&nbsp;
  <a href="#quick-start">Quick Start</a> &nbsp;·&nbsp;
  <a href="#15-built-in-dsh-tools">Tools</a> &nbsp;·&nbsp;
  <a href="#security--privacy">Security</a> &nbsp;·&nbsp;
  <a href="#faq">FAQ</a>
</p>

</div>

---

**DSH Browser Stream** connects **DeepSeek Harness (DSH)** directly to your running local Google Chrome through a **loopback authenticated WebSocket server + Chrome Manifest V3 extension + Chrome DevTools Protocol (CDP)**.

It reuses your real Chrome cookies and SSO sessions inside a dedicated **`DSH Stream`** tab group—supporting both **live JPEG screencast** (`Page.startScreencast`) and **background on-demand capture** (`screencast: false`), multi-step local batch execution (`browser_run_actions`), Shadow DOM & same-origin `iframe` penetration, native JS dialog handling, and a non-blocking Closed Shadow DOM HUD with a one-click **Stop** button.

---

## Why DSH Browser Stream?

| Capability | Headless Playwright / Puppeteer | `--remote-debugging-port` | **DSH Browser Stream** |
| :--- | :---: | :---: | :---: |
| No Chrome restart required | ❌ | ❌ | **✅ Instant attach** |
| Reuse real SSO / 2FA / Cookies | ❌ | ⚠️ Fragile | **✅ Native Chrome session** |
| Live binary JPEG frame stream + on-demand mode | ❌ | ❌ | **✅ Screencast or on-demand** |
| Multi-step local batch actions + expectations | ❌ | ❌ | **✅ `browser_run_actions`** |
| Shadow DOM & same-origin `iframe` DOM refs | ⚠️ Manual | ⚠️ Manual | **✅ Structured `eN` refs** |
| Native `alert`/`confirm`/`prompt` handling | ⚠️ Manual | ⚠️ Manual | **✅ Built-in `browser_handle_dialog`** |
| Zero external npm dependencies | ❌ | ❌ | **✅ Pure Node.js ≥ 18 stdlib** |

---

## Highlights

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>📡 Live Screencast & On-Demand Mode</h3>
      Stream binary JPEG frames over loopback WebSocket for event-driven <code>browser_wait_for_change</code> and zero-wait <code>browser_observe</code>—or pass <code>screencast: false</code> to run quietly in the background with clean on-demand screenshots.
    </td>
    <td width="50%" valign="top">
      <h3>⚡ Local Batch Actions & Expectations</h3>
      <code>browser_run_actions</code> runs multi-step workflows (<code>click</code>, <code>type</code>, <code>key</code>, <code>scroll</code>, <code>navigate</code>, <code>handle_dialog</code>) locally without model round trips between steps, with per-step DOM/URL <code>expect</code> assertions and execution trace.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🕳️ Deep DOM State & Safe Locators</h3>
      <code>browser_state</code> penetrates <strong>Open Shadow DOM</strong> and same-origin <code>&lt;iframe&gt;</code>s, exposes <code>&lt;select&gt;</code> options and <code>eN</code> refs, and rejects ambiguous text clicks instead of blindly clicking the first match.
    </td>
    <td width="50%" valign="top">
      <h3>🎯 Static Non-Blocking HUD & Emergency Stop</h3>
      Runs in a <strong>Closed Shadow DOM</strong> (<code>pointer-events: none</code> except the red Stop pill). Static styling avoids idle compositor repaint loops; screenshots auto-hide the HUD for 100% clean captures.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>💬 Native Dialog & MV3 Session Resilience</h3>
      Automatically catches <code>alert</code> / <code>confirm</code> / <code>prompt</code> so evaluations never hang until timeout, and persists stream metadata in <code>chrome.storage.session</code> across MV3 Service Worker sleep cycles.
    </td>
    <td width="50%" valign="top">
      <h3>🪶 Zero Dependencies · 100% Local Loopback</h3>
      Implemented purely with <strong>Node.js ≥ 18</strong> built-ins (including a hand-written RFC 6455 WebSocket server). Bound strictly to <code>127.0.0.1</code> with timing-safe 32-byte <code>.bridge-token</code> authentication.
    </td>
  </tr>
</table>

---

## Architecture

```mermaid
flowchart TB
    DSH["<b>DeepSeek Harness (DSH)</b><br/>15 Native Tools + Attachment Image Pipeline"]
    HOST["<b>index.js (Cordis Host Plugin)</b><br/>Loopback HTTP/WS Server (127.0.0.1:17893) · Frame Cache · Trace"]
    EXT["<b>DSH Browser Stream (MV3 Extension)</b><br/>chrome.debugger (CDP 1.3) · DSH Stream Tab Group · Shadow DOM HUD"]
    TAB["<b>Dedicated Signed-In Chrome Tab</b><br/>Real Cookies · SSO · Shadow DOM · Same-Origin iframes"]

    DSH -->|"Cordis tool invoke"| HOST
    HOST <-->|"Binary JPEG Frames + JSON RPC (token auth)"| EXT
    EXT <-->|"CDP (Screencast / Input / Runtime / Page)"| TAB

    style DSH fill:#312e81,stroke:#6366f1,color:#f8fafc
    style HOST fill:#1e293b,stroke:#475569,color:#f8fafc
    style EXT fill:#0f172a,stroke:#38bdf8,color:#f8fafc
    style TAB fill:#064e3b,stroke:#10b981,color:#f8fafc
```

---

## Quick Start

> [!NOTE]
> **Requirements:** macOS or Linux, **Node.js ≥ 18**, **DeepSeek Harness (DSH)**, and **Google Chrome** *(currently Google Chrome only; Firefox, Safari, and other browsers are not supported yet)*.

### Step 1: Clone & Run Installer

```bash
git clone https://github.com/Xsw1m/dsh-browser-stream.git ~/.dsh/plugins/dsh-browser-stream
bash ~/.dsh/plugins/dsh-browser-stream/install.sh
```

The installer automatically:
- generates a 32-byte local auth token at `~/.dsh/plugins/dsh-browser-stream/.bridge-token` (`0600`, gitignored);
- writes `ws://127.0.0.1:17893/ws` and the token into `extension/config.local.js`;
- installs the plugin into DSH from `github:Xsw1m/dsh-browser-stream`.

### Step 2: Load the Chrome Extension (One-Time)

1. Open `chrome://extensions` in Google Chrome and enable **Developer mode**.
2. Click **Load unpacked** and select `~/.dsh/plugins/dsh-browser-stream/extension`.
3. The extension auto-connects and displays a green **`ON`** badge. *(If loaded from another directory, paste the printed token into the extension popup and click **Connect**.)*

### Updating

```bash
dsh plugin --profile desktop update @local/dsh-browser-stream
```

Then reload the extension in `chrome://extensions` if `extension/` changed.

---

## Typical Workflow

```text
# 1. Start a live stream tab (or pass screencast: false for background on-demand mode)
browser_stream_start { "url": "https://example.com" }

# 2. Inspect structured interactive elements (Shadow DOM + same-origin iframes + <select> options)
browser_state { "include_text": true }

# 3. Execute multi-step actions locally without extra model round trips
browser_run_actions {
  "actions": [
    { "action": "type", "params": { "ref": "e3", "text": "DeepSeek", "clear": true }, "wait_for_change": false },
    { "action": "click", "params": { "ref": "e5" }, "expect": { "text": "Results", "timeout_ms": 5000 } }
  ],
  "include_image": true
}

# 4. Clean up when finished
browser_stream_stop { "close_tab": true }
```

---

## 15 Built-In DSH Tools

| Category | Count | Tools |
| :--- | :---: | :--- |
| **Stream & Session Lifecycle** | 3 | `browser_stream_status` · `browser_stream_start` · `browser_stream_stop` |
| **Observation & DOM State** | 4 | `browser_observe` · `browser_wait_for_change` · `browser_state` · `browser_trace` |
| **Actions & Batch Orchestration** | 8 | `browser_run_actions` · `browser_act_and_observe` · `browser_click` · `browser_type` · `browser_key` · `browser_scroll` · `browser_navigate` · `browser_handle_dialog` |

<details>
<summary><strong>📖 Expand full 15-tool reference</strong></summary>

| Tool | Description |
| :--- | :--- |
| `browser_stream_status` | Check extension connection, active stream tab, latest frame metadata, and FPS stats. |
| `browser_stream_start` | Open a dedicated tab in the `DSH Stream` group; supports `screencast` (default `true`), `active`, and `hud` toggles. |
| `browser_stream_stop` | Stop streaming, detach debugger, remove HUD, and optionally close the tab (`close_tab: true`). |
| `browser_observe` | Return the latest cached JPEG frame as a DSH image attachment (or capture on demand when `screencast: false`). |
| `browser_wait_for_change` | Wait for a newer compositor frame (`seq > after_seq`) instead of blind sleep polling. |
| `browser_state` | Extract structured interactive DOM elements with `eN` refs, `<select>` options, Shadow DOM & same-origin `iframe` penetration, and optional page text. |
| `browser_trace` | Inspect or clear the in-memory ring buffer of recent actions, parameters, results, errors, and frame sequences. |
| `browser_run_actions` | Run an ordered sequence of actions locally with per-step `expect` (`selector` / `text` / `url_contains`), `wait_ms`, and optional final image. |
| `browser_act_and_observe` | Execute one action, wait for frame change or `expect`, and return the updated frame in one call. |
| `browser_click` | Click via `ref`, CSS `selector`, unambiguous visible `text`, or frame-scaled `(x, y)` coordinates. |
| `browser_type` | Focus a `ref` / `selector` / `(x, y)` target (optional `clear: true`) and insert text via CDP `Input.insertText`. |
| `browser_key` | Send keyboard keys (`Enter`, `Escape`, `Tab`, `PageUp/Down`, `Home/End`, arrows, single chars) with optional modifier arrays. |
| `browser_scroll` | Dispatch real CDP `mouseWheel` events at viewport center or target `(x, y)` (works on nested scrollable containers). |
| `browser_navigate` | Navigate the active stream tab to a new URL while keeping the debugger attached. |
| `browser_handle_dialog` | Accept or dismiss blocking native JavaScript dialogs (`alert` / `confirm` / `prompt` / `beforeunload`). |

</details>

---

## Security & Privacy

| Layer | Mechanism |
| :--- | :--- |
| **Loopback-Only Transport** | WebSocket server binds strictly to `127.0.0.1:17893`; no external relay, no cloud upload, no telemetry. |
| **Timing-Safe Token Auth** | Every WebSocket upgrade verifies a 32-byte random `.bridge-token` (`0600`, gitignored) using `crypto.timingSafeEqual`. |
| **Dedicated Tab Isolation** | Operates only on its own tab inside the `DSH Stream` tab group—never touches your unrelated personal tabs. |
| **Instant Human Takeover** | Clicking the red **Stop** pill on the page immediately detaches the debugger and ends control. |

---

## Project Structure

<details>
<summary><strong>📁 Expand directory tree</strong></summary>

```text
dsh-browser-stream/
├── index.js                # DSH Cordis host plugin: zero-dep WS server, frame cache, 15 tools
├── extension/              # Chrome Manifest V3 companion extension
│   ├── manifest.json       # MV3 manifest (debugger, tabs, tabGroups, storage, alarms, scripting)
│   ├── background.js       # Service Worker: WS client, CDP 1.3, screencast, Shadow DOM/iframe state
│   ├── hud.js              # Closed Shadow DOM visual cursor, highlight frame, and Stop pill
│   ├── popup.html / .js    # Connection status popup and manual token/URL config
│   └── icons/              # Extension icons (16 / 48 / 128)
├── test/smoke.mjs          # End-to-end WebSocket + tool smoke test suite
├── assets/                 # Dark/light adaptive README SVG banners
├── locale/                 # English & Chinese DSH plugin localization files
├── cordis.patch.yml        # DSH bundle patch configuration
├── install.sh              # One-command installer & token bootstrapper
└── package.json            # Plugin package metadata
```

</details>

---

## FAQ

<details>
<summary><strong>Which browsers are supported?</strong></summary>

Currently **Google Chrome only** (Manifest V3 + `chrome.debugger` / `chrome.tabGroups` APIs). Safari, Firefox, and other browsers are not supported in this version.

</details>

<details>
<summary><strong>Can I use DSH Browser Stream and AGY Chrome Bridge on the same tab?</strong></summary>

Chrome allows only one `chrome.debugger` attachment per tab. Use `DSH Browser Stream` in its dedicated `DSH Stream` tab group and `AGY Chrome Bridge` in its `AGY-*` tab groups—they coexist cleanly on separate tabs.

</details>

<details>
<summary><strong>How do I avoid stealing window focus when running DOM-only tasks?</strong></summary>

Call `browser_stream_start` with `{ "url": "...", "screencast": false }`. The tab opens in the background (`active: false`), continuous JPEG encoding is skipped, and `browser_observe` automatically captures clean on-demand screenshots with the HUD temporarily hidden.

</details>

<details>
<summary><strong>What do the extension icon badges mean?</strong></summary>

- Green **`ON`**: connected to the local DSH WebSocket server.
- Red **`!`**: connection or token error (hover the icon or open the popup for details).
- Gray **`OFF`**: disconnected / waiting for DSH to start.

</details>

---

## License

Released under the [MIT License](./LICENSE).

# DSH Browser Stream

Real-time Chrome tab streaming and CDP control for DeepSeek Harness (DSH).

English | [简体中文](README_CN.md)

## Install

```bash
git clone https://github.com/Xsw1m/dsh-browser-stream.git ~/.dsh/plugins/dsh-browser-stream
bash ~/.dsh/plugins/dsh-browser-stream/install.sh
```

The installer:

- generates a token in `~/.dsh/plugins/dsh-browser-stream/.bridge-token`;
- configures the extension with the fixed server URL `ws://127.0.0.1:17893/ws`;
- installs the DSH plugin from `github:Xsw1m/dsh-browser-stream`;
- prints the token at the end.

Then load the Chrome extension once:

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose `~/.dsh/plugins/dsh-browser-stream/extension`.
3. It auto-connects. If you loaded the extension from another folder, paste the printed token into the popup and click **Connect**.

## Tools

`browser_stream_status`, `browser_stream_start`, `browser_stream_stop`, `browser_observe`, `browser_wait_for_change`, `browser_act_and_observe`, `browser_run_actions`, `browser_state`, `browser_trace`, `browser_click`, `browser_type`, `browser_key`, `browser_scroll`, `browser_snapshot`, `browser_navigate`.

## Typical use

```text
browser_stream_start { "url": "https://example.com" }
browser_wait_for_change { "timeout_ms": 5000, "include_image": true }
browser_observe
browser_click { "selector": "a" }
browser_stream_stop { "close_tab": true }
```

## Notes

- The WebSocket URL is fixed at `ws://127.0.0.1:17893/ws`.
- The token authenticates the loopback connection; it is gitignored and stored in `.bridge-token`.
- The plugin creates and uses only its own dedicated tab in the `DSH Stream` group.
- The injected HUD shows the virtual cursor, target highlight, status pill, and a **Stop** button; it uses pointer-events-none except for the Stop button.
- Chrome allows one debugger per tab; do not attach agy-chrome or another debugger to the stream tab.
- The extension icon shows a green `ON` badge when connected, a red `!` on error, and `OFF` when disconnected.
- No WebRTC or audio support in this version.

Update after new commits:

```bash
dsh plugin --profile desktop update @local/dsh-browser-stream
```

## License

MIT

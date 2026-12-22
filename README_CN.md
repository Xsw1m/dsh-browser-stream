# DSH Browser Stream

为 DeepSeek Harness（DSH）提供实时 Chrome 标签页流与 CDP 控制。

[English](README.md) | 简体中文

## 安装

```bash
git clone https://github.com/Xsw1m/dsh-browser-stream.git ~/.dsh/plugins/dsh-browser-stream
bash ~/.dsh/plugins/dsh-browser-stream/install.sh
```

安装脚本会：

- 在 `~/.dsh/plugins/dsh-browser-stream/.bridge-token` 生成 token；
- 把固定的 WebSocket 地址 `ws://127.0.0.1:17893/ws` 和 token 写入扩展配置；
- 用 `github:Xsw1m/dsh-browser-stream` 把插件安装到 DSH；
- 在结尾打印 token。

然后在 Chrome 里加载一次扩展：

1. 打开 `chrome://extensions`，开启 **开发者模式**；
2. 点击 **加载已解压的扩展程序**，选择 `~/.dsh/plugins/dsh-browser-stream/extension`；
3. 会自动连接。如果扩展是从别的目录加载的，把终端打印的 token 粘贴到 popup，点 **Connect**。

## 工具

`browser_stream_status`、`browser_stream_start`、`browser_stream_stop`、`browser_observe`、`browser_wait_for_change`、`browser_act_and_observe`、`browser_run_actions`、`browser_state`、`browser_trace`、`browser_click`、`browser_type`、`browser_key`、`browser_scroll`、`browser_snapshot`、`browser_navigate`。

## 典型用法

```text
browser_stream_start { "url": "https://example.com" }
browser_wait_for_change { "timeout_ms": 5000, "include_image": true }
browser_observe
browser_click { "selector": "a" }
browser_stream_stop { "close_tab": true }
```

## 说明

- WebSocket 地址固定为 `ws://127.0.0.1:17893/ws`。
- Token 用于本机回环连接鉴权，不进入 Git，保存在 `.bridge-token`。
- 插件只操作自己创建的 `DSH Stream` 标签组里的专用标签页。
- 注入的 HUD 会显示虚拟鼠标、目标高亮、状态浮条和「停止接管」按钮；除停止按钮外不拦截页面操作。
- Chrome 同一标签页只允许一个 debugger；不要在该标签页上同时使用 agy-chrome。
- 扩展图标连接后显示绿色 `ON` 徽标，异常时显示红色 `!`，未连接显示 `OFF`。
- 当前版本不支持 WebRTC 和音频。

更新到新 commit：

```bash
dsh plugin --profile desktop update @local/dsh-browser-stream
```

## License

MIT

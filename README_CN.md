# DSH Browser Stream

**为 DeepSeek Harness（DSH）提供实时 Chrome 标签页流与 CDP 控制。**

由 DSH Host 插件 + 配套 Chrome MV3 扩展组成。扩展通过本机回环 WebSocket 持续推送专用标签页的 JPEG 帧，DSH 工具读取最新帧并通过 CDP 执行操作。

[English](README.md) | 简体中文

## 特点

- **无需重启 Chrome、无需调试端口**：直接复用当前已登录的 Chrome 标签页。
- **最新帧缓存**：`Page.startScreencast` 持续出帧，`browser_observe` 直接返回最新帧，不用重新截图。
- **直接 CDP 操作**：点击、输入、按键、滚动、导航、DOM 快照共享同一持久 WebSocket。
- **零外部依赖**：纯 Node.js >= 18 标准库；没有 MCP 子进程、Native Messaging Host、Unix Socket 多层链路。
- **只操作专用标签页**：在 `DSH Stream` 标签组中创建自己的标签页，不碰其他标签页。
- **仅本机通信**：WebSocket 只监听 `127.0.0.1`，每次安装生成独立 token 鉴权。

## 快速开始

```bash
git clone https://github.com/Xsw1m/dsh-browser-stream.git ~/.dsh/plugins/dsh-browser-stream
bash ~/.dsh/plugins/dsh-browser-stream/install.sh
```

安装脚本会：

1. 把插件复制到 `~/.dsh/plugins/dsh-browser-stream`（如果不是在目标目录运行）；
2. 生成 `~/.dsh/browser-stream-token`（`0600`，不会提交到 Git）；
3. 为扩展写入 `extension/local-config.js`；
4. 运行 Host 插件冒烟测试；
5. 使用 DSH CLI（`dsh plugin --profile desktop add ...`）把 bundle 加入 `desktop` profile；若找不到 `dsh` 则提示 GUI 安装方式。

然后在 Chrome 里加载一次扩展：

1. 打开 `chrome://extensions`；
2. 开启右上角 **开发者模式**；
3. 点击 **加载已解压的扩展程序**，选择 `~/.dsh/plugins/dsh-browser-stream/extension`；
4. 点击扩展图标，显示 **Connected to DSH plugin** 即连接成功。

如果使用 CLI 安装时 DSH Desktop 正在运行，请重启 DSH Desktop（或在 **插件 > 添加插件** 中选择 `~/.dsh/plugins/dsh-browser-stream` 以热加载），然后在新会话中使用工具。

### 也可以用 DSH GUI 安装

打开 **Plugins / 插件 > Add plugin / 添加插件**，选择本地目录：

```text
~/.dsh/plugins/dsh-browser-stream
```

DSH CLI 同样可以执行 profile 的包管理：

```bash
dsh plugin --profile desktop add ~/.dsh/plugins/dsh-browser-stream
```

## 工具列表

| 工具 | 作用 |
| --- | --- |
| `browser_stream_status` | 查看连接、活动标签页、帧序号和 FPS |
| `browser_stream_start` | 创建专用标签页、附加 debugger、启动 JPEG 流 |
| `browser_stream_stop` | 停止推流、detach debugger、可选关闭标签页 |
| `browser_observe` | 返回最新缓存帧图片及元数据 |
| `browser_wait_for_change` | 等待下一帧，可选 `include_image` |
| `browser_click` | 通过 CSS 选择器、可见文本或帧图片坐标点击 |
| `browser_type` | 输入文本，可先聚焦选择器或帧坐标 |
| `browser_key` | Enter/Escape/Tab/方向键/PageUp/PageDown/Home/End/Space 或字符 |
| `browser_scroll` | 在视口中心或指定帧坐标滚动 |
| `browser_snapshot` | 返回可见可交互元素的文本、位置、CSS 选择器 |
| `browser_navigate` | 在当前流标签页导航到新 URL |

## 典型流程

```text
browser_stream_status
browser_stream_start { "url": "https://example.com" }
browser_wait_for_change { "timeout_ms": 5000, "include_image": true }
browser_observe
browser_click { "selector": "a" }
browser_stream_stop { "close_tab": true }
```

## 架构

```text
DSH Host 插件（127.0.0.1:17893/ws，token 鉴权）
  │  JSON 控制 + 二进制 JPEG 帧
  ▼
配套 Chrome MV3 扩展（回环 WebSocket）
  │  chrome.debugger + Page.startScreencast
  │  Input.dispatchMouseEvent / insertText / dispatchKeyEvent
  ▼
专用 Chrome 标签页（DSH Stream 标签组）
```

当前版本不使用 WebRTC：本机单 agent、无语音的场景下，回环 WebSocket + CDP screencast 复杂度更低、延迟足够。WebRTC 留给未来远程实时模型或高帧率音视频场景。

## 目录结构

```text
dsh-browser-stream/
├── index.js                 # DSH Host 插件：WebSocket 服务、帧缓存、11 个工具
├── cordis.patch.yml         # DSH bundle patch
├── package.json             # DSH bundle 清单
├── locale/                  # 插件管理页展示元数据（en/zh）
├── icon.svg                 # 插件图标
├── extension/               # 配套 Chrome MV3 扩展
│   ├── manifest.json
│   ├── background.js        # CDP 推流与动作执行
│   ├── popup.html / .js     # 连接状态与 token 设置
├── test/smoke.mjs           # Host 组件测试（不需要 Chrome）
├── install.sh               # 快速安装脚本
├── README.md
└── README_CN.md
```

## 安全与限制

- WebSocket 只绑定 `127.0.0.1`，token 使用恒定时间比较。
- Token 文件：`~/.dsh/browser-stream-token`（`0600`，Git 忽略）。扩展侧只使用安装脚本生成的 `extension/local-config.js`（同样 Git 忽略）。如果没运行 `install.sh`，可在扩展弹窗里粘贴 token。
- Chrome 同一个标签页只能有一个 debugger。请使用 `browser_stream_start` 创建的专用标签页，不要同时用 agy-chrome 等其他调试器 attach 同一标签页。
- `chrome.debugger` 会显示 Chrome 调试提示条；若用户取消，debugger 会 detach，推流自动停止。
- 同一时间只支持一个流标签页；动作串行执行；帧为 JPEG quality 60、最大 1024px。
- 当前不支持音频和 WebRTC。
- 需要 DSH Desktop 或已启用该插件的 DSH profile，以及支持 Manifest V3 扩展的 Chrome/Chromium。

## 开发测试

```bash
node --check index.js
node --check extension/background.js
node test/smoke.mjs
```

## License

MIT，见 [LICENSE](LICENSE)。

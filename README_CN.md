<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/banner-light.svg" />
  <img alt="DSH Browser Stream" src="assets/banner-dark.svg" width="100%" />
</picture>

<br />
<br />

**为 DeepSeek Harness（DSH）提供本机 Chrome 实时画面流与 CDP 自动化控制 —— 免调试端口、复用真实登录态、批量编排、一键急停。**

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
  <a href="./README.md">English</a> &nbsp;·&nbsp; <strong>简体中文</strong>
</p>

<p>
  <a href="#为什么选择-dsh-browser-stream">方案对比</a> &nbsp;·&nbsp;
  <a href="#核心能力">核心能力</a> &nbsp;·&nbsp;
  <a href="#架构一览">架构一览</a> &nbsp;·&nbsp;
  <a href="#快速开始">快速开始</a> &nbsp;·&nbsp;
  <a href="#15-个内置-dsh-工具">工具列表</a> &nbsp;·&nbsp;
  <a href="#安全与隐私模型">安全模型</a> &nbsp;·&nbsp;
  <a href="#常见问题">常见问题</a>
</p>

</div>

---

**DSH Browser Stream** 通过 **本机回环鉴权 WebSocket 服务 + Chrome Manifest V3 扩展 + Chrome DevTools Protocol（CDP）**，将 **DeepSeek Harness（DSH）** 与你正在运行的本机 Google Chrome 无缝连接。

它只在专属的 **`DSH Stream`** 标签组中操作受控标签页，天然复用你本机 Chrome 的 Cookie、企业 SSO 与 2FA 登录态；同时支持 **实时 JPEG 帧流**（`Page.startScreencast`）与 **后台按需截屏**（`screencast: false`）双模式、本地多步动作批量编排（`browser_run_actions`）、Shadow DOM 与同源 `iframe` 深度穿透、原生 JS 弹窗接管，以及带一键 **「停止接管」** 的 Closed Shadow DOM 可视化 HUD。

---

## 为什么选择 DSH Browser Stream？

| 对比维度 | Headless Playwright / Puppeteer | `--remote-debugging-port` | **DSH Browser Stream** |
| :--- | :---: | :---: | :---: |
| 无需重启现有 Chrome | ❌ | ❌ | **✅ 零重启即连** |
| 复用真实 SSO / 2FA / Cookie | ❌ | ⚠️ 易失效 | **✅ 原生登录态** |
| 实时二进制帧流 + 后台按需截屏 | ❌ | ❌ | **✅ 双模式按需切换** |
| 多步本地批量动作 + 断言等待 | ❌ | ❌ | **✅ `browser_run_actions`** |
| Shadow DOM / 同源 `iframe` 穿透 | ⚠️ 需手写处理 | ⚠️ 需手写处理 | **✅ 结构化 `eN` 引用** |
| 原生 `alert`/`confirm`/`prompt` 处理 | ⚠️ 需手写监听 | ⚠️ 需手写监听 | **✅ 内置 `browser_handle_dialog`** |
| 零外部 npm 依赖 | ❌ | ❌ | **✅ 纯 Node.js ≥ 18 标准库** |

---

## 核心能力

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>📡 实时帧流与后台按需双模式</h3>
      通过回环 WebSocket 推送二进制 JPEG 帧，支持事件驱动的 <code>browser_wait_for_change</code> 与缓存秒读 <code>browser_observe</code>；也可传 <code>screencast: false</code> 在后台静默运行、按需干净截屏，不抢用户焦点。
    </td>
    <td width="50%" valign="top">
      <h3>⚡ 本地多步批量编排与断言</h3>
      <code>browser_run_actions</code> 在单次工具调用内本地顺序执行多步动作（<code>click</code> / <code>type</code> / <code>key</code> / <code>scroll</code> / <code>navigate</code> / <code>handle_dialog</code>），无需步间模型往返，支持每步 DOM/URL <code>expect</code> 校验与轨迹记录。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🕳️ 深度 DOM 感知与防误点定位</h3>
      <code>browser_state</code> 自动穿透 <strong>Open Shadow DOM</strong> 与多层同源 <code>&lt;iframe&gt;</code>，附带 <code>&lt;select&gt;</code> 选项与 <code>eN</code> 引用；按文本点击时自动拒绝多匹配歧义，避免误点列表中第一个同名按钮。
    </td>
    <td width="50%" valign="top">
      <h3>🎯 静态无干扰 HUD 与一键急停</h3>
      运行于 <strong>Closed Shadow DOM</strong>（除底部红色急停按钮外全屏 <code>pointer-events: none</code>）。采用静态样式杜绝合成器空转刷帧，按需截屏时自动隐身，保证截图 100% 干净。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>💬 原生弹窗接管与 MV3 休眠恢复</h3>
      自动监听 <code>alert</code> / <code>confirm</code> / <code>prompt</code> 防止脚本评估卡死至超时；借助 <code>chrome.storage.session</code> 持久化会话状态，MV3 Service Worker 休眠唤醒不断流。
    </td>
    <td width="50%" valign="top">
      <h3>🪶 零外部依赖 · 100% 本地回环</h3>
      纯 <strong>Node.js ≥ 18</strong> 标准库手写 RFC 6455 WebSocket 服务端，零 <code>node_modules</code>。严格监听 <code>127.0.0.1</code>，每次连接以恒定时间比对 32 字节 <code>.bridge-token</code>。
    </td>
  </tr>
</table>

---

## 架构一览

```mermaid
flowchart TB
    DSH["<b>DeepSeek Harness (DSH)</b><br/>15 个原生工具 + 图片附件通道"]
    HOST["<b>index.js（Cordis 宿主插件）</b><br/>回环 HTTP/WS 服务 (127.0.0.1:17893) · 帧缓存 · Trace"]
    EXT["<b>DSH Browser Stream（MV3 扩展）</b><br/>chrome.debugger (CDP 1.3) · DSH Stream 标签组 · Shadow DOM HUD"]
    TAB["<b>受控的本机已登录 Chrome 标签页</b><br/>真实 Cookie · SSO · Shadow DOM · 同源 iframe"]

    DSH -->|"Cordis 工具调用"| HOST
    HOST <-->|"二进制 JPEG 帧 + JSON RPC（Token 鉴权）"| EXT
    EXT <-->|"CDP（Screencast / Input / Runtime / Page）"| TAB

    style DSH fill:#312e81,stroke:#6366f1,color:#f8fafc
    style HOST fill:#1e293b,stroke:#475569,color:#f8fafc
    style EXT fill:#0f172a,stroke:#38bdf8,color:#f8fafc
    style TAB fill:#064e3b,stroke:#10b981,color:#f8fafc
```

---

## 快速开始

> [!NOTE]
> **环境要求：** macOS 或 Linux、**Node.js ≥ 18**、**DeepSeek Harness（DSH）**，以及 **Google Chrome**（**目前暂仅支持 Google Chrome**，暂不支持 Safari、Firefox 及其他浏览器）。

### 第 1 步：克隆并执行安装脚本

```bash
git clone https://github.com/Xsw1m/dsh-browser-stream.git ~/.dsh/plugins/dsh-browser-stream
bash ~/.dsh/plugins/dsh-browser-stream/install.sh
```

安装脚本会自动完成：
- 在 `~/.dsh/plugins/dsh-browser-stream/.bridge-token` 生成 32 字节本机鉴权密钥（`0600` 权限，不进入 Git）；
- 将 `ws://127.0.0.1:17893/ws` 和密钥写入 `extension/config.local.js`；
- 通过 `github:Xsw1m/dsh-browser-stream` 将插件安装到 DSH。

### 第 2 步：在 Chrome 加载扩展（仅需 1 次）

1. 在 Chrome 地址栏打开 `chrome://extensions`，开启右上角 **「开发者模式」**；
2. 点击 **「加载已解压的扩展程序」**，选择目录 `~/.dsh/plugins/dsh-browser-stream/extension`；
3. 扩展会自动连接并亮起绿色 **`ON`** 徽标。（若从其他目录加载，将终端打印的 token 粘贴到弹窗点击 **Connect** 即可。）

### 后续更新

```bash
dsh plugin --profile desktop update @local/dsh-browser-stream
```

若 `extension/` 目录有更新，在 `chrome://extensions` 中点击卡片的刷新按钮即可。

---

## 典型用法

```text
# 1. 启动流式标签页（纯 DOM 任务可传 screencast: false 后台运行、按需截屏）
browser_stream_start { "url": "https://example.com" }

# 2. 获取结构化页面状态（穿透 Shadow DOM 与同源 iframe，含 <select> 选项）
browser_state { "include_text": true }

# 3. 本地批量执行多步动作（免步间模型往返）
browser_run_actions {
  "actions": [
    { "action": "type", "params": { "ref": "e3", "text": "DeepSeek", "clear": true }, "wait_for_change": false },
    { "action": "click", "params": { "ref": "e5" }, "expect": { "text": "Results", "timeout_ms": 5000 } }
  ],
  "include_image": true
}

# 4. 任务完成后停止并关闭专用标签页
browser_stream_stop { "close_tab": true }
```

---

## 15 个内置 DSH 工具

| 类别 | 数量 | 工具列表 |
| :--- | :---: | :--- |
| **流与会话管理** | 3 | `browser_stream_status` · `browser_stream_start` · `browser_stream_stop` |
| **视觉观察与页面状态** | 4 | `browser_observe` · `browser_wait_for_change` · `browser_state` · `browser_trace` |
| **交互动作与批量编排** | 8 | `browser_run_actions` · `browser_act_and_observe` · `browser_click` · `browser_type` · `browser_key` · `browser_scroll` · `browser_navigate` · `browser_handle_dialog` |

<details>
<summary><strong>📖 展开查看 15 个工具完整说明</strong></summary>

| 工具名 | 功能说明 |
| :--- | :--- |
| `browser_stream_status` | 查看扩展连接状态、活跃流标签页、最新帧元数据与实时 FPS 统计。 |
| `browser_stream_start` | 在 `DSH Stream` 标签组中打开专用标签页并附加调试器；支持配置 `screencast`（默认 `true`）、`active` 与 `hud`。 |
| `browser_stream_stop` | 停止推流、断开调试器、移除 HUD，可选同时关闭标签页（`close_tab: true`）。 |
| `browser_observe` | 返回最新缓存的 JPEG 画面帧附件；当 `screencast: false` 时自动触发按需干净截屏。 |
| `browser_wait_for_change` | 事件驱动等待下一帧画面变化（`seq > after_seq`），替代盲目 sleep 轮询。 |
| `browser_state` | 提取结构化可交互 DOM 元素（含 `eN` 引用、`<select>` 选项、Shadow DOM 与同源 `iframe` 穿透及可选正文摘录）。 |
| `browser_trace` | 查看或清空内存中的近期操作轨迹（动作、参数、结果、错误与帧序号），便于排障与复盘。 |
| `browser_run_actions` | 本地顺序执行多步浏览器动作，支持每步独立的 `expect`（`selector` / `text` / `url_contains`）、`wait_ms` 与最终附图。 |
| `browser_act_and_observe` | 单次调用完成「执行动作 → 等待画面变化或断言 → 返回最新画面帧」。 |
| `browser_click` | 支持 `ref`、CSS `selector`、无歧义可见 `text` 或自动换算分辨率的 `(x, y)` 坐标点击。 |
| `browser_type` | 聚焦 `ref` / `selector` / `(x, y)`（可选 `clear: true` 清空）并通过 CDP `Input.insertText` 输入文本。 |
| `browser_key` | 发送 CDP 按键（`Enter`、`Escape`、`Tab`、`PageUp/Down`、`Home/End`、方向键、单字符）及修饰键数组。 |
| `browser_scroll` | 在视口中心或指定 `(x, y)` 处派发真实 CDP `mouseWheel` 滚轮事件，兼容嵌套滚动容器。 |
| `browser_navigate` | 在当前受控标签页跳转到新 URL，同时保持调试会话不断开。 |
| `browser_handle_dialog` | 确认或取消阻塞页面的原生 `alert` / `confirm` / `prompt` / `beforeunload` 弹窗。 |

</details>

---

## 安全与隐私模型

| 防护层级 | 实现机制 |
| :--- | :--- |
| **100% 本地回环通信** | WebSocket 服务严格绑定 `127.0.0.1:17893`，不经过任何第三方中转服务器，无任何遥测。 |
| **恒定时间密钥鉴权** | 每次 WebSocket 握手均使用 `crypto.timingSafeEqual` 校验 32 字节随机 `.bridge-token`（`0600` 权限，已加入 `.gitignore`）。 |
| **专用标签组隔离** | 仅操作自己创建的 `DSH Stream` 标签组内的专用标签页，绝不触碰你其他的个人标签页。 |
| **随时人工一键急停** | 页面底部悬浮的红色 **「停止接管」** 按钮可瞬间断开调试器并收回浏览器控制权。 |

---

## 项目结构

<details>
<summary><strong>📁 展开查看目录结构</strong></summary>

```text
dsh-browser-stream/
├── index.js                # DSH Cordis 宿主插件：零依赖 WS 服务、帧缓存与 15 个工具
├── extension/              # Chrome Manifest V3 配套扩展
│   ├── manifest.json       # MV3 清单（debugger / tabs / tabGroups / storage / alarms / scripting）
│   ├── background.js       # Service Worker：WS 客户端、CDP 1.3、推流与 Shadow DOM/iframe 状态抓取
│   ├── hud.js              # Closed Shadow DOM 虚拟鼠标、目标高亮框与底部急停胶囊
│   ├── popup.html / .js    # 状态弹窗与手动 Token/URL 配置
│   └── icons/              # 扩展图标（16 / 48 / 128）
├── test/smoke.mjs          # WebSocket 与全部核心工具的自动化冒烟测试
├── assets/                 # 深/浅色自适应 README Banner（SVG）
├── locale/                 # 中英文 DSH 插件本地化文案
├── cordis.patch.yml        # DSH 插件包补丁配置
├── install.sh              # 一键安装与 Token 生成脚本
└── package.json            # 插件元信息清单
```

</details>

---

## 常见问题

<details>
<summary><strong>目前支持哪些浏览器？</strong></summary>

**目前暂仅支持 Google Chrome**（依赖 Chrome Manifest V3 的 `chrome.debugger` 与 `chrome.tabGroups` 接口），暂不支持 Safari、Firefox 或其他浏览器。

</details>

<details>
<summary><strong>可以和 AGY Chrome Bridge 同时安装使用吗？</strong></summary>

可以。Chrome 同一标签页只允许附加一个 `chrome.debugger`，`DSH Browser Stream` 只操作自己的 `DSH Stream` 标签组，与 `AGY Chrome Bridge` 的 `AGY-*` 标签组互不冲突，不要在同一个标签页上同时附加即可。

</details>

<details>
<summary><strong>做纯表单/DOM 操作时不想抢窗口焦点怎么办？</strong></summary>

调用 `browser_stream_start` 时传入 `{ "url": "...", "screencast": false }`。新标签页会在后台静默打开（`active: false`）、不开启持续 JPEG 编码推流；需要看画面时调用 `browser_observe` 会自动按需干净截屏。

</details>

<details>
<summary><strong>扩展图标徽标的含义是什么？</strong></summary>

- 绿色 **`ON`**：已连接到本机 DSH WebSocket 服务；
- 红色 **`!`**：连接或 Token 异常（鼠标悬停或点开弹窗可查看具体报错）；
- 灰色 **`OFF`**：未连接（等待 DSH 启动）。

</details>

---

## License

基于 [MIT License](./LICENSE) 开源。

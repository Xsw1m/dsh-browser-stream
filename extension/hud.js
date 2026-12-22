(() => {
  if (window.__dshBrowserStreamHud) return
  const HOST_ID = '__dsh_browser_stream_hud__'
  let hostEl = null
  let shadow = null
  let els = null
  let lastX = Math.round(window.innerWidth / 2)
  let lastY = Math.round(window.innerHeight / 2)
  let fadeTimer = null
  let highlightTimer = null

  const CSS = `
    :host { all: initial; }
    .root {
      position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif;
      transition: opacity 120ms ease;
    }
    .root.hidden { display: none !important; }
    .border {
      position: fixed; inset: 0; pointer-events: none;
      box-shadow: inset 0 0 0 3px rgba(59, 130, 246, 0.78), inset 0 0 26px rgba(56, 189, 248, 0.26);
      animation: dshPulse 2.6s ease-in-out infinite;
    }
    @keyframes dshPulse {
      0%, 100% { box-shadow: inset 0 0 0 3px rgba(59, 130, 246, 0.72), inset 0 0 22px rgba(56, 189, 248, 0.22); }
      50% { box-shadow: inset 0 0 0 3.5px rgba(96, 165, 250, 0.95), inset 0 0 34px rgba(56, 189, 248, 0.38); }
    }
    .highlight {
      position: fixed; pointer-events: none; border: 2px solid #38bdf8; border-radius: 8px;
      background: rgba(56, 189, 248, 0.12);
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.18), 0 0 16px rgba(56, 189, 248, 0.45);
      opacity: 0; transition: opacity 180ms ease, left 160ms ease, top 160ms ease, width 160ms ease, height 160ms ease;
    }
    .highlight.show { opacity: 1; }
    .cursor {
      position: fixed; left: 0; top: 0; pointer-events: none; opacity: 0.25;
      will-change: transform, opacity;
      transition: transform 200ms cubic-bezier(0.22, 1, 0.36, 1), opacity 320ms ease;
    }
    .cursor.active { opacity: 1; }
    .cursor.instant { transition: opacity 150ms ease; }
    .cursor-svg {
      width: 24px; height: 24px; display: block;
      filter: drop-shadow(0 2px 6px rgba(15, 23, 42, 0.55));
      transform-origin: 3px 3px; transition: transform 110ms ease;
    }
    .cursor.clicking .cursor-svg { transform: scale(0.84); }
    .cursor-tag {
      position: absolute; left: 20px; top: 16px; white-space: nowrap; max-width: 240px;
      overflow: hidden; text-overflow: ellipsis; padding: 4px 9px; border-radius: 999px;
      background: rgba(15, 23, 42, 0.9); color: #f8fafc; font-size: 12px; font-weight: 500;
      line-height: 1.3; border: 1px solid rgba(96, 165, 250, 0.55);
      box-shadow: 0 4px 14px rgba(15, 23, 42, 0.4); backdrop-filter: blur(8px);
      opacity: 0; transition: opacity 240ms ease;
    }
    .cursor.active .cursor-tag { opacity: 1; }
    .cursor-tag:empty { display: none; }
    .ripple {
      position: fixed; width: 14px; height: 14px; margin-left: -7px; margin-top: -7px;
      border-radius: 50%; border: 2.5px solid #38bdf8; background: rgba(56, 189, 248, 0.25);
      pointer-events: none; animation: dshRipple 520ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
    }
    @keyframes dshRipple { 0% { transform: scale(0.5); opacity: 1; } 100% { transform: scale(3.4); opacity: 0; } }
    .pill {
      position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%);
      display: flex; align-items: center; gap: 10px; padding: 7px 10px 7px 13px;
      border-radius: 999px; background: rgba(15, 23, 42, 0.88); color: #f8fafc;
      border: 1px solid rgba(96, 165, 250, 0.45);
      box-shadow: 0 10px 30px rgba(2, 6, 23, 0.45); backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px); font-size: 12.5px; line-height: 1.2;
      pointer-events: auto; user-select: none;
    }
    .dot {
      width: 8px; height: 8px; border-radius: 50%; background: #38bdf8;
      box-shadow: 0 0 8px #38bdf8; flex-shrink: 0; animation: dshDot 1.4s ease-in-out infinite;
    }
    @keyframes dshDot { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.45; transform: scale(0.8); } }
    .badge { font-weight: 700; font-size: 11px; letter-spacing: 0.4px; color: #93c5fd; flex-shrink: 0; }
    .status-text { max-width: 300px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #f1f5f9; }
    .stop-btn {
      pointer-events: auto; border: none; border-radius: 999px; padding: 4px 10px;
      font-size: 11.5px; font-weight: 600; cursor: pointer; color: #fff;
      background: rgba(239, 68, 68, 0.88); transition: background 120ms ease, transform 100ms ease;
      flex-shrink: 0;
    }
    .stop-btn:hover { background: #ef4444; transform: scale(1.03); }
  `

  function ensureMounted() {
    if (hostEl && document.documentElement.contains(hostEl)) return
    hostEl = document.createElement('div')
    hostEl.id = HOST_ID
    hostEl.style.cssText = 'all:initial; position:fixed; inset:0; z-index:2147483647; pointer-events:none;'
    shadow = hostEl.attachShadow({ mode: 'closed' })
    const style = document.createElement('style')
    style.textContent = CSS
    const root = document.createElement('div')
    root.className = 'root'
    const border = document.createElement('div')
    border.className = 'border'
    const highlight = document.createElement('div')
    highlight.className = 'highlight'
    const cursor = document.createElement('div')
    cursor.className = 'cursor'
    cursor.style.transform = `translate3d(${lastX}px, ${lastY}px, 0)`
    cursor.innerHTML = `
      <svg class="cursor-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M4 3L19.5 11.2L12.6 13.1L10.3 20L4 3Z" fill="#2563EB" stroke="#FFFFFF" stroke-width="1.8" stroke-linejoin="round"/>
      </svg>
      <div class="cursor-tag"></div>
    `
    const pill = document.createElement('div')
    pill.className = 'pill'
    pill.innerHTML = `
      <span class="dot"></span>
      <span class="badge">DSH</span>
      <span class="status-text">DSH 正在操作当前标签页</span>
      <button type="button" class="stop-btn">停止接管</button>
    `
    pill.querySelector('.stop-btn').addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      try {
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
          chrome.runtime.sendMessage({ type: 'hud_stop_tab' })
        } else {
          window.__dshBrowserStreamHudStop?.('stop')
        }
      } catch {}
      destroy()
    })
    root.append(border, highlight, cursor, pill)
    shadow.append(style, root)
    document.documentElement.appendChild(hostEl)
    els = {
      root,
      border,
      highlight,
      cursor,
      cursorTag: cursor.querySelector('.cursor-tag'),
      statusText: pill.querySelector('.status-text'),
    }
  }

  function destroy() {
    clearTimeout(fadeTimer)
    clearTimeout(highlightTimer)
    if (hostEl && hostEl.parentNode) hostEl.parentNode.removeChild(hostEl)
    hostEl = null
    shadow = null
    els = null
  }

  function spawnRipple(x, y) {
    if (!els?.root) return
    const r = document.createElement('div')
    r.className = 'ripple'
    r.style.left = `${x}px`
    r.style.top = `${y}px`
    els.root.appendChild(r)
    setTimeout(() => r.remove(), 550)
  }

  function show(msg = {}) {
    ensureMounted()
    if (!els) return
    els.root.classList.remove('hidden')
    const { statusText, cursorTag, x, y, box, ripple, instant } = msg
    if (statusText) els.statusText.textContent = String(statusText)
    if (box && typeof box.left === 'number' && box.width > 0 && box.height > 0) {
      const pad = 3
      els.highlight.style.left = `${Math.max(0, box.left - pad)}px`
      els.highlight.style.top = `${Math.max(0, box.top - pad)}px`
      els.highlight.style.width = `${box.width + pad * 2}px`
      els.highlight.style.height = `${box.height + pad * 2}px`
      els.highlight.classList.add('show')
      clearTimeout(highlightTimer)
      highlightTimer = setTimeout(() => els?.highlight.classList.remove('show'), 1600)
    }
    if (typeof x === 'number' && typeof y === 'number') {
      lastX = x
      lastY = y
      els.cursor.classList.toggle('instant', Boolean(instant))
      els.cursor.classList.add('active')
      els.cursorTag.textContent = cursorTag || ''
      els.cursor.style.transform = `translate3d(${x}px, ${y}px, 0)`
      if (ripple) {
        setTimeout(() => {
          if (!els) return
          els.cursor.classList.add('clicking')
          spawnRipple(x, y)
          setTimeout(() => els?.cursor.classList.remove('clicking'), 160)
        }, instant ? 10 : 170)
      }
      clearTimeout(fadeTimer)
      fadeTimer = setTimeout(() => els?.cursor.classList.remove('active'), 3500)
    }
  }

  const api = {
    show,
    destroy,
    hideTemp(hidden) {
      if (els?.root) els.root.classList.toggle('hidden', Boolean(hidden))
    },
  }
  window.__dshBrowserStreamHud = api

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || typeof msg !== 'object') return false
      if (msg.type === 'hud_ping') {
        sendResponse({ ok: true })
        return false
      }
      if (msg.type === 'hud_action') {
        show(msg)
        sendResponse({ ok: true })
        return false
      }
      if (msg.type === 'hud_hide_temp') {
        api.hideTemp(Boolean(msg.hidden))
        sendResponse({ ok: true })
        return false
      }
      if (msg.type === 'hud_destroy') {
        destroy()
        sendResponse({ ok: true })
        return false
      }
      return false
    })
  }
})()

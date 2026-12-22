/* global chrome */

try {
  importScripts('config.local.js')
} catch {}
const DEFAULT_WS_URL = typeof self.DSH_BROWSER_STREAM_WS_URL === 'string' && self.DSH_BROWSER_STREAM_WS_URL
  ? self.DSH_BROWSER_STREAM_WS_URL
  : 'ws://127.0.0.1:17893/ws'
const DEFAULT_TOKEN = typeof self.DSH_BROWSER_STREAM_TOKEN === 'string'
  ? self.DSH_BROWSER_STREAM_TOKEN
  : ''

let ws = null
let wsUrl = DEFAULT_WS_URL
let token = DEFAULT_TOKEN
let reconnectTimer = null
let reconnectDelay = 500
let heartbeatTimer = null
let requestChain = Promise.resolve()
let lastError = ''

/** @type {null | {tabId:number, windowId:number, groupId:number|null, seq:number, frameCount:number, startedAt:number, lastFrameAt:number, url:string, title:string, screencast:boolean, hud:boolean, pendingDialog:object|null}} */
let stream = null
const attachedTabs = new Set()

async function saveStreamSession() {
  try {
    if (!stream) {
      await chrome.storage.session.remove('dshStreamState')
      return
    }
    await chrome.storage.session.set({
      dshStreamState: {
        tabId: stream.tabId,
        windowId: stream.windowId,
        groupId: stream.groupId,
        url: stream.url,
        title: stream.title,
        screencast: Boolean(stream.screencast),
        hud: stream.hud !== false,
      },
    })
  } catch {}
}

async function restoreStreamSession() {
  if (stream) return
  try {
    const data = await chrome.storage.session.get('dshStreamState')
    const saved = data?.dshStreamState
    if (!saved || typeof saved.tabId !== 'number') return
    const targets = await chrome.debugger.getTargets()
    const stillAttached = targets.some((t) => t.attached && t.tabId === saved.tabId)
    if (!stillAttached) {
      await chrome.storage.session.remove('dshStreamState')
      return
    }
    const tab = await chrome.tabs.get(saved.tabId).catch(() => null)
    if (!tab) {
      await chrome.storage.session.remove('dshStreamState')
      return
    }
    attachedTabs.add(saved.tabId)
    stream = {
      tabId: saved.tabId,
      windowId: tab.windowId ?? saved.windowId,
      groupId: saved.groupId ?? null,
      seq: 0,
      frameCount: 0,
      startedAt: Date.now(),
      lastFrameAt: 0,
      url: tab.url || saved.url || '',
      title: tab.title || saved.title || '',
      screencast: Boolean(saved.screencast),
      hud: saved.hud !== false,
      pendingDialog: null,
    }
  } catch {}
}

function log(...args) {
  console.log('[DSH-Browser-Stream]', ...args)
}

function updateBadge() {
  try {
    if (!chrome.action) return
    const open = Boolean(ws && ws.readyState === WebSocket.OPEN)
    if (open) {
      chrome.action.setBadgeText({ text: 'ON' })
      chrome.action.setBadgeBackgroundColor({ color: '#16a34a' })
      chrome.action.setTitle({ title: 'DSH Browser Stream — connected' })
    } else if (lastError) {
      chrome.action.setBadgeText({ text: '!' })
      chrome.action.setBadgeBackgroundColor({ color: '#dc2626' })
      chrome.action.setTitle({ title: `DSH Browser Stream — ${lastError}` })
    } else {
      chrome.action.setBadgeText({ text: 'OFF' })
      chrome.action.setBadgeBackgroundColor({ color: '#6b7280' })
      chrome.action.setTitle({ title: 'DSH Browser Stream — disconnected' })
    }
    try {
      chrome.action.setBadgeTextColor?.({ color: '#ffffff' })
    } catch {}
  } catch {}
}

async function loadSettings() {
  try {
    const data = await chrome.storage.local.get(['wsUrl', 'token'])
    if (typeof data.wsUrl === 'string' && data.wsUrl.trim()) wsUrl = data.wsUrl.trim()
    if (typeof data.token === 'string' && data.token.trim()) token = data.token.trim()
  } catch (error) {
    log('loadSettings failed', error)
  }
}

function safeSend(value) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false
  try {
    ws.send(value)
    return true
  } catch (error) {
    log('send failed', error)
    return false
  }
}

function sendJson(obj) {
  return safeSend(JSON.stringify(obj))
}

function sendResponse(id, ok, result, error) {
  const payload = { type: 'response', id: String(id), ok }
  if (ok) payload.result = result === undefined ? null : result
  else payload.error = error || 'Unknown error'
  sendJson(payload)
}

function sendEvent(event, extra = {}) {
  sendJson({ type: 'event', event, ...extra, ts: Date.now() })
}

function scheduleReconnect() {
  if (reconnectTimer) return
  const delay = reconnectDelay
  reconnectDelay = Math.min(reconnectDelay * 2, 5000)
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    connect()
  }, delay)
}

function startHeartbeat() {
  stopHeartbeat()
  heartbeatTimer = setInterval(() => {
    if (!safeSend(JSON.stringify({ type: 'ping', ts: Date.now() }))) {
      stopHeartbeat()
    }
  }, 15000)
}

function stopHeartbeat() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer)
    heartbeatTimer = null
  }
}

async function connect() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return
  await loadSettings()
  if (!token) {
    lastError = 'No bridge token configured. Run install.sh and paste the printed token into the extension popup.'
    log(lastError)
    updateBadge()
    scheduleReconnect()
    return
  }
  const url = `${wsUrl}?token=${encodeURIComponent(token)}&extId=${encodeURIComponent(chrome.runtime.id)}`
  let socket
  try {
    socket = new WebSocket(url)
  } catch (error) {
    lastError = error?.message || String(error)
    log('WebSocket construct failed', lastError)
    updateBadge()
    scheduleReconnect()
    return
  }
  ws = socket
  socket.binaryType = 'arraybuffer'
  socket.onopen = () => {
    if (ws !== socket) return
    reconnectDelay = 500
    lastError = ''
    updateBadge()
    log('connected', url.replace(/token=[^&]+/, 'token=***'))
    sendJson({
      type: 'hello',
      version: chrome.runtime.getManifest().version,
      extId: chrome.runtime.id,
      capabilities: ['screencast', 'cdp', 'actions'],
    })
    startHeartbeat()
  }
  socket.onmessage = (event) => {
    if (ws !== socket) return
    if (typeof event.data !== 'string') return
    let msg
    try {
      msg = JSON.parse(event.data)
    } catch {
      return
    }
    if (!msg || typeof msg !== 'object') return
    if (msg.type === 'request') {
      enqueueRequest(msg)
    } else if (msg.type === 'ping') {
      sendJson({ type: 'pong', ts: Date.now() })
    } else if (msg.type === 'welcome') {
      log('server welcome', msg.server || '')
    }
  }
  socket.onerror = () => {
    lastError = lastError || 'WebSocket connection error'
    updateBadge()
  }
  socket.onclose = () => {
    if (ws === socket) {
      ws = null
      stopHeartbeat()
      updateBadge()
      log('disconnected', lastError || '')
      if (stream) {
        stopStreamInternal(false).catch(() => {})
      }
      scheduleReconnect()
    }
  }
}

function enqueueRequest(msg) {
  const run = requestChain.then(() => handleRequest(msg.method, msg.params || {}))
  requestChain = run.then(() => undefined, () => undefined)
  run.then(
    (result) => sendResponse(msg.id, true, result),
    (error) => sendResponse(msg.id, false, null, error?.message || String(error)),
  )
}

async function cdp(tabId, method, params = {}) {
  return chrome.debugger.sendCommand({ tabId }, method, params)
}

async function evaluate(tabId, expression) {
  if (stream && stream.tabId === tabId && stream.pendingDialog) {
    throw new Error(
      `Tab ${tabId} has a blocking JS dialog (${stream.pendingDialog.type}: "${stream.pendingDialog.message}"). Call browser_handle_dialog first.`,
    )
  }
  const res = await cdp(tabId, 'Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true,
  })
  if (res?.exceptionDetails) {
    const desc = res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Page evaluation failed'
    throw new Error(desc)
  }
  return res?.result?.value
}

async function getViewport(tabId) {
  const raw = await evaluate(tabId, `JSON.stringify({
    width: window.innerWidth,
    height: window.innerHeight,
    dpr: window.devicePixelRatio || 1,
    scrollX: window.scrollX,
    scrollY: window.scrollY,
    url: location.href,
    title: document.title
  })`)
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error('Could not read page viewport')
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function ensureHud(tabId) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, { type: 'hud_ping' })
    if (res?.ok) return true
  } catch {}
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['hud.js'] })
    return true
  } catch (error) {
    log('HUD injection skipped:', error?.message || error)
    return false
  }
}

async function hudAction(tabId, payload) {
  if (stream && stream.tabId === tabId && stream.hud === false) return
  try {
    if (!(await ensureHud(tabId))) return
    await chrome.tabs.sendMessage(tabId, { type: 'hud_action', ...payload })
  } catch {}
}

async function hudHideTemp(tabId, hidden) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'hud_hide_temp', hidden: Boolean(hidden) })
  } catch {}
}

async function hudDestroy(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'hud_destroy' })
  } catch {}
}

async function waitForTabComplete(tabId, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const tab = await chrome.tabs.get(tabId)
      if (tab.status === 'complete') return tab
    } catch {
      return null
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return null
}

function base64ToBytes(b64) {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i)
  return bytes
}

function jpegDimensions(bytes) {
  if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  let i = 2
  while (i < bytes.length) {
    if (bytes[i] !== 0xff) {
      i += 1
      continue
    }
    while (i < bytes.length && bytes[i] === 0xff) i += 1
    if (i >= bytes.length) break
    const marker = bytes[i]
    i += 1
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (i + 2 > bytes.length) break
    const len = (bytes[i] << 8) | bytes[i + 1]
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
      if (i + 7 > bytes.length) break
      return {
        height: (bytes[i + 3] << 8) | bytes[i + 4],
        width: (bytes[i + 5] << 8) | bytes[i + 6],
      }
    }
    i += len
  }
  return null
}

function onScreencastFrame(tabId, params) {
  if (!stream || stream.tabId !== tabId) return
  stream.seq += 1
  const seq = stream.seq
  const ts = Date.now()
  const sessionId = params.sessionId
  chrome.debugger.sendCommand({ tabId }, 'Page.screencastFrameAck', { sessionId }).catch(() => {})

  if (!ws || ws.readyState !== WebSocket.OPEN) return
  if (ws.bufferedAmount > 8 * 1024 * 1024) return
  let bytes
  try {
    bytes = base64ToBytes(params.data)
  } catch {
    return
  }
  const dims = jpegDimensions(bytes) || {}
  const meta = {
    type: 'frame',
    tabId,
    seq,
    ts,
    width: dims.width || 0,
    height: dims.height || 0,
    metadata: params.metadata || {},
  }
  const metaBytes = new TextEncoder().encode(JSON.stringify(meta))
  const packet = new Uint8Array(4 + metaBytes.length + bytes.length)
  new DataView(packet.buffer).setUint32(0, metaBytes.length, false)
  packet.set(metaBytes, 4)
  packet.set(bytes, 4 + metaBytes.length)
  try {
    ws.send(packet.buffer)
  } catch (error) {
    log('frame send failed', error)
    return
  }
  stream.frameCount += 1
  stream.lastFrameAt = ts
}

function clearStreamState() {
  stream = null
  saveStreamSession().catch(() => {})
}

async function stopStreamInternal(closeTab = false) {
  const current = stream
  clearStreamState()
  if (!current) return { stopped: true, tabId: null }
  const tabId = current.tabId
  try {
    await cdp(tabId, 'Page.stopScreencast')
  } catch {}
  await hudDestroy(tabId)
  try {
    await cdp(tabId, 'Page.disable')
  } catch {}
  try {
    await cdp(tabId, 'Runtime.disable')
  } catch {}
  try {
    await cdp(tabId, 'DOM.disable')
  } catch {}
  try {
    await chrome.debugger.detach({ tabId })
  } catch {}
  attachedTabs.delete(tabId)
  if (closeTab) {
    try {
      await chrome.tabs.remove(tabId)
    } catch {}
  }
  return { stopped: true, tabId, closedTab: closeTab }
}

async function startStream(params) {
  await restoreStreamSession()
  if (stream) throw new Error('A browser stream tab is already active. Stop it before starting another.')
  const url = typeof params.url === 'string' && params.url ? params.url : 'about:blank'
  const groupName = typeof params.groupName === 'string' && params.groupName.trim()
    ? params.groupName.trim().slice(0, 24)
    : 'DSH Stream'
  const screencastEnabled = params.screencast !== false
  const hudEnabled = params.hud !== false
  const active = typeof params.active === 'boolean' ? params.active : screencastEnabled

  let tab = null
  let attached = false
  let groupId = null
  try {
    // Chrome may not produce compositor frames for a background tab, so activate
    // by default when screencast is enabled; allow background tabs when screencast is off.
    tab = await chrome.tabs.create({ url, active })
    if (active) {
      try {
        await chrome.tabs.update(tab.id, { active: true })
      } catch {}
    }
    try {
      groupId = await chrome.tabs.group({ tabIds: [tab.id] })
      await chrome.tabGroups.update(groupId, { title: groupName, color: 'blue' })
    } catch (error) {
      groupId = null
      log('tab group skipped', error?.message || error)
    }

    await chrome.debugger.attach({ tabId: tab.id }, '1.3')
    attached = true
    attachedTabs.add(tab.id)
    await cdp(tab.id, 'Page.enable')
    await cdp(tab.id, 'Runtime.enable')
    await cdp(tab.id, 'DOM.enable')
    await waitForTabComplete(tab.id, 10000).catch(() => null)

    const info = await chrome.tabs.get(tab.id)
    stream = {
      tabId: tab.id,
      windowId: info.windowId,
      groupId,
      seq: 0,
      frameCount: 0,
      startedAt: Date.now(),
      lastFrameAt: 0,
      url: info.url || url,
      title: info.title || '',
      screencast: screencastEnabled,
      hud: hudEnabled,
      pendingDialog: null,
    }
    await saveStreamSession()
    if (hudEnabled) {
      await ensureHud(tab.id)
      const initialViewport = await getViewport(tab.id).catch(() => ({ width: 1280, height: 800 }))
      await hudAction(tab.id, {
        statusText: 'DSH 已接管当前标签页',
        x: initialViewport.width / 2,
        y: initialViewport.height / 2,
        cursorTag: 'DSH',
        instant: true,
      })
    }
    if (screencastEnabled) {
      await cdp(tab.id, 'Page.startScreencast', {
        format: 'jpeg',
        quality: 60,
        maxWidth: 1024,
        maxHeight: 1024,
        everyNthFrame: 1,
      })
    }
    return {
      tabId: tab.id,
      windowId: info.windowId,
      title: info.title || '',
      url: info.url || url,
      groupId,
      stream: screencastEnabled,
      hud: hudEnabled,
    }
  } catch (error) {
    if (tab) {
      await hudDestroy(tab.id).catch(() => {})
    }
    if (tab) {
      if (attached) {
        try {
          await chrome.debugger.detach({ tabId: tab.id })
        } catch {}
        attachedTabs.delete(tab.id)
      }
      try {
        await chrome.tabs.remove(tab.id)
      } catch {}
    }
    clearStreamState()
    throw error
  }
}

function resolveSelectorPointExpression(selector) {
  return `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    let r = el.getBoundingClientRect();
    if (r.top < 0 || r.left < 0 || r.bottom > window.innerHeight || r.right > window.innerWidth) {
      el.scrollIntoView({ block: 'center', inline: 'center' });
      r = el.getBoundingClientRect();
    }
    return {
      x: r.left + r.width / 2,
      y: r.top + r.height / 2,
      rect: { left: r.left, top: r.top, width: r.width, height: r.height },
      tag: el.tagName.toLowerCase(),
      text: (el.innerText || el.value || el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 120)
    };
  })()`
}

function resolveTextPointExpression(text) {
  return `(() => {
    const wanted = ${JSON.stringify(text)}.trim().toLowerCase();
    const sel = 'button,a,input[type=button],input[type=submit],[role=button],[role=link],[role=menuitem],[role=menuitemradio],[role=tab],[role=option],label,summary,[onclick]';
    const seen = new Set();
    const candidates = [];
    const walk = (root, offX, offY, win, depth) => {
      if (!root || !root.querySelectorAll || depth > 4) return;
      for (const el of root.querySelectorAll(sel)) {
        if (seen.has(el) || el.tagName === 'OPTION') continue;
        seen.add(el);
        const r = el.getBoundingClientRect();
        let cs;
        try { cs = win.getComputedStyle(el); } catch { continue; }
        if (r.width <= 0 || r.height <= 0 || cs.display === 'none' || cs.visibility === 'hidden') continue;
        candidates.push({ el, offX, offY });
      }
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) walk(el.shadowRoot, offX, offY, win, depth);
        if (el.tagName === 'IFRAME') {
          try {
            const doc = el.contentDocument;
            if (doc) {
              const fr = el.getBoundingClientRect();
              const cs = win.getComputedStyle(el);
              const bl = parseFloat(cs.borderLeftWidth || '0') || 0;
              const bt = parseFloat(cs.borderTopWidth || '0') || 0;
              walk(doc, offX + fr.left + bl, offY + fr.top + bt, el.contentWindow || win, depth + 1);
            }
          } catch {}
        }
      }
    };
    walk(document, 0, 0, window, 0);
    const labelOf = (el) => (el.innerText || el.value || el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().toLowerCase();
    const exact = candidates.filter((c) => labelOf(c.el) === wanted);
    const matches = exact.length > 0 ? exact : candidates.filter((c) => labelOf(c.el).includes(wanted));
    if (matches.length === 0) return null;
    if (matches.length > 1) {
      return {
        ambiguous: true,
        count: matches.length,
        samples: matches.slice(0, 5).map((m) => ({
          tag: m.el.tagName.toLowerCase(),
          text: (m.el.innerText || m.el.value || m.el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 60),
        })),
      };
    }
    const pick = matches[0];
    let r = pick.el.getBoundingClientRect();
    if (r.top < 0 || r.left < 0 || r.bottom > window.innerHeight || r.right > window.innerWidth) {
      pick.el.scrollIntoView({ block: 'center', inline: 'center' });
      r = pick.el.getBoundingClientRect();
    }
    return {
      x: pick.offX + r.left + r.width / 2,
      y: pick.offY + r.top + r.height / 2,
      rect: { left: pick.offX + r.left, top: pick.offY + r.top, width: r.width, height: r.height },
      tag: pick.el.tagName.toLowerCase(),
      text: (pick.el.innerText || pick.el.value || '').replace(/\\s+/g, ' ').trim().slice(0, 120)
    };
  })()`
}

async function resolvePoint(tabId, params) {
  if (typeof params.ref === 'string' && params.ref.length > 0) {
    const point = await evaluate(tabId, `(() => {
      const entry = window.__dshActionRefs?.get(${JSON.stringify(params.ref)});
      const el = entry?.el || entry;
      const offX = entry?.offX || 0;
      const offY = entry?.offY || 0;
      if (!el) return null;
      let r = el.getBoundingClientRect();
      if (r.top < 0 || r.left < 0 || r.bottom > window.innerHeight || r.right > window.innerWidth) {
        el.scrollIntoView({ block: 'center', inline: 'center' });
        r = el.getBoundingClientRect();
      }
      return {
        x: offX + r.left + r.width / 2,
        y: offY + r.top + r.height / 2,
        rect: { left: offX + r.left, top: offY + r.top, width: r.width, height: r.height },
        tag: el.tagName.toLowerCase(),
        text: (el.innerText || el.value || el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 120)
      };
    })()`)
    if (!point) throw new Error(`No element matches ref: ${params.ref}`)
    return point
  }
  if (typeof params.selector === 'string' && params.selector.length > 0) {
    const point = await evaluate(tabId, resolveSelectorPointExpression(params.selector))
    if (!point) throw new Error(`No element matches selector: ${params.selector}`)
    return point
  }
  if (typeof params.text === 'string' && params.text.trim().length > 0) {
    const point = await evaluate(tabId, resolveTextPointExpression(params.text))
    if (!point) throw new Error(`No clickable element matches text: ${params.text}`)
    if (point.ambiguous) {
      throw new Error(`Multiple (${point.count}) clickable elements match text "${params.text}": ${JSON.stringify(point.samples)}. Use browser_state ref or selector instead.`)
    }
    return point
  }
  if (typeof params.x === 'number' && typeof params.y === 'number') {
    const vp = await getViewport(tabId)
    const iw = Number(params.imageWidth) > 0 ? Number(params.imageWidth) : vp.width
    const ih = Number(params.imageHeight) > 0 ? Number(params.imageHeight) : vp.height
    return {
      x: params.x * (vp.width / iw),
      y: params.y * (vp.height / ih),
      tag: 'point',
      text: '',
    }
  }
  throw new Error('A target is required: selector, text, or x/y coordinates')
}

async function performClick(tabId, point, options = {}) {
  const button = options.button || 'left'
  const clickCount = Math.max(1, Math.min(3, Number(options.clickCount) || 1))
  const buttons = button === 'left' ? 1 : button === 'right' ? 2 : 4
  await cdp(tabId, 'Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: point.x,
    y: point.y,
  })
  await cdp(tabId, 'Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: point.x,
    y: point.y,
    button,
    buttons,
    clickCount,
  })
  await cdp(tabId, 'Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: point.x,
    y: point.y,
    button,
    buttons: 0,
    clickCount,
  })
  return {
    x: Math.round(point.x * 100) / 100,
    y: Math.round(point.y * 100) / 100,
    button,
    clickCount,
    tag: point.tag || null,
    text: point.text || '',
  }
}

const KEYMAP = {
  Enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  Escape: { key: 'Escape', code: 'Escape', vk: 27 },
  Tab: { key: 'Tab', code: 'Tab', vk: 9 },
  Backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
  Delete: { key: 'Delete', code: 'Delete', vk: 46 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  PageUp: { key: 'PageUp', code: 'PageUp', vk: 33 },
  PageDown: { key: 'PageDown', code: 'PageDown', vk: 34 },
  Home: { key: 'Home', code: 'Home', vk: 36 },
  End: { key: 'End', code: 'End', vk: 35 },
  Space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
  ' ': { key: ' ', code: 'Space', vk: 32, text: ' ' },
}

function modifierMask(modifiers) {
  let mask = 0
  for (const item of Array.isArray(modifiers) ? modifiers : []) {
    if (item === 'Alt') mask |= 1
    else if (item === 'Control') mask |= 2
    else if (item === 'Meta') mask |= 4
    else if (item === 'Shift') mask |= 8
  }
  return mask
}

function keyDefinition(key) {
  if (KEYMAP[key]) return KEYMAP[key]
  if (typeof key === 'string' && key.length === 1) {
    const upper = key.toUpperCase()
    return {
      key,
      code: /[A-Za-z]/.test(key) ? `Key${upper}` : /[0-9]/.test(key) ? `Digit${key}` : key,
      vk: upper.charCodeAt(0),
      text: key,
    }
  }
  throw new Error(`Unsupported key: ${key}`)
}

function stateExpression(params = {}) {
  const maxElements = Math.max(1, Math.min(Number(params.maxElements) || 250, 500))
  const includeHidden = Boolean(params.includeHidden)
  const includeText = Boolean(params.includeText)
  const textLimit = Math.max(0, Math.min(Number(params.maxText) || 2000, 8000))
  return `JSON.stringify((() => {
    const refs = new Map();
    window.__dshActionRefs = refs;
    const seen = new Set();
    const out = [];
    const crossOriginIframes = [];
    const maxElements = ${maxElements};
    const includeHidden = ${includeHidden};
    const includeText = ${includeText};
    const textLimit = ${textLimit};
    const round = (n) => Math.round(n * 100) / 100;
    const visible = (el, r, style) => r.width > 0 && r.height > 0 && style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
    const textOf = (el) => (el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('title') || '').replace(/\\s+/g, ' ').trim().slice(0, 160);
    const pathOf = (el) => {
      if (el.id) return '#' + CSS.escape(el.id);
      const parts = [];
      let cur = el;
      while (cur && cur.nodeType === 1 && cur !== cur.ownerDocument?.body) {
        let part = cur.tagName.toLowerCase();
        if (typeof cur.className === 'string' && cur.className.trim()) {
          const classes = cur.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2).map((c) => CSS.escape(c));
          if (classes.length) part += '.' + classes.join('.');
        }
        const parent = cur.parentElement;
        if (parent) {
          const sibs = Array.from(parent.children).filter((n) => n.tagName === cur.tagName);
          if (sibs.length > 1) part += ':nth-of-type(' + (sibs.indexOf(cur) + 1) + ')';
        }
        parts.unshift(part);
        cur = parent;
        if (parts.length >= 6) break;
      }
      return parts.join(' > ');
    };
    const addEl = (el, meta = {}) => {
      if (!el || seen.has(el) || out.length >= maxElements) return;
      if (el.tagName === 'OPTION' || el.id === '__dsh_browser_stream_hud__') return;
      const offX = meta.offX || 0;
      const offY = meta.offY || 0;
      const win = meta.win || window;
      const r = el.getBoundingClientRect();
      let style;
      try { style = win.getComputedStyle(el); } catch { return; }
      const isVisible = visible(el, r, style);
      if (!includeHidden && !isVisible) return;
      seen.add(el);
      const index = out.length;
      const ref = 'e' + index;
      refs.set(ref, { el, offX, offY });
      const absLeft = offX + r.left;
      const absTop = offY + r.top;
      const item = {
        ref,
        index,
        tag: el.tagName.toLowerCase(),
        role: el.getAttribute('role') || (el.tagName === 'A' ? 'link' : el.tagName === 'BUTTON' ? 'button' : ''),
        type: el.getAttribute('type') || '',
        text: textOf(el),
        visible: isVisible,
        inViewport: (absTop + r.height) > 0 && (absLeft + r.width) > 0 && absTop < window.innerHeight && absLeft < window.innerWidth,
        disabled: Boolean(el.disabled) || el.getAttribute('aria-disabled') === 'true',
        rect: { x: round(absLeft), y: round(absTop), width: round(r.width), height: round(r.height) },
        center: { x: round(absLeft + r.width / 2), y: round(absTop + r.height / 2) },
        selector: pathOf(el),
        shadow: Boolean(meta.shadow),
        custom: Boolean(meta.custom),
        ...(meta.frameDepth > 0 ? { inIframe: meta.frameDepth } : {}),
      };
      const id = el.getAttribute('id');
      if (id) item.id = id;
      const name = el.getAttribute('name');
      if (name) item.name = name;
      const placeholder = el.getAttribute('placeholder');
      if (placeholder) item.placeholder = placeholder;
      const href = el.getAttribute('href');
      if (href) item.href = href;
      const ariaLabel = el.getAttribute('aria-label');
      if (ariaLabel) item.ariaLabel = ariaLabel;
      const expanded = el.getAttribute('aria-expanded');
      if (expanded !== null) item.expanded = expanded === 'true';
      if (typeof el.value === 'string' && el.value.length <= 200) item.value = el.value;
      if (el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio')) item.checked = Boolean(el.checked);
      if (el.tagName === 'SELECT') {
        item.options = Array.from(el.options).slice(0, 30).map((o) => ({
          value: o.value,
          label: (o.label || o.textContent || '').replace(/\\s+/g, ' ').trim(),
          selected: Boolean(o.selected),
          disabled: Boolean(o.disabled),
        }));
      }
      out.push(item);
    };
    const primarySel = 'a[href],button,input:not([type="hidden"]),textarea,select,[contenteditable="true"],[role="button"],[role="link"],[role="menuitem"],[role="tab"],[role="checkbox"],[role="radio"],[role="switch"],[role="combobox"],[role="slider"],[onclick],[tabindex]';
    const visitRoot = (root, shadow, offX, offY, win, frameDepth) => {
      if (!root || frameDepth > 4) return;
      let rootEls = [];
      try { rootEls = Array.from(root.querySelectorAll(primarySel)); } catch {}
      for (const el of rootEls) addEl(el, { shadow, offX, offY, win, frameDepth });
      let all = [];
      try { all = Array.from(root.querySelectorAll('*')); } catch {}
      for (const el of all) {
        if (el.id === '__dsh_browser_stream_hud__') continue;
        if (el.shadowRoot) visitRoot(el.shadowRoot, true, offX, offY, win, frameDepth);
        if (el.tagName === 'IFRAME') {
          const fr = el.getBoundingClientRect();
          try {
            const doc = el.contentDocument;
            if (doc) {
              const cs = win.getComputedStyle(el);
              const bl = parseFloat(cs.borderLeftWidth || '0') || 0;
              const bt = parseFloat(cs.borderTopWidth || '0') || 0;
              visitRoot(doc, shadow, offX + fr.left + bl, offY + fr.top + bt, el.contentWindow || win, frameDepth + 1);
            }
          } catch {
            if (fr.width > 0 && fr.height > 0) {
              crossOriginIframes.push({
                src: (el.getAttribute('src') || '').slice(0, 200),
                rect: { x: round(offX + fr.left), y: round(offY + fr.top), width: round(fr.width), height: round(fr.height) },
              });
            }
          }
        }
      }
      for (const el of all) {
        if (out.length >= maxElements) break;
        if (seen.has(el) || el.tagName === 'OPTION' || el.id === '__dsh_browser_stream_hud__') continue;
        const tag = el.tagName.toLowerCase();
        if (tag === 'svg' || tag === 'g' || tag === 'path' || tag === 'span' || tag === 'i' || tag === 'img' || tag === 'input' || tag === 'option') continue;
        if (el.parentElement && el.parentElement.closest(primarySel)) continue;
        let style;
        try { style = win.getComputedStyle(el); } catch { continue; }
        if (style.cursor !== 'pointer') continue;
        const r = el.getBoundingClientRect();
        if (!includeHidden && (r.width <= 0 || r.height <= 0 || style.display === 'none' || style.visibility === 'hidden')) continue;
        addEl(el, { shadow, custom: true, offX, offY, win, frameDepth });
      }
    };
    visitRoot(document, false, 0, 0, window, 0);
    const bodyText = includeText
      ? (document.body?.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, textLimit)
      : undefined;
    return {
      url: location.href,
      title: document.title,
      viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio || 1 },
      scroll: { x: window.scrollX, y: window.scrollY },
      bodyText,
      total: out.length,
      truncated: out.length >= maxElements,
      ...(crossOriginIframes.length > 0 ? { crossOriginIframes } : {}),
      elements: out,
    };
  })())`
}

async function pageState(tabId, params = {}) {
  const raw = await evaluate(tabId, stateExpression(params))
  try {
    return { tabId, ...JSON.parse(raw) }
  } catch {
    throw new Error('Could not build page state')
  }
}

async function checkPage(tabId, params = {}) {
  const selector = typeof params.selector === 'string' && params.selector ? params.selector : ''
  const text = typeof params.text === 'string' && params.text ? params.text : ''
  const urlContains = typeof params.urlContains === 'string' ? params.urlContains : (typeof params.url_contains === 'string' ? params.url_contains : '')
  const expression = `JSON.stringify((() => {
    let hasSelector = true;
    if (${JSON.stringify(Boolean(selector))}) {
      try { hasSelector = Boolean(document.querySelector(${JSON.stringify(selector)})); } catch { hasSelector = false; }
    }
    let hasText = true;
    if (${JSON.stringify(Boolean(text))}) {
      hasText = (document.body?.innerText || '').includes(${JSON.stringify(text)});
    }
    const url = location.href;
    const urlMatches = ${JSON.stringify(Boolean(urlContains))} ? url.includes(${JSON.stringify(urlContains)}) : true;
    return { url, title: document.title, hasSelector, hasText, urlMatches };
  })())`
  const raw = await evaluate(tabId, expression)
  try {
    return { tabId, ...JSON.parse(raw) }
  } catch {
    throw new Error('Could not check page')
  }
}

async function handleRequest(method, params) {
  if (method === 'ping') return { ok: true, ts: Date.now() }

  if (method === 'start') return startStream(params)
  if (method === 'stop') return stopStreamInternal(Boolean(params.closeTab))

  await restoreStreamSession()
  if (!stream) throw new Error('No active stream tab. Call browser_stream_start first.')
  const tabId = stream.tabId

  if (method === 'handle_dialog') {
    const accept = params.accept !== false
    const cdpParams = { accept }
    if (typeof params.promptText === 'string') cdpParams.promptText = params.promptText
    const prev = stream.pendingDialog
    await cdp(tabId, 'Page.handleJavaScriptDialog', cdpParams)
    stream.pendingDialog = null
    await hudAction(tabId, { statusText: accept ? '已确认原生弹窗' : '已取消原生弹窗' })
    return { tabId, handled: true, accept, dialog: prev }
  }

  if (method === 'navigate') {
    if (typeof params.url !== 'string' || !params.url) throw new Error('url is required')
    await hudAction(tabId, { statusText: '打开页面' })
    await cdp(tabId, 'Page.navigate', { url: params.url })
    return { navigating: true, url: params.url, tabId }
  }

  if (method === 'capture') {
    await hudHideTemp(tabId, true)
    await sleep(40)
    try {
      const res = await cdp(tabId, 'Page.captureScreenshot', { format: 'jpeg', quality: 75, fromSurface: true })
      const bytes = base64ToBytes(res.data)
      const dims = jpegDimensions(bytes) || {}
      return { tabId, base64: res.data, mimeType: 'image/jpeg', width: dims.width || 0, height: dims.height || 0 }
    } finally {
      await hudHideTemp(tabId, false)
    }
  }

  if (method === 'viewport') {
    return { tabId, ...(await getViewport(tabId)) }
  }

  if (method === 'state') {
    return pageState(tabId, params)
  }

  if (method === 'check') {
    return checkPage(tabId, params)
  }

  if (method === 'click') {
    const point = await resolvePoint(tabId, params)
    await hudAction(tabId, {
      statusText: point.text ? `点击「${point.text}」` : '点击页面元素',
      cursorTag: point.text || point.tag,
      x: point.x,
      y: point.y,
      box: point.rect,
      ripple: true,
    })
    await sleep(120)
    return { tabId, ...(await performClick(tabId, point, params)) }
  }

  if (method === 'type') {
    const text = typeof params.text === 'string' ? params.text : ''
    let hudPoint = null
    if (params.selector || params.ref) {
      const lookup = params.ref
        ? `(window.__dshActionRefs?.get(${JSON.stringify(params.ref)})?.el || window.__dshActionRefs?.get(${JSON.stringify(params.ref)}))`
        : `document.querySelector(${JSON.stringify(params.selector)})`
      const expression = `(() => {
        const el = ${lookup};
        if (!el) return { ok: false, error: 'element not found' };
        el.scrollIntoView({ block: 'center', inline: 'center' });
        el.focus();
        if (${Boolean(params.clear)}) {
          if (typeof el.select === 'function') el.select();
          else if (el.isContentEditable) {
            const range = document.createRange();
            range.selectNodeContents(el);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
          }
        }
        const r = el.getBoundingClientRect();
        return {
          ok: true,
          tag: el.tagName.toLowerCase(),
          text: (el.value || el.innerText || el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 60),
          x: r.left + r.width / 2,
          y: r.top + r.height / 2,
          rect: { left: r.left, top: r.top, width: r.width, height: r.height }
        };
      })()`
      const focus = await evaluate(tabId, expression)
      if (!focus?.ok) {
        throw new Error(params.ref ? `No element matches ref: ${params.ref}` : `No element matches selector: ${params.selector}`)
      }
      hudPoint = focus
    } else if (typeof params.x === 'number' && typeof params.y === 'number') {
      const point = await resolvePoint(tabId, params)
      hudPoint = point
      await hudAction(tabId, {
        statusText: '输入文本',
        cursorTag: text.slice(0, 24),
        x: point.x,
        y: point.y,
        ripple: true,
      })
      await sleep(100)
      await performClick(tabId, point, { button: 'left', clickCount: 1 })
      if (params.clear) {
        await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 4 })
        await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 4 })
      }
    } else if (params.clear) {
      await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 4 })
      await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 4 })
    }
    if (hudPoint && !(typeof params.x === 'number' && typeof params.y === 'number')) {
      await hudAction(tabId, {
        statusText: '输入文本',
        cursorTag: text.slice(0, 24),
        x: hudPoint.x,
        y: hudPoint.y,
        box: hudPoint.rect,
      })
      await sleep(100)
    } else if (!hudPoint) {
      await hudAction(tabId, { statusText: '输入文本', cursorTag: text.slice(0, 24) })
    }
    await cdp(tabId, 'Input.insertText', { text })
    return { tabId, typed: true, length: text.length }
  }

  if (method === 'key') {
    await hudAction(tabId, { statusText: `按键 ${params.key}` })
    const def = keyDefinition(params.key)
    const modifiers = modifierMask(params.modifiers)
    const hasCommandModifier = (modifiers & (1 | 2 | 4)) !== 0
    const down = {
      type: 'keyDown',
      key: def.key,
      code: def.code,
      windowsVirtualKeyCode: def.vk,
      nativeVirtualKeyCode: def.vk,
      modifiers,
    }
    if (def.text !== undefined && !hasCommandModifier) {
      down.text = def.text
      down.unmodifiedText = def.text
    }
    await cdp(tabId, 'Input.dispatchKeyEvent', down)
    await cdp(tabId, 'Input.dispatchKeyEvent', { ...down, type: 'keyUp', text: undefined, unmodifiedText: undefined })
    return { tabId, key: params.key, modifiers: params.modifiers || [] }
  }

  if (method === 'scroll') {
    let x
    let y
    if (typeof params.x === 'number' && typeof params.y === 'number') {
      const point = await resolvePoint(tabId, params)
      x = point.x
      y = point.y
    } else {
      const vp = await getViewport(tabId)
      x = vp.width / 2
      y = vp.height / 2
    }
    const deltaX = Number.isFinite(Number(params.deltaX)) ? Number(params.deltaX) : 0
    const deltaY = Number.isFinite(Number(params.deltaY)) ? Number(params.deltaY) : 0
    await hudAction(tabId, {
      statusText: '滚动页面',
      cursorTag: `scroll ${deltaY}`,
      x,
      y,
    })
    await cdp(tabId, 'Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x,
      y,
      deltaX,
      deltaY,
    })
    return { tabId, x: Math.round(x), y: Math.round(y), deltaX, deltaY }
  }

  if (method === 'snapshot') {
    await hudAction(tabId, { statusText: '读取页面结构' })
    return pageState(tabId, { maxElements: 200, includeHidden: false, includeText: false })
  }

  throw new Error(`Unknown method: ${method}`)
}

chrome.debugger.onEvent.addListener((source, method, params) => {
  if (!stream || source.tabId !== stream.tabId) return
  if (method === 'Page.screencastFrame') {
    onScreencastFrame(source.tabId, params)
  } else if (method === 'Page.javascriptDialogOpening') {
    stream.pendingDialog = {
      type: params.type || 'alert',
      message: params.message || '',
      url: params.url || '',
      defaultPrompt: params.defaultPrompt || '',
      ts: Date.now(),
    }
    sendEvent('dialogOpened', { tabId: source.tabId, dialog: stream.pendingDialog })
  } else if (method === 'Page.javascriptDialogClosed') {
    stream.pendingDialog = null
  }
})

chrome.debugger.onDetach.addListener((source, reason) => {
  attachedTabs.delete(source.tabId)
  if (stream && stream.tabId === source.tabId) {
    hudDestroy(source.tabId).catch(() => {})
    clearStreamState()
    sendEvent('detached', { tabId: source.tabId, reason: reason || 'debugger detached' })
  }
})

chrome.tabs.onRemoved.addListener((tabId) => {
  attachedTabs.delete(tabId)
  if (stream && stream.tabId === tabId) {
    clearStreamState()
    sendEvent('tabClosed', { tabId })
  }
})

chrome.alarms.create('dsh-browser-stream-keepalive', { periodInMinutes: 0.5 })
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== 'dsh-browser-stream-keepalive') return
  if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
    connect()
  } else {
    safeSend(JSON.stringify({ type: 'ping', ts: Date.now() }))
  }
})

chrome.runtime.onInstalled.addListener(() => {
  loadSettings().finally(() => connect())
})
chrome.runtime.onStartup.addListener(() => {
  loadSettings().finally(() => connect())
})

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false
  if (msg.type === 'hud_stop_tab') {
    const tabId = sender?.tab?.id
    if (typeof tabId === 'number' && stream && stream.tabId === tabId) {
      stopStreamInternal(false)
        .then(() => sendEvent('stopped', { tabId, reason: 'user clicked Stop' }))
        .catch(() => {})
    }
    sendResponse({ ok: true })
    return false
  }
  if (msg.type === 'get_status') {
    sendResponse({
      connected: Boolean(ws && ws.readyState === WebSocket.OPEN),
      wsUrl,
      lastError,
      stream: stream ? {
        tabId: stream.tabId,
        url: stream.url,
        title: stream.title,
        seq: stream.seq,
        frameCount: stream.frameCount,
        lastFrameAt: stream.lastFrameAt,
      } : null,
    })
    return false
  }
  if (msg.type === 'save_settings') {
    const next = {}
    if (typeof msg.wsUrl === 'string' && msg.wsUrl.trim()) next.wsUrl = msg.wsUrl.trim()
    if (typeof msg.token === 'string' && msg.token.trim()) next.token = msg.token.trim()
    chrome.storage.local.set(next).then(() => {
      if (next.wsUrl) wsUrl = next.wsUrl
      if (next.token) token = next.token
      try {
        ws?.close()
      } catch {}
      ws = null
      reconnectDelay = 500
      updateBadge()
      connect()
      sendResponse({ ok: true })
    }, (error) => sendResponse({ ok: false, error: error?.message || String(error) }))
    return true
  }
  if (msg.type === 'reconnect') {
    try {
      ws?.close()
    } catch {}
    ws = null
    reconnectDelay = 500
    updateBadge()
    connect()
    sendResponse({ ok: true })
    return false
  }
  return false
})

updateBadge()
restoreStreamSession().finally(() => loadSettings().finally(() => connect()))

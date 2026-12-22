/**
 * DSH Browser Stream host plugin.
 *
 * Runs a loopback HTTP/WebSocket server. A companion Chrome MV3 extension
 * connects to it, owns one dedicated tab through chrome.debugger, streams
 * JPEG frames from Page.startScreencast, and executes CDP actions.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_PORT = 17893
const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url))
const DSH_HOME_DIR = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const PLUGIN_TOKEN_FILE = path.join(PLUGIN_DIR, '.bridge-token')
const DSH_TOKEN_FILE = path.join(DSH_HOME_DIR, 'browser-stream-token')

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const MAX_WS_PAYLOAD = 64 * 1024 * 1024

function resolveToken(rawConfig) {
  if (typeof rawConfig.token === 'string' && rawConfig.token.trim()) return rawConfig.token.trim()
  const explicitFile = typeof rawConfig.tokenFile === 'string' && rawConfig.tokenFile.trim()
    ? rawConfig.tokenFile.trim()
    : null
  const candidates = explicitFile ? [explicitFile] : [PLUGIN_TOKEN_FILE, DSH_TOKEN_FILE]
  for (const file of candidates) {
    try {
      const existing = fs.readFileSync(file, 'utf8').trim()
      if (existing) return existing
    } catch {}
  }
  const generated = crypto.randomBytes(32).toString('hex')
  const tokenFile = explicitFile || DSH_TOKEN_FILE
  try {
    fs.mkdirSync(path.dirname(tokenFile), { recursive: true, mode: 0o700 })
    fs.writeFileSync(tokenFile, `${generated}\n`, { mode: 0o600 })
    try {
      fs.chmodSync(tokenFile, 0o600)
    } catch {}
    console.log(`[dsh-browser-stream] generated local token at ${tokenFile}`)
  } catch (error) {
    console.warn(`[dsh-browser-stream] could not persist token at ${tokenFile}: ${error.message}`)
  }
  return generated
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
      const height = (bytes[i + 3] << 8) | bytes[i + 4]
      const width = (bytes[i + 5] << 8) | bytes[i + 6]
      return { width, height }
    }
    i += len
  }
  return null
}

function encodeWsFrame(opcode, payload) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload)
  const len = data.length
  let header
  if (len < 126) {
    header = Buffer.from([0x80 | opcode, len])
  } else if (len < 65536) {
    header = Buffer.alloc(4)
    header[0] = 0x80 | opcode
    header[1] = 126
    header.writeUInt16BE(len, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = 0x80 | opcode
    header[1] = 127
    header.writeBigUInt64BE(BigInt(len), 2)
  }
  return Buffer.concat([header, data])
}

class WsConnection {
  constructor(socket) {
    this.socket = socket
    this.buffer = Buffer.alloc(0)
    this.fragments = []
    this.fragmentOpcode = 0
    this.closed = false
    this.onText = null
    this.onBinary = null
    this.onClose = null
    socket.on('data', (chunk) => this.#onData(chunk))
    socket.on('close', () => this.#finish())
    socket.on('error', () => this.#finish())
  }

  get open() {
    return !this.closed && !this.socket.destroyed
  }

  get bufferedAmount() {
    return this.socket.writableLength || 0
  }

  #finish() {
    if (this.closed) return
    this.closed = true
    this.onClose?.()
  }

  #onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk])
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0]
      const b1 = this.buffer[1]
      const fin = (b0 & 0x80) !== 0
      const opcode = b0 & 0x0f
      const masked = (b1 & 0x80) !== 0
      let len = b1 & 0x7f
      let offset = 2
      if (len === 126) {
        if (this.buffer.length < 4) return
        len = this.buffer.readUInt16BE(2)
        offset = 4
      } else if (len === 127) {
        if (this.buffer.length < 10) return
        const big = this.buffer.readBigUInt64BE(2)
        if (big > BigInt(MAX_WS_PAYLOAD)) {
          this.close(1009, 'message too large')
          return
        }
        len = Number(big)
        offset = 10
      }
      if (len > MAX_WS_PAYLOAD) {
        this.close(1009, 'message too large')
        return
      }
      let maskKey = null
      if (masked) {
        if (this.buffer.length < offset + 4) return
        maskKey = this.buffer.subarray(offset, offset + 4)
        offset += 4
      }
      if (this.buffer.length < offset + len) return
      const payload = Buffer.from(this.buffer.subarray(offset, offset + len))
      if (masked && maskKey) {
        for (let i = 0; i < payload.length; i += 1) payload[i] ^= maskKey[i % 4]
      }
      this.buffer = this.buffer.subarray(offset + len)

      if (opcode === 0x8) {
        this.close()
        return
      }
      if (opcode === 0x9) {
        this.#write(encodeWsFrame(0xa, payload))
        continue
      }
      if (opcode === 0xa) continue

      if (opcode === 0x0) {
        if (this.fragmentOpcode === 0) continue
        this.fragments.push(payload)
        if (!fin) continue
        const complete = Buffer.concat(this.fragments)
        const originalOpcode = this.fragmentOpcode
        this.fragments = []
        this.fragmentOpcode = 0
        this.#deliver(originalOpcode, complete)
        continue
      }

      if (!fin) {
        this.fragmentOpcode = opcode
        this.fragments = [payload]
        continue
      }
      this.#deliver(opcode, payload)
    }
  }

  #deliver(opcode, payload) {
    if (opcode === 0x1) this.onText?.(payload.toString('utf8'))
    else if (opcode === 0x2) this.onBinary?.(payload)
  }

  #write(frame) {
    if (!this.open) return false
    try {
      this.socket.write(frame)
      return true
    } catch {
      return false
    }
  }

  sendText(text) {
    return this.#write(encodeWsFrame(0x1, Buffer.from(text, 'utf8')))
  }

  sendBinary(data) {
    return this.#write(encodeWsFrame(0x2, data))
  }

  close(code = 1000, reason = '') {
    if (this.closed) return
    this.closed = true
    try {
      const reasonBytes = Buffer.from(reason, 'utf8')
      const payload = Buffer.alloc(2 + reasonBytes.length)
      payload.writeUInt16BE(code, 0)
      reasonBytes.copy(payload, 2)
      this.socket.write(encodeWsFrame(0x8, payload))
    } catch {}
    try {
      this.socket.end()
    } catch {}
    this.onClose?.()
  }
}

function jsonClone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

function objectSchema(properties = {}, required = []) {
  return {
    type: 'object',
    additionalProperties: true,
    properties,
    ...(required.length > 0 ? { required } : {}),
  }
}

const IMAGE_VALUE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    attachmentId: { type: 'string' },
    mediaType: { type: 'string', enum: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] },
    bytes: { type: 'integer' },
    width: { type: 'integer' },
    height: { type: 'integer' },
    name: { type: 'string' },
    originalDimensions: {
      type: 'object',
      additionalProperties: false,
      properties: {
        width: { type: 'integer' },
        height: { type: 'integer' },
      },
      required: ['width', 'height'],
    },
  },
  required: ['attachmentId', 'mediaType', 'bytes', 'width', 'height'],
}

function renderJson(_args, value) {
  return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
}

function renderWithOptionalImage(_args, value) {
  const { image, ...rest } = value || {}
  const blocks = [{ type: 'text', text: JSON.stringify(rest, null, 2) }]
  if (image && typeof image === 'object' && typeof image.attachmentId === 'string') {
    blocks.push({ type: 'image', attachment: image })
  }
  return blocks
}

function makeTool({ name, description, parameters, execute, render = renderJson }) {
  return {
    name,
    description,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: parameters?.properties ?? {},
      ...(parameters?.required?.length ? { required: parameters.required } : {}),
    },
    output: {
      schema: objectSchema(),
      render,
    },
    execute: async (args, exec) => jsonClone(await execute(args ?? {}, exec)),
  }
}

export const name = 'dsh-browser-stream'
export const inject = ['tools']

export function apply(ctx, rawConfig = {}) {
  const config = {
    host: rawConfig.host ?? DEFAULT_HOST,
    port: Number(rawConfig.port ?? DEFAULT_PORT),
    token: resolveToken(rawConfig),
  }

  const state = {
    connection: null,
    client: null,
    connected: false,
    connectingError: null,
    streamActive: false,
    tabId: null,
    groupId: null,
    pending: new Map(),
    frame: null,
    frameTimes: [],
    waiters: new Set(),
    nextRequestId: 1,
    stats: { frames: 0, droppedFrames: 0, bytes: 0 },
    lastError: null,
    trace: [],
    traceSeq: 0,
    lastUrl: null,
    lastTitle: null,
  }

  const log = (...args) => {
    try {
      console.log('[dsh-browser-stream]', ...args)
    } catch {}
  }

  function resetStreamState() {
    state.streamActive = false
    state.tabId = null
    state.groupId = null
  }

  function frameSummary(frame = state.frame) {
    if (!frame) return null
    return {
      seq: frame.seq,
      ts: frame.ts,
      width: frame.width,
      height: frame.height,
      bytes: frame.data.length,
      ageMs: Math.max(0, Date.now() - frame.ts),
    }
  }

  function statsSummary() {
    const now = Date.now()
    state.frameTimes = state.frameTimes.filter((t) => now - t <= 2000)
    const fps = state.frameTimes.length / 2
    return {
      fps: Math.round(fps * 10) / 10,
      frames: state.stats.frames,
      droppedFrames: state.stats.droppedFrames,
      bytes: state.stats.bytes,
    }
  }

  function rejectPending(reason) {
    for (const [id, entry] of state.pending) {
      clearTimeout(entry.timer)
      entry.reject(new Error(reason))
      state.pending.delete(id)
    }
  }

  function settleWaiters(result) {
    for (const waiter of [...state.waiters]) {
      clearTimeout(waiter.timer)
      state.waiters.delete(waiter)
      waiter.resolve(result)
    }
  }

  function requestExtension(method, params = {}, { timeoutMs = 15000, signal } = {}) {
    return new Promise((resolve, reject) => {
      const connection = state.connection
      if (!connection || !connection.open) {
        reject(new Error('Chrome extension is not connected. Load the companion extension from the bundle extension/ folder and make sure the DSH plugin is enabled.'))
        return
      }
      if (signal?.aborted) {
        reject(new Error('Request aborted'))
        return
      }
      const id = String(state.nextRequestId++)
      const timer = setTimeout(() => {
        state.pending.delete(id)
        reject(new Error(`Chrome extension timed out on '${method}' after ${timeoutMs}ms`))
      }, timeoutMs)
      const onAbort = () => {
        clearTimeout(timer)
        state.pending.delete(id)
        reject(new Error('Request aborted'))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      state.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', onAbort)
          resolve(jsonClone(value))
        },
        reject: (error) => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', onAbort)
          reject(error)
        },
        timer,
      })
      const sent = connection.sendText(JSON.stringify({
        type: 'request',
        id,
        method,
        params,
      }))
      if (!sent) {
        clearTimeout(timer)
        state.pending.delete(id)
        reject(new Error('Failed to send request to Chrome extension'))
      }
    })
  }

  function onFrame(meta, data) {
    if (!meta || !data || data.length === 0) return
    const dims = meta.width && meta.height ? { width: meta.width, height: meta.height } : jpegDimensions(data)
    if (!dims) return
    const seq = Number(meta.seq ?? (state.frame?.seq ?? 0) + 1)
    const ts = Number(meta.ts ?? Date.now())
    const frame = {
      tabId: Number(meta.tabId ?? state.tabId ?? 0),
      seq,
      ts,
      width: dims.width,
      height: dims.height,
      data,
      metadata: meta.metadata || {},
    }
    state.frame = frame
    state.frameTimes.push(ts)
    state.stats.frames += 1
    state.stats.bytes += data.length
    if (state.tabId == null && frame.tabId) state.tabId = frame.tabId
    state.streamActive = true

    for (const waiter of [...state.waiters]) {
      if (frame.seq > waiter.afterSeq) {
        clearTimeout(waiter.timer)
        state.waiters.delete(waiter)
        waiter.resolve({
          changed: true,
          timedOut: false,
          frame: frameSummary(frame),
        })
      }
    }
  }

  function handleExtensionMessage(text) {
    let msg
    try {
      msg = JSON.parse(text)
    } catch {
      return
    }
    if (!msg || typeof msg !== 'object') return

    if (msg.type === 'hello') {
      state.client = {
        version: msg.version || '',
        extId: msg.extId || '',
      }
      state.connected = true
      state.connectingError = null
      log('extension connected', state.client)
      return
    }

    if (msg.type === 'ping') {
      state.connection?.sendText(JSON.stringify({ type: 'pong', ts: Date.now() }))
      return
    }

    if (msg.type === 'pong') return

    if (msg.type === 'response') {
      const entry = state.pending.get(String(msg.id))
      if (!entry) return
      state.pending.delete(String(msg.id))
      if (msg.ok) {
        entry.resolve(msg.result)
      } else {
        const error = new Error(msg.error || 'Chrome extension request failed')
        state.lastError = error.message
        entry.reject(error)
      }
      return
    }

    if (msg.type === 'event') {
      if (msg.event === 'stopped' || msg.event === 'tabClosed' || msg.event === 'detached') {
        resetStreamState()
        state.lastError = msg.reason || state.lastError
        settleWaiters({
          changed: false,
          timedOut: false,
          disconnected: true,
          frame: frameSummary(),
        })
      }
      return
    }
  }

  function attachConnection(connection) {
    if (state.connection && state.connection !== connection) {
      try {
        state.connection.close(1000, 'replaced')
      } catch {}
    }
    const previous = state.connection
    state.connection = connection
    state.connected = false
    if (previous) rejectPending('Chrome extension reconnected')

    connection.onText = (text) => handleExtensionMessage(text)
    connection.onBinary = (payload) => {
      try {
        if (payload.length < 4) return
        const metaLen = payload.readUInt32BE(0)
        if (metaLen <= 0 || 4 + metaLen > payload.length) return
        const meta = JSON.parse(payload.subarray(4, 4 + metaLen).toString('utf8'))
        const data = Buffer.from(payload.subarray(4 + metaLen))
        onFrame(meta, data)
      } catch (error) {
        state.lastError = `Bad frame packet: ${error.message}`
      }
    }
    connection.onClose = () => {
      if (state.connection === connection) {
        state.connection = null
        state.connected = false
        state.streamActive = false
        rejectPending('Chrome extension disconnected')
        settleWaiters({
          changed: false,
          timedOut: false,
          disconnected: true,
          frame: frameSummary(),
        })
        log('extension disconnected')
      }
    }
  }

  function handleUpgrade(req, socket) {
    let url
    try {
      url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`)
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n')
      socket.destroy()
      return
    }
    if (url.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n')
      socket.destroy()
      return
    }
    const token = url.searchParams.get('token') || ''
    const expected = Buffer.from(config.token)
    const provided = Buffer.from(token)
    if (expected.length !== provided.length || !crypto.timingSafeEqual(expected, provided)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
      socket.destroy()
      return
    }
    const key = req.headers['sec-websocket-key']
    if (!key) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n')
      socket.destroy()
      return
    }
    const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64')
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n'
      + 'Upgrade: websocket\r\n'
      + 'Connection: Upgrade\r\n'
      + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    )
    socket.setNoDelay?.(true)
    const connection = new WsConnection(socket)
    attachConnection(connection)
    connection.sendText(JSON.stringify({ type: 'welcome', server: 'dsh-browser-stream', ts: Date.now() }))
  }

  async function captureFrameFallback() {
    const shot = await requestExtension('capture', {}, { timeoutMs: 15000 })
    const data = Buffer.from(shot.base64, 'base64')
    const dims = shot.width && shot.height ? { width: shot.width, height: shot.height } : (jpegDimensions(data) || { width: 0, height: 0 })
    const seq = (state.frame?.seq ?? 0) + 1
    const frame = {
      tabId: Number(shot.tabId ?? state.tabId ?? 0),
      seq,
      ts: Date.now(),
      width: dims.width,
      height: dims.height,
      data,
      metadata: { onDemandCapture: true },
    }
    state.frame = frame
    return frame
  }

  async function ensureFrame(timeoutMs = 2500, signal) {
    if (state.streamActive && state.screencastEnabled === false) {
      return captureFrameFallback()
    }
    if (state.frame) return state.frame
    const result = await waitForChange({ afterSeq: 0, timeoutMs, signal })
    if (!state.frame) {
      if (state.streamActive) {
        return captureFrameFallback()
      }
      throw new Error(result?.disconnected
        ? 'Chrome extension disconnected before a frame arrived'
        : 'No browser frame available yet. Call browser_stream_start first and wait for the page to render.')
    }
    return state.frame
  }

  function waitForChange({ afterSeq, timeoutMs = 5000, signal } = {}) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error('Wait aborted'))
        return
      }
      if (!state.connection || !state.connection.open) {
        reject(new Error('Chrome extension is not connected'))
        return
      }
      const currentSeq = state.frame?.seq ?? 0
      const target = typeof afterSeq === 'number' ? afterSeq : currentSeq
      if (state.frame && state.frame.seq > target) {
        resolve({
          changed: true,
          timedOut: false,
          frame: frameSummary(),
        })
        return
      }
      const waiter = { afterSeq: target, resolve, reject, timer: null }
      const onAbort = () => {
        clearTimeout(waiter.timer)
        state.waiters.delete(waiter)
        reject(new Error('Wait aborted'))
      }
      waiter.timer = setTimeout(() => {
        state.waiters.delete(waiter)
        signal?.removeEventListener('abort', onAbort)
        resolve({
          changed: false,
          timedOut: true,
          frame: frameSummary(),
        })
      }, Math.max(1, Math.min(timeoutMs, 60000)))
      signal?.addEventListener('abort', onAbort, { once: true })
      state.waiters.add(waiter)
    })
  }

  async function saveFrameAttachment(frame) {
    const attachments = ctx.get?.('attachments')
    if (!attachments || typeof attachments.saveImage !== 'function') {
      throw new Error('DSH attachments service is unavailable; cannot attach the browser frame image')
    }
    const ref = await attachments.saveImage({
      data: frame.data,
      mediaType: 'image/jpeg',
      name: `browser-frame-${frame.seq}.jpg`,
    })
    return {
      attachmentId: ref.attachmentId,
      mediaType: ref.mediaType,
      bytes: ref.bytes,
      width: ref.width,
      height: ref.height,
      ...(ref.name === undefined ? {} : { name: ref.name }),
      ...(ref.originalDimensions === undefined ? {} : { originalDimensions: ref.originalDimensions }),
    }
  }

  async function observeValue({ includeImage = true, timeoutMs = 2500, signal } = {}) {
    const frame = await ensureFrame(timeoutMs, signal)
    const value = {
      tabId: state.tabId ?? frame.tabId,
      streamActive: state.streamActive,
      frame: frameSummary(frame),
    }
    if (includeImage) {
      value.image = await saveFrameAttachment(frame)
    }
    return value
  }

  function actionRequest(action, raw = {}) {
    const frameWidth = state.frame?.width
    const frameHeight = state.frame?.height
    const pick = (a, b) => (raw[a] !== undefined ? raw[a] : raw[b])
    switch (action) {
      case 'click': {
        const ref = raw.ref
        const selector = raw.selector
        const text = raw.text
        const x = raw.x
        const y = raw.y
        if (!ref && !selector && !text && (typeof x !== 'number' || typeof y !== 'number')) {
          throw new Error('click requires ref, selector, text, or both x and y')
        }
        return {
          method: 'click',
          params: {
            ref,
            selector,
            text,
            x,
            y,
            imageWidth: frameWidth,
            imageHeight: frameHeight,
            button: raw.button || 'left',
            clickCount: pick('click_count', 'clickCount') ?? 1,
          },
        }
      }
      case 'type': {
        if (typeof raw.text !== 'string') throw new Error('type requires text')
        return {
          method: 'type',
          params: {
            text: raw.text,
            ref: raw.ref,
            selector: raw.selector,
            x: raw.x,
            y: raw.y,
            imageWidth: frameWidth,
            imageHeight: frameHeight,
            clear: Boolean(raw.clear),
          },
        }
      }
      case 'key': {
        if (typeof raw.key !== 'string' || raw.key.length === 0) throw new Error('key requires key')
        return {
          method: 'key',
          params: {
            key: raw.key,
            modifiers: Array.isArray(raw.modifiers) ? raw.modifiers : [],
          },
        }
      }
      case 'scroll':
        return {
          method: 'scroll',
          params: {
            deltaX: Number(pick('delta_x', 'deltaX') ?? 0),
            deltaY: Number(pick('delta_y', 'deltaY') ?? 0),
            x: raw.x,
            y: raw.y,
            imageWidth: frameWidth,
            imageHeight: frameHeight,
          },
        }
      case 'navigate': {
        if (typeof raw.url !== 'string' || raw.url.length === 0) throw new Error('navigate requires url')
        return { method: 'navigate', params: { url: raw.url } }
      }
      case 'handle_dialog': {
        return {
          method: 'handle_dialog',
          params: {
            accept: raw.accept !== false,
            ...(typeof raw.prompt_text === 'string'
              ? { promptText: raw.prompt_text }
              : (typeof raw.promptText === 'string' ? { promptText: raw.promptText } : {})),
          },
        }
      }
      default:
        throw new Error(`Unsupported action: ${action}`)
    }
  }

  async function runAction(action, raw = {}) {
    const spec = actionRequest(action, raw)
    const beforeSeq = state.frame?.seq ?? 0
    try {
      const result = await requestExtension(spec.method, spec.params, { timeoutMs: 15000 })
      recordTrace({
        kind: 'action',
        action,
        params: raw,
        result,
        frameBefore: beforeSeq,
        frameAfter: state.frame?.seq ?? null,
      })
      return result
    } catch (error) {
      recordTrace({
        kind: 'action',
        action,
        params: raw,
        error: error?.message || String(error),
        frameBefore: beforeSeq,
        frameAfter: state.frame?.seq ?? null,
      })
      throw error
    }
  }

  function recordTrace(entry) {
    state.traceSeq += 1
    state.trace.push({
      id: state.traceSeq,
      ts: Date.now(),
      tabId: state.tabId,
      url: state.lastUrl,
      title: state.lastTitle,
      frameSeq: state.frame?.seq ?? null,
      ...entry,
    })
    if (state.trace.length > 400) state.trace.splice(0, state.trace.length - 400)
  }

  async function waitForExpectation(expect = {}, timeoutMs = 3000, signal) {
    const deadline = Date.now() + Math.max(1, Math.min(Number(timeoutMs) || 3000, 60000))
    const selector = typeof expect.selector === 'string' && expect.selector ? expect.selector : undefined
    const text = typeof expect.text === 'string' && expect.text ? expect.text : undefined
    const urlContains = typeof expect.url_contains === 'string'
      ? expect.url_contains
      : (typeof expect.urlContains === 'string' ? expect.urlContains : undefined)
    if (!selector && !text && !urlContains) {
      return { ok: true, timedOut: false, check: null }
    }
    let last = null
    while (true) {
      if (signal?.aborted) throw new Error('Expectation wait aborted')
      try {
        last = await requestExtension('check', { selector, text, urlContains }, { timeoutMs: 5000 })
        const ok = (!selector || last.hasSelector) && (!text || last.hasText) && (!urlContains || last.urlMatches)
        if (ok) return { ok: true, timedOut: false, check: last }
      } catch (error) {
        last = { error: error?.message || String(error) }
      }
      if (Date.now() >= deadline) return { ok: false, timedOut: true, check: last }
      await new Promise((resolve) => setTimeout(resolve, 120))
    }
  }

  async function waitAfterAction({ beforeSeq, waitForChangeFlag = true, timeoutMs = 3000, waitMs = 0, signal } = {}) {
    if (waitForChangeFlag) {
      return waitForChange({
        afterSeq: beforeSeq,
        timeoutMs: Math.max(1, Math.min(Number(timeoutMs) || 3000, 60000)),
        signal,
      })
    }
    if (Number(waitMs) > 0) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(Number(waitMs), 30000)))
    }
    return {
      changed: false,
      timedOut: false,
      frame: frameSummary(),
    }
  }

  function toolStatus() {
    return {
      extensionConnected: state.connected,
      client: state.client,
      streamActive: state.streamActive,
      tabId: state.tabId,
      frame: frameSummary(),
      stats: statsSummary(),
      server: { host: config.host, port: config.port },
      lastError: state.lastError,
    }
  }

  const registerTool = (tool) => {
    if (typeof ctx.effect === 'function') ctx.effect(() => ctx.tools.register(tool))
    else ctx.tools.register(tool)
  }

  registerTool(makeTool({
    name: 'browser_stream_status',
    description: 'Check whether the companion Chrome extension is connected, whether a tab is streaming, and the latest frame/FPS stats.',
    parameters: {},
    execute: async () => toolStatus(),
  }))

  registerTool(makeTool({
    name: 'browser_stream_start',
    description: 'Open a dedicated Chrome tab controlled by this plugin, attach the debugger, and optionally start a live JPEG screencast (or use on-demand screenshots with screencast: false).',
    parameters: {
      properties: {
        url: { type: 'string', description: 'URL to open; defaults to about:blank.' },
        group_name: { type: 'string', description: 'Optional tab group title; defaults to DSH Stream.' },
        screencast: { type: 'boolean', description: 'Start continuous JPEG screencast (default true). Set false for background/on-demand screenshot mode.' },
        active: { type: 'boolean', description: 'Focus the new tab (defaults to matching screencast).' },
        hud: { type: 'boolean', description: 'Show on-page HUD overlay (default true). Set false for 100% clean frames.' },
      },
    },
    execute: async (args) => {
      state.frame = null
      state.frameTimes = []
      state.stats = { frames: 0, droppedFrames: 0, bytes: 0 }
      state.lastError = null
      const screencast = args.screencast !== false
      const result = await requestExtension('start', {
        url: args.url || 'about:blank',
        groupName: args.group_name || 'DSH Stream',
        screencast,
        ...(typeof args.active === 'boolean' ? { active: args.active } : {}),
        ...(typeof args.hud === 'boolean' ? { hud: args.hud } : {}),
      }, { timeoutMs: 20000 })
      state.streamActive = true
      state.screencastEnabled = screencast
      state.tabId = result.tabId ?? null
      state.groupId = result.groupId ?? null
      state.trace = []
      state.traceSeq = 0
      state.lastUrl = result.url ?? null
      state.lastTitle = result.title ?? null
      return {
        started: true,
        tabId: result.tabId,
        windowId: result.windowId,
        title: result.title || '',
        url: result.url || args.url || 'about:blank',
        groupId: result.groupId ?? null,
        screencast,
      }
    },
  }))

  registerTool(makeTool({
    name: 'browser_stream_stop',
    description: 'Stop streaming, detach the debugger, and optionally close the dedicated streaming tab.',
    parameters: {
      properties: {
        close_tab: { type: 'boolean', description: 'Also close the dedicated tab. Defaults to false.' },
      },
    },
    execute: async (args) => {
      const result = await requestExtension('stop', { closeTab: Boolean(args.close_tab) })
      resetStreamState()
      state.frame = null
      state.frameTimes = []
      return {
        stopped: true,
        tabId: result?.tabId ?? null,
        closedTab: Boolean(args.close_tab),
      }
    },
  }))

  registerTool(makeTool({
    name: 'browser_observe',
    description: 'Return the latest streamed browser frame as an image plus tab/frame metadata. The image is cached from the live stream, so this call does not wait for a new screenshot.',
    parameters: {},
    render: renderWithOptionalImage,
    execute: async (_args, exec) => observeValue({ includeImage: true, signal: exec?.signal }),
  }))

  registerTool(makeTool({
    name: 'browser_wait_for_change',
    description: 'Wait until the streamed page produces a newer frame (or the timeout elapses). Use this instead of sleep polling before taking an action or observing.',
    parameters: {
      properties: {
        after_seq: { type: 'integer', description: 'Wait for a frame with seq greater than this value. Defaults to the current frame seq.' },
        timeout_ms: { type: 'integer', description: 'Maximum wait in milliseconds, default 5000, max 60000.' },
        include_image: { type: 'boolean', description: 'Include the latest frame image in the result. Defaults to false.' },
      },
    },
    render: renderWithOptionalImage,
    execute: async (args, exec) => {
      const result = await waitForChange({
        afterSeq: typeof args.after_seq === 'number' ? args.after_seq : undefined,
        timeoutMs: typeof args.timeout_ms === 'number' ? args.timeout_ms : 5000,
        signal: exec?.signal,
      })
      const value = {
        changed: result.changed,
        timedOut: result.timedOut,
        disconnected: Boolean(result.disconnected),
        frame: result.frame,
        tabId: state.tabId,
        streamActive: state.streamActive,
      }
      if (args.include_image && state.frame) {
        value.image = await saveFrameAttachment(state.frame)
      }
      return value
    },
  }))

  registerTool(makeTool({
    name: 'browser_act_and_observe',
    description: 'Execute one browser action, wait for the page to produce a newer frame, and return the next frame image in one call. Combines action + wait_for_change + observe.',
    parameters: {
      properties: {
        action: { type: 'string', enum: ['click', 'type', 'key', 'scroll', 'navigate', 'handle_dialog'], description: 'Action to execute.' },
        params: { type: 'object', additionalProperties: true, description: 'Action parameters: selector/text/x/y/button/click_count for click; text/selector/x/y/clear for type; key/modifiers for key; delta_x/delta_y/x/y for scroll; url for navigate.' },
        timeout_ms: { type: 'integer', description: 'Maximum wait for the next frame after the action, default 3000, max 60000.' },
        wait_for_change: { type: 'boolean', description: 'Wait for a newer frame; set false to only execute the action (default true).' },
        wait_ms: { type: 'integer', description: 'Optional fixed delay when wait_for_change is false.' },
        expect: { type: 'object', additionalProperties: true, description: 'Optional DOM/URL expectation to poll after the action instead of waiting only for a frame: { selector?, text?, url_contains? }.' },
        include_image: { type: 'boolean', description: 'Include the next frame image in the result; default true.' },
      },
      required: ['action'],
    },
    render: renderWithOptionalImage,
    execute: async (args, exec) => {
      if (!args.action) throw new Error('browser_act_and_observe requires action')
      const beforeSeq = state.frame?.seq ?? 0
      const actionResult = await runAction(args.action, args.params || {})
      const expect = args.expect && typeof args.expect === 'object' ? args.expect : null
      let waited
      let expectation = null
      if (expect) {
        expectation = await waitForExpectation(expect, args.timeout_ms ?? 3000, exec?.signal)
        if (expectation.check?.url) {
          state.lastUrl = expectation.check.url
          state.lastTitle = expectation.check.title ?? state.lastTitle
        }
        waited = {
          changed: Boolean(expectation.ok),
          timedOut: Boolean(expectation.timedOut),
          frame: frameSummary(),
          check: expectation.check,
        }
      } else {
        waited = await waitAfterAction({
          beforeSeq,
          waitForChangeFlag: args.wait_for_change !== false,
          timeoutMs: args.timeout_ms ?? 3000,
          waitMs: args.wait_ms ?? 0,
          signal: exec?.signal,
        })
      }
      const value = {
        action: args.action,
        actionResult,
        changed: Boolean(waited.changed),
        timedOut: Boolean(waited.timedOut),
        disconnected: Boolean(waited.disconnected),
        ...(expectation ? { expectation: { ok: expectation.ok, timedOut: expectation.timedOut, check: expectation.check } } : {}),
        frame: waited.frame ?? frameSummary(),
        tabId: state.tabId,
        streamActive: state.streamActive,
      }
      recordTrace({
        kind: 'act_and_observe',
        action: args.action,
        changed: value.changed,
        timedOut: value.timedOut,
        expectation: value.expectation ?? null,
      })
      if (args.include_image !== false && state.frame) {
        value.image = await saveFrameAttachment(state.frame)
      }
      return value
    },
  }))

  registerTool(makeTool({
    name: 'browser_run_actions',
    description: 'Execute a sequence of browser actions locally without a model round trip between steps. Each step can wait for a newer frame before the next action; the result records every step and optional final frame image.',
    parameters: {
      properties: {
        actions: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: true,
            properties: {
              action: { type: 'string', enum: ['click', 'type', 'key', 'scroll', 'navigate', 'handle_dialog'] },
              params: { type: 'object', additionalProperties: true },
              wait_for_change: { type: 'boolean', description: 'Wait for a new frame after this step; default true.' },
              timeout_ms: { type: 'integer', description: 'Per-step wait timeout; defaults to default_timeout_ms.' },
              wait_ms: { type: 'integer', description: 'Optional fixed delay when wait_for_change is false.' },
              expect: { type: 'object', additionalProperties: true, description: 'Optional DOM/URL expectation polled after this step: { selector?, text?, url_contains? }.' },
            },
          },
          description: 'Ordered action steps. Each item contains action + params and optional wait settings.',
        },
        stop_on_error: { type: 'boolean', description: 'Stop at the first failed step; default true.' },
        default_timeout_ms: { type: 'integer', description: 'Default per-step frame-wait timeout, default 3000.' },
        include_image: { type: 'boolean', description: 'Include the final frame image in the result; default false.' },
      },
      required: ['actions'],
    },
    render: renderWithOptionalImage,
    execute: async (args, exec) => {
      if (!Array.isArray(args.actions) || args.actions.length === 0) {
        throw new Error('browser_run_actions requires a non-empty actions array')
      }
      const stopOnError = args.stop_on_error !== false
      const defaultTimeout = Number(args.default_timeout_ms) || 3000
      const steps = []
      let failedIndex = null
      for (let i = 0; i < args.actions.length; i += 1) {
        const step = args.actions[i] || {}
        const action = typeof step.action === 'string' ? step.action : ''
        const params = step.params && typeof step.params === 'object' ? step.params : {}
        const beforeSeq = state.frame?.seq ?? 0
        try {
          const result = await runAction(action, params)
          const stepExpect = step.expect && typeof step.expect === 'object' ? step.expect : null
          let waited
          let expectation = null
          if (stepExpect) {
            expectation = await waitForExpectation(stepExpect, step.timeout_ms ?? defaultTimeout, exec?.signal)
            if (expectation.check?.url) {
              state.lastUrl = expectation.check.url
              state.lastTitle = expectation.check.title ?? state.lastTitle
            }
            waited = {
              changed: Boolean(expectation.ok),
              timedOut: Boolean(expectation.timedOut),
              frame: frameSummary(),
              check: expectation.check,
            }
          } else {
            waited = await waitAfterAction({
              beforeSeq,
              waitForChangeFlag: step.wait_for_change !== false,
              timeoutMs: step.timeout_ms ?? defaultTimeout,
              waitMs: step.wait_ms ?? 0,
              signal: exec?.signal,
            })
          }
          if (!expectation?.ok && expectation) {
            throw new Error(`Step ${i} expectation failed: ${JSON.stringify(expectation.check)}`)
          }
          steps.push({
            index: i,
            action,
            ok: true,
            result,
            changed: Boolean(waited.changed),
            timedOut: Boolean(waited.timedOut),
            ...(expectation ? { expectation: { ok: expectation.ok, timedOut: expectation.timedOut, check: expectation.check } } : {}),
            frame: waited.frame ?? frameSummary(),
          })
        } catch (error) {
          steps.push({
            index: i,
            action,
            ok: false,
            error: error?.message || String(error),
            frame: frameSummary(),
          })
          failedIndex = i
          if (stopOnError) break
        }
      }
      const value = {
        completed: failedIndex === null,
        executed: steps.length,
        failedIndex,
        steps,
        tabId: state.tabId,
        streamActive: state.streamActive,
        finalFrame: frameSummary(),
      }
      recordTrace({
        kind: 'run_actions',
        completed: value.completed,
        executed: value.executed,
        failedIndex: value.failedIndex,
        steps: steps.map((s) => ({ index: s.index, action: s.action, ok: s.ok, error: s.error })).slice(0, 100),
      })
      if (args.include_image && state.frame) {
        value.image = await saveFrameAttachment(state.frame)
      }
      return value
    },
  }))

  registerTool(makeTool({
    name: 'browser_click',
    description: 'Click in the streamed tab using a state ref, CSS selector, visible text, or x/y coordinates measured in the latest frame image.',
    parameters: {
      properties: {
        ref: { type: 'string', description: 'Element ref from browser_state, e.g. e12. Preferred for shadow DOM/custom elements.' },
        selector: { type: 'string', description: 'CSS selector of the element to click.' },
        text: { type: 'string', description: 'Visible text of a button/link/clickable element to click.' },
        x: { type: 'number', description: 'X coordinate in the latest frame image pixels.' },
        y: { type: 'number', description: 'Y coordinate in the latest frame image pixels.' },
        button: { type: 'string', enum: ['left', 'right', 'middle'], description: 'Mouse button, default left.' },
        click_count: { type: 'integer', description: 'Click count, default 1 (2 for double click).' },
      },
    },
    execute: async (args) => runAction('click', args),
  }))

  registerTool(makeTool({
    name: 'browser_type',
    description: 'Insert text into the focused element, or focus a state ref / CSS selector / x-y point first and then insert text.',
    parameters: {
      properties: {
        text: { type: 'string', description: 'Text to insert.' },
        ref: { type: 'string', description: 'Element ref from browser_state to focus before typing.' },
        selector: { type: 'string', description: 'CSS selector to focus before typing.' },
        x: { type: 'number', description: 'X coordinate in the latest frame image pixels to click first.' },
        y: { type: 'number', description: 'Y coordinate in the latest frame image pixels to click first.' },
        clear: { type: 'boolean', description: 'Select existing content before inserting, replacing it.' },
      },
      required: ['text'],
    },
    execute: async (args) => runAction('type', args),
  }))

  registerTool(makeTool({
    name: 'browser_key',
    description: 'Send a keyboard key to the streamed tab, with optional modifiers. Supports Enter, Escape, Tab, Backspace, Delete, arrows, PageUp/PageDown, Home, End, and Space.',
    parameters: {
      properties: {
        key: { type: 'string', description: 'Key name such as Enter, Escape, Tab, ArrowDown, or a single character.' },
        modifiers: {
          type: 'array',
          items: { type: 'string', enum: ['Alt', 'Control', 'Meta', 'Shift'] },
          description: 'Modifier keys held during the key press.',
        },
      },
      required: ['key'],
    },
    execute: async (args) => runAction('key', args),
  }))

  registerTool(makeTool({
    name: 'browser_scroll',
    description: 'Scroll the streamed tab at the viewport center, or at x/y frame coordinates.',
    parameters: {
      properties: {
        delta_x: { type: 'number', description: 'Horizontal scroll delta in CSS pixels.' },
        delta_y: { type: 'number', description: 'Vertical scroll delta in CSS pixels; positive scrolls down.' },
        x: { type: 'number', description: 'Optional X coordinate in latest frame image pixels.' },
        y: { type: 'number', description: 'Optional Y coordinate in latest frame image pixels.' },
      },
    },
    execute: async (args) => runAction('scroll', args),
  }))

  registerTool(makeTool({
    name: 'browser_handle_dialog',
    description: 'Accept or dismiss a blocking native JavaScript dialog (alert / confirm / prompt / beforeunload) on the active tab.',
    parameters: {
      properties: {
        accept: { type: 'boolean', description: 'True to accept/OK, false to cancel/dismiss (default true).' },
        prompt_text: { type: 'string', description: 'Optional text to enter when accepting a prompt() dialog.' },
      },
    },
    execute: async (args) => runAction('handle_dialog', args),
  }))

  registerTool(makeTool({
    name: 'browser_state',
    description: 'Return a richer DOM state for the streamed tab: interactive elements with refs, select options, disabled/visible flags, shadow DOM, and optionally hidden elements and page text. Use refs with browser_click/browser_type.',
    parameters: {
      properties: {
        max_elements: { type: 'integer', description: 'Maximum elements to return, default 250, max 500.' },
        include_hidden: { type: 'boolean', description: 'Include elements hidden by CSS/layout. Default false.' },
        include_text: { type: 'boolean', description: 'Include a bounded body text excerpt. Default false.' },
        max_text: { type: 'integer', description: 'Maximum body text characters when include_text is true, default 2000, max 8000.' },
        include_image: { type: 'boolean', description: 'Include the latest frame image as well. Default false.' },
      },
    },
    render: renderWithOptionalImage,
    execute: async (args) => {
      const result = await requestExtension('state', {
        maxElements: args.max_elements ?? 250,
        includeHidden: Boolean(args.include_hidden),
        includeText: Boolean(args.include_text),
        maxText: args.max_text ?? 2000,
      }, { timeoutMs: 15000 })
      state.lastUrl = result.url ?? state.lastUrl
      state.lastTitle = result.title ?? state.lastTitle
      recordTrace({
        kind: 'state',
        elementCount: Array.isArray(result.elements) ? result.elements.length : 0,
        truncated: Boolean(result.truncated),
      })
      const value = {
        ...result,
        tabId: state.tabId,
        streamActive: state.streamActive,
        frame: frameSummary(),
      }
      if (args.include_image && state.frame) {
        value.image = await saveFrameAttachment(state.frame)
      }
      return value
    },
  }))

  registerTool(makeTool({
    name: 'browser_trace',
    description: 'Return recent browser action/state trace entries: actions taken, parameters, results, errors, frame sequence, URL and title. Useful for replay, auditing and planning.',
    parameters: {
      properties: {
        limit: { type: 'integer', description: 'Maximum recent entries to return, default 30, max 200.' },
        clear: { type: 'boolean', description: 'Clear the in-memory trace after returning nothing. Default false.' },
      },
    },
    execute: async (args) => {
      if (args.clear) {
        const count = state.trace.length
        state.trace = []
        return { cleared: true, previousCount: count, entries: [] }
      }
      const limit = Math.max(1, Math.min(Number(args.limit) || 30, 200))
      return {
        total: state.trace.length,
        entries: state.trace.slice(-limit),
      }
    },
  }))

  registerTool(makeTool({
    name: 'browser_navigate',
    description: 'Navigate the streamed tab to a URL. The live stream continues on the same tab.',
    parameters: {
      properties: {
        url: { type: 'string', description: 'Destination URL.' },
      },
      required: ['url'],
    },
    execute: async (args) => runAction('navigate', args),
  }))

  const startServer = () => {
    const server = http.createServer((req, res) => {
      if (req.url === '/health') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          ok: true,
          extensionConnected: state.connected,
          streamActive: state.streamActive,
        }))
        return
      }
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('Not found')
    })
    server.on('upgrade', (req, socket) => handleUpgrade(req, socket))
    server.on('error', (error) => {
      state.connectingError = error.message
      log('server error:', error.message)
    })
    server.listen(config.port, config.host, () => {
      log(`listening on ws://${config.host}:${config.port}/ws`)
    })
    return () => {
      for (const [, entry] of state.pending) clearTimeout(entry.timer)
      state.pending.clear()
      for (const waiter of state.waiters) clearTimeout(waiter.timer)
      state.waiters.clear()
      try {
        state.connection?.close(1001, 'plugin unloading')
      } catch {}
      state.connection = null
      state.connected = false
      try {
        server.close()
      } catch {}
      try {
        server.closeAllConnections?.()
      } catch {}
    }
  }

  if (typeof ctx.effect === 'function') {
    ctx.effect(startServer)
  } else {
    const dispose = startServer()
    ctx.on?.('dispose', dispose)
  }
}

import assert from 'node:assert/strict'
import { apply } from '../index.js'

const PORT = 17899
const TOKEN = 'test-token'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const tools = new Map()
const disposers = []

const mockCtx = {
  tools: {
    register(tool) {
      tools.set(tool.name, tool)
      return () => tools.delete(tool.name)
    },
  },
  effect(fn) {
    const disposer = fn()
    if (typeof disposer === 'function') disposers.push(disposer)
    return disposer
  },
  get(service) {
    if (service !== 'attachments') return undefined
    return {
      async saveImage({ data, mediaType, name }) {
        return {
          attachmentId: 'attachment-1',
          mediaType,
          bytes: data.length,
          width: 100,
          height: 50,
          name,
        }
      },
    }
  },
  on() {},
}

apply(mockCtx, { host: '127.0.0.1', port: PORT, token: TOKEN })
await sleep(250)

const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?token=${TOKEN}`)
ws.binaryType = 'arraybuffer'
const requests = []
let wsOpen = false
ws.onopen = () => {
  wsOpen = true
  ws.send(JSON.stringify({ type: 'hello', version: '0.1.0', extId: 'test-ext' }))
}
ws.onmessage = (event) => {
  if (typeof event.data !== 'string') return
  const msg = JSON.parse(event.data)
  if (msg.type !== 'request') return
  requests.push(msg)
  if (msg.method === 'start') {
    ws.send(JSON.stringify({
      type: 'response',
      id: msg.id,
      ok: true,
      result: { tabId: 42, windowId: 7, title: 'Test page', url: msg.params.url, groupId: 9, stream: true },
    }))
  } else if (msg.method === 'stop') {
    ws.send(JSON.stringify({
      type: 'response',
      id: msg.id,
      ok: true,
      result: { stopped: true, tabId: 42, closedTab: Boolean(msg.params.closeTab) },
    }))
  } else if (msg.method === 'state') {
    ws.send(JSON.stringify({
      type: 'response',
      id: msg.id,
      ok: true,
      result: {
        tabId: 42,
        url: 'https://example.test',
        title: 'Test page',
        elements: [{ ref: 'e0', tag: 'button', text: 'Go', selector: '#go', visible: true, rect: { x: 0, y: 0, width: 10, height: 10 }, center: { x: 5, y: 5 } }],
        total: 1,
        truncated: false,
      },
    }))
  } else if (msg.method === 'check') {
    ws.send(JSON.stringify({
      type: 'response',
      id: msg.id,
      ok: true,
      result: { tabId: 42, url: 'https://example.test', title: 'Test page', hasSelector: true, hasText: true, urlMatches: true },
    }))
  } else if (msg.method === 'capture') {
    ws.send(JSON.stringify({
      type: 'response',
      id: msg.id,
      ok: true,
      result: { tabId: 42, base64: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64'), mimeType: 'image/jpeg', width: 100, height: 50 },
    }))
  } else {
    ws.send(JSON.stringify({
      type: 'response',
      id: msg.id,
      ok: true,
      result: { ok: true, method: msg.method, params: msg.params },
    }))
  }
}

for (let i = 0; i < 50 && !wsOpen; i += 1) await sleep(50)
assert.equal(wsOpen, true, 'WebSocket should connect')
await sleep(100)

const status = await tools.get('browser_stream_status').execute({}, {})
assert.equal(status.extensionConnected, true)
assert.equal(status.streamActive, false)

const started = await tools.get('browser_stream_start').execute({ url: 'https://example.test' }, {})
assert.equal(started.started, true)
assert.equal(started.tabId, 42)

const jpegLike = Buffer.from([0xff, 0xd8, 0xff, 0xd9])
const meta = {
  type: 'frame',
  tabId: 42,
  seq: 1,
  ts: Date.now(),
  width: 100,
  height: 50,
  metadata: { pageScaleFactor: 1 },
}
const metaBytes = Buffer.from(JSON.stringify(meta), 'utf8')
const packet = Buffer.alloc(4 + metaBytes.length + jpegLike.length)
packet.writeUInt32BE(metaBytes.length, 0)
metaBytes.copy(packet, 4)
jpegLike.copy(packet, 4 + metaBytes.length)
ws.send(packet)
await sleep(100)

const waited = await tools.get('browser_wait_for_change').execute({ after_seq: 0, timeout_ms: 1000 }, {})
assert.equal(waited.changed, true)
assert.equal(waited.frame.seq, 1)

const observed = await tools.get('browser_observe').execute({}, {})
assert.equal(observed.image.attachmentId, 'attachment-1')
assert.equal(observed.frame.width, 100)
const blocks = tools.get('browser_observe').output.render({}, observed)
assert.equal(blocks[0].type, 'text')
assert.equal(blocks[1].type, 'image')
assert.equal(blocks[1].attachment.attachmentId, 'attachment-1')

const clicked = await tools.get('browser_click').execute({ x: 10, y: 20 }, {})
assert.equal(clicked.method, 'click')
assert.equal(clicked.params.imageWidth, 100)
assert.equal(clicked.params.imageHeight, 50)

await tools.get('browser_type').execute({ text: 'hello', selector: '#q' }, {})
await tools.get('browser_key').execute({ key: 'Enter' }, {})
await tools.get('browser_scroll').execute({ delta_y: 300 }, {})
assert.equal(tools.has('browser_snapshot'), false, 'Redundant browser_snapshot should be removed in favor of browser_state')
const dialogRes = await tools.get('browser_handle_dialog').execute({ accept: true, prompt_text: 'ok' }, {})
assert.equal(dialogRes.method, 'handle_dialog')
assert.equal(dialogRes.params.accept, true)
assert.equal(dialogRes.params.promptText, 'ok')
await tools.get('browser_navigate').execute({ url: 'https://example.test/next' }, {})

const actObserved = await tools.get('browser_act_and_observe').execute({
  action: 'click',
  params: { selector: '#go' },
  timeout_ms: 150,
  include_image: true,
}, {})
assert.equal(actObserved.actionResult.method, 'click')
assert.equal(actObserved.timedOut, true)
assert.equal(actObserved.image.attachmentId, 'attachment-1')

const batch = await tools.get('browser_run_actions').execute({
  actions: [
    { action: 'key', params: { key: 'Enter' }, wait_for_change: false },
    { action: 'scroll', params: { delta_y: 120 }, wait_for_change: false, wait_ms: 1 },
  ],
}, {})
assert.equal(batch.completed, true)
assert.equal(batch.steps.length, 2)
assert.ok(batch.steps.every((step) => step.ok))

const state = await tools.get('browser_state').execute({ include_text: false }, {})
assert.equal(state.elements.length, 1)
assert.equal(state.elements[0].ref, 'e0')

const expected = await tools.get('browser_run_actions').execute({
  actions: [
    { action: 'click', params: { ref: 'e0' }, expect: { selector: '#ok' } },
  ],
}, {})
assert.equal(expected.completed, true)
assert.equal(expected.steps[0].expectation.ok, true)

const trace = await tools.get('browser_trace').execute({ limit: 20 }, {})
assert.ok(trace.total > 0)

const stopped = await tools.get('browser_stream_stop').execute({ close_tab: true }, {})
assert.equal(stopped.stopped, true)
assert.equal(stopped.closedTab, true)

// Verify on-demand mode (screencast: false) falls back to capture on browser_observe
const onDemand = await tools.get('browser_stream_start').execute({ url: 'https://example.test', screencast: false, hud: false }, {})
assert.equal(onDemand.started, true)
assert.equal(onDemand.screencast, false)
const onDemandObserved = await tools.get('browser_observe').execute({}, {})
assert.equal(onDemandObserved.image.attachmentId, 'attachment-1')
await tools.get('browser_stream_stop').execute({ close_tab: true }, {})

assert.ok(requests.some((r) => r.method === 'click'))
assert.ok(requests.some((r) => r.method === 'navigate'))
assert.ok(requests.some((r) => r.method === 'capture'))
assert.ok(requests.some((r) => r.method === 'handle_dialog'))

ws.close()
await sleep(100)
for (const dispose of disposers.reverse()) {
  try {
    await dispose()
  } catch {}
}
console.log('smoke test passed:', [...tools.keys()].join(', '))

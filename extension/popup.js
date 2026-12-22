/* global chrome */

const statusEl = document.getElementById('status')
const wsUrlEl = document.getElementById('wsUrl')
const tokenEl = document.getElementById('token')

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]))
}

async function refresh() {
  const stored = await chrome.storage.local.get(['wsUrl', 'token'])
  if (stored.wsUrl) wsUrlEl.value = stored.wsUrl
  else wsUrlEl.placeholder = 'ws://127.0.0.1:17893/ws'
  if (stored.token) tokenEl.value = stored.token
  else tokenEl.placeholder = 'token from ~/.dsh/browser-stream-token'

  chrome.runtime.sendMessage({ type: 'get_status' }, (status) => {
    if (chrome.runtime.lastError || !status) {
      statusEl.innerHTML = '<span class="err">Background worker unavailable</span>'
      return
    }
    const lines = []
    lines.push(status.connected
      ? '<span class="ok">Connected to DSH plugin</span>'
      : '<span class="err">Disconnected from DSH plugin</span>')
    if (status.stream) {
      lines.push(`Streaming tab ${status.stream.tabId}: ${escapeHtml(status.stream.title || status.stream.url || '')}`)
      lines.push(`Frames: ${status.stream.frameCount} · seq ${status.stream.seq}`)
    } else {
      lines.push('No active stream. Start one from a DSH session with browser_stream_start.')
    }
    if (status.lastError) lines.push(`<span class="err">${escapeHtml(status.lastError)}</span>`)
    statusEl.innerHTML = lines.join('\n')
  })
}

document.getElementById('save').addEventListener('click', () => {
  chrome.runtime.sendMessage({
    type: 'save_settings',
    wsUrl: wsUrlEl.value,
    token: tokenEl.value,
  }, () => {
    setTimeout(refresh, 300)
  })
})

document.getElementById('reconnect').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'reconnect' }, () => {
    setTimeout(refresh, 300)
  })
})

refresh()

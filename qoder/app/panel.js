'use strict'
// Git Save Point 面板页。消息边界：只接受父容器消息；写操作全部经服务端安全闸门，
// 回档/强制存档在页内二次确认。所有渲染走 textContent，仓库数据不拼 HTML。
const $ = sel => document.querySelector(sel)
const statusEl = $('#app-status')
const pending = new Map()
const listeners = []
let sequence = 0
let ready = false
let closed = false
let busy = false
let hasRepo = false
let cwd = null
let snapshot = null
let recoveries = []
let latestAgent = null
let logCommits = null
let view = { kind: 'tab', tab: 'changes' }
let diffPath = null
let diffMode = 'worktree'
let recId = null
let context = {}

const send = message => window.parent.postMessage({ jsonrpc: '2.0', ...message }, '*')
const on = (node, event, fn) => { node.addEventListener(event, fn); listeners.push([node, event, fn]) }

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'class') node.className = value
    else if (key === 'text') node.textContent = value
    else if (value === true) node.setAttribute(key, '')
    else if (value !== false && value != null) node.setAttribute(key, value)
  }
  for (const child of children) if (child != null) node.append(child)
  return node
}

function controls() {
  const off = closed || !ready || busy
  $('#save').disabled = off || !hasRepo
  $('#checkpoint').disabled = off || !hasRepo
  $('#refresh').disabled = off
  $('#init').disabled = off
  $('#rec-restore').disabled = off
}

function report(text, error = false) {
  statusEl.textContent = text
  statusEl.dataset.error = String(error)
}

function banner(text, kind = 'error') {
  const node = $('#banner')
  node.textContent = text
  node.dataset.kind = kind
  node.hidden = false
}
const hideBanner = () => { $('#banner').hidden = true }

function request(method, params) {
  if (closed || pending.size >= 8) return Promise.reject(new Error('面板暂不可用，请重新打开。'))
  const id = `gsp-${++sequence}`
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error('请求超时，结果未确认。请刷新后再继续。'))
    }, 35000)
    pending.set(id, { resolve, reject, timer })
    try { send({ id, method, params }) }
    catch { clearTimeout(timer); pending.delete(id); reject(new Error('无法连接宿主，请重新打开面板。')) }
  })
}

async function call(name, args) {
  const result = await request('tools/call', { name, arguments: { ...args, ...(cwd ? { cwd } : {}) } })
  if (result && result.structuredContent) return result.structuredContent
  return { ok: false, plain: '宿主没有返回结构化结果，请刷新。' }
}

async function guard(fn) {
  if (busy || closed || !ready) return
  busy = true
  controls()
  try { await fn() }
  catch (error) { if (!closed) { banner(error.message); report(error.message, true) } }
  finally { busy = false; controls() }
}

function relTime(value) {
  const ts = typeof value === 'number' ? value : Date.parse(value)
  if (!Number.isFinite(ts)) return ''
  const diff = Date.now() - ts
  if (diff < 60000) return '刚刚'
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`
  if (diff < 7 * 86400000) return `${Math.floor(diff / 86400000)} 天前`
  const d = new Date(ts)
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

const STATE_LABEL = { modified: '修改', added: '新增', deleted: '删除', renamed: '重命名', untracked: '未跟踪', conflict: '冲突', changed: '改动', ignored: '忽略' }
const SOURCE_LABEL = { agent: 'AI', auto: '自动', manual: '手动' }

function pathNode(path) {
  const cut = String(path).lastIndexOf('/')
  if (cut < 0) return h('span', { class: 'path', text: path })
  return h('span', { class: 'path' }, h('span', { class: 'dir', text: path.slice(0, cut + 1) }), path.slice(cut + 1))
}

function numsNode(stat) {
  if (!stat) return h('span', { class: 'nums' })
  if (stat.binary) return h('span', { class: 'nums', text: 'bin' })
  return h('span', { class: 'nums' }, h('span', { class: 'a', text: `+${stat.adds || 0}` }), ' ', h('span', { class: 'd', text: `−${stat.dels || 0}` }))
}

function showView() {
  const sections = { loading: '#view-loading', init: '#view-init', changes: '#view-changes', recoveries: '#view-recoveries', log: '#view-log', diff: '#view-diff', recovery: '#view-recovery' }
  const active = view.kind === 'tab' ? view.tab : view.kind
  for (const [name, sel] of Object.entries(sections)) $(sel).hidden = name !== active
  $('#tabs').hidden = view.kind !== 'tab' || !hasRepo
  for (const tab of document.querySelectorAll('.tab')) tab.classList.toggle('active', tab.dataset.tab === view.tab)
}

function renderChanges() {
  const summary = snapshot.summary || {}
  const chips = $('#summary-chips')
  chips.replaceChildren(
    h('span', { class: 'chip' }, '文件 ', h('strong', { text: String(summary.files || 0) })),
    h('span', { class: 'chip' }, '暂存 ', h('strong', { text: String(summary.staged || 0) })),
    h('span', { class: 'chip' }, '未跟踪 ', h('strong', { text: String(summary.untracked || 0) })),
    h('span', { class: summary.conflicts ? 'chip alert' : 'chip' }, '冲突 ', h('strong', { text: String(summary.conflicts || 0) })),
  )
  const list = $('#file-list')
  const entries = (snapshot.entries || []).filter(e => e && !e.ignored && e.state !== 'clean')
  if (!entries.length) { list.replaceChildren(h('div', { class: 'empty', text: '工作区干净，没有待存档的改动。' })); return }
  const byPath = (snapshot.stats && snapshot.stats.byPath) || {}
  list.replaceChildren(...entries.map(entry => {
    if (entry.dir) return h('div', { class: 'row muted' }, pathNode(entry.path), h('span', { class: 'badge', text: '目录' }))
    const row = h('button', { class: 'row', type: 'button' },
      pathNode(entry.path),
      h('span', { class: `badge ${entry.state}`, text: STATE_LABEL[entry.state] || entry.state }),
      numsNode(byPath[entry.path]))
    row.addEventListener('click', () => { if (!busy) void guard(() => openDiff(entry.path)) })
    return row
  }))
}

function renderRecoveries() {
  const agentBanner = $('#agent-banner')
  if (latestAgent) {
    const btn = h('button', { type: 'button', text: '退回这里' })
    btn.addEventListener('click', () => { if (!busy) void guard(() => startRestore(latestAgent.id)) })
    agentBanner.replaceChildren(
      h('span', { class: 'grow' }, h('strong', { text: 'AI 改码前保护点' }), h('span', { class: 'muted', text: ` · ${relTime(latestAgent.createdAt)}` })),
      btn)
    agentBanner.hidden = false
  } else { agentBanner.hidden = true; agentBanner.replaceChildren() }
  const list = $('#recovery-list')
  const sorted = [...recoveries].sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
  if (!sorted.length) { list.replaceChildren(h('div', { class: 'empty', text: '还没有恢复点。点「保护点」手动创建；AI 改码前也会自动创建。' })); return }
  list.replaceChildren(...sorted.map(rec => {
    const row = h('button', { class: 'row', type: 'button' },
      h('span', { class: 'path', text: rec.label || '未命名保护点' }),
      h('span', { class: `badge ${rec.source}`, text: SOURCE_LABEL[rec.source] || rec.source }),
      h('span', { class: 'time', text: relTime(rec.createdAt) }),
      h('span', { class: 'rid', text: String(rec.id).slice(0, 10) }))
    row.addEventListener('click', () => { if (!busy) void guard(() => openRecovery(rec.id)) })
    return row
  }))
}

function renderLog() {
  const list = $('#log-list')
  if (logCommits === null) { list.replaceChildren(h('div', { class: 'empty', text: '正在读取存档记录…' })); return }
  if (!logCommits.length) { list.replaceChildren(h('div', { class: 'empty', text: '还没有存档记录。点「存档」把当前进度记下来。' })); return }
  list.replaceChildren(...logCommits.map(commit => h('div', { class: 'row' },
    h('span', { class: 'rid', text: commit.short || String(commit.hash).slice(0, 7) }),
    h('span', { class: 'path', text: commit.subject || '（无说明）' }),
    numsNode(commit),
    h('span', { class: 'time', text: relTime(commit.date) }))))
}

function renderDiff(diff) {
  $('#diff-path').textContent = diffPath
  for (const btn of document.querySelectorAll('#diff-mode button')) btn.classList.toggle('active', btn.dataset.mode === diffMode)
  const body = $('#diff-body')
  if (!diff || diff.error) { body.replaceChildren(h('div', { class: 'empty', text: (diff && diff.plain) || '无法读取这个文件的改动。' })); return }
  if (diff.binary) { body.replaceChildren(h('div', { class: 'empty', text: '二进制文件，无法显示差异。' })); return }
  if (diff.empty || !diff.text) { body.replaceChildren(h('div', { class: 'empty', text: '这个文件没有改动。' })); return }
  const lines = String(diff.text).split('\n')
  const capped = lines.slice(0, 4000)
  const pre = h('pre', {})
  for (const line of capped) {
    let cls = 'diff-line'
    if (diff.mode !== 'new') {
      if (line.startsWith('+')) cls += ' add'
      else if (line.startsWith('-')) cls += ' del'
      else if (line.startsWith('@@')) cls += ' hunk'
      else if (line.startsWith('diff ') || line.startsWith('index ')) cls += ' meta'
    }
    pre.append(h('span', { class: cls, text: line || ' ' }))
  }
  if (lines.length > capped.length) pre.append(h('span', { class: 'diff-line meta', text: `…（已截断，共 ${lines.length} 行）` }))
  body.replaceChildren(pre)
}

function renderRecovery(detail) {
  $('#rec-title').textContent = detail.label || detail.id || recId
  const sum = detail.summary || {}
  $('#rec-meta').textContent = `${SOURCE_LABEL[detail.source] || detail.source} · ${relTime(detail.createdAt)} · ${sum.files || 0} 个文件 +${sum.adds || 0} −${sum.dels || 0}`
  const files = $('#rec-files')
  if (!(detail.files || []).length) { files.replaceChildren(h('div', { class: 'empty', text: '这个恢复点没有文件差异。' })); return }
  files.replaceChildren(...detail.files.map(file => h('div', { class: 'row' },
    pathNode(file.path),
    h('span', { class: `badge ${file.state}`, text: STATE_LABEL[file.state] || file.state }),
    numsNode(file))))
}

function render() {
  if (!snapshot) { showView(); return }
  hasRepo = true
  const root = snapshot.root || cwd || ''
  $('#repo-line').textContent = root
  $('#repo-line').title = root
  $('#repo-meta').hidden = false
  $('#branch-badge').textContent = snapshot.branch || (snapshot.detached ? '游离 HEAD' : '—')
  $('#head-subject').textContent = snapshot.head ? snapshot.head.subject : (snapshot.emptyRepo ? '还没有存档' : '')
  const ab = snapshot.aheadBehind
  $('#ahead-behind').textContent = ab ? `↑${ab.ahead || 0} ↓${ab.behind || 0}` : ''
  if (view.kind === 'tab') {
    if (view.tab === 'changes') renderChanges()
    else if (view.tab === 'recoveries') renderRecoveries()
    else renderLog()
  }
  showView()
  controls()
}

function showInit() {
  hasRepo = false
  snapshot = null
  view = { kind: 'init' }
  $('#repo-meta').hidden = true
  $('#repo-line').textContent = cwd || '当前目录'
  hideBanner()
  showView()
  controls()
  report('当前目录不是 Git 仓库。')
}

function fail(r) {
  const text = (r && (r.plain || r.reason)) || '操作失败，请刷新重试。'
  banner(text)
  report(text, true)
}

async function openDiff(path) {
  diffPath = path
  diffMode = 'worktree'
  const r = await call('git_diff', { path, mode: diffMode })
  view = { kind: 'diff' }
  renderDiff(r.ok ? r.diff : { error: true, plain: r.plain })
  showView()
  if (!r.ok) report(r.plain || '无法读取改动。', true)
}

async function openRecovery(id) {
  const r = await call('git_recovery_detail', { id })
  if (!r.ok) { fail(r); return }
  recId = id
  view = { kind: 'recovery' }
  renderRecovery(r)
  showView()
}

async function loadLog() {
  const r = await call('git_log', { limit: 50 })
  logCommits = r.ok ? (r.commits || []) : []
  if (!r.ok) report(r.plain || '无法读取存档记录。', true)
  if (view.kind === 'tab' && view.tab === 'log') renderLog()
}

async function refresh() {
  const s = await call('git_status', {})
  if (!s.ok) {
    if (s.error === 'not-a-repo') { showInit(); return }
    fail(s); return
  }
  snapshot = s.snapshot
  latestAgent = s.latestAgentRecovery || null
  if (s.cwd) cwd = s.cwd
  const r = await call('git_recoveries', {})
  if (r.ok) {
    recoveries = r.recoveries || []
    if (r.latestAgentRecovery) latestAgent = r.latestAgentRecovery
  }
  if (view.kind === 'tab' && view.tab === 'log') { logCommits = null; await loadLog() }
  hideBanner()
  render()
}

async function afterWrite(message) {
  view = { kind: 'tab', tab: 'changes' }
  logCommits = null
  await refresh()
  report(message)
}

async function startRestore(id) {
  const r = await call('git_restore', { id })
  if (r.needConfirm) {
    openDialog('确认回档', [h('p', { text: r.confirm })], [
      { label: '确认回档', danger: true, run: () => void guard(() => doRestore(id)) },
      { label: '取消', run: closeDialog },
    ])
  } else if (r.ok) await afterWrite('已回档，回档前的进度已另存保护点。')
  else fail(r)
}

async function doRestore(id) {
  const r = await call('git_restore', { id, confirm: true })
  closeDialog()
  if (r.ok) await afterWrite('已回档，回档前的进度已另存保护点。')
  else fail(r)
}

function openSave() {
  const input = h('input', { type: 'text', placeholder: '存档说明（可留空）', maxlength: '500', 'aria-label': '存档说明' })
  openDialog('存档当前进度', [h('p', { text: '把当前全部改动记录为一次安全存档，随时可以回档。' }), input], [
    { label: '存档', primary: true, run: () => void guard(() => doSave(input.value.trim(), false)) },
    { label: '取消', run: closeDialog },
  ])
  input.focus()
}

async function doSave(message, force) {
  const r = await call('git_save', { ...(message ? { message } : {}), ...(force ? { force: true } : {}) })
  if (r.ok) { closeDialog(); await afterWrite(force ? '已强制存档。' : '已存档。') }
  else if (r.blocked) showBlocked(r, message)
  else { closeDialog(); fail(r) }
}

function showBlocked(r, message) {
  const check = h('input', { type: 'checkbox' })
  openDialog('存档被安检拦下', [
    h('p', { text: '发现以下风险文件。请逐条确认处理方式（忽略/移出/仍要提交）；全部确认后才可强制存档。' }),
    h('ul', {}, ...(r.warnings || []).map(w => h('li', { text: `${w.path} — ${w.reason}` }))),
    h('label', { class: 'check' }, check, h('span', { text: '我已逐条确认这些风险，仍要存档' })),
  ], [
    { label: '仍要存档', primary: true, run: () => { if (check.checked) void guard(() => doSave(message, true)); else report('请先勾选确认。', true) } },
    { label: '取消', run: closeDialog },
  ])
}

async function doCheckpoint() {
  const r = await call('git_checkpoint', { label: '面板保护点' })
  if (r.ok) await afterWrite(r.recovery ? '已创建保护点。' : '没有需要保护的改动。')
  else fail(r)
}

function openInit() {
  openDialog('开启版本保护', [h('p', { text: '将在当前目录执行 git init 并生成 .gitignore 模板。之后 AI 改码前会自动创建保护点。' })], [
    { label: '开启', primary: true, run: () => void guard(async () => {
      const r = await call('git_init', {})
      closeDialog()
      if (r.ok) await afterWrite('已开启版本保护。')
      else fail(r)
    }) },
    { label: '取消', run: closeDialog },
  ])
}

function openDialog(title, bodyNodes, actions) {
  $('#dialog-title').textContent = title
  $('#dialog-body').replaceChildren(...bodyNodes)
  const bar = $('#dialog-actions')
  bar.replaceChildren()
  for (const action of actions) {
    const btn = h('button', { type: 'button', class: action.primary ? 'primary' : action.danger ? 'danger' : '', text: action.label })
    btn.addEventListener('click', () => { if (!busy && !closed) action.run() })
    bar.append(btn)
  }
  $('#overlay').hidden = false
  const first = bar.querySelector('button')
  if (first) first.focus()
}

function closeDialog() { $('#overlay').hidden = true }

function hostContext(value) {
  context = { ...context, ...value }
  if (['light', 'dark'].includes(context.theme)) document.documentElement.dataset.theme = context.theme
}

function onToolResult(params) {
  const r = params && params.structuredContent
  if (!r || closed) return
  if (typeof r.cwd === 'string') cwd = r.cwd
  if (r.error === 'not-a-repo') { showInit(); return }
  if (r.snapshot) {
    snapshot = r.snapshot
    recoveries = Array.isArray(r.recoveries) ? r.recoveries : []
    latestAgent = r.latestAgentRecovery || null
    hideBanner()
    render()
    report('已连接。')
  } else if (r.ok === false) fail(r)
}

function receive(event) {
  if (event.source !== window.parent || closed) return
  const message = event.data
  if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') return
  if (!message.method && pending.has(message.id)) {
    const task = pending.get(message.id)
    if (!('error' in message) && !('result' in message)) return
    pending.delete(message.id)
    clearTimeout(task.timer)
    if (message.error) task.reject(new Error('宿主没有完成请求，请刷新重试。'))
    else task.resolve(message.result)
    return
  }
  if (message.method === 'ui/notifications/tool-result') onToolResult(message.params)
  else if (message.method === 'ui/notifications/host-context-changed') hostContext(message.params || {})
  else if (message.method === 'ui/notifications/tool-cancelled') report('读取被取消，可点刷新重试。')
  else if (message.id !== undefined) {
    if (message.method === 'ping') send({ id: message.id, result: {} })
    else if (message.method === 'ui/resource-teardown') { send({ id: message.id, result: {} }); dispose() }
    else send({ id: message.id, error: { code: -32601, message: 'Method not supported' } })
  }
}

function dispose() {
  if (closed) return
  closed = true
  for (const task of pending.values()) { clearTimeout(task.timer); task.reject(new Error('面板已关闭。')) }
  pending.clear()
  for (const [node, event, fn] of listeners) node.removeEventListener(event, fn)
  listeners.length = 0
  closeDialog()
  controls()
  report('面板已关闭')
}

on(window, 'message', receive)
on(document, 'keydown', event => { if (event.key === 'Escape' && !$('#overlay').hidden && !busy) closeDialog() })
on($('#overlay'), 'click', event => { if (event.target === $('#overlay') && !busy) closeDialog() })
on($('#refresh'), 'click', () => void guard(refresh))
on($('#save'), 'click', () => { if (hasRepo && !busy) openSave() })
on($('#checkpoint'), 'click', () => void guard(doCheckpoint))
on($('#init'), 'click', () => { if (!busy) openInit() })
on($('#diff-back'), 'click', () => { view = { kind: 'tab', tab: 'changes' }; render() })
on($('#rec-back'), 'click', () => { view = { kind: 'tab', tab: 'recoveries' }; render() })
on($('#rec-restore'), 'click', () => { if (recId && !busy) void guard(() => startRestore(recId)) })
for (const tab of document.querySelectorAll('.tab')) {
  on(tab, 'click', () => {
    view = { kind: 'tab', tab: tab.dataset.tab }
    if (view.tab === 'log' && logCommits === null && !busy && ready) void guard(loadLog)
    render()
  })
}
for (const btn of document.querySelectorAll('#diff-mode button')) {
  on(btn, 'click', () => {
    if (busy || !diffPath || btn.dataset.mode === diffMode) return
    diffMode = btn.dataset.mode
    void guard(async () => {
      const r = await call('git_diff', { path: diffPath, mode: diffMode })
      renderDiff(r.ok ? r.diff : { error: true, plain: r.plain })
    })
  })
}

if (window.parent === window) {
  report('请在 Qoder 中打开本面板；直接打开 HTML 不会连接宿主。')
} else {
  request('ui/initialize', {
    protocolVersion: '2026-01-26', appInfo: { name: 'git-save-point-panel', version: '0.2.1' },
    appCapabilities: { availableDisplayModes: ['fullscreen'] },
  }).then(result => {
    if (closed) return
    if (!result || result.protocolVersion !== '2026-01-26') throw new Error('宿主协议版本不匹配，请更新 Qoder。')
    ready = Boolean(result.hostCapabilities && result.hostCapabilities.serverTools)
    hostContext(result.hostContext || {})
    send({ method: 'ui/notifications/initialized', params: {} })
    controls()
    report(ready ? '已连接，等待面板数据…' : '宿主不支持工具调用，面板只读。')
  }).catch(error => { if (!closed) report(error.message, true) })
}
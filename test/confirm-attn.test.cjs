// 「操作确认框」出现时有边缘彩色流光提示：覆盖所有确认类卡片，并保证降低动效时不抖动。
// 组件用带状态的假 hooks 渲染；样式契约直接对 client.js 的 CSS 文本断言。
const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const clientSrc = readFileSync(join(__dirname, '..', 'client.js'), 'utf8')

function makeClient() {
  let loaded = null
  const slots = []
  let cursor = 0
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState(init) {
      const slot = cursor++
      if (!(slot in slots)) slots[slot] = typeof init === 'function' ? init() : init
      return [slots[slot], value => { slots[slot] = typeof value === 'function' ? value(slots[slot]) : value }]
    },
    useEffect: () => {},
    useCallback: fn => fn,
    useMemo: fn => fn(),
    useRef: value => ({ current: value }),
  }
  const requireFn = name => {
    if (name === 'react') return React
    throw new Error('unexpected require: ' + name)
  }
  const window = { __ModuleLoader__: { load(def) { loaded = def } } }
  new Function('window', 'require', 'document', clientSrc)(window, requireFn, { body: {} })
  const T = loaded.factory(requireFn).__test
  const t = key => (T.DICTS.zh[key] === undefined ? key : T.DICTS.zh[key])
  const render = fn => { cursor = 0; return fn() }
  return { T, t, render }
}

const classesOf = node => String((node && node.props && node.props.className) || '').split(/\s+/).filter(Boolean)
const hasAttn = node => classesOf(node).includes('gsp-attn')

function textOf(node) {
  if (node == null || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (typeof node !== 'object') return ''
  return (node.children || []).map(textOf).join(' ')
}

function findAll(node, pred, out = []) {
  if (node == null || node === false) return out
  if (Array.isArray(node)) { node.forEach(n => findAll(n, pred, out)); return out }
  if (typeof node !== 'object') return out
  if (pred(node)) out.push(node)
  if (node.children) node.children.forEach(n => findAll(n, pred, out))
  return out
}

const buttons = tree => findAll(tree, n => n.type === 'button')
const byText = (tree, text) => buttons(tree).filter(n => textOf(n).includes(text))

test('样式：确认框出现时边缘彩色流光，短时两轮后停下', () => {
  const { T } = makeClient()
  const sheet = (T.GSPStyles().children || []).join('')
  assert.match(sheet, /\.gsp-attn::before\{/, '样式表必须真的注入光环规则')

  const ring = clientSrc.match(/\.gsp-attn::before\s*\{([^}]*)\}/)
  assert.ok(ring, '缺少 .gsp-attn::before 光环样式')
  const body = ring[1]
  assert.match(body, /conic-gradient\(/)
  assert.match(body, /mask-composite:\s*exclude/)
  assert.match(body, /pointer-events:\s*none/)
  assert.match(body, /opacity:\s*0/)
  const anim = body.match(/animation:\s*([A-Za-z][\w-]*)\s+[^;}]*\b2\b/)
  assert.ok(anim, '光环动画应短时两轮（iteration-count 2）')

  const at = clientSrc.indexOf('@keyframes ' + anim[1])
  assert.ok(at > 0, '缺少 @keyframes ' + anim[1])
  const frames = clientSrc.slice(at, at + 600)
  assert.match(frames, /--gsp-attn-turn:\s*360deg/, '关键帧要旋转彩色描边')
  assert.match(frames, /opacity:\s*0/, '动画结束应淡出，不长期占用注意力')

  assert.match(clientSrc, /@property\s+--gsp-attn-turn\s*\{[^}]*syntax:\s*["']<angle>["']/)
  assert.match(clientSrc, /\.gsp-attn\s*\{[^}]*position:\s*relative/)
})

test('样式：确认彩边始终播放，不跟随系统降低动效', () => {
  assert.doesNotMatch(clientSrc, /prefers-reduced-motion/, '不应再按系统设置停播动画')
  const ring = clientSrc.match(/\.gsp-attn::before\s*\{([^}]*)\}/)
  assert.ok(ring, '缺少 .gsp-attn::before 光环样式')
  assert.match(ring[1], /animation:\s*gsp-attn-ring/, '确认彩边应始终播放')
  assert.doesNotMatch(ring[1], /animation:\s*none/)
})

test('操作确认卡：根节点带流光类，危险操作保留红色语义', () => {
  const { T, t, render } = makeClient()
  const base = {
    flow: { actionKey: 'save', plan: { title: '存档' }, input: {} },
    t, gitMode: false, snap: { branches: [] }, api2: null,
    onInput() {}, onConfirm() {}, onCancel() {}, onAgentTask() {},
    commitStyle: 'plain', commitStyleCustom: '', onSaveStyle: null,
  }
  const card = render(() => T.ActionCard(base))
  assert.ok(classesOf(card).includes('gsp-actioncard'))
  assert.ok(hasAttn(card))

  const danger = render(() => T.ActionCard(Object.assign({}, base, {
    flow: Object.assign({}, base.flow, { danger: { why: '会丢代码', advice: '先备份' } }),
  })))
  assert.ok(hasAttn(danger))
  assert.ok(classesOf(danger).includes('gsp-danger'))
})

test('存档前安检卡：根节点带流光类', () => {
  const { T, t, render } = makeClient()
  const card = render(() => T.SafetyCard({
    t, gitMode: false, busy: false, error: null,
    safety: { warnings: [{ category: 'secret', path: '.env' }] },
    onIgnore() {}, onForce() {}, onCancel() {},
  }))
  assert.ok(classesOf(card).includes('gsp-safety'))
  assert.ok(hasAttn(card))
})

test('智能体待确认卡：提交/冲突/操作三类都带流光类', () => {
  const { T, t, render } = makeClient()
  const commit = render(() => T.CommitProposalCard({
    p: { id: 'p1', kind: 'commits', summary: '', groups: [{ id: 'g1', message: '存档', paths: ['a.js'] }] },
    t, gitMode: false, commitStyle: 'plain', commitStyleCustom: '', onSaveStyle: null,
    onApply() {}, onDismiss() {}, onAppendGitignore() {}, onRefine() {}, onExplain() {},
  }))
  assert.ok(classesOf(commit).includes('gsp-tray-card'))
  assert.ok(hasAttn(commit))

  const proposals = [
    { id: 'p2', kind: 'conflict', path: 'b.js', count: 1, decisions: [{ blockId: 0, choice: 'ours' }] },
    { id: 'p3', kind: 'action', actionKey: 'sync', plan: { title: '同步' }, reason: '远端有新提交', danger: true },
  ]
  const tray = render(() => T.AgentProposalTray({
    t, gitMode: false, proposals,
    onDismiss() {}, onApplyCommits() {}, onApplyConflict() {}, onApplyAction() {},
    onOpenAction() {}, onOpenDiff() {}, onAppendGitignore() {}, onRefine() {}, onExplainProposal() {},
    commitStyle: 'plain', commitStyleCustom: '', onSaveStyle: null,
  }))
  const cards = findAll(tray, n => classesOf(n).includes('gsp-tray-card'))
  assert.equal(cards.length, 2)
  for (const card of cards) assert.ok(hasAttn(card), '每张待确认卡都应有引导')
})

test('保护确认：展开待恢复存档时带流光类', () => {
  const { T, t, render } = makeClient()
  const confirm = render(() => T.AgentGuard({
    t, recovery: { label: '刚保存过一次存档', createdAt: Date.now() },
    open: true, onOpenChange() {}, onRestore() {},
  }))
  assert.ok(classesOf(confirm).includes('gsp-guard-confirm'))
  assert.ok(hasAttn(confirm))
})

test('撤回存档的二次确认：带流光类', () => {
  const { T, t, render } = makeClient()
  const row = {
    hash: 'a', short: 'a', subject: '修复登录页', index: 0, parents: ['b'],
    files: 1, author: 'me', date: '2026-12-09T10:00:00+08:00',
  }
  const snap = {
    root: 'C:/repo', branch: 'main', detached: false, emptyRepo: false,
    headState: { mode: 'attached' }, head: { hash: 'a' },
    summary: { staged: 1, changed: 1, untracked: 0, conflicts: 0 },
  }
  const props = {
    api2: () => new Promise(() => {}), t, gitMode: false, row, total: 3, snap, base: null,
    onStart() {}, onMutated() {}, onSetBase() {}, onCompare() {}, onClose() {}, onRestored() {},
    onUndoLastSave: () => new Promise(() => {}),
  }
  let tree = render(() => T.SaveDrawer(props))
  byText(tree, '撤回刚才这次存档（保留代码）')[0].props.onClick()
  tree = render(() => T.SaveDrawer(props))
  const cards = findAll(tree, n => classesOf(n).includes('gsp-safety'))
  assert.equal(cards.length, 1)
  assert.ok(hasAttn(cards[0]))
})

// 「并入这笔存档」的客户端交互测试：入口可见性、并入范围提示、存档前安检、新说明透传与防双击。
// 用带状态的假 hooks 渲染，不启动真实 React（真实 useEffect 不参与，交互全部走点击）。
const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { buildGraph } = require('../lib/git-graph.cjs')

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
  // 从 CommitGraph 的返回树里取出抽屉后，清空槽位再单独渲染抽屉，
  // 避免两个组件的 state 槽位互相覆盖。
  const resetSlots = () => { slots.length = 0 }
  return { T, t, render, resetSlots }
}

function textOf(node) {
  if (node == null || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (typeof node !== 'object') return ''
  // 安检卡是函数组件，展开后才能读到里面的文案（它没有自己的 hooks）。
  if (typeof node.type === 'function' && node.type.name === 'SafetyCard') {
    return textOf(node.type(Object.assign({}, node.props)))
  }
  return (node.children || []).map(textOf).join(' ')
}

function findAll(node, pred, out = []) {
  if (node == null || node === false) return out
  if (Array.isArray(node)) { node.forEach(n => findAll(n, pred, out)); return out }
  if (typeof node !== 'object') return out
  if (pred(node)) out.push(node)
  if (typeof node.type === 'function' && node.type.name === 'SafetyCard') {
    findAll(node.type(Object.assign({}, node.props)), pred, out)
  }
  if (node.children) node.children.forEach(n => findAll(n, pred, out))
  return out
}

const buttons = tree => findAll(tree, n => n.type === 'button')
const byText = (tree, text) => buttons(tree).filter(n => textOf(n).includes(text))
const amendCard = tree => findAll(tree, n => n.props && n.props.className === 'gsp-safety gsp-attn')[0]

const flush = () => new Promise(resolve => setTimeout(resolve, 0))
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

const headSnap = {
  root: 'C:/repo', branch: 'main', detached: false, emptyRepo: false,
  headState: { mode: 'attached' }, head: { hash: 'a' },
  summary: { staged: 1, changed: 1, untracked: 0, conflicts: 0 },
}

const row = {
  hash: 'a', short: 'a', subject: '修复登录页', index: 0, parents: ['b'],
  files: 1, author: 'me', date: '2026-12-09T10:00:00+08:00',
}

function drawerProps(t, extra = {}) {
  return Object.assign({
    api2: () => new Promise(() => {}), t, gitMode: false,
    row, total: 3, snap: headSnap, base: null,
    onStart: () => {}, onMutated: () => {}, onSetBase: () => {},
    onCompare: () => {}, onClose: () => {}, onRestored: () => {},
    onUndoLastSave: () => new Promise(() => {}),
    onAmendLastSave: () => new Promise(() => {}),
  }, extra)
}

function previewApi2(preview, extra = {}) {
  return async (action) => {
    if (extra[action] !== undefined) {
      return typeof extra[action] === 'function' ? extra[action](action) : extra[action]
    }
    if (action === 'amendPreview') return { safe: true, warnings: [], token: 'amend-plan', ...preview }
    if (action === 'amendLastSave') return { ok: true }
    return { ok: true }
  }
}

function commitData() {
  const commits = [
    {
      hash: 'a', short: 'a', parents: ['b'], subject: '修复登录页', refs: [],
      files: 1, adds: 2, dels: 1, author: 'me', date: '2026-12-09T10:00:00+08:00',
    },
    {
      hash: 'b', short: 'b', parents: [], subject: '初版', refs: [],
      files: 1, adds: 3, dels: 0, author: 'me', date: '2026-12-08T10:00:00+08:00',
    },
  ]
  return { commits, graph: buildGraph({ commits, head: 'a', wip: false }), heat: [0, 1, 2], tags: [], changed: 0 }
}

test('抽屉：HEAD 行显示「并入这笔存档」，非 HEAD / 合并提交不显示', () => {
  const { T, t, render } = makeClient()
  const head = render(() => T.SaveDrawer(drawerProps(t)))
  assert.match(textOf(head), /并入这笔存档/)
  assert.match(textOf(head), /git commit --amend/)

  const cases = [
    Object.assign({}, row, { hash: 'b', parents: ['a'] }),
    Object.assign({}, row, { parents: ['b', 'c'] }),
  ]
  for (const r of cases) {
    const tree = render(() => T.SaveDrawer(drawerProps(t, { row: r })))
    assert.doesNotMatch(textOf(tree), /并入这笔存档/)
  }
})

test('抽屉：根提交（没有父提交）也能显示并入入口', () => {
  const { T, t, render } = makeClient()
  const tree = render(() => T.SaveDrawer(drawerProps(t, { row: Object.assign({}, row, { parents: [] }) })))
  assert.match(textOf(tree), /并入这笔存档/)
})

test('并入卡片：按 scope 显示范围提示与文件数，确认按钮可用', async () => {
  const cases = [
    ['staged', { staged: 2, changed: 2 }, /将并入已暂存的 2 个文件/],
    ['all', { staged: 1, changed: 3 }, /将并入全部 3 处改动（含未暂存与未跟踪文件）/],
    ['message', { staged: 0, changed: 0 }, /不改动文件，仅修改提交说明/],
  ]
  for (const [scope, counts, expected] of cases) {
    const { T, t, render } = makeClient()
    const stagedFiles = Array.from({ length: counts.staged }, (_, i) => 'staged-' + i + '.txt')
    const changedFiles = Array.from({ length: counts.changed }, (_, i) => 'changed-' + i + '.txt')
    const props = drawerProps(t, {
      api2: previewApi2({ ok: true, scope, stagedFiles, changedFiles, message: '旧说明', messageChanged: false }),
    })
    let tree = render(() => T.SaveDrawer(props))
    byText(tree, '并入这笔存档')[0].props.onClick()
    await flush()
    tree = render(() => T.SaveDrawer(props))
    const card = amendCard(tree)
    assert.ok(card, scope + ' 应该出现并入确认卡')
    assert.match(textOf(card), expected)
    const confirm = byText(tree, '确认并入')[0]
    assert.ok(confirm, scope + ' 应该出现确认按钮')
    assert.equal(confirm.props.disabled, false)
  }
})

test('存档前安检：safe:false 时先展示警告，点「仍要一起存」后才调用并入', async () => {
  const { T, t, render } = makeClient()
  let amendCalls = 0
  const props = drawerProps(t, {
    api2: previewApi2({ ok: true, scope: 'all', stagedFiles: [], changedFiles: ['.env', 'a.txt'], message: '旧说明', messageChanged: false,
      safe: false, warnings: [{ category: 'secret', path: '.env' }],
    }),
    onAmendLastSave: (_row, _message, token, confirmed) => {
      assert.equal(token, 'amend-plan')
      assert.equal(confirmed, true)
      amendCalls++
      return Promise.resolve({ ok: true })
    },
  })
  let tree = render(() => T.SaveDrawer(props))
  byText(tree, '并入这笔存档')[0].props.onClick()
  await flush()
  tree = render(() => T.SaveDrawer(props))

  const text = textOf(tree)
  assert.match(text, /将并入全部 2 处改动（含未暂存与未跟踪文件）/)
  byText(tree, '确认并入')[0].props.onClick()
  await flush()
  tree = render(() => T.SaveDrawer(props))

  const safetyText = textOf(tree)
  assert.match(safetyText, /存档前安检：1 个文件建议先看一眼/)
  assert.match(safetyText, /仍要一起存/)
  assert.equal(amendCalls, 0, '安检未通过前不能调用并入接口')

  byText(tree, '仍要一起存（强制继续）')[0].props.onClick()
  await flush()
  assert.equal(amendCalls, 1)
})

test('只改说明：输入新说明后确认，并入接口收到 message 字段', async () => {
  const { T, t, render, resetSlots } = makeClient()
  const calls = []
  const api2 = async (action, args) => {
    calls.push({ action, args })
    if (action === 'amendPreview') {
      return args && args.message
        ? { ok: true, scope: 'message', stagedFiles: [], changedFiles: [], message: args.message, messageChanged: true, token: 'title', safe: true, warnings: [] }
        : { ok: true, scope: 'staged', stagedFiles: ['a.txt'], changedFiles: ['a.txt'], message: '旧说明', messageChanged: false, token: 'old', safe: true, warnings: [] }
    }
    if (action === 'amendLastSave') return { ok: true, amended: {}, snapshot: null, recoveryId: 'r1' }
    return { ok: true }
  }
  const el = render(() => T.CommitGraph({
    api2, t, gitMode: false, snap: headSnap,
    onStart: () => {}, onQuickSave: () => {}, onMutated: () => {}, onGoFiles: () => {},
    initialOpenHash: 'a', __initialData: commitData(),
  }))
  const drawerEl = findAll(el, n => n.type === T.SaveDrawer)[0]
  assert.ok(drawerEl, 'CommitGraph 应该打开存档抽屉')
  resetSlots()

  let tree = render(() => drawerEl.type(drawerEl.props))
  byText(tree, '并入这笔存档')[0].props.onClick()
  await flush()
  tree = render(() => drawerEl.type(drawerEl.props))

  const input = findAll(tree, n => n.type === 'input' && n.props && n.props.placeholder === '可选：新的存档说明')[0]
  assert.ok(input, '应该出现新说明输入框')
  input.props.onChange({ target: { value: '新的说明' } })
  assert.equal(byText(render(() => drawerEl.type(drawerEl.props)), '确认并入')[0].props.disabled, true)
  await wait(320)
  tree = render(() => drawerEl.type(drawerEl.props))

  const card = amendCard(tree)
  assert.match(textOf(card), /不改动文件，仅修改提交说明/)
  assert.doesNotMatch(textOf(card), /个文件|处改动/)

  byText(tree, '确认并入')[0].props.onClick()
  await flush()
  const call = calls.find(c => c.action === 'amendLastSave')
  assert.ok(call, '确认后应调用 amendLastSave')
  assert.equal(call.args.repo, 'C:/repo')
  assert.equal(call.args.branch, 'main')
  assert.equal(call.args.head, 'a')
  assert.equal(call.args.message, '新的说明')
  assert.equal(call.args.token, 'title')
  assert.equal(call.args.riskConfirmed, undefined)
})

test('并入被拒：卡片优先显示宿主返回的 plain 原文（已推送）', async () => {
  const { T, t, render } = makeClient()
  const props = drawerProps(t, {
    api2: previewApi2({ ok: true, scope: 'staged', stagedFiles: ['a.txt'], changedFiles: ['a.txt'], message: '旧说明', messageChanged: false }),
    onAmendLastSave: () => Promise.resolve({ ok: false, error: 'pushed', plain: '这次存档已经推送，不能改写已推送的历史。' }),
  })
  let tree = render(() => T.SaveDrawer(props))
  byText(tree, '并入这笔存档')[0].props.onClick()
  await flush()
  tree = render(() => T.SaveDrawer(props))
  byText(tree, '确认并入')[0].props.onClick()
  await flush()
  tree = render(() => T.SaveDrawer(props))
  assert.match(textOf(tree), /这次存档已经推送，不能改写已推送的历史。/)
})

test('并入已创建提交但树与预期不符时，停止重试并显示提交和实际路径', async () => {
  const { T, t, render } = makeClient()
  const props = drawerProps(t, {
    api2: previewApi2({ ok: true, scope: 'all', paths: ['a.txt'] }),
    onAmendLastSave: async () => ({ ok: false, committed: true, hash: 'abcdef123', paths: ['a.txt', 'hook-file'] }),
  })
  byText(render(() => T.SaveDrawer(props)), '并入这笔存档')[0].props.onClick()
  await flush()
  await byText(render(() => T.SaveDrawer(props)), '确认并入')[0].props.onClick()
  const tree = render(() => T.SaveDrawer(props))
  assert.match(textOf(tree), /abcdef1/)
  assert.match(textOf(tree), /hook-file/)
  assert.ok(!byText(tree, '确认并入').some(n => !n.props.disabled))
})

test('防双击：连点两次确认只调用一次并入接口', async () => {
  const { T, t, render } = makeClient()
  let calls = 0
  const props = drawerProps(t, {
    api2: previewApi2({ ok: true, scope: 'staged', stagedFiles: ['a.txt'], changedFiles: ['a.txt'], message: '旧说明', messageChanged: false }),
    onAmendLastSave: () => { calls++; return new Promise(() => {}) },
  })
  let tree = render(() => T.SaveDrawer(props))
  byText(tree, '并入这笔存档')[0].props.onClick()
  await flush()
  tree = render(() => T.SaveDrawer(props))

  const confirm = byText(tree, '确认并入')[0]
  confirm.props.onClick()
  confirm.props.onClick()
  await flush()
  assert.equal(calls, 1, '双击只能触发一次并入')

  tree = render(() => T.SaveDrawer(props))
  const busy = byText(tree, '正在并入…')[0]
  assert.ok(busy, '并入进行中应显示进度文案')
  assert.equal(busy.props.disabled, true)
  busy.props.onClick()
  assert.equal(calls, 1)
})

test('clean worktree: scope nothing -> confirm disabled, amendLastSave never called', async () => {
  // Arrange
  const { T, t, render } = makeClient()
  let amendCalls = 0
  const props = drawerProps(t, {
    api2: previewApi2({
      ok: true, scope: 'nothing', stagedFiles: [], changedFiles: [],
      message: '旧说明', messageChanged: false,
      headBranch: 'main', headShort: 'a', headMessage: '旧说明', recoveryId: null,
    }),
    onAmendLastSave: () => { amendCalls++; return Promise.resolve({ ok: true }) },
  })

  // Act
  let tree = render(() => T.SaveDrawer(props))
  byText(tree, '并入这笔存档')[0].props.onClick()
  await flush()
  tree = render(() => T.SaveDrawer(props))

  // Assert
  assert.match(textOf(tree), /没有可并入的改动/)
  const confirm = byText(tree, '确认并入')[0]
  assert.ok(confirm, '确认按钮仍应展示（禁用而不是消失）')
  assert.equal(confirm.props.disabled, true)
  confirm.props.onClick()
  await flush()
  assert.equal(amendCalls, 0, '没有可并入内容时不能调用并入接口')
})

test('并入自动忽略仅写入规则，重新显示候选文件并等待下一次确认', async () => {
  // Arrange
  const { T, t, render } = makeClient()
  const events = []
  const warnings = [
    { category: 'secret', path: '.env' },
    { category: 'junk', path: 'node_modules/x.log' },
  ]
  const api2 = async (action, args) => {
    if (action === 'amendPreview') {
      events.push(action)
      return events.length === 1
        ? { ok: true, scope: 'all', paths: ['.env', 'node_modules/x.log', 'a.txt'], safe: false, token: 'old', warnings }
        : { ok: true, scope: 'all', paths: ['.gitignore', 'a.txt'], safe: true, token: 'new', warnings: [] }
    }
    if (action === 'ignoreSaveWarnings') {
      events.push(action)
      assert.equal(args.amend, true)
      assert.equal(args.token, 'old')
      return { ok: true, safe: true, token: 'new', warnings: [] }
    }
    assert.fail(action)
  }
  const props = drawerProps(t, {
    api2,
    onAmendLastSave: (_row, message, token) => {
      assert.equal(message, '')
      assert.equal(token, 'new')
      events.push('amendLastSave')
      return Promise.resolve({ ok: true })
    },
  })

  // Act
  let tree = render(() => T.SaveDrawer(props))
  byText(tree, '并入这笔存档')[0].props.onClick()
  await flush()
  tree = render(() => T.SaveDrawer(props))
  byText(tree, '确认并入')[0].props.onClick()
  await flush()
  tree = render(() => T.SaveDrawer(props))

  const ignore = byText(tree, '自动忽略并重新检查')[0]
  assert.ok(ignore, '安检卡应出现自动忽略按钮')
  ignore.props.onClick()
  ignore.props.onClick() // 同一帧连点：同步锁必须挡住第二次
  await flush()
  await flush()

  // Assert
  assert.deepEqual(events, ['amendPreview', 'ignoreSaveWarnings', 'amendPreview'])
  tree = render(() => T.SaveDrawer(props))
  assert.match(textOf(tree), /\.gitignore/)
  await byText(tree, '确认并入')[0].props.onClick()
  assert.equal(events.at(-1), 'amendLastSave')
})

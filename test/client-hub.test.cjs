// 方案 A 主菜单大厅：样式分级、HomeHub 三态、专页组件与默认首页。
// 用假 hooks 渲染，只验证结构与文案，不启动真实 React。
const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const clientSrc = readFileSync(join(__dirname, '..', 'client.js'), 'utf8')

function loadClient() {
  let loaded = null
  const window = { __ModuleLoader__: { load(def) { loaded = def } } }
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    useRef: (v) => ({ current: v }),
  }
  const requireFn = (name) => {
    if (name === 'react') return React
    throw new Error('unexpected require: ' + name)
  }
  new Function('window', 'require', 'document', clientSrc)(window, requireFn, { body: {} })
  return loaded.factory(requireFn)
}

const mod = loadClient()
const T = mod.__test
const t = key => (T.DICTS.zh[key] === undefined ? key : T.DICTS.zh[key])

function textOf(node) {
  if (node == null || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (typeof node !== 'object') return ''
  if (typeof node.type === 'function') {
    try { return textOf(node.type(node.props || {})) } catch { return '' }
  }
  return node.children ? node.children.map(textOf).join(' ') : ''
}

function findAll(node, pred, out = []) {
  if (node == null || node === false) return out
  if (Array.isArray(node)) { node.forEach(n => findAll(n, pred, out)); return out }
  if (typeof node !== 'object') return out
  if (pred(node)) out.push(node)
  if (typeof node.type === 'function') {
    try { findAll(node.type(node.props || {}), pred, out) } catch { /* 组件抛错时只保留壳节点 */ }
  }
  if (node.children) node.children.forEach(n => findAll(n, pred, out))
  return out
}

const cls = node => String((node && node.props && node.props.className) || '')
const hasClass = (node, name) => cls(node).split(/\s+/).includes(name)
const buttons = tree => findAll(tree, n => n.type === 'button')
const byText = (tree, text) => buttons(tree).filter(n => textOf(n).includes(text))

const snap = {
  repo: 'C:/work/repo', root: 'C:/Users/x/default-workspace/git-guard', branch: 'main',
  branches: [{ name: 'main', current: true }, { name: 'feat/a' }, { name: 'fix/b' }],
  summary: { changed: 3, staged: 1, untracked: 1, conflicts: 0, files: 3 },
  stats: { adds: 10, dels: 2 },
  aheadBehind: { ahead: 1, behind: 2 },
  timestamp: '2026-12-07T08:00:00Z',
  tree: { name: '', path: '', kind: 'dir', children: [] },
}

function homeProps(extra) {
  const calls = []
  return {
    calls,
    props: {
      t, gitMode: false, snap, autoCp: true,
      onQuickSave: () => calls.push(['quick']),
      onStart: (action, input) => calls.push(['start', action, input]),
      onView: view => calls.push(['view', view]),
      onAgentTask: (kind, extra) => calls.push(['agent', kind, extra || {}]),
      ...extra,
    },
  }
}
test('GG_HUB_CSS: 三档尺寸、七种语义色、零裸 hex', () => {
  const css = T.GG_HUB_CSS
  assert.equal(typeof css, 'string')
  assert.ok(css.length > 600)
  for (const name of ['gg-tile-lg', 'gg-tile-md', 'gg-tile-sm', 'gg-hub', 'gg-hero', 'gg-subbar', 'gg-tile-badge', 'gg-conflict-hero']) {
    assert.match(css, new RegExp('\\.' + name + '\\b'), name)
  }
  for (const name of ['gg-tone-save', 'gg-tone-ai', 'gg-tone-primary', 'gg-tone-branch', 'gg-tone-warn', 'gg-tone-danger', 'gg-tone-neutral']) {
    assert.match(css, new RegExp('\\.' + name + '\\b'), name)
  }
  assert.match(css, /color-mix\(in srgb, var\(--gg-/)
  assert.doesNotMatch(css.replace(/var\([^)]*\)/g, ''), /#[0-9a-fA-F]{3,8}\b/)
  // 注入与导出
  assert.ok(T.GGStyles().children[0].includes(css))
})

test('GG_CSS: 紫色/青色语义变量带 DSH 回退', () => {
  assert.match(T.GG_CSS, /--gg-purple:\s*var\(--dsw-alias-color-purple-primary\s*,\s*#8250df\)/)
  assert.match(T.GG_CSS, /--gg-teal:\s*var\(--dsw-alias-color-cyan-primary\s*,\s*#0e7c86\)/)
})

test('HomeHub 有改动：分层结构、尺寸与色类', () => {
  const { calls, props } = homeProps()
  const tree = T.HomeHub(props)
  const text = textOf(tree)
  assert.equal(findAll(tree, n => hasClass(n, 'gg-hero')).length, 1)
  assert.match(text, /default-workspace\/git-guard/)
  assert.match(text, /main/)
  assert.match(text, /↑1/)
  assert.match(text, /↓2/)
  assert.match(text, /\+10/)
  assert.match(text, /-2/)

  const lg = buttons(tree).filter(n => hasClass(n, 'gg-tile-lg'))
  const md = buttons(tree).filter(n => hasClass(n, 'gg-tile-md'))
  const sm = buttons(tree).filter(n => hasClass(n, 'gg-tile-sm'))
  assert.equal(lg.length, 3)
  assert.equal(md.length, 6)
  assert.equal(sm.length, 4)

  assert.ok(buttons(tree).some(n => hasClass(n, 'gg-tile-lg') && hasClass(n, 'gg-tone-save')))
  assert.ok(buttons(tree).some(n => hasClass(n, 'gg-tile-lg') && hasClass(n, 'gg-tone-primary')))
  assert.ok(buttons(tree).some(n => hasClass(n, 'gg-tile-lg') && hasClass(n, 'gg-tone-ai')))
  assert.ok(buttons(tree).some(n => hasClass(n, 'gg-tile-md') && hasClass(n, 'gg-tone-ai')))
  assert.ok(buttons(tree).some(n => hasClass(n, 'gg-tile-md') && hasClass(n, 'gg-tone-branch')))
  assert.ok(buttons(tree).some(n => hasClass(n, 'gg-tile-sm') && hasClass(n, 'gg-tone-warn')))
  assert.ok(buttons(tree).some(n => hasClass(n, 'gg-tile-sm') && hasClass(n, 'gg-tone-danger')))
  assert.ok(buttons(tree).some(n => hasClass(n, 'gg-tile-sm') && hasClass(n, 'gg-tone-neutral')))

  const quick = byText(tree, '一键快速存档')[0]
  assert.equal(quick.props.disabled, false)
  const msg = byText(tree, '写说明存档')[0]
  assert.equal(msg.props.disabled, false)
  msg.props.onClick()
  assert.deepEqual(calls.pop(), ['start', 'save', {}])
  byText(tree, 'AI 智能存档')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['agent', 'smartSave', {}])
  byText(tree, 'AI 审查改动')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['agent', 'reviewChanges', {}])

  // 入口跳转
  byText(tree, '改动文件')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['view', 'files'])
  byText(tree, '分支管理')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['view', 'branches'])
  byText(tree, '同步远程')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['start', 'sync', {}])
  byText(tree, '撤回改动')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['start', 'revert', {}])
  byText(tree, '保护设置')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['view', 'settings'])
  assert.equal(findAll(tree, n => hasClass(n, 'gg-conflict-hero')).length, 0)
})

test('HomeHub 无改动：存档禁用 + 安心提示', () => {
  const clean = { ...snap, summary: { changed: 0, staged: 0, untracked: 0, conflicts: 0, files: 0 }, stats: { adds: 0, dels: 0 } }
  const { props } = homeProps({ snap: clean })
  const tree = T.HomeHub(props)
  assert.match(textOf(tree), /工作区干净/)
  assert.equal(byText(tree, '一键快速存档')[0].props.disabled, true)
  assert.equal(byText(tree, '写说明存档')[0].props.disabled, true)
})

test('HomeHub 有冲突：置顶急救区跳改动文件', () => {
  const bad = { ...snap, summary: { ...snap.summary, conflicts: 2 } }
  const { calls, props } = homeProps({ snap: bad })
  const tree = T.HomeHub(props)
  const hero = findAll(tree, n => hasClass(n, 'gg-conflict-hero'))
  assert.equal(hero.length, 1)
  assert.match(textOf(hero[0]), /处理 2 个冲突文件/)
  const btn = buttons(hero[0])[0]
  assert.ok(hasClass(btn, 'gg-tile-lg'))
  assert.ok(hasClass(btn, 'gg-tone-danger'))
  btn.props.onClick()
  assert.deepEqual(calls.pop(), ['view', 'files'])
})

test('SubpageBar：返回、标题与右侧插槽', () => {
  const tree = T.SubpageBar({ t, title: '改动文件', onBack: () => {}, right: { type: 'button', props: {}, children: ['右侧'] } })
  const text = textOf(tree)
  assert.match(text, /主菜单/)
  assert.match(text, /改动文件/)
  assert.match(text, /右侧/)
  assert.ok(hasClass(tree, 'gg-subbar'))
})

test('BranchesPanel：当前分支、切换与彩色动作', () => {
  const calls = []
  const tree = T.BranchesPanel({
    t, gitMode: false, snap, onView: () => {},
    onStart: (action, input) => calls.push([action, input]),
  })
  const text = textOf(tree)
  assert.match(text, /当前分支/)
  assert.match(text, /main/)
  assert.match(text, /feat\/a/)
  byText(tree, 'feat/a')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['switchBranch', { branchName: 'feat/a' }])
  assert.ok(buttons(tree).some(n => hasClass(n, 'gg-tone-save')))
  assert.ok(buttons(tree).some(n => hasClass(n, 'gg-tone-danger')))
  assert.doesNotMatch(text, /home\.[a-z]/i)
})

test('NlPanel：输入框 + 四个快捷口语胶囊', () => {
  const tree = T.NlPanel({ t, gitMode: false, api2: () => Promise.resolve({ ok: true }), onStart: () => {}, onView: () => {} })
  const text = textOf(tree)
  for (const phrase of ['存个档', '新建分支', '同步远程', '先存草稿']) assert.match(text, new RegExp(phrase))
  const chips = findAll(tree, n => /gg-quick/.test(cls(n)))
  assert.equal(chips.length, 4)
  assert.doesNotMatch(text, /home\.nl/i)
})

test('SettingsPanel：自动保护开关与三个快捷入口', () => {
  const calls = []
  const tree = T.SettingsPanel({
    t, gitMode: false, api2: () => Promise.resolve({ ok: true }), autoCp: true,
    onToggleAutoCp: v => calls.push(['auto', v]),
    onOpenRepo: () => calls.push(['repo']),
    onStart: (action, input) => calls.push([action, input]),
    onView: () => {},
  })
  const text = textOf(tree)
  assert.match(text, /自动拍保护点/)
  assert.match(text, /配置提交身份/)
  assert.match(text, /配置远程地址/)
  assert.match(text, /更换代码仓/)
  const check = findAll(tree, n => n.type === 'input' && n.props.type === 'checkbox')[0]
  assert.equal(check.props.checked, true)
  check.props.onChange()
  assert.deepEqual(calls.pop(), ['auto', false])
  byText(tree, '配置提交身份')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['setIdentity', {}])
  byText(tree, '更换代码仓')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['repo'])
})

test('GitGuardPanel 默认落在大厅', () => {
  assert.match(clientSrc, /useState\('home'\)/)
  const st = T.storeFor('hub-default-home')
  st.snap = snap
  const tree = T.GitGuardPanel({ t, ggSessionId: 'hub-default-home' })
  const text = textOf(tree)
  assert.match(text, /工作区干净|处改动待存档|快速存档/)
  assert.ok(findAll(tree, n => hasClass(n, 'gg-hero')).length >= 1)
  assert.equal(findAll(tree, n => hasClass(n, 'gg-nav')).length, 0)
})

test('HomeHub：AI 智能存档、AI 审查与改码护栏', () => {
  const { calls, props } = homeProps({
    latestAgentRecovery: { id: 'r1', label: 'AI 改码前', createdAt: Date.UTC(2026, 11, 7, 8, 0, 0) },
    onRestoreRecovery: r => calls.push(['restore', r.id]),
  })
  const tree = T.HomeHub(props)
  const text = textOf(tree)
  assert.match(text, /AI 智能存档/)
  assert.match(text, /AI 审查改动/)
  assert.match(text, /AI 改码前已自动备份/)
  assert.ok(findAll(tree, n => hasClass(n, 'gg-guard')).length === 1)
  byText(tree, '退回 AI 改码前')[0].props.onClick()
  // 静态 hooks 不重渲染：确认条由 AgentGuard 的受控默认态单独覆盖。
  const confirm = T.AgentGuard({
    t, defaultOpen: true, recovery: { id: 'r1', label: 'AI 改码前', createdAt: Date.UTC(2026, 11, 7, 8, 0, 0) },
    onRestore: r => calls.push(['restore', r.id]),
  })
  const ct = textOf(confirm)
  assert.match(ct, /退回 AI 改码前/)
  assert.match(ct, /还原前会先备份当前状态/)
  byText(confirm, '确认退回')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['restore', 'r1'])
})

test('AgentProposalTray：三类提议、拆分说明、exclude 与执行回调', async () => {
  const calls = []
  const proposals = [
    {
      id: 'p1', kind: 'commits', summary: '建议拆成 2 笔提交',
      groups: [
        { id: 'g1', message: 'feat: ui', reason: '界面改动', paths: ['client.js', 'a.css'] },
        { id: 'g2', message: 'test: cover', reason: '测试补充', paths: ['test/a.test.cjs'] },
      ],
      exclude: [{ path: 'tmp.log', reason: '临时文件', gitignore: true }],
    },
    {
      id: 'p2', kind: 'conflict', path: 'src/a.js', summary: '冲突集中在入口', count: 1,
      decisions: [{ blockId: 0, choice: 'ours', reason: '保留本地实现' }],
    },
    {
      id: 'p3', kind: 'action', actionKey: 'discard', danger: true, needInput: false,
      reason: '清理临时改动', plan: { title: '丢弃改动', scripts: ['git restore .'] },
    },
  ]
  const tree = T.AgentProposalTray({
    t, gitMode: false, proposals,
    onDismiss: id => calls.push(['dismiss', id]),
    onApplyCommits: payload => { calls.push(['commits', payload]); return Promise.resolve({ ok: true }) },
    onApplyConflict: payload => calls.push(['conflict', payload]),
    onApplyAction: p => calls.push(['action', p.id]),
    onOpenAction: p => calls.push(['openAction', p.id]),
    onOpenDiff: path => calls.push(['diff', path]),
    onAppendGitignore: patterns => { calls.push(['gitignore', patterns]); return Promise.resolve({ ok: true }) },
  })
  const text = textOf(tree)
  assert.equal(findAll(tree, n => hasClass(n, 'gg-tray-card')).length, 3)
  assert.match(text, /建议拆成 2 笔提交/)
  assert.match(text, /第 1 笔/)
  assert.match(text, /第 2 笔/)
  assert.match(text, /tmp\.log/)
  assert.match(text, /追加到 \.gitignore/)
  assert.match(text, /一键采纳全部/)
  assert.match(text, /批准执行/)

  await byText(tree, '按顺序一键提交')[0].props.onClick()
  const commitCall = calls.filter(c => c[0] === 'commits').pop()
  assert.equal(commitCall[1].groups.length, 2)
  assert.equal(commitCall[1].groups[0].message, 'feat: ui')

  await byText(tree, '追加到 .gitignore')[0].props.onClick()
  assert.deepEqual(calls.filter(c => c[0] === 'gitignore').pop()[1], ['tmp.log'])

  byText(tree, '去查看并逐块对比')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['diff', 'src/a.js'])
  byText(tree, '批准执行')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['action', 'p3'])
})

test('DiffView：AI 冲突推荐徽标、理由与 custom 融合预览', () => {
  const calls = []
  const d = { blockId: 0, choice: 'custom', customText: 'merged line', reason: '两边都需要' }
  const view = T.DiffView({
    diff: {
      path: 'src/a.js', mode: 'worktree',
      hunks: [{ header: '@@ -1 +1 @@', oldStart: 1, newStart: 1, lines: ['-old', '+new'] }],
    },
    path: 'src/a.js', t, gitMode: false, mode: 'worktree', onDiffMode: () => {}, canStage: true,
    api2: async () => ({ ok: true }), onBack: () => {},
    conflictData: {
      count: 1, text: '<<<<<<< HEAD\nold\n=======\nnew\n>>>>>>> feat',
      blocks: [{ id: 0, startLine: 1, endLine: 5, oursLabel: 'HEAD', theirsLabel: 'feat', oursPreview: 'old', theirsPreview: 'new' }],
    },
    proposal: { id: 'p2', kind: 'conflict', path: 'src/a.js', decisions: [d] },
    onAgentTask: (kind, extra) => calls.push(['agent', kind, extra]),
    onApplyConflict: payload => calls.push(['apply', payload]),
  })
  const text = textOf(view)
  assert.match(text, /AI 推荐：融合代码/)
  assert.match(text, /两边都需要/)
  assert.match(text, /merged line/)
  assert.match(text, /采纳此块/)
  assert.match(text, /一键采纳全部/)
  byText(view, '采纳此块')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['apply', { id: 'p2', path: 'src/a.js', decisions: [d] }])
  byText(view, '让 AI 给出解决选项')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['agent', 'smartConflict', { path: 'src/a.js' }])
})

test('GitGuardPanel：有提议时顶栏下方自动出现托盘', () => {
  const id = 'hub-tray-panel'
  const st = T.storeFor(id)
  st.snap = snap
  st.proposals = [{
    id: 'p1', kind: 'commits', summary: '建议 1 笔',
    groups: [{ message: 'feat: x', paths: ['a.js'] }], exclude: [],
  }]
  const tree = T.GitGuardPanel({ t, ggSessionId: id })
  assert.equal(findAll(tree, n => hasClass(n, 'gg-tray')).length, 1)
  assert.match(textOf(tree), /AI 智能存档方案/)
})

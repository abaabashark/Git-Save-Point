// 方案 A 主菜单大厅：样式分级、HomeHub 三态、专页组件与默认首页。
// 用假 hooks 渲染，只验证结构与文案，不启动真实 React。
const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const clientSrc = readFileSync(join(__dirname, '..', 'client.js'), 'utf8')

function loadClient(hooks = {}, win = {}) {
  let loaded = null
  const window = { __ModuleLoader__: { load(def) { loaded = def } }, ...win }
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    useRef: (v) => ({ current: v }),
    ...hooks,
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
  repo: 'C:/work/repo', root: 'C:/Users/x/default-workspace/dsh-git-save-point', branch: 'main',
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
      t, gitMode: false, snap, aiAvailable: true,
      onQuickSave: () => calls.push(['quick']),
      onStart: (action, input) => calls.push(['start', action, input]),
      onView: view => calls.push(['view', view]),
      onAgentTask: (kind, extra) => calls.push(['agent', kind, extra || {}]),
      ...extra,
    },
  }
}
test('GSP_HUB_CSS: single-column navigation and themed controls', () => {
  const css = T.GSP_HUB_CSS
  assert.equal(typeof css, 'string')
  assert.ok(css.length > 600)
  for (const name of ['gsp-hub-primary', 'gsp-hub-nav', 'gsp-hub-command', 'gsp-hub-pending', 'gsp-tile-go', 'gsp-hub', 'gsp-hero', 'gsp-subbar']) {
    assert.match(css, new RegExp('\\.' + name + '\\b'), name)
  }
  for (const name of ['gsp-tone-save', 'gsp-tone-ai', 'gsp-tone-primary', 'gsp-tone-branch', 'gsp-tone-warn', 'gsp-tone-danger', 'gsp-tone-neutral']) {
    assert.match(css, new RegExp('\\.' + name + '\\b'), name)
  }
  assert.match(css, /color-mix\(in srgb,\s*var\(--gsp-/)
  assert.doesNotMatch(css.replace(/var\([^)]*\)/g, ''), /#[0-9a-fA-F]{3,8}\b/)
  // 注入与导出
  assert.ok(T.GSPStyles().children[0].includes(css))
})

test('GSP_CSS: 紫色/青色语义变量带 DSH 回退', () => {
  assert.match(T.GSP_CSS, /--gsp-purple:\s*var\(--dsw-alias-color-purple-primary\s*,\s*#8250df\)/)
  assert.match(T.GSP_CSS, /--gsp-teal:\s*var\(--dsw-alias-color-cyan-primary\s*,\s*#0e7c86\)/)
})

const primary = tree => buttons(tree).filter(n => hasClass(n, 'gsp-hub-primary'))
const clean = { ...snap, summary: { changed: 0, staged: 0, untracked: 0, conflicts: 0 } }

test('HomeHub keeps six destinations stable and the command entry compact', () => {
  const { props, calls } = homeProps()
  const tree = T.HomeHub(props)
  const nav = findAll(tree, n => n.type === 'nav')[0]
  const links = buttons(nav)
  assert.equal(links.length, 6)
  for (const link of links) {
    assert.equal(findAll(link, n => hasClass(n, 'gsp-tile-go')).length, 1)
    link.props.onClick()
  }
  assert.deepEqual(calls, [
    ['view', 'files'], ['view', 'history'], ['view', 'branches'],
    ['start', 'sync', {}], ['view', 'stash'], ['view', 'recovery'],
  ])
  assert.match(textOf(nav), /↑1 ↓2/)
  byText(tree, '用一句话操作 Git')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['view', 'nl'])
  assert.equal(byText(tree, '撤回改动').length, 0)
  assert.equal(byText(tree, 'AI 审查改动').length, 0)
})

test('HomeHub explains the actual quick-save scope and distinguishes immediate, custom and proposed saves', () => {
  const { props, calls } = homeProps({ latestCommit: { subject: '修复排序', date: '2026-12-07T09:00:00Z' } })
  const tree = T.HomeHub(props)
  assert.match(textOf(tree), /3 个文件有改动/)
  assert.match(textOf(tree), /main/)
  assert.match(textOf(tree), /仅保存 1 个文件的已暂存内容/)
  assert.match(textOf(tree), /修复排序/)
  assert.equal(findAll(tree, n => n.type === 'time')[0].props.dateTime, props.latestCommit.date)
  assert.equal(primary(tree).length, 1)
  assert.match(textOf(primary(tree)[0]), /AI 智能存档/)
  assert.match(textOf(tree), /让 AI 为这 3 个文件分组/)
  primary(tree)[0].props.onClick()
  assert.deepEqual(calls.pop(), ['agent', 'smartSave', {}])
  byText(tree, '快速存档')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['quick'])
  byText(tree, '写存档说明')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['start', 'save', {}])
  const all = T.HomeHub({ ...props, snap: { ...snap, summary: { ...snap.summary, staged: 0 } } })
  assert.match(textOf(all), /保存全部 3 个改动文件/)
  const directories = T.HomeHub({ ...props, snap: { ...snap, summary: { changed: 2, untrackedDirs: 1 } } })
  assert.match(textOf(directories), /为这 2 项改动分组/)
  assert.match(textOf(directories), /含新目录中的文件/)
})

test('HomeHub prioritizes conflicts and reviewable proposals', () => {
  const proposal = { id: 'p', groups: [{}, {}] }
  const { props, calls } = homeProps({ proposal, task: { phase: 'waiting' }, onReviewProposal: p => calls.push(['review', p.id]) })
  const review = T.HomeHub(props)
  assert.match(textOf(primary(review)[0]), /查看存档方案/)
  assert.match(textOf(review), /2 组/)
  primary(review)[0].props.onClick()
  assert.deepEqual(calls.pop(), ['review', 'p'])
  const conflict = T.HomeHub({ ...props, snap: { ...snap, summary: { ...snap.summary, conflicts: 2 } } })
  assert.match(textOf(primary(conflict)[0]), /处理 2 个冲突文件/)
  primary(conflict)[0].props.onClick()
  assert.deepEqual(calls.pop(), ['view', 'files'])
  assert.equal(byText(conflict, '快速存档').length, 0)
})

test('HomeHub explains waiting, delay and failure and keeps manual saves available', () => {
  const { props, calls } = homeProps()
  for (const [phase, expected] of [['sending', /正在发送/], ['waiting', /等待 AI/], ['delayed', /暂未返回/]]) {
    const tree = T.HomeHub({ ...props, task: { phase } })
    assert.match(textOf(findAll(tree, n => n.props && n.props.role === 'status')[0]), expected)
    assert.match(textOf(tree), /当前对话/)
    assert.equal(byText(tree, '让 AI 为这').length, 0)
    assert.equal(byText(tree, '重新请求分组').length, phase === 'delayed' ? 1 : 0)
    byText(tree, '写存档说明')[0].props.onClick()
    assert.deepEqual(calls.pop(), ['start', 'save', {}])
  }
  const failed = T.HomeHub({ ...props, task: { phase: 'failed', text: '会话连接已断开' } })
  assert.match(textOf(failed), /会话连接已断开/)
  primary(failed)[0].props.onClick()
  assert.deepEqual(calls.pop(), ['quick'])
  byText(failed, '重新请求分组')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['agent', 'smartSave', {}])
  const offline = T.HomeHub({ ...props, aiAvailable: false })
  assert.match(textOf(primary(offline)[0]), /快速存档/)
  assert.match(textOf(offline), /无法使用 AI 分组/)
  assert.equal(byText(offline, '重新请求分组').length, 0)
  const disconnected = T.HomeHub({ ...props, aiAvailable: false, aiUnavailableReason: '连接会话后即可分组' })
  assert.match(textOf(disconnected), /连接会话后即可分组/)
})

test('HomeHub sends clean worktrees to history or to a sync preview when ahead', () => {
  const { props, calls } = homeProps({ snap: clean })
  const ahead = T.HomeHub(props)
  assert.match(textOf(ahead), /工作区干净/)
  assert.equal(byText(ahead, '快速存档').length, 0)
  primary(ahead)[0].props.onClick()
  assert.deepEqual(calls.pop(), ['start', 'sync', {}])
  const history = T.HomeHub({ ...props, snap: { ...clean, aheadBehind: null } })
  primary(history)[0].props.onClick()
  assert.deepEqual(calls.pop(), ['view', 'history'])
})

test('HomeHub renders an active action or result in place and keeps repository navigation', () => {
  const { props } = homeProps({ feedback: { type: 'div', props: {}, children: ['Review this action'] } })
  const tree = T.HomeHub(props)
  assert.equal(primary(tree).length, 0)
  assert.match(textOf(tree), /Review this action/)
  assert.equal(buttons(findAll(tree, n => n.type === 'nav')[0]).length, 6)
})

test('AI 智能存档在两种模式和各种仓库状态下都有唯一的同名入口', () => {
  const { props, calls } = homeProps()
  for (const gitMode of [false, true]) {
    for (const [extra, disabled, explanation] of [
      [{}, false, /分组/],
      [{ snap: clean }, true, /没有待存档的改动/],
      [{ aiAvailable: false }, true, /无法使用 AI/],
      [{ snap: { ...snap, summary: { ...snap.summary, conflicts: 1 } } }, true, /解决文件冲突后/],
      [{ task: { phase: 'waiting' } }, true, /等待 AI/],
      [{ saving: true }, true, /正在存档/],
      [{ confirming: true, feedback: '确认执行' }, true, /完成或取消/],
      [{ feedback: '已完成' }, false, /分组/],
    ]) {
      const tree = T.HomeHub({ ...props, gitMode, ...extra })
      const entries = byText(tree, 'AI 智能存档')
      assert.equal(entries.length, 1)
      assert.equal(entries[0].props.disabled, disabled)
      assert.match(textOf(tree), explanation)
      if (!disabled) {
        entries[0].props.onClick()
        assert.deepEqual(calls.pop(), ['agent', 'smartSave', {}])
      }
    }
    const review = T.HomeHub({ ...props, gitMode, aiAvailable: false, proposal: { id: 'ready', groups: [] },
      onReviewProposal: p => calls.push(['review', p.id]) })
    byText(review, 'AI 智能存档')[0].props.onClick()
    assert.deepEqual(calls.pop(), ['review', 'ready'])
  }
})

test('FilesPanel places AI review and guarded discard next to the affected files', () => {
  const { props, calls } = homeProps({ selected: new Set() })
  const tree = T.FilesPanel(props)
  byText(tree, 'AI 审查改动')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['agent', 'reviewChanges', {}])
  assert.equal(byText(tree, '撤回改动').length, 0)
  const picked = T.FilesPanel({ ...props, selected: new Set(['foo.js']) })
  byText(picked, '丢弃改动')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['start', 'discard', {}])
  assert.equal(byText(T.FilesPanel({ ...props, aiAvailable: false }), 'AI 审查改动').length, 0)
  assert.equal(byText(T.FilesPanel({ ...props, task: { phase: 'waiting' } }), 'AI 审查改动')[0].props.disabled, false)
})

test('FilesPanel 的存入草稿入口先打开草稿箱，让用户挑文件', () => {
  const { props, calls } = homeProps()
  const tree = T.FilesPanel(props)
  byText(tree, '收进草稿箱')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['view', 'stash'])
})

test('SubpageBar：返回、标题与右侧插槽', () => {
  const tree = T.SubpageBar({ t, title: '改动文件', onBack: () => {}, right: { type: 'button', props: {}, children: ['右侧'] } })
  const text = textOf(tree)
  assert.match(text, /主菜单/)
  assert.match(text, /改动文件/)
  assert.match(text, /右侧/)
  assert.ok(hasClass(tree, 'gsp-subbar'))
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
  assert.ok(buttons(tree).some(n => hasClass(n, 'gsp-tone-save')))
  assert.ok(buttons(tree).some(n => hasClass(n, 'gsp-tone-danger')))
  assert.doesNotMatch(text, /home\.[a-z]/i)
})

test('NlPanel：输入框 + 四个快捷口语胶囊', () => {
  const tree = T.NlPanel({ t, gitMode: false, api2: () => Promise.resolve({ ok: true }), onStart: () => {}, onView: () => {} })
  const text = textOf(tree)
  for (const phrase of ['存个档', '新建分支', '同步远程', '先收进草稿箱']) assert.match(text, new RegExp(phrase))
  const chips = findAll(tree, n => /gsp-quick/.test(cls(n)))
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

test('GitSavePointPanel 默认落在大厅', () => {
  assert.match(clientSrc, /useState\('home'\)/)
  const st = T.storeFor('hub-default-home')
  st.snap = snap
  const tree = T.GitSavePointPanel({ t, gspSessionId: 'hub-default-home' })
  const text = textOf(tree)
  assert.match(text, /工作区干净|处改动待存档|快速存档/)
  assert.ok(findAll(tree, n => hasClass(n, 'gsp-hero')).length >= 1)
  assert.equal(findAll(tree, n => hasClass(n, 'gsp-nav')).length, 0)
})

test('HomeHub：AI 改码护栏的二次确认与恢复点', () => {
  const { calls, props } = homeProps({
    latestAgentRecovery: { id: 'r1', label: 'AI 改码前', createdAt: Date.UTC(2026, 11, 7, 8, 0, 0) },
    onRestoreRecovery: r => calls.push(['restore', r.id]),
  })
  const tree = T.HomeHub(props)
  const text = textOf(tree)
  assert.match(text, /AI 改码前已自动备份/)
  assert.ok(findAll(tree, n => hasClass(n, 'gsp-guard')).length === 1)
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
  assert.equal(findAll(tree, n => hasClass(n, 'gsp-tray-card')).length, 3)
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

function statefulPanel(id) {
  const slots = []
  let cursor = 0
  const panel = loadClient({
    useState(init) {
      const slot = cursor++
      if (!(slot in slots)) slots[slot] = typeof init === 'function' ? init() : init
      return [slots[slot], value => { slots[slot] = typeof value === 'function' ? value(slots[slot]) : value }]
    },
  }).__test
  const render = () => {
    cursor = 0
    return panel.GitSavePointPanel({ t, gspSessionId: id })
  }
  const st = panel.storeFor(id)
  return { render, st }
}

test('GitSavePointPanel：首次同步填写地址后，远端收到本地提交', async ctx => {
  const H = require('./helpers.cjs')
  const root = H.makeRepo()
  const remote = H.makePlainDir()
  ctx.after(() => { H.cleanup(root); H.cleanup(remote) })
  H.gitSync(remote, ['init', '--bare', '-q'])
  H.gitSync(root, ['checkout', '-qb', 'first-publish'])
  H.writeFile(root, 'note.txt', 'hello')
  H.gitSync(root, ['add', 'note.txt'])
  H.gitSync(root, ['commit', '-qm', 'first save'])

  const host = await import('../index.js')
  let route
  host.apply({
    sessions: { get: () => undefined },
    workingDirectory: { defaultDirectory: root },
    connection: { fetch: { register(spec) { route = spec } } },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') ctx.after(dispose) },
  })
  ctx.mock.method(globalThis, 'fetch', (_url, init) => route.fetch({ json: async () => JSON.parse(init.body) }))

  const { render, st } = statefulPanel('first-sync')
  st.snap = { ...snap, root, branch: 'first-publish', aheadBehind: null, remotes: [] }
  await byText(render(), '同步远程')[0].props.onClick()
  const url = findAll(render(), n => n.type === 'input' && n.props.placeholder?.startsWith('https://github.com'))[0]
  url.props.onChange({ target: { value: remote } })
  const confirm = buttons(render()).find(n => hasClass(n, 'gsp-go'))
  assert.equal(confirm.props.disabled, false)
  await confirm.props.onClick()
  const head = H.gitSync(root, ['rev-parse', 'HEAD']).trim()
  assert.equal(H.gitSync(remote, ['for-each-ref', '--format=%(objectname)', 'refs/heads/first-publish']).trim(), head)
  assert.equal(H.gitSync(root, ['rev-parse', '--abbrev-ref', '@{u}']).trim(), 'origin/first-publish')
})

test('GitSavePointPanel：主菜单通过查看入口打开存档方案', () => {
  const { render, st } = statefulPanel('hub-tray-panel')
  st.snap = snap
  st.proposals = [{
    id: 'p1', kind: 'commits', summary: '建议 1 笔',
    groups: [{ message: 'feat: x', paths: ['a.js'] }], exclude: [],
  }]
  const tree = render()
  assert.equal(findAll(tree, n => hasClass(n, 'gsp-tray')).length, 0)
  byText(tree, '查看存档方案')[0].props.onClick()
  const review = render()
  assert.equal(findAll(review, n => hasClass(n, 'gsp-tray')).length, 1)
  assert.match(textOf(review), /建议 1 笔/)
})

test('GitSavePointPanel keeps a pending conflict review accessible on the home page', () => {
  const id = 'hub-conflict-tray'
  const st = T.storeFor(id)
  st.snap = snap
  st.proposals = [{ id: 'p1', kind: 'conflict', path: 'config.js', decisions: [] }]
  const tree = T.GitSavePointPanel({ t, gspSessionId: id })
  assert.equal(findAll(tree, n => hasClass(n, 'gsp-tray')).length, 1)
  assert.match(textOf(tree), /config\.js/)
})

test('慢速存档在首页和输入框两处立即反馈，连续点击只提交一次', async ctx => {
  const client = loadClient().__test
  const props = { t, gspSessionId: 'slow-save' }
  const st = client.storeFor(props.gspSessionId)
  st.snap = snap
  let finish
  let executions = 0
  ctx.mock.method(globalThis, 'fetch', async (_url, init) => {
    const action = JSON.parse(init.body).action
    if (action === 'snapshot') {
      return { ok: true, json: async () => ({ ok: true, snapshot: clean }) }
    }
    // 存档前的防踩坑安检是独立只读请求：立即放行，仍只统计真正的存档提交。
    if (action === 'preSaveCheck') {
      return { ok: true, json: async () => ({ ok: true, safe: true, warnings: [] }) }
    }
    executions++
    return new Promise(resolve => { finish = () => resolve({
      ok: true, json: async () => ({ ok: true, result: { ok: true }, snapshot: clean }),
    }) })
  })
  const panel = () => client.GitSavePointPanel(props)
  const banner = () => client.PendingBanner(props, { current: null })
  const quick = byText(panel(), '快速存档')[0]
  const dock = byText(banner(), '快速存档')[0]
  const first = quick.props.onClick()
  const second = dock.props.onClick()
  const third = quick.props.onClick()
  assert.equal(byText(panel(), '正在存档')[0].props.disabled, true)
  assert.match(textOf(panel()), /请稍候，无需再次点击/)
  assert.equal(byText(banner(), '快速存档')[0].props.disabled, true)
  assert.match(textOf(banner()), /正在存档/)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(executions, 1)
  finish()
  await Promise.all([first, second, third])
  assert.equal(st.pending.size, 0)
  assert.match(textOf(banner()), /已存档/)
})

test('计划预览从第一次点击起显示忙碌；断线后释放按钮并允许重新发送', async ctx => {
  const client = loadClient().__test
  const props = { t, gspSessionId: 'slow-preview' }
  client.storeFor(props.gspSessionId).snap = snap
  let finish
  let calls = 0
  ctx.mock.method(globalThis, 'fetch', () => {
    calls++
    return new Promise((resolve, reject) => { finish = () => reject(new Error('offline')) })
  })
  const render = () => client.GitSavePointPanel(props)
  const sync = byText(render(), '同步远程')[0]
  const first = sync.props.onClick()
  const repeat = sync.props.onClick()
  assert.equal(first, repeat)
  assert.equal(byText(render(), '正在准备操作预览')[0].props.disabled, true)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls, 1)
  finish()
  await first
  assert.match(textOf(render()), /未能生成预览，可以重试/)
  assert.equal(byText(render(), '同步远程')[0].props.disabled, false)
  const retry = byText(render(), '重试预览')[0].props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls, 2)
  finish()
  await retry
})

test('HomeHub 与 FilesPanel 挂载随手问 AI 栏，芯片带上当前页面上下文', () => {
  const asked = []
  const props = homeProps().props
  const home = T.HomeHub({ ...props, snap, onAskContext: (q, view) => asked.push([q, view]) })
  assert.ok(findAll(home, n => hasClass(n, 'gsp-aibar')).length >= 1)
  assert.match(textOf(home), /问 AI/)
  assert.match(textOf(home), /⑂ main/)
  const chip = byText(home, '这轮改动会影响哪些功能？')[0]
  assert.ok(chip)
  chip.props.onClick()
  assert.deepEqual(asked, [['这轮改动会影响哪些功能？', 'home']])

  const files = T.FilesPanel({
    ...props, selected: new Set(['a.js']), onAskContext: (q, view) => asked.push([q, view]),
  })
  assert.match(textOf(files), /已附带 1 个选中文件/)
  const filesChip = byText(files, '检查漏改的关联文件')[0]
  filesChip.props.onClick()
  assert.deepEqual(asked[1], ['检查漏改的关联文件', 'files'])
})

test('AgentGuard 绿条带紧凑的“总结刚才改了啥”，触发本轮战报', () => {
  const calls = []
  const tree = T.AgentGuard({
    t, recovery: { label: '存档点 A', createdAt: Date.now() },
    onRestore: () => {}, onSummarize: () => calls.push('summarize'),
  })
  const button = byText(tree, '总结刚才改了啥')[0]
  assert.ok(button)
  button.props.onClick()
  assert.deepEqual(calls, ['summarize'])
  const home = T.HomeHub({
    ...homeProps().props, snap,
    latestAgentRecovery: { label: '存档点 A', createdAt: Date.now() },
    onAiTask: (kind, extra) => calls.push([kind, extra || {}]),
  })
  byText(home, '总结刚才改了啥')[0].props.onClick()
  assert.deepEqual(calls[1], ['summarizeAgentTurn', {}])
})

test('存档回执丢失时提示核对，刷新结果不会再次提交', async ctx => {
  const client = loadClient().__test
  const props = { t, gspSessionId: 'lost-save-receipt' }
  client.storeFor(props.gspSessionId).snap = snap
  let executions = 0
  ctx.mock.method(globalThis, 'fetch', async (_url, init) => {
    if (JSON.parse(init.body).action === 'execute') {
      executions++
      throw new Error('offline')
    }
    return { ok: true, json: async () => ({ ok: true, snapshot: clean }) }
  })
  const panel = () => client.GitSavePointPanel(props)
  const banner = () => client.PendingBanner(props, { current: null })
  await byText(banner(), '快速存档')[0].props.onClick()
  assert.match(textOf(banner()), /执行结果待确认/)
  assert.match(textOf(panel()), /没有收到操作结果/)
  assert.equal(byText(banner(), '快速存档').length, 0)
  await byText(panel(), '刷新查看结果')[0].props.onClick()
  assert.match(textOf(panel()), /已刷新仓库状态/)
  assert.equal(executions, 1)
})

test('CommitStylePicker 与 SettingsPanel：四预设 + 自定义规范可切换并保存', async () => {
  const saved = []
  const picker = T.CommitStylePicker({
    t,
    style: 'zh-summary',
    custom: '',
    onSave: patch => { saved.push(patch); return Promise.resolve({ ok: true }) },
  })
  const pt = textOf(picker)
  for (const label of ['中文摘要', 'Conventional (英文)', 'Conventional (中文)', 'Emoji 前缀', '自定义']) {
    assert.match(pt, new RegExp(label.replace(/[()]/g, '\\$&')))
  }
  await byText(picker, 'Conventional (英文)')[0].props.onClick()
  assert.deepEqual(saved.pop(), { commitStyle: 'conventional-en' })

  const customPicker = T.CommitStylePicker({
    t,
    style: 'custom',
    custom: '[前端]',
    onSave: patch => { saved.push(patch); return Promise.resolve({ ok: true }) },
  })
  const input = findAll(customPicker, n => n.type === 'input')[0]
  assert.equal(input.props.value, '[前端]')
  await byText(customPicker, '保存规范')[0].props.onClick()
  assert.deepEqual(saved.pop(), { commitStyle: 'custom', commitStyleCustom: '[前端]' })

  const calls = []
  const settings = T.SettingsPanel({
    t, gitMode: false, autoCp: true,
    commitStyle: 'conventional-zh', commitStyleCustom: '',
    onToggleAutoCp: v => calls.push(['auto', v]),
    onSaveStyle: patch => { calls.push(['style', patch]); return Promise.resolve({ ok: true }) },
    onOpenRepo: () => {}, onStart: () => {}, onView: () => {},
  })
  assert.match(textOf(settings), /提交说明风格/)
  await byText(settings, 'Emoji 前缀')[0].props.onClick()
  assert.deepEqual(calls.pop(), ['style', { commitStyle: 'gitmoji' }])
})

test('ActionCard 与 CommitProposalCard：随处可见当前风格并可一键按新风格重写', () => {
  const refined = []
  const actionTree = T.ActionCard({
    flow: { actionKey: 'save', input: {}, plan: { title: '保存当前进度', scripts: ['git commit'] } },
    t, gitMode: false, snap,
    api2: async () => ({ ok: true }),
    onInput: () => {}, onConfirm: () => {}, onCancel: () => {},
    commitStyle: 'conventional-en', commitStyleCustom: '',
    onSaveStyle: () => Promise.resolve({ ok: true }),
  })
  assert.match(textOf(actionTree), /当前风格：Conventional \(英文\)/)
  assert.ok(byText(actionTree, '切换风格').length === 1)

  const propTree = T.CommitProposalCard({
    p: { id: 'p1', kind: 'commits', summary: '建议 1 笔', groups: [{ message: '旧说明', paths: ['a.js'] }] },
    t, gitMode: false,
    onApply: () => Promise.resolve({ ok: true }),
    onDismiss: () => {},
    onRefine: payload => refined.push(payload),
    commitStyle: 'conventional-en', commitStyleCustom: '',
    onSaveStyle: () => Promise.resolve({ ok: true }),
  })
  assert.match(textOf(propTree), /当前风格：Conventional \(英文\)/)
  byText(propTree, '按当前风格重写')[0].props.onClick()
  assert.equal(refined.length, 1)
  assert.equal(refined[0].proposalId, 'p1')
  assert.equal(refined[0].proposalType, 'commits')
})

test('底栏布局：根容器纵向分栏，内容区独立滚动，开关不会被内容覆盖', () => {
  const rule = sel => {
    const m = clientSrc.match(new RegExp(sel.replace('.', '\\.') + '\\{([^}]*)\\}'))
    assert.ok(m, '找不到 ' + sel + ' 样式')
    return m[1]
  }
  const root = rule('.gsp-root')
  assert.match(root, /display:flex/)
  assert.match(root, /flex-direction:column/)
  assert.match(root, /height:100%/)
  assert.match(root, /min-height:0/)

  const body = rule('.gsp-body')
  assert.match(body, /flex:1/)
  assert.match(body, /min-height:0/)
  assert.match(body, /overflow-y:auto/)

  for (const sel of ['.gsp-subpage', '.gsp-hub']) {
    assert.match(rule(sel), /flex:1/, sel + ' 必须占满剩余高度')
    assert.match(rule(sel), /min-height:0/, sel + ' 必须允许收缩，否则长列表会把底栏顶出去')
  }

  const bar = rule('.gsp-modebar')
  assert.match(bar, /flex-shrink:0/, '底栏不能被内容压缩')
  assert.match(bar, /margin-top:auto/, '内容不足一屏时底栏也要贴底，位置不跳')
  assert.match(bar, /border-top:1px solid var\(--gsp-border\)/, '底栏要有独立上边界')
  assert.doesNotMatch(bar, /position:(?:absolute|fixed)/, '底栏必须在文档流里，不能悬浮')
  assert.doesNotMatch(rule('.gsp-mode'), /position:(?:absolute|fixed)/, '开关自身不能悬浮')
})

test('模式开关固定在每个页面底部：单页临时覆盖，切页回全局，保护设置改全局', () => {
  const mem = new Map()
  const storage = {
    getItem: key => (mem.has(key) ? mem.get(key) : null),
    setItem: (key, value) => { mem.set(key, String(value)) },
  }
  // 极简有状态 hooks：只在本测试里让 useState/useRef 跨重渲染保留，useEffect 不启动轮询。
  const slots = []
  let cursor = 0
  const hooks = {
    useState(init) {
      const i = cursor++
      if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init
      return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next }]
    },
    useRef(init) {
      const i = cursor++
      if (!(i in slots)) slots[i] = { current: init }
      return slots[i]
    },
    useMemo(fn) { return fn() },
    useCallback(fn) { return fn },
    useEffect() {},
  }
  const client = loadClient(hooks, { localStorage: storage }).__test
  const sid = 'mode-scope-test'
  client.storeFor(sid).snap = {
    ...snap,
    summary: { changed: 0, staged: 0, untracked: 0, conflicts: 0 },
  }
  const render = () => {
    cursor = 0
    return client.GitSavePointPanel({ t, gspSessionId: sid })
  }
  let tree = render()
  const modeButtons = () => findAll(tree, n => n.type === 'button' && hasClass(n, 'gsp-mode-btn'))
  const modeBox = () => findAll(tree, n => hasClass(n, 'gsp-mode'))[0]
  const bar = () => findAll(tree, n => hasClass(n, 'gsp-modebar'))[0]
  const root = () => findAll(tree, n => n.type === 'div' && hasClass(n, 'gsp-root'))[0]

  assert.equal(modeButtons().length, 2)
  assert.ok(hasClass(modeButtons()[0], 'gsp-on'))
  assert.equal(hasClass(modeButtons()[1], 'gsp-on'), false)
  assert.equal(byText(tree, '自然语言').length, 1)
  assert.match(modeBox().props.title, /当前页面/)
  assert.match(modeButtons()[1].props.title, /当前页面/)
  assert.equal(root().children[root().children.length - 1], bar())

  // 子页面也保留同一底栏：进入「改动文件」再返回大厅
  const nav = findAll(tree, n => n.type === 'nav')[0]
  buttons(nav)[0].props.onClick()
  tree = render()
  assert.ok(bar())
  assert.equal(root().children[root().children.length - 1], bar(), '子页面底栏仍是根容器的最后一个子元素')
  assert.equal(findAll(bar(), n => n.type === 'button' && hasClass(n, 'gsp-mode-btn')).length, 2)
  assert.equal(modeButtons().length, 2)
  assert.ok(byText(tree, '主菜单').length > 0)
  byText(tree, '主菜单')[0].props.onClick()
  tree = render()

  // 非保护设置页：只写临时覆盖，当前页立即切到 Git 文案，不碰持久化
  const homePlainText = textOf(tree)
  assert.doesNotMatch(homePlainText, /git status|git log --graph/)
  modeButtons()[1].props.onClick()
  tree = render()
  assert.ok(hasClass(modeButtons()[1], 'gsp-on'))
  assert.match(textOf(tree), /git status|git log --graph/)
  assert.match(modeBox().props.title, /当前页面/)
  assert.equal(storage.getItem(client.MODE_STORAGE_KEY), null)

  // 切到保护设置页：临时覆盖清空，自动同步回全局 plain
  findAll(tree, n => n.type === 'button' && n.props.title === t('home.settings'))[0].props.onClick()
  tree = render()
  assert.match(textOf(tree), /保护设置/)
  assert.ok(hasClass(modeButtons()[0], 'gsp-on'))
  assert.equal(hasClass(modeButtons()[1], 'gsp-on'), false)
  assert.match(modeBox().props.title, /所有页面/)
  assert.match(modeButtons()[1].props.title, /所有页面/)
  assert.equal(root().children[root().children.length - 1], bar(), '保护设置页底栏位置不变')

  // 保护设置页：改全局并持久化，切页后仍是 Git 模式
  modeButtons()[1].props.onClick()
  tree = render()
  assert.match(textOf(tree), /配置 Config/)
  assert.ok(hasClass(modeButtons()[1], 'gsp-on'))
  assert.equal(storage.getItem(client.MODE_STORAGE_KEY), 'git')

  byText(tree, '主菜单')[0].props.onClick()
  tree = render()
  assert.ok(hasClass(modeButtons()[1], 'gsp-on'))
  assert.match(textOf(tree), /git status|git log --graph/)
})

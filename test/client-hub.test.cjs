// 三视图工作台的交互、存档面板路由与既有 Git 确认流程。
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
  summary: { changed: 3, staged: 1, untracked: 1, conflicts: 0, files: 3, saveToken: 'view-1' },
  stats: { adds: 10, dels: 2 },
  aheadBehind: { ahead: 1, behind: 2 },
  timestamp: '2026-12-07T08:00:00Z',
  tree: { name: '', path: '', kind: 'dir', children: [] },
}

const clean = { ...snap, summary: { changed: 0, staged: 0, untracked: 0, conflicts: 0 } }
const pick = (tree, name) => findAll(tree, n => hasClass(n, name))[0]
const tab = (tree, label) => buttons(tree).find(b => b.props.role === 'tab' && textOf(b) === label)
const dialog = tree => findAll(tree, n => n.props?.role === 'dialog')[0]
const byLabel = (tree, label) => findAll(tree, n => n.props?.['aria-label'] === label)[0]
const inputAction = tree => pick(tree, 'gsp-dock-run')
const input = tree => findAll(tree, n => n.type === 'input' && n.props.list)[0]

test('工作台的顶栏、分段、存档坞、兜底条与文件树共用阶段一的主题令牌', () => {
  const css = T.GSPStyles().children[0]
  for (const name of ['gsp-head', 'gsp-tabs', 'gsp-command-dock', 'gsp-guard', 'gsp-files', 'gsp-popover', 'gsp-hub-primary']) {
    assert.ok(css.includes('.' + name))
  }
  assert.match(css, /header\.gsp-head\{[^}]*height:40px/)
  assert.doesNotMatch(css, /\.gsp-modebar|\.gsp-hub-nav|#[0-9a-f]{3,8}\b/i)
  assert.match(css, /--gsp-purple:\s*color-mix\(in srgb,\s*var\(--dsw-alias-chart-tools,/)
  assert.match(css, /--gsp-teal:\s*var\(--dsw-alias-color-cyan-primary,\s*color-mix\(/)
})

test('智能存档面板的首个主按钮发起 AI 智能存档，第二个快速存档，最后切换风格', () => {
  for (const [lang, title, smartName, quickName] of [
    ['zh', '智能存档面板', 'AI 智能存档', '快速存档'],
    ['en', 'Smart save panel', 'AI smart save', 'Quick save'],
  ]) {
    const tr = key => T.DICTS[lang][key]
    for (const gitMode of [false, true]) {
      const calls = []
      const tree = T.CommandDock({ t: tr, gitMode, snap, aiAvailable: true, proposals: [], draft: { text: '', mode: 'auto' },
        onAgentTask: (kind, args) => calls.push([kind, args]), onQuickSave: () => calls.push(['quick']) })
      assert.equal(tree.props['aria-label'], title)
      assert.equal(textOf(pick(tree, 'gsp-dock-heading').children[0]), title)
      const [smart, quick, style] = pick(tree, 'gsp-dock-actions').children
      assert.equal(textOf(smart).trim(), smartName)
      assert.equal(smart.props['aria-label'], smartName)
      assert.ok(hasClass(smart, 'gsp-hub-primary'))
      assert.equal(textOf(quick).trim(), gitMode ? tr('hub.quick.git') : quickName)
      assert.ok(!hasClass(quick, 'gsp-hub-primary'))
      assert.equal(style.type, T.CommitStyleQuickBar)
      smart.props.onClick()
      quick.props.onClick()
      assert.deepEqual(calls, [['smartSave', {}], ['quick']])
    }
  }
})

test('三主视图直接切换，保险箱记住子页，设置返回原页，Diff 返回工作区', () => {
  const { st, render, mounted } = statefulPanel('workbench-tabs')
  const file = { name: 'a.js', path: 'a.js', state: 'modified', type: 'file' }
  st.snap = { ...snap, tree: { type: 'dir', summary: { files: 2 }, children: [file, { ...file, name: 'b.js', path: 'b.js', state: 'clean' }] } }
  const view = tree => tree.children.find(n => n?.props?.role === 'tabpanel').props['data-view']
  let tree = render()
  assert.deepEqual(buttons(pick(tree, 'gsp-tabs')).map(textOf), ['工作区', '时光机', '保险箱'])
  assert.equal(view(tree), 'workspace')
  assert.ok(mounted.has('CommandDock') && mounted.has('FilesPanel'))
  assert.equal(findAll(tree, n => n.type === 'input' && n.props.type !== 'checkbox').length, 1)
  assert.match(textOf(tree), /a\.js/)
  assert.doesNotMatch(textOf(tree), /b\.js|返回主菜单/)
  byText(tree, '全部文件')[0].props.onClick()
  tree = render()
  assert.match(textOf(tree), /b\.js/)
  assert.equal(textOf(pick(pick(tree, 'gsp-files-head'), 'gsp-chip')), '2')
  byText(tree, 'a.js')[0].props.onClick({ stopPropagation() {} })
  tree = render()
  assert.ok(mounted.has('DiffView'))
  byText(tree, '返回工作区')[0].props.onClick()
  tab(render(), '时光机').props.onClick()
  tree = render()
  assert.equal(view(tree), 'history')
  assert.ok(mounted.has('CommitGraph'))
  tab(tree, '保险箱').props.onClick()
  tree = render()
  assert.ok(mounted.has('StashPanel'))
  tab(tree, '安全恢复点').props.onClick()
  tree = render()
  assert.ok(mounted.has('RecoveryPanel'))
  assert.ok(byText(tree, t('home.recovery.add')).length)
  byLabel(tree, t('home.settings')).props.onClick()
  byText(render(), '返回保险箱')[0].props.onClick()
  assert.equal(tab(render(), '安全恢复点').props['aria-selected'], true)
  tab(render(), '工作区').props.onClick()
  assert.equal(view(render()), 'workspace')
})

test('一级与二级分段支持方向键、首末键与循环焦点', () => {
  for (const items of [['workspace', 'history', 'vault'], ['stash', 'recovery']]) {
    const selected = [], focus = []
    const tree = T.SegmentedTabs({ items, t, id: 'test', active: items[0], onChange: x => selected.push(x) })
    const elements = buttons(tree)
    const parentElement = { children: elements.map((_, i) => ({ focus: () => focus.push(items[i]) })) }
    for (const [index, key, expected] of [[0, 'ArrowLeft', items.at(-1)], [items.length - 1, 'ArrowRight', items[0]],
      [0, 'End', items.at(-1)], [1, 'Home', items[0]]]) {
      let prevented = false
      elements[index].props.onKeyDown({ key, currentTarget: { parentElement }, preventDefault() { prevented = true } })
      assert.equal(prevented, true)
      assert.equal(selected.at(-1), expected)
      assert.equal(focus.at(-1), expected)
    }
  }
})

test('分支弹层按所点分支发起预览，保留切换提示与操作确认', async ctx => {
  const calls = []
  ctx.mock.method(globalThis, 'fetch', async (_url, init) => {
    const body = JSON.parse(init.body)
    calls.push(body)
    const data = body.action === 'branchSwitchHint' ? { hint: { dirty: true, changed: 3 } } : { plan: { ok: true, scripts: [] } }
    return { ok: true, json: async () => ({ ok: true, ...data }) }
  })
  for (const [label, action, target] of [['切换 · fix/b', 'switchBranch', 'fix/b'], ['新建分支', 'branch'],
    ['合并分支 · fix/b', 'merge', 'fix/b'], ['删除分支 · feat/a', 'branchDelete', 'feat/a']]) {
    const { st, render, mounted } = statefulPanel('branch-' + action)
    st.snap = snap
    tab(render(), '时光机').props.onClick()
    pick(render(), 'gsp-branch-pill').props.onClick()
    const tree = render()
    assert.equal(pick(tree, 'gsp-branch-pill').props['aria-expanded'], true)
    assert.ok(mounted.has('CommitGraph'))
    assert.ok(textOf(dialog(tree)).includes('main'))
    assert.equal(byLabel(dialog(tree), '删除分支 · main'), undefined)
    const control = byLabel(dialog(tree), label) || byText(dialog(tree), label)[0]
    await control.props.onClick()
    const preview = render()
    assert.equal(dialog(preview), undefined)
    assert.ok(mounted.has('CommitGraph') && mounted.has('ActionCard'))
    const last = calls.filter(c => c.action === 'plan').at(-1)
    assert.equal(last.actionKey, action)
    assert.deepEqual(last.input, target ? { branchName: target } : {})
    if (action === 'switchBranch') assert.ok(calls.some(c => c.action === 'branchSwitchHint' && c.branchName === target))
    assert.equal(calls.some(c => c.action === 'execute'), false)
  }
})

test('智能存档面板保留存档范围、提交选项和分组状态，干净与冲突时禁止存档', () => {
  const { render, st } = statefulPanel('dock-status')
  st.snap = snap
  assert.match(textOf(render()), /仅保存 1 个文件的已暂存内容/)
  st.snap = { ...snap, summary: { changed: 3, staged: 0 } }
  assert.match(textOf(render()), /保存全部 3 个改动文件/)
  st.snap = { ...snap, summary: { changed: 2, untrackedDirs: 1 } }
  assert.match(textOf(render()), /含新目录中的文件/)
  assert.equal(byText(render(), t('bench.options')).length, 1)
  for (const [phase, match] of [['sending', /正在发送/], ['waiting', /等待 AI/], ['delayed', /暂未返回/], ['failed', /连接已断开/]]) {
    st.saveTask = { phase, text: '连接已断开' }
    const tree = render()
    assert.equal(inputAction(tree).props.disabled, false)
    assert.match(textOf(pick(tree, 'gsp-dock-status')), match)
  }
  st.saveTask = null
  st.snap = clean
  assert.equal(inputAction(render()).props.disabled, true)
  assert.equal(pick(render(), 'gsp-hub-primary').props.disabled, true)
  st.snap = { ...snap, summary: { ...snap.summary, conflicts: 1 }, entries: [{ path: 'conflict.js', state: 'conflict' }], headState: { mode: 'merging' } }
  let tree = render()
  assert.equal(inputAction(tree).props.disabled, true)
  assert.ok(pick(tree, 'gsp-rescue') && pick(tree, 'gsp-conflict-alert'))
  assert.equal(findAll(pick(tree, 'gsp-dock-chips'), n => n.type === 'button').length, 3)
  byText(tree, '处理第一个冲突')[0].props.onClick()
  tree = render()
  assert.match(textOf(tree), /conflict\.js/)
  assert.ok(byText(tree, '返回工作区').length)
})

test('智能存档面板的快速存档和按说明存档均先安检，取消不提交，确认沿用输入的说明', async ctx => {
  const calls = []
  ctx.mock.method(globalThis, 'fetch', async (_url, init) => {
    const body = JSON.parse(init.body)
    calls.push(body)
    const data = body.action === 'preSaveCheck' ? { safe: false, token: 'tree-1', warnings: [{ path: 'build/cache.tmp', category: 'junk' }] }
      : body.action === 'snapshot' ? { snapshot: snap } : { result: { ok: true } }
    return { ok: true, json: async () => ({ ok: true, ...data }) }
  })
  const { render, st } = statefulPanel('dock-save')
  st.snap = snap
  await inputAction(render()).props.onClick()
  let tree = render()
  byText(pick(tree, 'gsp-safety'), t('safety.cancel'))[0].props.onClick()
  assert.equal(calls.some(c => c.action === 'execute'), false)
  input(render()).props.onChange({ target: { value: 'fix: keep the selected files' } })
  tree = render()
  assert.match(textOf(inputAction(tree)), /按说明存档/)
  await inputAction(tree).props.onClick()
  await byText(pick(render(), 'gsp-safety'), t('safety.force'))[0].props.onClick()
  assert.equal(calls.filter(c => c.action === 'preSaveCheck').length, 2)
  assert.equal(calls.find(c => c.action === 'preSaveCheck').expectedToken, 'view-1')
  assert.equal(calls.find(c => c.action === 'execute').token, 'tree-1')
  assert.equal(calls.find(c => c.action === 'execute').riskConfirmed, true)
  assert.deepEqual(calls.filter(c => c.action === 'execute').map(c => [c.actionKey, c.input]), [['save', { message: 'fix: keep the selected files' }]])
  assert.equal(input(render()).props.value, '')
})

test('确认卡保留预演的默认说明；Git 已提交但树异常时展示实际文件且不提供重试', async ctx => {
  const calls = []
  ctx.mock.method(globalThis, 'fetch', async (_url, init) => {
    const body = JSON.parse(init.body)
    calls.push(body)
    const data = {
      plan: { ok: true, plan: { token: 'tree', message: 'reviewed at 10:59', paths: ['b'], scope: 'all' } },
      preSaveCheck: { ok: true, safe: true, token: 'tree', warnings: [] },
      execute: { ok: false, result: { ok: false, error: 'tree mismatch', committed: true, hash: 'abcdef123', paths: ['b', 'hook-file'] } },
      snapshot: { ok: true, snapshot: clean },
    }[body.action]
    return { ok: true, json: async () => data }
  })
  const { render, st } = statefulPanel('save-commit-mismatch')
  st.snap = snap
  await byText(render(), t('bench.options'))[0].props.onClick()
  await byText(render(), t('confirm.execute'))[0].props.onClick()
  const sent = calls.find(c => c.action === 'execute')
  assert.equal(sent.input.message, 'reviewed at 10:59')
  assert.equal(sent.token, 'tree')
  assert.match(textOf(render()), /abcdef1/)
  assert.match(textOf(render()), /hook-file/)
  assert.equal(byText(render(), t('result.retry')).length, 0)
})

test('文件树保留批量暂存、撤销、丢弃、未选文件入草稿及草稿选择器', () => {
  const { render, st, mounted } = statefulPanel('batch')
  const f = name => ({ type: 'file', name, path: name, state: 'modified' })
  st.snap = { ...snap, head: { hash: '12345678', subject: 'file filters' }, entries: [f('a'), f('b')], tree: { children: [f('a'), f('b')] } }
  let tree = render()
  assert.equal(byText(tree, t('home.files.discard')).length, 0)
  findAll(tree, n => n.type === 'input' && n.props.type === 'checkbox')[0].props.onChange()
  tree = render()
  for (const k of ['stage', 'unstage', 'restore', 'discard', 'stashRest']) assert.ok(byText(tree, t('home.files.' + k)).length, k)
  findAll(tree, n => n.type === 'input' && n.props.type === 'checkbox')[0].props.onChange()
  byText(render(), t('home.files.smallStash'))[0].props.onClick()
  render()
  assert.ok(mounted.has('StashPanel'))
  tab(render(), '工作区').props.onClick()
  byText(render(), 'file filters')[0].props.onClick()
  render()
  assert.ok(mounted.has('CommitGraph'))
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

test('18 自动保护失败、关闭或轮次不明时解释状态且没有撤回入口', () => {
  const { st, render } = statefulPanel('protection-status')
  st.snap = snap
  for (const [status, zh, en] of [
    ['failed', /自动备份失败.*EEXIST/, /backup failed.*EEXIST/i],
    ['uncertain', /无法确认.*起点/, /cannot verify/i],
    ['disabled', /自动保护已关闭/, /protection is off/i],
  ]) {
    st.agentProtection = { status, reason: 'EEXIST' }
    for (const [lang, pattern] of [['zh', zh], ['en', en]]) {
      const tr = key => T.DICTS[lang][key]
      const tree = render(tr)
      assert.match(textOf(pick(tree, 'gsp-command-dock')), pattern)
      assert.equal(byText(tree, tr('bench.undo')).length, 0)
    }
  }
})

test('工作区兜底条只在有改动和恢复点时显示，退回必须先确认', () => {
  const { st, render } = statefulPanel('guard')
  const recovery = { id: 'r1', label: 'AI 改码前', createdAt: Date.now() }
  st.snap = clean
  st.latestAgentRecovery = recovery
  assert.equal(pick(render(), 'gsp-guard'), undefined)
  st.snap = snap
  let tree = render()
  const guard = pick(pick(tree, 'gsp-command-dock'), 'gsp-guard')
  assert.match(textOf(guard), /3 个文件有改动/)
  byText(guard, t('bench.undo'))[0].props.onClick()
  tree = render()
  assert.match(textOf(pick(tree, 'gsp-guard-confirm')), /还原前会先备份当前状态/)
  byText(tree, t('home.guard.cancel'))[0].props.onClick()
  assert.ok(pick(render(), 'gsp-guard'))
  const calls = []
  const confirmation = T.AgentGuard({ t, recovery, open: true, onOpenChange: () => {}, onRestore: r => calls.push(r.id) })
  byText(confirmation, t('home.guard.confirm'))[0].props.onClick()
  assert.deepEqual(calls, ['r1'])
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

// Preserve hooks per component across renders without starting polling or loading React.
function statefulPanel(id, win) {
  let slots, cursor
  const states = new Map()
  const mounted = new Set()
  const panel = loadClient({
    useState(init) {
      const current = slots, i = cursor++
      if (!(i in current)) current[i] = typeof init === 'function' ? init() : init
      return [current[i], value => { current[i] = typeof value === 'function' ? value(current[i]) : value }]
    },
    useRef(init) { const i = cursor++; return slots[i] ||= { current: init } },
  }, win).__test
  const walk = (node, path) => {
    if (Array.isArray(node)) return node.map((child, i) => walk(child, path + '/' + (child?.props?.key ?? i)))
    if (!node || typeof node !== 'object') return node
    if (typeof node.type === 'function') {
      const key = path + '/' + node.type.name
      mounted.add(node.type.name)
      if (!states.has(key)) states.set(key, [])
      slots = states.get(key)
      cursor = 0
      return walk(node.type({ ...node.props, children: node.children }), key)
    }
    return { ...node, children: walk(node.children, path + '/' + node.type) }
  }
  const render = (tr = t) => {
    mounted.clear()
    return walk({ type: panel.GitSavePointPanel, props: { t: tr, gspSessionId: id } }, 'root')
  }
  return { render, mounted, st: panel.storeFor(id) }
}

test('10 强推、取消与变更分支均重算预览，旧请求迟返不再允许覆盖新确认', async ctx => {
  const pending = []
  const response = data => ({ ok: true, json: async () => ({ ok: true, ...data }) })
  function plan(branchName, force) {
    const target = { remote: 'origin', branchName, ref: 'refs/heads/' + branchName, expectedOid: 'a'.repeat(40) }
    return { ok: true, target, previewId: branchName + force,
      scripts: [force ? 'git push --force-with-lease=' + target.ref : 'git pull --rebase origin ' + target.ref] }
  }
  ctx.mock.method(globalThis, 'fetch', async (_, init) => {
    const request = JSON.parse(init.body)
    assert.equal(request.action, 'plan')
    const { force, branchName } = request.input
    if (force === undefined) return response({ plan: plan('main', false) })
    return new Promise(resolve => pending.push(() => resolve(response({
      plan: plan(branchName || 'main', force), danger: force ? { level: 'high', key: 'force-push' } : null,
    }))))
  })
  const { render, st } = statefulPanel('sync-toggle')
  st.snap = snap
  await pick(render(), 'gsp-head-sync').props.onClick()
  byText(render(), '展开命令预览')[0].props.onClick()
  const force = checked => findAll(pick(render(), 'gsp-actioncard'), n => n.props?.type === 'checkbox')[0].props.onChange({ target: { checked } })
  const card = () => textOf(pick(render(), 'gsp-actioncard'))
  const wait = () => new Promise(resolve => setImmediate(resolve))
  force(true)
  assert.equal(pick(render(), 'gsp-go').props.disabled, true)
  assert.doesNotMatch(card(), /pull --rebase/)
  await wait()
  force(false)
  await wait()
  pending[1]()
  await wait()
  pending[0]()
  await wait()
  assert.equal(pick(render(), 'gsp-go').props.disabled, false)
  assert.match(card(), /pull --rebase/)
  assert.doesNotMatch(card(), /git push --force/)
  force(true)
  await wait()
  pending[2]()
  await wait()
  assert.match(card(), /git push --force-with-lease=refs\/heads\/main/)
  assert.doesNotMatch(card(), /pull --rebase/)
  assert.match(textOf(pick(render(), 'gsp-go')), /覆盖/)
  pick(pick(render(), 'gsp-actioncard'), 'gsp-input').props.onChange({ target: { value: 'next' } })
  assert.equal(pick(render(), 'gsp-go').props.disabled, true)
  await new Promise(resolve => setTimeout(resolve, 250))
  pending[3]()
  await wait()
  assert.match(card(), /git push --force-with-lease=refs\/heads\/next/)
  assert.match(textOf(pick(render(), 'gsp-go')), /next/)
})

test('37 草稿说明编辑后重算命令，留空时沿用预览生成的说明', async ctx => {
  let executed, count = 0
  ctx.mock.method(globalThis, 'fetch', async (_, init) => {
    const body = JSON.parse(init.body)
    if (body.action === 'execute') executed = body
    const message = body.input?.message || 'auto-' + ++count
    return Response.json({ ok: true, plan: { ok: true, message, scripts: ['git stash push -u -m ' + message] } })
  })
  const { render, st } = statefulPanel('stash-message')
  st.snap = snap
  tab(render(), t('bench.vault')).props.onClick()
  st.snap = { ...snap, entries: [{ path: 'file', state: 'modified' }] }
  await pick(render(), 'gsp-stash-pick-head').children.at(-1).props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  byText(render(), '展开命令预览')[0].props.onClick()
  const edit = value => pick(pick(render(), 'gsp-actioncard'), 'gsp-input').props.onChange({ target: { value } })
  await edit('custom')
  assert.match(textOf(pick(render(), 'gsp-term-cmd')), /-m custom/)
  await edit('')
  const preview = textOf(pick(render(), 'gsp-term-cmd'))
  await pick(render(), 'gsp-go').props.onClick()
  assert.ok(executed.input.message)
  assert.ok(preview.endsWith(executed.input.message))
})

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
  await pick(render(), 'gsp-head-sync').props.onClick()
  const url = findAll(render(), n => n.type === 'input' && n.props.placeholder?.startsWith('https://github.com'))[0]
  url.props.onChange({ target: { value: remote } })
  const confirm = buttons(render()).find(n => hasClass(n, 'gsp-go'))
  assert.equal(confirm.props.disabled, false)
  await confirm.props.onClick()
  const head = H.gitSync(root, ['rev-parse', 'HEAD']).trim()
  assert.equal(H.gitSync(remote, ['for-each-ref', '--format=%(objectname)', 'refs/heads/first-publish']).trim(), head)
  assert.equal(H.gitSync(root, ['rev-parse', '--abbrev-ref', '@{u}']).trim(), 'origin/first-publish')
})

test('GitSavePointPanel：智能存档面板可以直接打开存档方案', () => {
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

test('工作区能打开全部 AI 方案，冲突提议可直达文件 Diff', () => {
  const { st, render } = statefulPanel('review-queue')
  st.snap = snap
  st.proposals = [{ id: 'p1', kind: 'conflict', path: 'config.js', decisions: [] },
    { id: 'p2', kind: 'commits', summary: 'older suggestion', groups: [] }]
  let tree = render()
  byText(tree, '审阅 AI 方案 (2)')[0].props.onClick()
  tree = render()
  assert.match(textOf(tree), /config\.js/)
  assert.match(textOf(tree), /older suggestion/)
  assert.equal(findAll(tree, n => hasClass(n, 'gsp-tray-card')).length, 2)
  assert.equal(byText(tree, '返回工作区').length, 1)
  byText(tree, t('proposal.conflict.view'))[0].props.onClick()
  assert.equal(pick(render(), 'gsp-diff-path').children[0], 'config.js')
})

test('有多个存档建议或冲突时仍可打开审阅，离线时保留已有方案和手动存档', () => {
  const { st, render } = statefulPanel('offline-review')
  st.snap = snap
  let tree = render()
  assert.equal(pick(tree, 'gsp-hub-primary').props.disabled, true)
  assert.equal(inputAction(tree).props.disabled, false)
  st.proposals = [{ kind: 'commits', id: 'ready', groups: [{ message: 'save A' }] }]
  tree = render()
  assert.equal(pick(tree, 'gsp-hub-primary').props.disabled, false)
  st.snap = { ...snap, summary: { ...snap.summary, conflicts: 1 } }
  byText(render(), '审阅 AI 方案 (1)')[0].props.onClick()
  assert.equal(findAll(render(), n => hasClass(n, 'gsp-tray-card')).length, 1)
})

test('提醒条遇到安检风险时把原警告交给工作区，检查异常和冲突都不能提交', async ctx => {
  const client = loadClient().__test
  const props = { t, gspSessionId: 'banner-risk' }
  const st = client.storeFor(props.gspSessionId)
  st.snap = snap
  const calls = []
  let data = { ok: true, token: 'tree', safe: false, warnings: [{ path: '.env' }] }
  ctx.mock.method(globalThis, 'fetch', async (_url, init) => {
    const body = JSON.parse(init.body)
    calls.push(body)
    return { ok: true, json: async () => body.action === 'snapshot' ? { ok: true, snapshot: snap } : data }
  })
  const button = () => byText(client.PendingBanner(props, { current: null }), '快速存档')[0].props
  await button().onClick()
  assert.equal(calls[0].expectedToken, 'view-1')
  assert.deepEqual(st.openHome.safety.warnings, data.warnings)
  assert.equal(st.openHome.safety.token, 'tree')
  data = { ok: true, safe: true }
  await button().onClick()
  assert.equal(st.notice.failed, true)
  st.snap = { ...snap, summary: { changed: 1, conflicts: 1 } }
  assert.equal(button().disabled, true)
  await button().onClick()
  assert.deepEqual(calls.map(c => c.action), ['preSaveCheck', 'preSaveCheck', 'snapshot'])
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
      return { ok: true, json: async () => ({ ok: true, safe: true, token: 'tree-1', warnings: [] }) }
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
  const sync = pick(render(), 'gsp-head-sync')
  const first = sync.props.onClick()
  const repeat = sync.props.onClick()
  assert.equal(first, repeat)
  assert.equal(pick(render(), 'gsp-head-sync').props.disabled, true)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls, 1)
  finish()
  await first
  assert.match(textOf(render()), /未能生成预览，可以重试/)
  assert.equal(pick(render(), 'gsp-head-sync').props.disabled, false)
  const retry = byText(render(), '重试预览')[0].props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls, 2)
  finish()
  await retry
})

test('统一输入将提交说明、指令和问题分别路由，支持手动选择及多步指令降级', async ctx => {
  const calls = []
  ctx.mock.method(globalThis, 'fetch', async (_url, init) => {
    const body = JSON.parse(init.body)
    calls.push(body)
    const plan = { ok: true, scripts: ['git checkout -b test-ui'], input: {} }
    let data = {}
    if (body.action === 'nlIntent') data = body.text.includes('排除') ? { classified: null, complex: true }
      : { classified: { action: 'branch', params: { branchName: 'test-ui' } }, plan }
    if (body.action === 'plan') data = { plan }
    if (body.action === 'agentTask') data = { prompt: 'Fixture preview' }
    return { ok: true, json: async () => ({ ok: true, ...data }) }
  })
  const { render, st, mounted } = statefulPanel('command-router')
  st.snap = snap
  const write = value => { input(render()).props.onChange({ target: { value } }); return render() }
  let tree = write('开个实验分支叫 test-ui')
  assert.match(textOf(inputAction(tree)), /执行指令/)
  await inputAction(tree).props.onClick()
  tree = render()
  assert.ok(mounted.has('ActionCard'))
  assert.deepEqual(calls.find(c => c.action === 'plan').input, { branchName: 'test-ui' })
  assert.equal(calls.some(c => c.action === 'execute'), false)
  byText(tree, t('confirm.cancel'))[0].props.onClick()
  tree = write('解释这轮改了啥')
  assert.match(textOf(inputAction(tree)), /问 AI/)
  await inputAction(tree).props.onClick()
  const ask = calls.filter(c => c.action === 'agentTask').at(-1)
  assert.equal(ask.kind, 'askContext')
  assert.equal(ask.view, 'home')
  assert.equal(ask.branch, 'main')
  assert.equal(ask.question, '解释这轮改了啥')
  assert.equal(ask.preview, true)
  tree = write('提交改动并排除临时文件')
  await inputAction(tree).props.onClick()
  tree = render()
  assert.ok(pick(tree, 'gsp-nl-prev'))
  await byText(tree, t('nl.orchestrate'))[0].props.onClick()
  assert.equal(calls.at(-1).kind, 'nlOrchestrate')
  tree = write('切换分支按钮的视觉修复')
  byLabel(tree, t('bench.route')).props.onChange({ target: { value: 'message' } })
  assert.match(textOf(inputAction(render())), /按说明存档/)
  tab(render(), '时光机').props.onClick()
  tab(render(), '工作区').props.onClick()
  assert.equal(input(render()).props.value, '切换分支按钮的视觉修复')
  assert.match(textOf(inputAction(render())), /按说明存档/)
})

test('输入法组字回车保持输入，未完成的指令响应不能覆盖后来编辑的文字', async () => {
  let resolve
  const calls = []
  const q = T.CommandDock({
    id: 'ime-prompts', t, snap, proposals: [], draft: { text: '新建分支', mode: 'auto' },
    api2: () => new Promise(done => { resolve = done }),
    onDraft: next => calls.push(next.text), onStart: () => calls.push('plan'),
  })
  const field = input(q)
  field.props.onKeyDown({ key: 'Enter', nativeEvent: { isComposing: true },
    preventDefault() { assert.fail('输入法确认文字不能提交表单') } })
  assert.equal(resolve, undefined)
  const pending = inputAction(q).props.onClick()
  field.props.onChange({ target: { value: '修复按钮状态' } })
  resolve({ ok: true, classified: { action: 'branch' }, plan: { input: {} } })
  await pending
  assert.deepEqual(calls, ['修复按钮状态'])
})

test('上下文问题与旧快捷短语都能从同一个输入框选取，战报和审查分别走原 AI 任务', async ctx => {
  const calls = []
  ctx.mock.method(globalThis, 'fetch', async (_url, init) => {
    calls.push(JSON.parse(init.body))
    return { ok: true, json: async () => ({ ok: true, prompt: 'summary' }) }
  })
  const { render, st } = statefulPanel('dock-prompts')
  st.snap = snap
  st.latestAgentRecovery = { id: 'r1', createdAt: Date.now() }
  let tree = render()
  assert.equal(findAll(tree, n => n.type === 'datalist').length, 1)
  const suggestions = findAll(tree, n => n.type === 'option').map(n => n.props.value)
  for (const key of ['home.nl.quick.save', 'home.nl.quick.branch', 'home.nl.quick.sync', 'home.nl.quick.stash',
    'aibar.chip.home.scope', 'aibar.chip.files.missed']) assert.ok(suggestions.includes(t(key)))
  input(tree).props.onChange({ target: { value: t('aibar.chip.files.missed') } })
  await inputAction(render()).props.onClick()
  assert.equal(calls.at(-1).view, 'files')
  await byText(render(), t('bench.summarize'))[0].props.onClick()
  assert.equal(calls.at(-1).kind, 'summarizeAgentTurn')
  const agent = (kind, extra) => calls.push([kind, extra])
  for (const gitMode of [false, true]) {
    const dock = T.CommandDock({ t, snap, gitMode, aiAvailable: true, selectedCount: 1, proposals: [], draft: { text: '', mode: 'auto' }, onAgentTask: agent })
    pick(dock, 'gsp-hub-primary').props.onClick()
    byText(dock, T.tl(t, gitMode, 'home.ai.review'))[0].props.onClick()
    assert.deepEqual(calls.slice(-2), [['smartSave', {}], ['reviewChanges', {}]])
    assert.match(textOf(dock), /1 个选中文件/)
  }
})

test('存档回执丢失时提示核对，刷新结果不会再次提交', async ctx => {
  const client = loadClient().__test
  const props = { t, gspSessionId: 'lost-save-receipt' }
  client.storeFor(props.gspSessionId).snap = snap
  let executions = 0
  ctx.mock.method(globalThis, 'fetch', async (_url, init) => {
    if (JSON.parse(init.body).action === 'preSaveCheck') {
      return { ok: true, json: async () => ({ ok: true, safe: true, token: 'tree-1', warnings: [] }) }
    }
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

test('顶栏模式胶囊保留当前页覆盖与设置页全局持久化', () => {
  const values = new Map()
  const localStorage = { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v) }
  const { render, st } = statefulPanel('mode-in-header', { localStorage })
  st.snap = snap
  let tree = render()
  const modeButtons = tree => buttons(pick(tree, 'gsp-head')).filter(b => hasClass(b, 'gsp-mode-btn'))
  assert.equal(modeButtons(tree).length, 2)
  assert.equal(modeButtons(tree)[0].props['aria-label'], t('mode.plain'))
  assert.match(modeButtons(tree)[0].props.title, /当前页面/)
  assert.ok(!pick(tree, 'gsp-modebar'))
  modeButtons(tree)[1].props.onClick()
  tree = render()
  assert.equal(modeButtons(tree)[1].props['aria-pressed'], true)
  assert.match(textOf(inputAction(tree)), /直接提交/)
  assert.equal(values.size, 0)
  tab(tree, '时光机').props.onClick()
  assert.equal(modeButtons(render())[0].props['aria-pressed'], true)
  byLabel(render(), t('home.settings')).props.onClick()
  tree = render()
  assert.match(modeButtons(tree)[0].props.title, /所有页面/)
  modeButtons(tree)[1].props.onClick()
  assert.equal(values.get(T.MODE_STORAGE_KEY), 'git')
  assert.match(textOf(render()), /配置 Config/)
  byText(render(), '返回时光机')[0].props.onClick()
  tab(render(), '工作区').props.onClick()
  assert.match(textOf(inputAction(render())), /直接提交/)
})

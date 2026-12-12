'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { parseStatusZ, buildTree } = require('../lib/git-model.cjs')

// Keep panel state between clicks, but skip DOM effects and polling.
function panel(lang) {
  const state = []
  let i = 0, def
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useCallback: f => f, useMemo: f => f(), useEffect() {},
    useRef: current => ({ current }),
    useState(init) {
      const k = i++
      if (!(k in state)) state[k] = typeof init === 'function' ? init() : init
      return [state[k], v => { state[k] = typeof v === 'function' ? v(state[k]) : v }]
    },
  }
  const source = fs.readFileSync(path.resolve(__dirname, '../client.js'), 'utf8')
  new Function('window', 'require', 'document', source)(
    { __ModuleLoader__: { load(d) { def = d } } }, () => React, { body: {} })
  const T = def.factory(() => React).__test
  const t = key => T.DICTS[lang][key] ?? key
  const { entries } = parseStatusZ('D  已删.txt\0 M 未存.txt\0MM 部分.txt\0R  新名.ts\0旧名.ts\0?? [id].js\0')
  T.storeFor('test').snap = { repo: true, root: '/test', entries, tree: buildTree(entries, []) }
  const render = () => { i = 0; return T.GitSavePointPanel({ t, gspSessionId: 'test' }) }
  return { T, t, render }
}

function find(node, match) {
  if (!node || typeof node !== 'object') return
  if (match(node)) return node
  for (const child of Array.isArray(node) ? node : node.children) {
    const found = find(child, match)
    if (found) return found
  }
}
function content(node) {
  if (Array.isArray(node)) return node.map(content).join('')
  if (typeof node === 'string') return node
  if (typeof node?.type === 'function') return content(node.type(node.props))
  return node?.children ? content(node.children) : ''
}
function fileRow(T, view, name) {
  const files = T.FilesPanel(find(view, n => n.type === T.FilesPanel).props)
  const row = find(files, n => n.props?.node?.path === name)
  return row.type(row.props)
}

for (const lang of ['zh', 'en']) for (const mode of ['plain', 'git']) {
  test('文件行显示独立暂存状态及真实重命名路径 ' + lang + '/' + mode, () => {
    const { T, render } = panel(lang)
    find(render(), n => n.type === T.CompactHeader).props.onMode(mode)
    const labels = lang === 'zh' ? ['已暂存', '未暂存', '部分暂存'] : ['Staged', 'Unstaged', 'Partially staged']
    for (const [name, label] of [['已删.txt', labels[0]], ['未存.txt', labels[1]], ['部分.txt', labels[2]], ['[id].js', labels[1]]]) {
      assert.ok(content(fileRow(T, render(), name)).includes(label), name + ': ' + label)
    }
    const renamed = fileRow(T, render(), '新名.ts')
    assert.match(content(renamed), /旧名\.ts/)
    assert.match(content(renamed), /新名\.ts/)
    assert.equal(find(renamed, n => n.type === 'input').props['aria-label'], '新名.ts')
  })
}

test('切换文件重选有差异的页，纯重命名不显示空白提示', () => {
  const { T, t, render } = panel('zh')
  for (const [path, mode] of [['已删.txt', 'staged'], ['部分.txt', 'worktree'], ['新名.ts', 'staged'], ['未存.txt', 'worktree']]) {
    fileRow(T, render(), path).props.onClick()
    const diff = find(render(), n => n.type === T.DiffView).props
    assert.equal(diff.path, path)
    assert.equal(diff.mode, mode)
    if (path === '新名.ts') {
      const text = content(T.DiffView({ ...diff, diff: { mode, path, renameFrom: '旧名.ts', hunks: [] } }))
      assert.match(text, /旧名\.ts/)
      assert.ok(!text.includes(t('diff.empty')))
    }
    diff.onBack()
  }
})

test('中文分支名交由 Git 校验，确认卡显示 Git 的原因', () => {
  const { T, t } = panel('en')
  const parsed = T.dockCommand('git switch -c 功能/开发', { ok: true, classified: {}, plan: {} })
  assert.deepEqual(parsed, { action: 'branch', input: { branchName: '功能/开发' } })
  const message = "fatal: '开发..测试' is not a valid branch name"
  const flow = { actionKey: 'branch', input: { branchName: '开发..测试' }, plan: { error: 'invalid-branch-name', message } }
  const card = T.ActionCard({ t, flow, gitMode: true })
  assert.ok(content(card).includes(message))
})

test('AI 存档方案展示重命名两端，提交时保留原始文件名', async () => {
  const { T, t } = panel('zh')
  const rename = { path: 'src/新名.ts', renameFrom: 'src/旧名.ts' }
  const group = { id: 'g1', message: '改名', paths: [rename.path, '[id].js'] }
  const p = { id: 'p1', groups: [{ ...group, renames: [rename] }] }
  let request
  const card = T.CommitProposalCard({ t, p, onApply: async body => { request = body; return { ok: true } } })
  const files = find(card, n => n.props?.className === 'gsp-prop-files')
  assert.equal(content(files), 'src/旧名.ts → src/新名.ts[id].js')
  await find(card, n => n.type === 'button' && content(n) === t('proposal.commits.one')).props.onClick()
  assert.deepEqual(request, { id: 'p1', groups: [group] })
})

'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const H = require('./helpers.cjs')
const C = require('../lib/conflict.cjs')

const conflict = '<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> side\n'
const decisions = [{ blockId: 0, choice: 'custom', customText: 'merged' }]
const file = '冲突 [id].txt'
const sibling = '冲突 i.txt'

test('缺少结束标记时拒绝改写整个文件，后续块的结束标记不能补上前一块', () => {
  const broken = conflict.replace('>>>>>>> side\n', '') + '保留正文\n'
  for (const source of [conflict + broken, broken + conflict]) {
    for (const result of [
      C.resolveBlock(source, 0, 'ours'),
      C.resolveBlocks(source, [...decisions, { blockId: 1, choice: 'ours' }]),
      C.resolveAll(source, 'theirs'),
    ]) {
      assert.equal(result.ok, false)
      assert.equal(result.text, source)
      assert.equal(result.startLine, source.startsWith(conflict) ? 6 : 1)
    }
  }
})

async function setup(t) {
  const root = H.makeRepo()
  const git = (...args) => H.gitSync(root, args)
  const write = data => H.writeFile(root, file, data)
  const read = () => fs.readFileSync(path.join(root, file))
  let route, tool, close
  t.after(() => {
    close?.()
    H.cleanup(root)
  })
  const host = await import('../index.js')
  host.apply({
    sessions: { get() {} }, workingDirectory: { defaultDirectory: root },
    connection: { fetch: { register(r) { route = r } } },
    tools: { register(def) { tool = def } },
    effect(fn) { close = fn() }, on() {},
  })
  const call = (action, args) => route.fetch({ json: async () => ({ action, path: file, ...args }) }).then(r => r.json())
  function commit(content) {
    write(content)
    git('add', '-A')
    git('commit', '-qm', 'fixture')
  }
  function merge() {
    H.writeFile(root, sibling, 'committed\n')
    commit('top\nbase\nfooter\n')
    const branch = git('branch', '--show-current').trim()
    git('checkout', '-qb', 'side')
    commit('top\ntheirs\nfooter\n')
    git('checkout', '-q', branch)
    commit('top\nmine\nfooter\n')
    assert.throws(() => git('merge', 'side'))
    assert.equal(git('ls-files', '-u').trimEnd().split('\n').length, 3)
  }
  return { root, git, write, read, call, commit, merge, tool }
}

test('真实合并编辑后缺少 >>>>>>>，手动、批量和已有 AI 方案均保留原字节和三个冲突阶段', async t => {
  const { merge, tool, git, call, write, read } = await setup(t)
  merge()
  const proposal = await tool.execute({ action: 'propose_conflict_resolution', path: file, decisions }, {})
  assert.equal(proposal.ok, true)
  write(read().toString().replace(/^>>>>>>> .+\n/m, ''))
  const info = await call('conflicts')
  assert.equal(info.blocks[0].unclosed, true)
  const state = () => ({
    bytes: read(), stages: git('ls-files', '-s', '-z'), head: git('rev-parse', 'HEAD', 'MERGE_HEAD'),
    recoveries: git('for-each-ref', 'refs/git-save-point/recoveries'),
  })
  const before = state()
  for (const [action, payload] of [
    ['resolveConflict', { choice: 'ours', blockId: 0 }],
    ['resolveAllConflicts', { choice: 'theirs' }],
    ['applyConflictProposal', { id: proposal.proposalId, decisions }],
  ]) {
    const out = await call(action, payload)
    assert.equal(out.ok, false, action)
    assert.equal(out.startLine, 2)
    assert.ok(out.message.includes(file))
    assert.match(out.message, /2.*>>>>>>>/)
    assert.deepEqual(state(), before)
  }
})

test('AI 解决冲突备份失败时不覆盖也不暂存', async t => {
  const { root, git, call, commit, write, read } = await setup(t)
  commit('original\n')
  write(conflict + 'footer\n')
  H.writeFile(root, '.git/git-save-point', 'blocked')
  const before = read()
  const out = await call('applyConflictProposal', { decisions })
  assert.equal(out.ok, false)
  assert.match(out.message, /EEXIST|ENOTDIR/)
  assert.deepEqual(read(), before)
  assert.equal(git('show', ':' + file), 'original\n')
})

test('手动写回不能覆盖独立暂存版，备份失败保留两份内容', async t => {
  const { root, git, call, commit, write, read } = await setup(t)
  commit('original\n')
  write('only in index\n')
  git('add', '-A')
  write(conflict)
  H.writeFile(root, '.git/git-save-point', 'blocked')
  const out = await call('resolveAllConflicts', { choice: 'ours' })
  assert.equal(out.ok, false)
  assert.deepEqual(read(), Buffer.from(conflict))
  assert.equal(git('show', ':' + file), 'only in index\n')
})

test('不允许冲突入口改写被忽略的未跟踪文件', async t => {
  const { root, git, call, write, read } = await setup(t)
  H.writeFile(root, '.gitignore', '*.txt\n')
  write(conflict)
  const out = await call('resolveConflict', { choice: 'ours', blockId: 0 })
  assert.equal(out.ok, false)
  assert.deepEqual(read(), Buffer.from(conflict))
  assert.equal(git('ls-files', '-s'), '')
})

test('无效 UTF-8 正文不经过替换字符写回', async t => {
  const { git, call, write, read } = await setup(t)
  const bytes = Buffer.concat([Buffer.from(conflict), Buffer.from([0xff])])
  write(bytes)
  const out = await call('resolveConflict', { choice: 'ours', blockId: 0 })
  assert.equal(out.ok, false)
  assert.deepEqual(read(), bytes)
  assert.equal(git('ls-files', '-s'), '')
})

test('冲突提议保留路径的前导空格，不能指向另一个文件', async t => {
  const { root, tool } = await setup(t)
  H.writeFile(root, ' ' + file, conflict)
  const out = await tool.execute({ action: 'propose_conflict_resolution', path: ' ' + file, decisions }, {})
  assert.equal(out.ok, true)
  assert.equal(out.proposal.path, ' ' + file)
})

function renderDiff(conflictData, lang, gitMode, api2) {
  let def
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useEffect() {}, useMemo: f => f(), useCallback: f => f,
    useState: x => [x, () => {}], useRef: current => ({ current }),
  }
  const req = () => React
  const src = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8')
  new Function('window', 'require', 'document', src)({ __ModuleLoader__: { load(x) { def = x } } }, req, { body: {} })
  const T = def.factory(req).__test
  const t = key => T.DICTS[lang][key] ?? key
  const buttons = new Map()
  function walk(node) {
    if (Array.isArray(node)) return node.map(walk).join('')
    if (!node || typeof node !== 'object') return typeof node === 'string' ? node : ''
    const text = walk(node.children)
    if (node.type === 'button') buttons.set(text, node.props)
    return text
  }
  const text = walk(T.DiffView({
    t, path: file, gitMode, api2, mode: 'worktree', diff: {}, conflictData, proposal: { decisions },
  }))
  return { text, button: key => buttons.get(t(key)) }
}

test('中英文和自然/Git 模式提示起始行，禁用手动、批量、AI 写回', () => {
  const info = C.summarize('top\n<<<<<<< HEAD\nmine\n=======\ntheirs\nfooter\n')
  for (const lang of ['zh', 'en']) for (const gitMode of [true, false]) {
    const { text, button } = renderDiff(info, lang, gitMode)
    assert.match(text, lang === 'zh' ? /第\s*2\s*行.*>>>>>>>/ : /line 2.*>>>>>>>/i)
    for (const key of ['conflict.keepOurs', 'conflict.keepAllTheirs', 'diff.aiAccept', 'diff.aiAcceptAll']) {
      assert.equal(button(key)?.disabled, true, key)
    }
  }
})

test('正常合并从 Diff 按钮到真实 Git 暂存，路径 [id] 不匹配相邻文件', async t => {
  const { root, git, call, merge, read } = await setup(t)
  merge()
  H.writeFile(root, sibling, 'unrelated\n')
  const before = read()
  const ai = await call('applyConflictProposal', { decisions })
  assert.equal(ai.ok, false)
  assert.match(ai.message, /合并.*手动/)
  assert.deepEqual(read(), before)
  assert.equal(git('ls-files', '-u').trimEnd().split('\n').length, 3)
  const { button } = renderDiff(await call('conflicts'), 'en', true, call)
  const keep = button('conflict.keepAllTheirs')
  assert.ok(keep && !keep.disabled)
  await keep.onClick()
  const expected = 'top\ntheirs\nfooter\n'
  assert.deepEqual(read(), Buffer.from(expected))
  assert.equal(git('show', ':' + file), expected)
  assert.equal(git('show', ':' + sibling), 'committed\n')
  assert.equal(git('ls-files', '-u'), '')
  git('commit', '-qm', 'merge')
  assert.equal(git('show', 'HEAD:' + file), expected)
  assert.equal(git('rev-list', '--parents', '-1', 'HEAD').trim().split(' ').length, 3)
})

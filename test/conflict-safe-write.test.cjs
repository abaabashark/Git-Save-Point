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
  function merge(n = 1, eol = '\n', operation = 'merge') {
    H.writeFile(root, sibling, 'committed\n')
    const content = side => ['top', ...Array.from({ length: n }, (_, i) =>
      [side + (n === 1 ? '' : i), ...Array(n > 1 ? 8 : 0).fill('unchanged')]).flat(), 'footer', ''].join(eol)
    commit(content('base'))
    const branch = git('branch', '--show-current').trim()
    git('checkout', '-qb', 'side')
    commit(content('theirs'))
    git('checkout', '-q', branch)
    commit(content('mine'))
    assert.throws(() => git(operation, 'side'))
    assert.equal(git('ls-files', '-u').trimEnd().split('\n').length, 3)
    return { branch, content }
  }
  const propose = async choices => {
    const out = await tool.execute({ action: 'propose_conflict_resolution', path: file, decisions: choices }, {})
    assert.equal(out.ok, true, out.message)
    return out.proposal
  }
  return { root, git, write, read, call, commit, merge, tool, propose }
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
  const { root, git, call, commit, write, read, propose } = await setup(t)
  commit('original\n')
  write(conflict + 'footer\n')
  H.writeFile(root, '.git/git-save-point', 'blocked')
  const before = read()
  const proposal = await propose(decisions)
  const out = await call('applyConflictProposal', { id: proposal.id, decisions })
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

function choices(n) {
  return Array.from({ length: n }, (_, blockId) => ({ blockId, choice: 'custom', customText: 'merged' + blockId }))
}

test('真实合并先手选首块，再采纳对应第二块，备份可逐字节找回，暂存只包含选中的结果', async t => {
  const { merge, git, call, read, propose } = await setup(t)
  const { content } = merge(2, '\r\n')
  const p = await propose(choices(2))
  const first = await call('resolveConflict', { blockId: 0, choice: 'ours', version: p.version })
  assert.equal(first.ok, true)
  assert.equal(first.remaining, 1)
  const before = read()
  const [next] = (await call('snapshot')).proposals
  assert.deepEqual(next.decisions.map(d => [d.blockId, d.customText]), [[0, 'merged1']])
  assert.notEqual(next.version, p.version)
  assert.equal(next.version, (await call('conflicts')).version)
  assert.equal(next.decisions[0].blockKey, p.decisions[1].blockKey)
  const stale = await call('applyConflictProposal', { id: p.id, decisions: [p.decisions[0]] })
  assert.equal(stale.ok, false)
  assert.deepEqual(read(), before)
  assert.equal(git('ls-files', '-u').trimEnd().split('\n').length, 3)
  const last = await call('applyConflictProposal', { id: p.id, decisions: next.decisions })
  assert.equal(last.ok, true, last.message)
  assert.equal(last.staged, true)
  assert.deepEqual(fs.readFileSync(last.backupPath), before)
  const expected = content('mine').replace('mine1', 'merged1')
  assert.deepEqual(read(), Buffer.from(expected))
  assert.equal(git('show', ':' + file), expected)
  assert.equal(git('ls-files', '-u'), '')
  assert.equal(git('show', git('write-tree').trim() + ':' + file), expected)
  assert.deepEqual((await call('snapshot')).proposals, [])
})

test('真实 diff3 三块先采纳中间，再全选，过期批次不动磁盘或暂存区', async t => {
  const { merge, git, call, read, propose } = await setup(t)
  git('config', 'merge.conflictstyle', 'diff3')
  const { content } = merge(3)
  const p = await propose(choices(3))
  const apply = decisions => call('applyConflictProposal', { id: p.id, decisions })
  const first = await apply([p.decisions[1]])
  assert.equal(first.ok, true, first.message)
  assert.equal(first.remaining, 2)
  assert.equal(first.written, true)
  assert.equal(first.staged, false)
  const [next] = (await call('snapshot')).proposals
  assert.deepEqual(next.decisions.map(d => [d.blockId, d.customText]), [[0, 'merged0'], [1, 'merged2']])
  const state = () => [read(), git('ls-files', '-s', '-z')]
  const before = state()
  for (const invalid of [p.decisions, [next.decisions[0], p.decisions[2]],
    [next.decisions[0], { ...next.decisions[1], customText: 'wrong' }],
    [next.decisions[0], { ...next.decisions[1], blockKey: 'wrong' }]]) {
    const bad = await apply(invalid)
    assert.equal(bad.ok, false)
    assert.deepEqual(bad.applied, [])
    assert.deepEqual(state(), before)
  }
  const last = await apply(next.decisions)
  assert.equal(last.ok, true, last.message)
  assert.equal(last.remaining, 0)
  assert.equal(last.staged, true)
  assert.deepEqual(read(), Buffer.from(content('merged')))
  assert.equal(git('show', ':' + file), content('merged'))
  assert.equal(git('ls-files', '-u'), '')
})

test('相同冲突块重编号后旧按钮和旧提议无法套用到后一块', async t => {
  const { commit, call, read, propose } = await setup(t)
  commit(conflict + 'middle\n' + conflict)
  const p = await propose([{ blockId: 0, choice: 'ours' }, { blockId: 1, choice: 'ours' }])
  const manual = () => call('resolveConflict', { version: p.version, blockId: 0, choice: 'theirs' })
  assert.equal((await manual()).ok, true)
  assert.equal((await manual()).ok, false)
  const apply = decisions => call('applyConflictProposal', { id: p.id, decisions })
  assert.equal((await apply([p.decisions[0]])).ok, false)
  assert.equal(read().toString(), 'theirs\nmiddle\n' + conflict)
  const [next] = (await call('snapshot')).proposals
  assert.equal((await apply(next.decisions)).ok, true)
  assert.equal(read().toString(), 'theirs\nmiddle\nmine\n')
})

test('外部改写冲突内或上下文后，过期建议和无队列请求均不写回', async t => {
  const { git, commit, write, read, call, propose } = await setup(t)
  commit('original\n')
  const tree = git('write-tree')
  for (const edited of [conflict.replace('mine', 'external'), 'external\n' + conflict]) {
    write(conflict)
    const p = await propose(decisions)
    write(edited)
    const out = await call('applyConflictProposal', { id: p.id, decisions: p.decisions })
    assert.equal(out.ok, false)
    assert.equal(out.error, 'stale-proposal')
    assert.equal((await call('snapshot')).proposals.length, 0)
    assert.equal((await call('applyConflictProposal', { decisions })).ok, false)
    assert.deepEqual(read(), Buffer.from(edited))
    assert.equal(git('write-tree'), tree)
  }
  write(conflict)
  await propose(decisions)
  write(conflict.replace('theirs', 'new'))
  assert.equal((await call('snapshot')).proposals.length, 0)
})

test('智能冲突请求到 AI 回调之间文件变化，拒绝把请求绑定到新版本', async t => {
  const { commit, tool, write, call } = await setup(t)
  commit(conflict)
  const task = await call('agentTask', { sessionId: 's', kind: 'smartConflict' })
  assert.equal(task.ok, true)
  write('changed\n' + conflict)
  const out = await tool.execute({ action: 'propose_conflict_resolution', requestId: task.requestId, path: file, decisions }, { sessionId: 's' })
  assert.equal(out.ok, false)
  assert.equal(out.error, 'stale-proposal')
  assert.deepEqual((await call('snapshot', { sessionId: 's' })).proposals, [])
})

test('未合并文件的 AI 备份创建失败，保留标记、队列和索引各阶段', async t => {
  const { root, merge, git, call, propose, read } = await setup(t)
  merge()
  const p = await propose(decisions)
  const before = [read(), git('ls-files', '-u')]
  H.writeFile(root, '.git/git-save-point', 'blocked')
  const out = await call('applyConflictProposal', { id: p.id, decisions: p.decisions })
  assert.equal(out.error, 'recovery-failed')
  assert.equal(out.written, false)
  assert.deepEqual([read(), git('ls-files', '-u')], before)
  assert.equal((await call('snapshot')).proposals[0].id, p.id)
})

test('索引锁存在时不写入并报告真实剩余数，重试后 CRLF 文件及暂存树与 HEAD 完全一致', async t => {
  const { root, merge, git, call, read } = await setup(t)
  merge(1, '\r\n')
  const before = [read(), git('ls-files', '-u')]
  const lock = H.writeFile(root, '.git/index.lock', 'owner')
  const act = () => call('resolveAllConflicts', { choice: 'ours' })
  const out = await act()
  assert.equal(out.ok, false)
  assert.equal(out.error, 'index-locked')
  assert.equal(out.written, false)
  assert.equal(out.staged, false)
  assert.equal(out.remaining, 1)
  assert.match(out.message, /锁.*重试/)
  assert.deepEqual([read(), git('ls-files', '-u')], before)
  assert.equal(fs.readFileSync(lock, 'utf8'), 'owner')
  fs.unlinkSync(lock)
  const done = await act()
  assert.equal(done.ok, true)
  assert.equal(done.written, true)
  assert.equal(done.staged, true)
  assert.equal(done.remaining, 0)
  assert.equal(git('ls-files', '-u'), '')
  assert.deepEqual(read(), Buffer.from(git('show', 'HEAD:' + file)))
  assert.equal(git('write-tree'), git('rev-parse', 'HEAD^{tree}'))
})

for (const edit of ['none', 'disk', 'index']) {
  test('写盘后 git add 失败，只能重试暂存相同文件和索引版本 ' + edit, async t => {
    const { root, merge, git, call, read, write } = await setup(t)
    merge()
    const stages = git('ls-files', '-u')
    git('config', 'filter.blocked.required', 'true')
    const attributes = H.writeFile(root, '.git/info/attributes', '*.txt filter=blocked\n')
    const out = await call('resolveConflict', { choice: 'theirs', blockId: 0 })
    assert.equal(out.ok, false)
    assert.equal(out.error, 'stage-failed')
    assert.equal(out.written, true)
    assert.equal(out.staged, false)
    assert.equal(out.remaining, 0)
    assert.match(out.message, /写入.*暂存/)
    assert.match(out.stageError, /filter|clean/i)
    assert.ok(out.retryToken)
    assert.equal(git('ls-files', '-u'), stages)
    assert.equal(read().toString(), 'top\ntheirs\nfooter\n')
    fs.unlinkSync(attributes)
    assert.equal((await call('conflicts')).retryToken, out.retryToken)
    if (edit === 'disk') write('other\n')
    if (edit === 'index') {
      write('different stage\n')
      git('add', '-A')
      write('top\ntheirs\nfooter\n')
    }
    const bytes = read()
    const index = git('ls-files', '-s')
    const again = await call('retryConflictStage', { retryToken: out.retryToken })
    assert.deepEqual(read(), bytes)
    if (edit === 'none') {
      assert.equal(again.ok, true, again.message)
      assert.equal(again.staged, true)
      assert.equal(git('ls-files', '-u'), '')
      assert.equal(git('write-tree'), git('rev-parse', 'side^{tree}'))
    } else {
      assert.equal(again.ok, false)
      assert.equal(git('ls-files', '-s'), index)
    }
    assert.equal((await call('retryConflictStage', { retryToken: out.retryToken })).ok, false)
  })
}

test('变基的冲突卡和 AI 任务均区分上游与正在重放的本地提交', async t => {
  const { merge, git, call, propose } = await setup(t)
  const { branch } = merge(1, '\n', 'rebase')
  const info = await call('conflicts')
  assert.equal(info.rebasing, true)
  assert.match(info.oursRef, /side/)
  assert.ok(info.theirsRef.includes(branch))
  assert.equal(info.blocks[0].oursText, 'theirs')
  assert.equal(info.blocks[0].theirsText, 'mine')
  const p = await propose(decisions)
  assert.equal(p.rebasing, true)
  const task = await call('agentTask', { sessionId: 's', kind: 'smartConflict' })
  assert.match(task.prompt, /ours.*上游/)
  assert.match(task.prompt, /theirs.*重放/)
  const out = await call('resolveConflict', { version: info.version, choice: 'theirs', blockId: 0 })
  assert.equal(out.staged, true)
  assert.equal(git('ls-files', '-u'), '')
  assert.equal(git('show', ':' + file), 'top\nmine\nfooter\n')
})

test('直接工具读取后外部改写不接受旧决策，重新读取后可微调并应用新版提议', async t => {
  const { commit, tool, write, call, read } = await setup(t)
  commit(conflict)
  const context = { sessionId: 'direct' }
  const query = () => tool.execute({ action: 'conflicts', path: file }, context)
  const suggest = requestId => tool.execute({ action: 'propose_conflict_resolution', requestId, path: file, decisions }, context)
  const first = await query()
  write('new\n' + conflict)
  assert.equal((await suggest()).error, 'stale-proposal')
  const current = await query()
  assert.notEqual(first.version, current.version)
  const p = await suggest()
  assert.equal(p.ok, true)
  const task = await call('agentTask', { ...context, kind: 'refineProposal', proposalId: p.proposalId, instruction: '保守处理' })
  assert.equal(task.ok, true, task.message)
  const next = await suggest(task.requestId)
  assert.equal(next.ok, true, next.message)
  assert.equal(next.proposal.version, current.version)
  assert.equal((await call('applyConflictProposal', { ...context, id: p.proposalId, decisions })).ok, false)
  const out = await call('applyConflictProposal', { ...context, id: next.proposalId, decisions })
  assert.equal(out.ok, true, out.message)
  assert.equal(read().toString(), 'new\nmerged\n')
})

test('同文件多会话的建议各自更新，部分建议的计数等于可采纳的数量', async t => {
  const { commit, tool, call, propose, read } = await setup(t)
  commit(conflict + conflict + conflict)
  const a = await propose([choices(3)[2]])
  const session = { sessionId: 'other' }
  const b = await tool.execute({ action: 'propose_conflict_resolution', path: file, decisions: choices(3) }, session)
  assert.equal(a.count, 1)
  assert.equal(b.proposal.count, 3)
  assert.equal((await call('resolveConflict', { blockId: 1, choice: 'theirs' })).ok, true)
  const [mine] = (await call('snapshot')).proposals
  const [other] = (await call('snapshot', session)).proposals
  assert.equal(mine.id, a.id)
  assert.equal(other.id, b.proposalId)
  assert.deepEqual(mine.decisions.map(d => d.blockId), [1])
  assert.deepEqual(other.decisions.map(d => d.blockId), [0, 1])
  assert.equal((await call('applyConflictProposal', { id: other.id, decisions: other.decisions })).ok, false)
  assert.equal(read().toString(), conflict + 'theirs\n' + conflict)
})

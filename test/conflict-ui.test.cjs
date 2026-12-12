'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const H = require('./helpers.cjs')

const file = 'code.txt'
const client = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8')

// Preserve DiffView's hooks between button clicks. The buttons call the real host routes.
function panel(initial = {}, call, lang = 'zh', gitMode = false) {
  let def, cursor
  const slots = []
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useEffect() {}, useMemo: fn => fn(), useCallback: fn => fn,
    useRef(current) { return slots[cursor++] ||= { current } },
    useState(initial) {
      const index = cursor++
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial
      return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value }]
    },
  }
  const req = () => react
  const fetch = async (_, init) => {
    const { action, ...args } = JSON.parse(init.body)
    return { ok: true, json: () => call(action, args) }
  }
  new Function('window', 'require', 'document', 'fetch', client)({ __ModuleLoader__: { load(x) { def = x } } }, req, { body: {} }, fetch)
  const T = def.factory(req).__test
  const t = key => T.DICTS[lang][key] ?? key
  const store = T.storeFor('')
  if (initial.snapshot) T.applySnapshot('', initial.snapshot, initial.version, initial.config, initial.proposals)
  return function render({ proposal, diff = {}, tray = false } = {}) {
    cursor = 0
    const buttons = []
    const lines = []
    let diffPath
    function walk(node) {
      if (Array.isArray(node)) return node.map(walk).join('')
      if (!node || typeof node !== 'object') return typeof node === 'string' ? node : ''
      if (node.type === T.DiffView) diffPath = node.props.path
      if ([T.DiffLines, T.CommandDock, T.AgentProposalTray].includes(node.type)) return walk(node.type(node.props))
      const text = walk(node.children)
      if (node.type === 'button') buttons.push({ ...node.props, text })
      if (node.props?.className?.startsWith('gsp-dl ')) lines.push(node)
      return text
    }
    const actions = { t, gitMode, onApplyConflict: args => call('applyConflictProposal', args) }
    const text = walk(initial.snapshot ? T.GitSavePointPanel({ t, gspSessionId: '' })
      : tray ? T.AgentProposalTray({ ...actions, proposals: [proposal] }) : T.DiffView({
      ...actions, path: file, diff, api2: call, mode: 'worktree', conflictData: initial, proposal,
    }))
    return { text, lines, diffPath, async click(match, index = 0) {
      const button = buttons.filter(b => match.test(b.text))[index]
      assert.ok(button && !button.disabled, 'missing or disabled button ' + match)
      const out = await button.onClick()
      await store.inflight
      return out
    } }
  }
}

async function repository(t) {
  const root = H.makeRepo()
  const git = (...args) => H.gitSync(root, args)
  const write = text => H.writeFile(root, file, text)
  const read = () => fs.readFileSync(path.join(root, file))
  const commit = (content, label) => {
    write(content)
    git('add', '--', file)
    git('commit', '-qm', label)
  }
  const merge = (rebase = false) => {
    git('config', 'merge.conflictStyle', 'diff3')
    commit('base-1\nbase-2\n', 'base')
    const branch = git('branch', '--show-current').trim()
    git('checkout', '-qb', 'incoming-side')
    commit('incoming-1\nincoming-2\n', 'from upstream')
    git('checkout', '-q', branch)
    commit('local-1\nlocal-2\n', 'local work')
    assert.throws(() => git(rebase ? 'rebase' : 'merge', 'incoming-side'))
    assert.equal(git('ls-files', '-u').trimEnd().split('\n').length, 3)
  }
  const staged = expected => {
    assert.deepEqual(read(), Buffer.from(expected))
    assert.equal(git('ls-files', '-u'), '')
    assert.equal(git('show', git('write-tree').trim() + ':' + file), expected)
  }
  const host = await import('../index.js')
  let route, tool, close
  t.after(() => { close?.(); H.cleanup(root) })
  host.apply({
    sessions: { get() {} }, workingDirectory: { defaultDirectory: root },
    connection: { fetch: { register(spec) { route = spec } } },
    tools: { register(spec) { tool = spec } },
    effect(fn) { close = fn() }, on() {},
  })
  const call = (action, args) => route.fetch({ json: async () => ({ action, path: file, ...args }) }).then(r => r.json())
  const propose = async (decisions, target = file) => {
    const out = await tool.execute({ action: 'propose_conflict_resolution', path: target, decisions }, {})
    assert.equal(out.ok, true, out.message)
    return out.proposal
  }
  return { root, git, read, write, commit, merge, staged, call, propose }
}

test('变基 diff3 显示双方完整代码、祖先及实际重放方向，按钮保留本地提交', async t => {
  const { merge, call, staged, propose } = await repository(t)
  merge(true)
  const info = await call('conflicts')
  const { diff } = await call('fileDiff')
  const proposal = await propose([{ blockId: 0, choice: 'ours' }])
  let view
  for (const lang of ['zh', 'en']) for (const gitMode of [false, true]) {
    const render = panel(info, call, lang, gitMode)
    view = render({ proposal, diff })
    const labels = lang === 'zh' ? [/上游版本/, /正在重放的本地提交/, /共同祖先/] : [/upstream/i, /local commit.*replay/i, /common ancestor/i]
    for (const label of labels) assert.match(view.text, label)
    assert.doesNotMatch(view.text, /保留我的|保留对方|keep (all )?(mine|theirs)/i)
    assert.match(render({ proposal, tray: true }).text, labels[0])
    assert.match(view.text, /incoming-side/)
    assert.match(view.text, /incoming-1\nincoming-2/)
    assert.match(view.text, /base-1\nbase-2/)
    assert.match(view.text, /local-1\nlocal-2/)
    assert.match(view.text, /@@@/)
  }
  await view.click(/^keep .*local commit/i)
  staged('local-1\nlocal-2\n')
})

test('普通合并遇到索引锁时说明未写入，释放后再次点击确实完成暂存', async t => {
  const { root, merge, call, read, git, staged } = await repository(t)
  merge()
  const render = panel(await call('conflicts'), call)
  const before = read()
  const index = git('ls-files', '-u')
  H.writeFile(root, '.git/index.lock', 'locked')
  await render().click(/^保留我的$/)
  assert.deepEqual(read(), before)
  assert.equal(git('ls-files', '-u'), index)
  assert.match(render().text, /索引.*锁.*未写入.*未暂存/)
  H.rmFile(root, '.git/index.lock')
  await render().click(/^保留我的$/)
  staged('local-1\nlocal-2\n')
  assert.match(render().text, /已写入.*已暂存/)
})

test('写盘后 git add 失败，展示尚未暂存并允许只重试暂存', async t => {
  const { root, merge, call, read, git, staged } = await repository(t)
  merge()
  const render = panel(await call('conflicts'), call, 'en', true)
  git('config', 'filter.block.clean', 'false')
  git('config', 'filter.block.required', 'true')
  H.writeFile(root, '.git/info/attributes', file + ' filter=block\n')
  await render().click(/^Keep theirs$/)
  assert.deepEqual(read(), Buffer.from('incoming-1\nincoming-2\n'))
  assert.equal(git('ls-files', '-u').trimEnd().split('\n').length, 3)
  const failed = render({ diff: (await call('fileDiff')).diff })
  assert.match(failed.text, /written.*not staged/i)
  assert.match(failed.text, /filter/i)
  assert.doesNotMatch(failed.text, /[\u4e00-\u9fff]/)
  H.rmFile(root, '.git/info/attributes')
  H.writeFile(root, '.git/index.lock', 'locked during retry')
  await render().click(/retry.*(stag|git add)/i)
  assert.match(render().text, /written.*not staged.*index.*locked/i)
  H.rmFile(root, '.git/index.lock')
  await render().click(/retry.*(stag|git add)/i)
  staged('incoming-1\nincoming-2\n')
  assert.doesNotMatch(render().text, /not staged|retry/i)
  assert.match(render().text, /staged/i)
})

const block = i => '<<<<<<< HEAD\r\nlocal' + i + '\r\n=======\r\nother' + i + '\r\n>>>>>>> side\r\n'

test('501 块可在一次部分写回后继续，直到暂存；字节保留 CRLF 与无末尾换行', async t => {
  const { commit, write, call, staged, git } = await repository(t)
  commit('initial', 'base')
  write(Array.from({ length: 501 }, (_, i) => block(i)).join('') + 'tail')
  const render = panel(await call('conflicts'), call, 'zh', true)
  await render().click(/^全部保留我的$/)
  assert.equal(git('show', ':' + file), 'initial')
  assert.match(render().text, /500.*剩余\s*1.*未暂存/)
  await render().click(/^全部保留我的$/)
  staged(Array.from({ length: 501 }, (_, i) => 'local' + i + '\r\n').join('') + 'tail')
  assert.match(render().text, /已暂存/)
})

test('手选首块后隐藏旧 AI 建议，更新后只采纳对应第二块', async t => {
  const { merge, write, call, staged, propose } = await repository(t)
  merge()
  write(block(0) + 'gap\r\n' + block(1))
  const proposal = await propose([0, 1].map(blockId => ({ blockId, choice: 'custom', customText: 'merged' + blockId })))
  const render = panel(await call('conflicts'), call, 'en')
  await render({ proposal }).click(/^Keep mine$/)
  assert.doesNotMatch(render({ proposal }).text, /merged0|Accept this block/)
  const updated = (await call('snapshot')).proposals[0]
  const wrongKey = { ...updated, decisions: [{ ...updated.decisions[0], blockKey: proposal.decisions[0].blockKey }] }
  assert.doesNotMatch(render({ proposal: wrongKey }).text, /merged1|Accept this block/)
  const view = render({ proposal: updated })
  assert.match(view.text, /merged1/)
  await view.click(/Accept this block/)
  staged('local0\r\ngap\r\nmerged1\r\n')
  assert.match(render().text, /backup/i)
})

test('外部修改后，旧手动按钮和 AI 提议均不能写回', async t => {
  const { merge, read, write, call, git, propose } = await repository(t)
  merge()
  const proposal = await propose([{ blockId: 0, choice: 'theirs' }])
  const render = panel(await call('conflicts'), call)
  write('changed\n' + read().toString())
  const before = read()
  await render({ proposal }).click(/^保留我的$/)
  assert.deepEqual(read(), before)
  assert.match(render({ proposal }).text, /文件.*变化|文件.*改变/)
  assert.doesNotMatch(render({ proposal }).text, /采纳此块/)
  await render({ proposal, tray: true }).click(/采纳全部/)
  assert.deepEqual(read(), before)
  assert.equal(git('ls-files', '-u').trimEnd().split('\n').length, 3)
})

test('从工作区打开 AI 托盘，锁定时保留建议可重试，成功后提示备份和暂存结果', async t => {
  const { root, merge, read, call, staged, propose } = await repository(t)
  merge()
  const before = read()
  await propose([{ blockId: 0, choice: 'custom', customText: 'resolved' }])
  const render = panel(await call('snapshot'), call)
  await render().click(/审阅 AI 方案/)
  H.writeFile(root, '.git/index.lock', 'locked during proposal')
  await render().click(/一键采纳全部/)
  assert.deepEqual(read(), before)
  assert.match(render().text, /索引.*锁.*未写入/)
  H.rmFile(root, '.git/index.lock')
  await render().click(/一键采纳全部/)
  staged('resolved\n')
  assert.match(render().text, /已暂存.*备份/)
  assert.doesNotMatch(render().text, /一键采纳全部/)
})

test('等待托盘部分写入的回执时已打开下一个文件，迟到的结果不能切回前一个文件', async t => {
  const { root, merge, write, call, propose } = await repository(t)
  merge()
  write(block(0) + block(1))
  H.writeFile(root, 'next.txt', block(2))
  await propose([{ blockId: 0, choice: 'ours' }])
  await propose([{ blockId: 0, choice: 'theirs' }], 'next.txt')
  const snap = await call('snapshot')
  const done = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const render = panel(snap, async (action, args) => {
    const out = await call(action, args)
    if (action === 'applyConflictProposal') {
      done.resolve(out)
      await resume.promise
    }
    return out
  })
  await render().click(/审阅 AI 方案/)
  const first = snap.proposals.findIndex(p => p.path === file)
  const applying = render().click(/一键采纳全部/, first)
  assert.equal((await done.promise).remaining, 1)
  await render().click(/去查看并逐块对比/, 1 - first)
  assert.equal(render().diffPath, 'next.txt')
  resume.resolve()
  await applying
  assert.equal(render().diffPath, 'next.txt')
})

test('联合差异正确处理第二列增删前缀与结果行号', () => {
  const { lines } = panel()({ diff: { hunks: [{
    header: '@@@ -5,2 -3,2 +7,2 @@@', combined: true, parentStarts: [5, 3], oldStart: 5, newStart: 7,
    lines: [' -removed', ' +added', '  kept'],
  }] } })
  assert.match(lines[0].props.className, /gsp-del/)
  assert.match(lines[1].props.className, /gsp-add/)
  assert.deepEqual(lines.map(line => line.children.at(-2).children[0]), ['', '7', '8'])
})

test('二进制、无文本差异、解析失败分别提示，失败保留原始差异', () => {
  for (const lang of ['zh', 'en']) for (const gitMode of [false, true]) {
    const render = panel({}, null, lang, gitMode)
    const failed = render({ diff: { error: 'parse', text: '@@@ invalid patch' } }).text
    assert.match(failed, lang === 'zh' ? /解析/ : /parse/i)
    assert.match(failed, /invalid patch/)
    assert.match(render({ diff: { binary: true } }).text, lang === 'zh' ? /二进制/ : /binary/i)
    assert.match(render({ diff: { empty: true } }).text, lang === 'zh' ? /没有.*文本差异/ : /no text/i)
  }
})

'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const H = require('./helpers.cjs')

process.env.GIT_SAVE_POINT_NO_WATCH = '1'

async function setup(t) {
  const cwd = H.makeRepo()
  t.after(() => H.cleanup(cwd))
  const git = (...args) => H.gitSync(cwd, args)
  const write = (file, data) => H.writeFile(cwd, file, data)
  const read = file => fs.readFileSync(path.join(cwd, file))
  const hook = (name, data) => {
    git('config', 'core.hooksPath', '.git/hooks')
    fs.chmodSync(write('.git/hooks/' + name, '#!/bin/sh\n' + data + '\n'), 0o755)
  }
  write('a.txt', 'base\n')
  git('add', 'a.txt')
  git('commit', '-qm', 'base')
  const head = git('rev-parse', 'HEAD').trim()
  let tool, route
  const host = await import('../index.js')
  host.apply({
    workingDirectory: { defaultDirectory: cwd },
    sessions: { get: () => undefined },
    tools: { register: value => { tool = value } },
    connection: { fetch: { register: value => { route = value } } },
    effect: fn => t.after(fn()),
  })
  const propose = groups => tool.execute({ action: 'propose_commits', groups }, {})
  const apply = async (id, extra = {}) => (await route.fetch({ json: async () => ({ action: 'applyCommitProposal', id, ...extra }) })).json()
  async function saveGroups(groups) {
    const proposal = await propose(groups)
    assert.equal(proposal.ok, true, proposal.message)
    return apply(proposal.proposalId)
  }
  const save = (...paths) => saveGroups([{ message: 'save selected', paths }])
  return { git, write, read, hook, head, save, saveGroups, propose, apply }
}

test('AI 分组仅提交所选文件，未选文件的独立暂存版本同时保存在真索引和保护点', async t => {
  const { git, write, read, head, save } = await setup(t)
  write('a.txt', 'INDEX-ONLY\n')
  git('add', 'a.txt')
  write('a.txt', 'base\n')
  write('b.txt', 'selected\n')
  const out = await save('b.txt')
  assert.equal(out.ok, true, JSON.stringify(out.failed))
  assert.equal(git('show', ':a.txt'), 'INDEX-ONLY\n')
  assert.equal(git('show', 'HEAD:a.txt'), 'base\n')
  assert.deepEqual(read('a.txt'), Buffer.from('base\n'))
  assert.equal(git('show', 'HEAD:b.txt'), 'selected\n')
  assert.equal(git('show', ':b.txt'), 'selected\n')
  assert.equal(git('rev-parse', 'HEAD^').trim(), head)
  assert.equal(git('show', out.recovery.ref + ':a.txt'), 'base\n')
  assert.equal(git('show', out.recovery.indexTree + ':a.txt'), 'INDEX-ONLY\n')
})

test('03 AI 分组按属性提交 LF，保护点另存原始混合行尾及独立暂存内容', async t => {
  const { git, write, read, save } = await setup(t)
  write('.gitattributes', 'a.txt text eol=lf\n')
  git('add', '.gitattributes')
  git('commit', '-qm', 'attributes')
  write('a.txt', 'staged\n')
  git('add', 'a.txt')
  const work = Buffer.from('工作区\r\n第二行\n')
  write('a.txt', work)
  const out = await save('a.txt')
  assert.ok(out.ok, JSON.stringify(out.failed))
  assert.equal(git('show', 'HEAD:a.txt'), '工作区\n第二行\n')
  assert.equal(git('rev-parse', 'HEAD^{tree}').trim(), out.recovery.tree)
  assert.equal(git('show', out.recovery.ref + '^2:a.txt'), 'staged\n')
  assert.deepEqual(Buffer.from(git('show', out.recovery.rawTree + ':a.txt')), work)
  assert.deepEqual(read('a.txt'), work)
})

for (const problem of ['missing-file', 'rejected-commit', 'failed-backup']) {
  test('AI 分组失败后保留 HEAD、暂存区和工作区原内容 · ' + problem, async t => {
    const { git, write, read, head, save, hook } = await setup(t)
    write('a.txt', 'intermediate')
    git('add', 'a.txt')
    write('a.txt', 'final')
    write('b.txt', 'selected')
    if (problem === 'failed-backup') write('.git/git-save-point', 'blocked')
    if (problem === 'rejected-commit') hook('pre-commit', 'exit 1')
    const index = read('.git/index')
    const out = await save(problem === 'missing-file' ? 'gone.txt' : 'b.txt')
    assert.equal(out.ok, false)
    assert.equal(git('rev-parse', 'HEAD').trim(), head)
    assert.equal(git('show', ':a.txt'), 'intermediate')
    assert.deepEqual(read('a.txt'), Buffer.from('final'))
    assert.deepEqual(read('b.txt'), Buffer.from('selected'))
    assert.deepEqual(read('.git/index'), index)
    if (problem === 'failed-backup') {
      assert.match(out.message, /EEXIST|mkdir-failed/)
      assert.equal(git('for-each-ref', 'refs/git-save-point/recoveries'), '')
    }
  })
}

test('AI 分组按字面提交方括号和前导空格，不扩大路径选择', async t => {
  const { git, write, save } = await setup(t)
  for (const file of ['[id].js', 'i.js', 'd.js', ' 中文.txt', '中文.txt']) write(file, file)
  const out = await save('[id].js', ' 中文.txt')
  assert.equal(out.ok, true, JSON.stringify(out.failed))
  assert.deepEqual(git('diff-tree', '--no-commit-id', '-r', '-z', '--name-only', 'HEAD').split('\0').filter(Boolean).sort(),
    [' 中文.txt', '[id].js'])
})

test('AI 仅收到重命名新路径时整组提交两端，其他文件的暂存和工作区字节不变', async t => {
  const { git, write, read, save } = await setup(t)
  for (const p of ['i.js', 'd.js']) write(p, 'original ' + p)
  git('add', '-A')
  git('commit', '-qm', 'siblings')
  git('mv', 'a.txt', '[id].js')
  for (const p of ['i.js', 'd.js']) write(p, 'index ' + p)
  git('add', '-A')
  for (const p of ['i.js', 'd.js']) write(p, 'disk ' + p)
  const out = await save('[id].js')
  assert.equal(out.ok, true, JSON.stringify(out.failed))
  assert.deepEqual(git('ls-tree', '--name-only', '-z', 'HEAD').split('\0').filter(Boolean), ['[id].js', 'd.js', 'i.js'])
  assert.equal(git('show', 'HEAD:[id].js'), 'base\n')
  assert.deepEqual(git('diff', '--cached', '--name-only', '-z').split('\0').filter(Boolean), ['d.js', 'i.js'])
  for (const p of ['i.js', 'd.js']) {
    assert.equal(git('show', 'HEAD:' + p), 'original ' + p)
    assert.equal(git('show', ':' + p), 'index ' + p)
    assert.deepEqual(read(p), Buffer.from('disk ' + p))
  }
})

test('AI 不把重命名旧位置重新创建的未选文件带入提交', async t => {
  const { git, write, read, save } = await setup(t)
  git('mv', 'a.txt', '新.txt')
  write('a.txt', 'unrelated')
  const out = await save('新.txt')
  assert.equal(out.ok, true, JSON.stringify(out.failed))
  assert.equal(git('ls-tree', '-z', '--name-only', 'HEAD'), '新.txt\0')
  assert.equal(git('status', '--porcelain', '-z'), '?? a.txt\0')
  assert.deepEqual(read('a.txt'), Buffer.from('unrelated'))
})

test('AI 审阅显示真实旧名；拒绝拆组，以及审阅后变化的重命名关系', async t => {
  const { git, write, propose, apply, head } = await setup(t)
  git('mv', 'a.txt', '新.txt')
  const group = { message: '改名', paths: ['新.txt'] }
  const split = await propose([group, { message: '删除', paths: ['a.txt'] }])
  assert.equal(split.error, 'rename-check')
  const pending = await propose([group])
  assert.deepEqual(pending.proposal.groups[0].renames, [{ path: '新.txt', renameFrom: 'a.txt' }])
  write('新.txt', 'unrelated\n')
  git('add', '-A')
  const before = git('ls-files', '-s', '-z')
  const out = await apply(pending.proposalId)
  assert.equal(out.error, 'rename-check')
  assert.equal(git('rev-parse', 'HEAD').trim(), head)
  assert.equal(git('ls-files', '-s', '-z'), before)
})

test('AI 提交期间另一个 Git 进程暂存的文件不混入提交，也不会被旧索引覆盖', async t => {
  const { git, write, save, hook } = await setup(t)
  write('b.txt', 'selected')
  write('c.txt', 'concurrent')
  hook('pre-commit', 'unset GIT_INDEX_FILE\ngit add -- c.txt')
  const out = await save('b.txt')
  assert.equal(out.ok, true, JSON.stringify(out.failed))
  assert.deepEqual(out.completed[0].paths, ['b.txt'])
  assert.equal(git('diff-tree', '--no-commit-id', '-r', '--name-only', 'HEAD'), 'b.txt\n')
  assert.equal(git('show', ':c.txt'), 'concurrent')
  assert.equal(git('diff', '--cached', '--name-only'), 'c.txt\n')
})

test('AI 分组在首笔之前检查所有候选内容，风险确认绑定原分组及内容', async t => {
  const { git, write, propose, apply, head } = await setup(t)
  write('b.txt', 'selected')
  write('private/key.pem', 'test key')
  const groups = [{ message: 'one', paths: ['b.txt'] }, { message: 'two', paths: ['private/key.pem'] }]
  const { proposalId } = await propose(groups)
  const risk = await apply(proposalId, { riskConfirmed: true })
  assert.equal(risk.error, 'save-risk')
  assert.deepEqual(risk.warnings.map(w => w.path), ['private/key.pem'])
  assert.ok(risk.token)
  assert.equal(git('rev-parse', 'HEAD').trim(), head)
  assert.equal(git('for-each-ref', 'refs/git-save-point/recoveries'), '')
  assert.equal(git('diff', '--cached', '--name-only'), '')
  const confirmation = { token: risk.token, riskConfirmed: true }
  assert.equal((await apply(proposalId, { ...confirmation, groups: groups.slice(1) })).ok, false)
  write('private/key.pem', 'more key')
  assert.equal((await apply(proposalId, confirmation)).ok, false)
  assert.equal(git('rev-parse', 'HEAD').trim(), head)
  write('private/key.pem', 'test key')
  const accepted = await apply(proposalId, confirmation)
  assert.equal(accepted.ok, true, JSON.stringify(accepted))
  assert.deepEqual(accepted.completed.map(group => group.paths), [['b.txt'], ['private/key.pem']])
  assert.equal(git('show', 'HEAD:private/key.pem'), 'test key')
})

test('AI 提案冻结选中文件、暂存内容、分支和 HEAD，拒绝同范围漂移或替换路径', async t => {
  const { git, write, propose, apply, head } = await setup(t)
  write('b.txt', 'first')
  write('c.txt', 'third')
  const { proposalId } = await propose([{ message: 'one', paths: ['b.txt'] }])
  const branch = git('branch', '--show-current').trim()
  const reject = async extra => {
    const before = git('rev-parse', 'HEAD')
    const index = git('ls-files', '-s', '-z')
    const out = await apply(proposalId, extra)
    assert.equal(out.error, 'stale-proposal', JSON.stringify(out))
    assert.equal(git('rev-parse', 'HEAD'), before)
    assert.equal(git('ls-files', '-s', '-z'), index)
  }
  write('b.txt', 'later')
  await reject()
  const noId = await apply(undefined, { groups: [{ message: 'one', paths: ['b.txt'] }] })
  assert.equal(noId.ok, false)
  assert.equal(git('rev-parse', 'HEAD').trim(), head)
  git('add', 'b.txt')
  write('b.txt', 'first')
  await reject()
  git('restore', '--staged', 'b.txt')
  await reject({ groups: [{ message: 'one', paths: ['c.txt'] }] })
  git('switch', '-qc', 'other')
  assert.equal(git('rev-parse', 'HEAD').trim(), head)
  await reject()
  git('switch', '-q', branch)
  git('commit', '--allow-empty', '-qm', 'external')
  await reject()
})

test('AI 回执逐笔列出树中实际变化的路径，包括重命名两端并剔除无改动项', async t => {
  const { git, write, save } = await setup(t)
  write('keep.txt', 'unchanged')
  git('add', 'keep.txt')
  git('commit', '-qm', 'base 2')
  git('mv', 'a.txt', 'new.txt')
  const out = await save('new.txt', 'keep.txt')
  assert.equal(out.ok, true)
  const actual = git('diff-tree', '--no-commit-id', '-r', '--name-only', '-z', '--no-renames', 'HEAD').split('\0').filter(Boolean)
  assert.deepEqual(out.completed[0].paths, actual)
  assert.deepEqual(actual, ['a.txt', 'new.txt'])
})

test('提交钩子改写本组树时按实际提交报告并停止下一组，保留真实索引', async t => {
  const { git, write, hook, saveGroups } = await setup(t)
  write('b.txt', 'one')
  write('c.txt', 'two')
  write('hook.txt', 'extra')
  hook('pre-commit', 'git add -- hook.txt')
  const out = await saveGroups([{ message: 'one', paths: ['b.txt'] }, { message: 'two', paths: ['c.txt'] }])
  assert.equal(out.ok, false)
  assert.equal(out.completed.length, 1)
  assert.equal(out.completed[0].hash, git('rev-parse', 'HEAD').trim())
  assert.deepEqual(out.completed[0].paths, ['b.txt', 'hook.txt'])
  assert.equal(git('show', 'HEAD:hook.txt'), 'extra')
  assert.deepEqual(out.remaining.map(g => g.paths), [['c.txt']])
  assert.deepEqual(git('ls-files', '-z'), 'a.txt\0')
})

test('提交成功后所选路径已被重新暂存时，保留并发版本并报告本组已提交', async t => {
  const { git, write, save, hook } = await setup(t)
  write('a.txt', 'selected')
  hook('post-commit', 'unset GIT_INDEX_FILE\nprintf newer >a.txt\ngit add -- a.txt')
  const out = await save('a.txt')
  assert.equal(out.ok, false)
  assert.equal(out.completed.length, 1)
  assert.equal(out.remaining.length, 0)
  assert.equal(git('show', 'HEAD:a.txt'), 'selected')
  assert.equal(git('show', ':a.txt'), 'newer')
})

test('AI 分组拒绝覆盖目录指向的多个未选文件', async t => {
  const { git, head, write, save } = await setup(t)
  write('nested/first.txt', 'staged')
  git('add', 'nested/first.txt')
  write('nested/first.txt', 'later')
  write('nested/second.txt', 'other')
  const out = await save('nested')
  assert.equal(out.ok, false)
  assert.equal(git('rev-parse', 'HEAD').trim(), head)
  assert.equal(git('show', ':nested/first.txt'), 'staged')
})

test('多组 AI 存档期间出现合并状态，后续组不消费 MERGE_HEAD', async t => {
  const { git, head, write, read, hook, saveGroups } = await setup(t)
  write('b.txt', 'one')
  write('c.txt', 'two')
  hook('post-commit', 'git rev-parse HEAD^ > .git/MERGE_HEAD')
  const out = await saveGroups([{ message: 'one', paths: ['b.txt'] }, { message: 'two', paths: ['c.txt'] }])
  assert.equal(out.ok, false)
  assert.equal(out.completed.length, 1)
  assert.equal(out.remaining[0].message, 'two')
  assert.equal(read('.git/MERGE_HEAD').toString().trim(), head)
  assert.equal(git('rev-parse', 'HEAD^').trim(), head)
  assert.deepEqual(read('c.txt'), Buffer.from('two'))
})

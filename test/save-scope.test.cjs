'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const H = require('./helpers.cjs')

process.env.GIT_SAVE_POINT_NO_WATCH = '1'

async function setup(t) {
  const repo = H.makeRepo()
  t.after(() => H.cleanup(repo))
  const git = (...args) => H.gitSync(repo, args)
  const write = (p, data) => H.writeFile(repo, p, data)
  const read = p => fs.readFileSync(path.join(repo, p))
  write('a.txt', 'base')
  git('add', '-A')
  git('commit', '-qm', 'base')
  const head = () => git('rev-parse', 'HEAD').trim()
  const ref = { repo, head: head(), branch: git('branch', '--show-current').trim() }
  let route, tool
  const host = await import('../index.js')
  host.apply({
    workingDirectory: { defaultDirectory: repo }, sessions: { get: () => undefined },
    tools: { register: value => { tool = value } },
    connection: { fetch: { register: value => { route = value } } },
    effect: f => t.after(f()),
  })
  const call = async (action, params = {}) => (await route.fetch({ json: async () => ({ action, ...params }) })).json()
  const save = (token, riskConfirmed) => call('execute', { actionKey: 'save', confirmed: true, token, riskConfirmed })
  return { repo, git, write, read, head, ref, call, save, tool }
}

test('07/08 新目录展开到 blob，通用执行不能只靠 confirmed 跳过安检', async t => {
  const { write, read, head, ref, call, save, git } = await setup(t)
  write('dir/.env', 'private')
  write('dir/sub/key.pem', 'key')
  write('dir/big.bin', Buffer.alloc(11 * 1024 * 1024))
  const index = read('.git/index')
  const check = await call('preSaveCheck')
  assert.equal(check.safe, false)
  assert.deepEqual(check.warnings.map(w => w.path).sort(), ['dir/.env', 'dir/big.bin', 'dir/sub/key.pem'])
  assert.equal((await call('snapshot')).snapshot.summary.saveCount, 3)
  assert.equal((await save()).ok, false)
  assert.equal((await save(check.token)).ok, false)
  assert.equal((await save(undefined, true)).ok, false)
  assert.equal(head(), ref.head)
  assert.deepEqual(read('.git/index'), index)
  assert.equal(git('fsck', '--no-reflogs', '--unreachable'), '')
})

test('08/09 暂存大文件按索引大小检查，不混入工作区 .env，拒绝忽略暂存项', async t => {
  const { write, git, read, call, save } = await setup(t)
  const size = 11 * 1024 * 1024
  write('big.bin', Buffer.alloc(size))
  git('add', 'big.bin')
  write('big.bin', 'small')
  write('.env', 'other')
  const check = await call('preSaveCheck')
  assert.deepEqual(check.warnings.map(w => [w.path, w.sizeBytes, w.tracked]), [['big.bin', size, true]])
  assert.equal((await call('ignoreSaveWarnings', { token: check.token })).ok, false)
  assert.throws(() => read('.gitignore'), { code: 'ENOENT' })
  assert.equal((await save(check.token, true)).ok, true)
  assert.equal(Number(git('cat-file', '-s', 'HEAD:big.bin')), size)
  assert.equal(read('big.bin').toString(), 'small')
  assert.equal(git('status', '--porcelain'), ' M big.bin\n?? .env\n')
})

test('09 忽略精确的新文件路径，复查并等用户确认新清单，不覆盖已有规则', async t => {
  const { call, write, read, git, head, ref, save } = await setup(t)
  write('.gitignore', '# keep')
  write('sub/[id].pem', 'private')
  write('sub/other.txt', 'OK')
  const { token } = await call('preSaveCheck')
  const after = await call('ignoreSaveWarnings', { token })
  assert.equal(after.ok, true, JSON.stringify(after))
  assert.equal(after.safe, true)
  assert.deepEqual(after.paths, ['.gitignore', 'sub/other.txt'])
  assert.match(read('.gitignore').toString(), /^# keep\r?\n/)
  assert.equal(head(), ref.head)
  assert.equal((await save(token, true)).ok, false)
  assert.equal((await save(after.token)).ok, true)
  assert.equal(git('ls-tree', '-r', '--name-only', 'HEAD'), '.gitignore\na.txt\nsub/other.txt\n')
  assert.equal(read('sub/[id].pem').toString(), 'private')
})

test('07 即使只有一条 UU，宿主也不能隐式 add 后完成合并', async t => {
  const { call, git, write, ref, save, head, read } = await setup(t)
  git('switch', '-qc', 'topic')
  write('a.txt', 'topic')
  git('commit', '-qam', 'topic')
  git('switch', '-q', ref.branch)
  write('a.txt', 'mine')
  git('commit', '-qam', 'mine')
  assert.throws(() => git('merge', '--no-edit', 'topic'))
  const before = [head(), git('ls-files', '-u'), read('a.txt'), read('.git/MERGE_HEAD')]
  const checked = await call('preSaveCheck')
  const out = await save(checked.token, true)
  assert.equal(out.ok, false)
  assert.equal(checked.ok, false)
  assert.deepEqual([head(), git('ls-files', '-u'), read('a.txt'), read('.git/MERGE_HEAD')], before)
})

test('09 已跟踪的 .env 不能自动忽略，写入规则后也不能静默并入', async t => {
  const { git, write, ref, read, call, head } = await setup(t)
  write('.env', 'old')
  git('add', '.env')
  git('commit', '-qm', 'placeholder')
  ref.head = head()
  write('.env', 'new')
  const preview = await call('amendPreview', ref)
  assert.equal(preview.warnings[0].tracked, true)
  assert.equal((await call('ignoreSaveWarnings', { ...ref, amend: true, token: preview.token })).ok, false)
  write('.gitignore', '.env\n')
  const check = await call('amendPreview', ref)
  assert.equal((await call('amendLastSave', { ...ref, token: check.token })).ok, false)
  assert.equal(head(), ref.head)
  assert.equal(git('show', ':.env'), 'old')
  assert.equal(read('.env').toString(), 'new')
})

test('15 并入绑定原预演，缺凭据、只改说明后新增文件和同路径等长改动都失效', async t => {
  const { call, write, git, ref, head } = await setup(t)
  const req = { ...ref, message: 'rename' }
  const preview = await call('amendPreview', req)
  assert.equal(preview.scope, 'message')
  write('extra.txt', 'one')
  assert.equal((await call('amendLastSave', req)).ok, false)
  assert.equal((await call('amendLastSave', { ...req, token: preview.token })).ok, false)
  for (const staged of [false, true]) {
    if (staged) git('add', 'extra.txt')
    const current = await call('amendPreview', req)
    write('extra.txt', staged ? 'new' : 'two')
    if (staged) git('add', 'extra.txt')
    assert.equal((await call('amendLastSave', { ...req, token: current.token, riskConfirmed: true })).ok, false)
    assert.equal(head(), ref.head)
  }
  assert.equal(git('show', ':extra.txt'), 'new')
  assert.equal(git('for-each-ref', 'refs/git-save-point/recoveries'), '')
})

test('15 快存及 AI 操作确认拒绝同路径等长变化、同 HEAD 切分支和跨仓复用', async t => {
  const { call, git, write, ref, head, save, tool } = await setup(t)
  write('a.txt', 'one')
  const snap = (await call('snapshot')).snapshot
  const check = await call('preSaveCheck')
  const proposed = await tool.execute({ action: 'propose_action', actionKey: 'save', input: { message: 'test' } }, {})
  assert.ok(proposed.ok, JSON.stringify(proposed))
  write('a.txt', 'two')
  assert.equal((await save(check.token)).ok, false)
  assert.equal((await call('preSaveCheck', { expectedToken: snap.summary.saveToken })).ok, false)
  assert.equal((await call('applyActionProposal', { id: proposed.proposalId })).ok, false)
  write('a.txt', 'one')
  git('switch', '-qc', 'other')
  assert.equal((await save(check.token, true)).ok, false)
  assert.equal(head(), ref.head)
  const other = await setup(t)
  other.write('a.txt', 'one')
  assert.equal((await other.save(check.token)).ok, false)
})

test('07 切换分支前自动存档同样拦截敏感文件，不影响已暂存版本', async t => {
  const { git, call, write, head, ref } = await setup(t)
  git('branch', 'topic')
  write('a.txt', 'staged')
  git('add', 'a.txt')
  write('a.txt', 'later')
  write('.env', 'dummy')
  const request = { actionKey: 'switchBranch', input: { mode: 'save', branchName: 'topic' } }
  const { plan } = await call('plan', request)
  assert.deepEqual(plan.paths, ['.env', 'a.txt'])
  const out = await call('execute', { ...request, confirmed: true, token: plan.token })
  assert.equal(out.error, 'save-risk')
  assert.equal(head(), ref.head)
  assert.equal(git('branch', '--show-current').trim(), ref.branch)
  assert.equal(git('show', ':a.txt'), 'staged')
})

test('16 快存遇到提交钩子改树时，报告原 HEAD 和实际路径，不发布提交和索引', async t => {
  const { git, call, save, write, head } = await setup(t)
  write('a.txt', 'staged')
  git('add', 'a.txt')
  write('other.txt', 'from hook')
  git('config', 'core.hooksPath', '.git/hooks')
  fs.chmodSync(write('.git/hooks/pre-commit', '#!/bin/sh\ngit add -- other.txt\n'), 0o755)
  const check = await call('preSaveCheck')
  const before = head()
  const out = await save(check.token)
  assert.equal(out.ok, false)
  assert.equal(head(), before)
  assert.equal(out.result.committed, false)
  assert.equal(out.result.hash, head())
  assert.deepEqual(out.result.paths, ['a.txt', 'other.txt'])
  assert.equal(git('ls-files'), 'a.txt\n')
})

test('16 AI 分组与快存共享同一工作树的忙碌锁', async t => {
  const { git, call, save, write, tool } = await setup(t)
  write('b.txt', 'group')
  write('c.txt', 'other')
  const proposal = await tool.execute({ action: 'propose_commits', groups: [{ message: 'one', paths: ['b.txt'] }] }, {})
  const [group, quick] = await Promise.all([call('applyCommitProposal', { id: proposal.proposalId }), save()])
  assert.equal(group.ok, true)
  assert.equal(quick.error, 'busy')
  assert.equal(git('ls-tree', '--name-only', 'HEAD'), 'a.txt\nb.txt\n')
  assert.equal(git('status', '--porcelain'), '?? c.txt\n')
})

for (const amend of [false, true]) {
  test('27 身份缺失后原索引不变，继续编辑必须重新确认并提交新内容 · ' + (amend ? '并入' : '快存'), async t => {
    const { call, git, write, read, ref, save, head } = await setup(t)
    const preview = () => amend ? call('amendPreview', ref) : call('preSaveCheck')
    const submit = token => amend ? call('amendLastSave', { ...ref, token }) : save(token)
    write('b.txt', 'one')
    const before = read('.git/index')
    git('config', 'user.name', '')
    const first = await preview()
    const failed = await submit(first.token)
    assert.equal(failed.ok, false)
    if (!amend) assert.ok(failed.result.needsConfig)
    assert.deepEqual(read('.git/index'), before)
    assert.equal(head(), ref.head)
    write('b.txt', 'two')
    git('config', 'user.name', 'trial')
    assert.equal((await submit(first.token)).ok, false)
    const checked = await preview()
    assert.equal(checked.scope, 'all')
    const retried = await submit(checked.token)
    assert.ok(retried.ok, JSON.stringify(retried))
    assert.equal(git('show', 'HEAD:b.txt'), 'two')
    assert.equal(git('status', '--porcelain'), '')
  })
}

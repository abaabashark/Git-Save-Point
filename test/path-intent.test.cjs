'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const H = require('./helpers.cjs')
const I = require('../lib/intent.cjs')
const { createGitExecutor } = require('../lib/git-exec.cjs')
const { parseStatusZ } = require('../lib/git-model.cjs')

function repo(t) {
  const cwd = H.makeRepo()
  t.after(() => H.cleanup(cwd))
  const ex = createGitExecutor({ cwd })
  const git = (...args) => H.gitSync(cwd, args)
  const write = (p, data) => H.writeFile(cwd, p, data)
  const read = p => fs.readFileSync(path.join(cwd, p))
  const exists = p => fs.existsSync(path.join(cwd, p))
  const commit = () => { git('add', '-A'); git('commit', '-qm', 'base') }
  const plan = (action, input) => I.buildActionPlan(ex, action, input, parseStatusZ(git('status', '--porcelain=v1', '-z')))
  async function run(action, input) {
    const preview = await plan(action, input)
    const logs = []
    const out = await I.executePlan(ex, preview, { confirmed: true, onStep: s => logs.push(s.cmd) })
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.deepEqual(logs, preview.scripts)
    return out
  }
  return { ex, git, write, read, exists, commit, plan, run }
}

for (const action of ['stage', 'unstage', 'restore', 'discard', 'stash']) {
  test('11 ' + action + ' 只作用于 [id].js，保留 i.js 与 d.js 独立的工作版和暂存版', async t => {
    const { git, write, read, commit, run } = repo(t)
    const selected = '[id].js'
    const others = ['i.js', 'd.js']
    const files = [selected, ...others]
    for (const p of files) write(p, 'base\n')
    commit()
    for (const p of files) write(p, 'index ' + p + '\n')
    git('add', '-A')
    for (const p of files) write(p, 'disk ' + p + '\n')
    const index = git('ls-files', '-s', '-z', '--', ...others)
    await run(action, { paths: [selected] })
    for (const p of others) assert.deepEqual(read(p), Buffer.from('disk ' + p + '\n'))
    assert.equal(git('ls-files', '-s', '-z', '--', ...others), index)
    const disk = 'disk ' + selected + '\n'
    const staged = 'index ' + selected + '\n'
    assert.equal(read(selected).toString(), { stage: disk, unstage: disk, discard: staged }[action] || 'base\n')
    assert.equal(git('show', ':' + selected), { stage: disk, discard: staged }[action] || 'base\n')
    if (action === 'stash') {
      assert.equal(git('stash', 'show', '--name-only', '-z'), selected + '\0')
      assert.equal(git('show', 'stash:' + selected), disk)
      assert.equal(git('show', 'stash^2:' + selected), staged)
    }
  })
}

test('11 选中草稿保留前导空格，目录仍递归处理，空文件名不降级为全仓操作', async t => {
  const { git, write, read, exists, commit, run, plan } = repo(t)
  write('文件.txt', 'base\n')
  commit()
  write('文件.txt', 'work\n')
  write(' 文件.txt', 'selected\n')
  write('[id]/目录/文件', 'nested\n')
  write('i/目录/文件', 'other\n')
  assert.equal((await plan('stash', { paths: [''] })).ok, false)
  await run('stash', { paths: [' 文件.txt', '[id]'] })
  assert.equal(read('文件.txt').toString(), 'work\n')
  assert.equal(read('i/目录/文件').toString(), 'other\n')
  assert.equal(exists(' 文件.txt'), false)
  assert.equal(exists('[id]/目录/文件'), false)
  assert.equal(git('show', 'stash^3: 文件.txt'), 'selected\n')
})

test('21 已暂存的新增和删除一起恢复，保护点保留独立的索引与工作区版本', async t => {
  const { ex, git, write, read, exists, commit, run } = repo(t)
  write('删除.txt', 'base\n')
  commit()
  git('rm', '-q', '删除.txt')
  write('新增.txt', 'staged\n')
  git('add', '新增.txt')
  write('新增.txt', 'work\n')
  const out = await run('restore', { paths: ['新增.txt', '删除.txt'] })
  assert.equal(git('status', '--porcelain'), '')
  assert.equal(read('删除.txt').toString(), 'base\n')
  assert.equal(exists('新增.txt'), false)
  const rec = (await I.loadRecoveries(ex)).find(r => r.id === out.recoveryId)
  assert.equal(git('show', rec.indexTree + ':新增.txt'), 'staged\n')
  assert.equal(git('show', rec.ref + ':新增.txt'), 'work\n')
})

for (const action of ['restore', 'unstage', 'stash']) {
  test('23 选中重命名的新路径时 ' + action + ' 包含旧路径', async t => {
    const { ex, git, write, read, exists, commit, run } = repo(t)
    const before = '目录/旧名.ts'
    const after = '目录/新名.ts'
    write(before, 'source\n')
    commit()
    git('mv', before, after)
    const out = await run(action, { paths: [after] })
    assert.equal(git('diff', '--cached', '--name-only'), '')
    assert.equal(exists(after), action === 'unstage')
    assert.equal(exists(before), action !== 'unstage')
    assert.equal(read(action === 'unstage' ? after : before).toString(), 'source\n')
    if (action === 'stash') {
      assert.equal(git('ls-tree', '-rz', '--name-only', 'stash'), after + '\0')
    }
    if (action === 'restore') {
      const rec = (await I.loadRecoveries(ex)).find(r => r.id === out.recoveryId)
      const { files } = await I.recoveryDetail(ex, rec)
      assert.deepEqual(files.map(f => [f.state, f.renameFrom, f.path]), [['renamed', before, after]])
    }
  })
}

test('23 旧路径已被新文件占用，不能隐式覆盖或收走该文件', async t => {
  const { ex, git, write, read, commit, plan } = repo(t)
  write('old', 'source\n')
  commit()
  git('mv', 'old', 'new')
  write('old', 'other\n')
  const status = git('status', '--porcelain')
  for (const action of ['restore', 'stash']) {
    const out = await I.executePlan(ex, await plan(action, { paths: ['new'] }), { confirmed: true })
    assert.equal(out.ok, false)
    assert.equal(read('old').toString(), 'other\n')
    assert.equal(read('new').toString(), 'source\n')
    assert.equal(git('status', '--porcelain'), status)
    assert.equal(git('stash', 'list'), '')
  }
  write('new', 'edit\n')
  const staged = await I.executePlan(ex, await plan('stage', { paths: ['new'] }))
  assert.equal(staged.ok, true)
  assert.equal(git('show', ':new'), 'edit\n')
  assert.equal(git('ls-files', 'old'), '')
  assert.equal(read('old').toString(), 'other\n')
})

test('21 草稿选中的暂存删除在磁盘重新出现时不静默丢失索引状态', async t => {
  const { ex, git, write, read, commit, plan } = repo(t)
  write('file', 'base\n')
  commit()
  git('rm', '--cached', 'file')
  const status = git('status', '--porcelain')
  const out = await I.executePlan(ex, await plan('stash', { paths: ['file'] }))
  assert.equal(out.ok, false)
  assert.equal(read('file').toString(), 'base\n')
  assert.equal(git('status', '--porcelain'), status)
  assert.equal(git('stash', 'list'), '')
})

test('21 暂存删除后新建同名文件，明确确认后恢复到 HEAD，保护点仍能找回两份状态', async t => {
  const { ex, git, write, read, commit, plan, run } = repo(t)
  const p = '删除.txt'
  write(p, 'base\n')
  commit()
  git('rm', '-q', p)
  const input = { paths: [p] }
  const before = await plan('restore', input)
  write(p, 'recreated\n')
  const after = await plan('restore', input)
  assert.notDeepEqual(after.scripts, before.scripts)
  assert.equal((await I.executePlan(ex, before, { confirmed: true })).ok, false)
  const out = await run('restore', input)
  assert.equal(read(p).toString(), 'base\n')
  assert.equal(git('status', '--porcelain'), '')
  const rec = (await I.loadRecoveries(ex)).find(r => r.id === out.recoveryId)
  assert.equal(git('show', rec.ref + ':' + p), 'recreated\n')
  assert.equal(git('ls-tree', '-r', '--name-only', rec.indexTree), '')
  assert.equal((await I.applyRecovery(ex, rec)).ok, true)
  assert.equal(read(p).toString(), 'recreated\n')
  assert.equal(git('ls-files'), '')
})

test('30 中文分支创建、切走、再切回，非法名称不在报错前执行自动收草稿', async t => {
  const { git, write, read, commit, plan, run } = repo(t)
  write('file', 'base\n')
  commit()
  const current = () => git('branch', '--show-current').trim()
  const original = current()
  const branchName = '功能/开发分支'
  await run('branch', { branchName })
  assert.equal(current(), branchName)
  await run('switchBranch', { branchName: original })
  assert.equal(current(), original)
  await run('switchBranch', { branchName })
  assert.equal(current(), branchName)
  write('file', 'dirty\n')
  for (const name of ['开发..测试', '-f', '@{-1}']) {
    const bad = await plan('switchBranch', { branchName: name, mode: 'stash' })
    assert.equal(bad.ok, false)
    assert.equal(bad.error, 'invalid-branch-name')
    assert.ok(bad.message.includes(name), bad.message)
  }
  assert.equal(current(), branchName)
  assert.equal(read('file').toString(), 'dirty\n')
  assert.equal(git('stash', 'list'), '')
})

test('30 口语提取完整中文分支名，保留斜线和点号', () => {
  assert.equal(I.classifyIntent('开个分支叫 功能/开发.v1').params.branchName, '功能/开发.v1')
  assert.equal(I.classifyIntent('切到开发分支').params.branchName, '开发分支')
  assert.equal(I.classifyIntent('创建一个实验分支').params.branchName, undefined)
})

test('30 切换到不存在的分支不能误检出同名文件，也不能先收走草稿', async t => {
  const { ex, git, write, read, commit, plan } = repo(t)
  const name = '同名文件'
  write(name, 'base\n')
  commit()
  write(name, 'work\n')
  const preview = await plan('switchBranch', { branchName: name, mode: 'stash' })
  const out = await I.executePlan(ex, preview)
  assert.equal(out.ok, false)
  assert.ok(out.error.includes(name))
  assert.equal(read(name).toString(), 'work\n')
  assert.equal(git('stash', 'list'), '')
})

test('33 首次提交前移出只修改所选文件的索引，保留工作区字节', async t => {
  const { git, write, read, run } = repo(t)
  const selected = '[id].js'
  write(selected, 'staged')
  write('i.js', 'other')
  git('add', '-A')
  const bytes = Buffer.from([0, 1, 13, 10, 255])
  write(selected, bytes)
  await run('unstage', { paths: [selected] })
  assert.equal(git('ls-files', '-z'), 'i.js\0')
  assert.equal(git('show', ':i.js'), 'other')
  assert.deepEqual(read(selected), bytes)
})

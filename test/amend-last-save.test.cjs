'use strict'
// 并入刚才这次存档：service.amendPreview / service.amendLastSave 的集成测试。
// 所有场景都用临时 Git 仓库跑真 git；只读预演不写盘，执行路径走 git commit --amend。
// Task 1 只做服务层，HTTP 路由由 Task 2 接入，因此这里直接实例化 service。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const H = require('./helpers.cjs')
const { createGitExecutor } = require('../lib/git-exec.cjs')
const { createRepository } = require('../lib/repository.cjs')
const { createGitSavePointService } = require('../lib/service.cjs')

function mountRepo(root) {
  const executor = createGitExecutor({ cwd: root })
  const repository = createRepository({ executor })
  const service = createGitSavePointService({ executor, repository })
  return { executor, repository, service }
}

function head(repo) {
  return H.gitSync(repo, ['rev-parse', 'HEAD']).trim()
}

function treeOf(repo, rev) {
  return H.gitSync(repo, ['rev-parse', rev + '^{tree}']).trim()
}

function commitCount(repo) {
  return Number(H.gitSync(repo, ['rev-list', '--count', 'HEAD']).trim())
}

function commitAll(repo, message) {
  H.gitSync(repo, ['add', '-A'])
  H.gitSync(repo, ['commit', '-q', '-m', message])
  return head(repo)
}

function readText(root, rel) {
  return fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8')
}

async function requestOf(service, overrides = {}) {
  const snap = await service.snapshot()
  assert.equal(snap.repo, true, JSON.stringify(snap))
  return {
    repo: snap.root,
    branch: snap.branch,
    head: snap.head.hash,
    ...overrides,
  }
}

test('并入已暂存改动：改写 HEAD，提交数不变，说明不变', async (t) => {
  const repo = H.makeRepo()
  t.after(() => H.cleanup(repo))
  H.writeFile(repo, 'a.txt', 'v1\n')
  commitAll(repo, '初始存档')
  H.writeFile(repo, 'a.txt', 'v2\n')
  H.gitSync(repo, ['add', 'a.txt'])
  H.gitSync(repo, ['commit', '-q', '-m', '第二次存档'])
  const before = head(repo)
  const countBefore = commitCount(repo)

  H.writeFile(repo, 'a.txt', 'v3\n')
  H.gitSync(repo, ['add', 'a.txt'])
  const { service } = mountRepo(repo)
  const out = await service.amendLastSave(await requestOf(service))

  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(out.amended.hash, before)
  assert.notEqual(out.amended.newHash, before)
  assert.equal(commitCount(repo), countBefore)
  assert.equal(H.gitSync(repo, ['show', 'HEAD:a.txt']), 'v3\n')
  assert.equal(out.amended.messageChanged, false)
  assert.equal(out.amended.stagedAll, false)
  assert.equal(out.amended.scope, 'staged')
  assert.equal(out.snapshot.head.hash, out.amended.newHash)
  assert.equal(out.graph.head.hash, out.amended.newHash)
  assert.equal(H.gitSync(repo, ['log', '-1', '--format=%s']).trim(), '第二次存档')
})

test('暂存区为空：工作区改动全部并入（git add -A）', async (t) => {
  const repo = H.makeRepo()
  t.after(() => H.cleanup(repo))
  H.writeFile(repo, 'a.txt', 'v1\n')
  commitAll(repo, '初始存档')
  const before = head(repo)

  H.writeFile(repo, 'new.txt', '新文件\n')
  const { service } = mountRepo(repo)
  const out = await service.amendLastSave(await requestOf(service))

  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(out.amended.scope, 'all')
  assert.equal(out.amended.stagedAll, true)
  assert.notEqual(out.amended.newHash, before)
  assert.equal(H.gitSync(repo, ['show', 'HEAD:new.txt']), '新文件\n')
  assert.equal(H.gitSync(repo, ['log', '-1', '--format=%s']).trim(), '初始存档')
})

test('03 并入按 Git 规则生成提交，还原保护点找回未转换的磁盘内容', async t => {
  const root = H.makeRepo()
  t.after(() => H.cleanup(root))
  H.writeFile(root, 'a', 'base\n')
  H.writeFile(root, '.gitattributes', 'a text eol=lf\n')
  const head = commitAll(root, 'base')
  const work = Buffer.from('修改一\r\n修改二\n')
  H.writeFile(root, 'a', work)
  const { executor, service } = mountRepo(root)
  const out = await service.amendLastSave(await requestOf(service))
  assert.ok(out.ok && out.recoveryId, JSON.stringify(out))
  const I = require('../lib/intent.cjs')
  const [point] = await I.loadRecoveries(executor)
  assert.equal(point.id, out.recoveryId)
  assert.equal(point.head, head)
  assert.equal(point.tree, treeOf(root, 'HEAD'))
  assert.equal(H.gitSync(root, ['show', 'HEAD:a']), '修改一\n修改二\n')
  H.writeFile(root, 'a', 'overwritten\n')
  assert.ok((await I.applyRecovery(executor, point)).ok)
  assert.equal(H.gitSync(root, ['show', ':a']), 'base\n')
  assert.deepEqual(fs.readFileSync(path.join(root, 'a')), work)
})

test('纯改说明：文件树不变，说明更新，提交数不变', async (t) => {
  const repo = H.makeRepo()
  t.after(() => H.cleanup(repo))
  H.writeFile(repo, 'a.txt', 'v1\n')
  commitAll(repo, '初始存档')
  const before = head(repo)
  const treeBefore = treeOf(repo, before)
  const treeBodyBefore = H.gitSync(repo, ['cat-file', '-p', 'HEAD^{tree}'])
  const countBefore = commitCount(repo)

  const { service } = mountRepo(repo)
  const out = await service.amendLastSave(await requestOf(service, { message: '改过的说明\r\n' }))

  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(out.amended.scope, 'message')
  assert.equal(out.amended.messageChanged, true)
  assert.equal(out.amended.filesChanged, false)
  assert.notEqual(out.amended.newHash, before)
  assert.equal(treeOf(repo, 'HEAD'), treeBefore)
  assert.equal(H.gitSync(repo, ['cat-file', '-p', 'HEAD^{tree}']), treeBodyBefore)
  assert.equal(commitCount(repo), countBefore)
  assert.equal(H.gitSync(repo, ['log', '-1', '--format=%B']).trim(), '改过的说明')
})

test('纯改说明但说明与原说明相同：nothing-to-amend', async (t) => {
  const repo = H.makeRepo()
  t.after(() => H.cleanup(repo))
  H.writeFile(repo, 'a.txt', 'v1\n')
  commitAll(repo, '初始存档')
  const before = head(repo)

  const { service } = mountRepo(repo)
  const out = await service.amendLastSave(await requestOf(service, { message: '初始存档\r\n' }))

  assert.equal(out.ok, false, JSON.stringify(out))
  assert.equal(out.error, 'nothing-to-amend')
  assert.equal(out.plain, '没有可并入的改动。')
  assert.equal(head(repo), before)
})

test('干净工作区且不传说明：nothing-to-amend', async (t) => {
  const repo = H.makeRepo()
  t.after(() => H.cleanup(repo))
  H.writeFile(repo, 'a.txt', 'v1\n')
  commitAll(repo, '初始存档')
  const before = head(repo)

  const { service } = mountRepo(repo)
  const out = await service.amendLastSave(await requestOf(service))

  assert.equal(out.ok, false, JSON.stringify(out))
  assert.equal(out.error, 'nothing-to-amend')
  assert.equal(out.plain, '没有可并入的改动。')
  assert.equal(head(repo), before)
})

test('amendPreview：四种 scope 的只读预演', async (t) => {
  // staged：只有暂存改动
  const stagedRepo = H.makeRepo()
  t.after(() => H.cleanup(stagedRepo))
  H.writeFile(stagedRepo, 'a.txt', 'v1\n')
  commitAll(stagedRepo, '初始存档')
  H.writeFile(stagedRepo, 'a.txt', 'v2\n')
  H.gitSync(stagedRepo, ['add', 'a.txt'])
  {
    const before = head(stagedRepo)
    const statusBefore = H.gitSync(stagedRepo, ['status', '--porcelain'])
    const { service } = mountRepo(stagedRepo)
    const out = await service.amendPreview(await requestOf(service))
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.equal(out.scope, 'staged')
    assert.equal(out.stagedFiles.length, 1)
    assert.equal(out.changedFiles.length, 0)
    assert.equal(out.message, '初始存档')
    assert.equal(out.messageChanged, false)
    assert.equal(head(stagedRepo), before)
    assert.equal(H.gitSync(stagedRepo, ['status', '--porcelain']), statusBefore)
  }

  // all：暂存区为空，工作区有未跟踪新文件
  const allRepo = H.makeRepo()
  t.after(() => H.cleanup(allRepo))
  H.writeFile(allRepo, 'a.txt', 'v1\n')
  commitAll(allRepo, '初始存档')
  H.writeFile(allRepo, 'new.txt', '新文件\n')
  {
    const before = head(allRepo)
    const statusBefore = H.gitSync(allRepo, ['status', '--porcelain'])
    const { service } = mountRepo(allRepo)
    const out = await service.amendPreview(await requestOf(service))
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.equal(out.scope, 'all')
    assert.equal(out.stagedFiles.length, 0)
    assert.equal(out.changedFiles.length, 1)
    assert.equal(head(allRepo), before)
    assert.equal(H.gitSync(allRepo, ['status', '--porcelain']), statusBefore)
  }

  // message：干净工作区 + 新说明
  const messageRepo = H.makeRepo()
  t.after(() => H.cleanup(messageRepo))
  H.writeFile(messageRepo, 'a.txt', 'v1\n')
  commitAll(messageRepo, '初始存档')
  {
    const before = head(messageRepo)
    const statusBefore = H.gitSync(messageRepo, ['status', '--porcelain'])
    const { service } = mountRepo(messageRepo)
    const out = await service.amendPreview(await requestOf(service, { message: '新说明' }))
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.equal(out.scope, 'message')
    assert.equal(out.stagedFiles.length, 0)
    assert.equal(out.changedFiles.length, 0)
    assert.equal(out.messageChanged, true)
    assert.equal(head(messageRepo), before)
    assert.equal(H.gitSync(messageRepo, ['status', '--porcelain']), statusBefore)
  }

  // nothing：干净工作区且不传说明
  const nothingRepo = H.makeRepo()
  t.after(() => H.cleanup(nothingRepo))
  H.writeFile(nothingRepo, 'a.txt', 'v1\n')
  commitAll(nothingRepo, '初始存档')
  {
    const before = head(nothingRepo)
    const statusBefore = H.gitSync(nothingRepo, ['status', '--porcelain'])
    const { service } = mountRepo(nothingRepo)
    const out = await service.amendPreview(await requestOf(service))
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.equal(out.scope, 'nothing')
    assert.equal(out.stagedFiles.length, 0)
    assert.equal(out.changedFiles.length, 0)
    assert.equal(out.messageChanged, false)
    assert.equal(head(nothingRepo), before)
    assert.equal(H.gitSync(nothingRepo, ['status', '--porcelain']), statusBefore)
  }
})

test('已推送：出现在 refs/remotes 上时拒绝并入', async (t) => {
  const repo = H.makeRepo()
  t.after(() => H.cleanup(repo))
  H.writeFile(repo, 'a.txt', 'v1\n')
  const first = commitAll(repo, '初始存档')
  H.gitSync(repo, ['update-ref', 'refs/remotes/origin/master', first])

  const { service } = mountRepo(repo)
  const out = await service.amendLastSave(await requestOf(service, { message: '新说明' }))

  assert.equal(out.ok, false, JSON.stringify(out))
  assert.equal(out.error, 'pushed')
  assert.equal(
    out.plain,
    '这次存档已经存在于本地已知的远端分支上，并入会改写已推送的历史；请改用新的存档。'
  )
  assert.equal(head(repo), first)
})

test('合并提交：父提交多于一个时拒绝并入', async (t) => {
  const repo = H.makeRepo()
  t.after(() => H.cleanup(repo))
  H.writeFile(repo, 'a.txt', 'v1\n')
  commitAll(repo, '初始存档')
  const base = H.gitSync(repo, ['rev-parse', '--abbrev-ref', 'HEAD']).trim()

  H.gitSync(repo, ['checkout', '-q', '-b', 'feature'])
  H.writeFile(repo, 'b.txt', 'b\n')
  commitAll(repo, 'feature 存档')
  H.gitSync(repo, ['checkout', '-q', base])
  H.writeFile(repo, 'c.txt', 'c\n')
  commitAll(repo, 'base 存档')
  H.gitSync(repo, ['merge', '--no-ff', '-q', 'feature', '-m', '合并 feature'])
  const mergeHash = head(repo)
  assert.equal(H.gitSync(repo, ['rev-list', '--parents', '-n', '1', 'HEAD']).trim().split(/\s+/).length, 3)

  const { service } = mountRepo(repo)
  const out = await service.amendLastSave(await requestOf(service, { message: '新说明' }))

  assert.equal(out.ok, false, JSON.stringify(out))
  assert.equal(out.error, 'merge-commit')
  assert.equal(head(repo), mergeHash)
})

test('过期 head：传入 init 的旧 hash 时拒绝并入', async (t) => {
  const repo = H.makeRepo()
  t.after(() => H.cleanup(repo))
  H.writeFile(repo, 'a.txt', 'v1\n')
  const first = commitAll(repo, '初始存档')
  H.writeFile(repo, 'a.txt', 'v2\n')
  commitAll(repo, '第二次存档')
  const current = head(repo)

  const { service } = mountRepo(repo)
  const out = await service.amendLastSave(await requestOf(service, { head: first, message: '新说明' }))

  assert.equal(out.ok, false, JSON.stringify(out))
  assert.equal(out.error, 'stale')
  assert.equal(head(repo), current)
})

test('并发：同一请求只有一个成功', async (t) => {
  const repo = H.makeRepo()
  t.after(() => H.cleanup(repo))
  H.writeFile(repo, 'a.txt', 'v1\n')
  commitAll(repo, '初始存档')
  H.writeFile(repo, 'a.txt', 'v2\n')
  H.gitSync(repo, ['add', 'a.txt'])

  const { service } = mountRepo(repo)
  const request = await requestOf(service)
  const results = await Promise.all([
    service.amendLastSave({ ...request }),
    service.amendLastSave({ ...request }),
  ])

  assert.equal(results.filter(r => r.ok === true).length, 1, JSON.stringify(results))
  assert.equal(results.filter(r => r.ok === false).length, 1, JSON.stringify(results))
})

test('amend rejects when the scope changed since preview', async (t) => {
  // Arrange：预演时工作区干净，只改说明，宿主据此决定不拍恢复点。
  const repo = H.makeRepo()
  t.after(() => H.cleanup(repo))
  H.writeFile(repo, 'a.txt', 'v1\n')
  commitAll(repo, '初始存档')
  const before = head(repo)
  const countBefore = commitCount(repo)
  const { service } = mountRepo(repo)
  const request = await requestOf(service, { message: '改过的说明' })
  const preview = await service.amendPreview(request)
  assert.equal(preview.ok, true, JSON.stringify(preview))
  assert.equal(preview.scope, 'message')
  assert.equal(preview.messageChanged, true)

  // 预演之后才出现的未跟踪文件：实际 scope 会变成 all。
  H.writeFile(repo, 'late.txt', '预演后才出现\n')

  // Act：执行时带上预演的 scope，模拟宿主抓到的旧范围。
  const out = await service.amendLastSave({ ...request, expectedScope: preview.scope })

  // Assert：范围变化必须直接拒绝，且不能执行任何写命令。
  assert.equal(out.ok, false, JSON.stringify(out))
  assert.equal(out.error, 'scope-changed')
  assert.equal(
    out.plain,
    '并入范围发生了变化（工作区在预演后被改动过），请重新打开面板再试。'
  )
  assert.equal(head(repo), before)
  assert.equal(commitCount(repo), countBefore)
  assert.equal(H.gitSync(repo, ['status', '--porcelain']), '?? late.txt\n')
})

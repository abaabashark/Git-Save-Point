'use strict'
// service.cjs 单测：快照/懒展开/单文件 diff/历史/提交详情/推送订阅。
const { test } = require('node:test')
const assert = require('node:assert/strict')
const {
  nodeSpawn, gitSync, makeRepo, makePlainDir, writeFile, appendFile, rmFile,
  cleanup, hasGit,
} = require('./helpers.cjs')
const { createGitExecutor } = require('../lib/git-exec.cjs')
const { createRepository } = require('../lib/repository.cjs')
const { createGitSavePointService } = require('../lib/service.cjs')

function makeService(cwd) {
  const executor = createGitExecutor({ spawn: nodeSpawn, cwd })
  const repository = createRepository({ executor })
  const service = createGitSavePointService({ executor, repository })
  return { executor, repository, service }
}

test('service: snapshot 返回结构化快照（仓库/非仓库两态）', { skip: !hasGit() }, async t => {
  const root = await makeRepo()
  const plain = makePlainDir()
  t.after(() => { cleanup(root); cleanup(plain) })
  writeFile(root, 'a.txt', 'hello\n')
  gitSync(root, ['add', '.'])
  gitSync(root, ['commit', '-q', '-m', 'first'])

  const { service } = makeService(root)
  const snap = await service.snapshot()
  assert.equal(snap.repo, true)
  assert.equal(snap.notRepo, false)
  assert.ok(snap.branch)
  assert.ok(Array.isArray(snap.entries))
  assert.ok(snap.tree && Array.isArray(snap.tree.children))
  assert.ok(snap.timestamp > 0)

  const plainSvc = makeService(plain)
  const snap2 = await plainSvc.service.snapshot()
  assert.equal(snap2.repo, false)
  assert.equal(snap2.notRepo, true)
})

test('service: fileDiff 工作区/暂存两模式取到对应 hunk', { skip: !hasGit() }, async t => {
  const root = await makeRepo()
  t.after(() => cleanup(root))
  writeFile(root, 'app.js', 'line1\nline2\n')
  gitSync(root, ['add', '.'])
  gitSync(root, ['commit', '-q', '-m', 'base'])

  // 暂存改动：line3
  appendFile(root, 'app.js', 'line3\n')
  gitSync(root, ['add', 'app.js'])
  // 未暂存改动：line4
  appendFile(root, 'app.js', 'line4\n')

  const { service } = makeService(root)
  const staged = await service.fileDiff('app.js', 'staged')
  assert.equal(staged.path, 'app.js')
  assert.ok(staged.hunks.length >= 1, 'staged diff has hunks')
  const stagedAdds = staged.hunks.flatMap(h => h.lines).filter(l => l.startsWith('+'))
  assert.ok(stagedAdds.some(l => l.includes('line3')))
  assert.ok(!stagedAdds.some(l => l.includes('line4')), 'staged 不含未暂存的 line4')

  const wt = await service.fileDiff('app.js', 'worktree')
  const wtAdds = wt.hunks.flatMap(h => h.lines).filter(l => l.startsWith('+'))
  assert.ok(wtAdds.some(l => l.includes('line4')))
  assert.ok(!wtAdds.some(l => l.includes('line3')), 'worktree diff 只含未暂存部分')
})

test('service: fileDiff 未跟踪文件返回全新文件', { skip: !hasGit() }, async t => {
  const root = await makeRepo()
  t.after(() => cleanup(root))
  writeFile(root, 'README.md', '# hi\n新文件内容\n')
  gitSync(root, ['add', '.'])
  gitSync(root, ['commit', '-q', '-m', 'base'])
  writeFile(root, 'draft/新 文件.md', '中文内容\n第二行\n')

  const { service } = makeService(root)
  const diff = await service.fileDiff('draft/新 文件.md')
  assert.equal(diff.mode, 'new')
  assert.equal(diff.binary, false)
  assert.ok(diff.text.includes('中文内容'))
  assert.equal(diff.truncated, false)
})

test('service: fileDiff 二进制与被忽略文件的白话错误', { skip: !hasGit() }, async t => {
  const root = await makeRepo()
  t.after(() => cleanup(root))
  writeFile(root, '.gitignore', 'ignored.log\n')
  gitSync(root, ['add', '.'])
  gitSync(root, ['commit', '-q', '-m', 'base'])
  writeFile(root, 'ignored.log', 'should not show\n')
  writeFile(root, 'blob.bin', Buffer.from([0, 1, 2, 0, 255]))

  const { service } = makeService(root)
  const ig = await service.fileDiff('ignored.log')
  assert.equal(ig.error, 'ignored')
  assert.ok(ig.plain && ig.plain.includes('.gitignore'))

  const bin = await service.fileDiff('blob.bin')
  assert.equal(bin.mode, 'new')
  assert.equal(bin.binary, true)
})

test('service: fileDiff 删除文件展示删除行', { skip: !hasGit() }, async t => {
  const root = await makeRepo()
  t.after(() => cleanup(root))
  writeFile(root, 'old.txt', 'gone line\n')
  gitSync(root, ['add', '.'])
  gitSync(root, ['commit', '-q', '-m', 'base'])
  rmFile(root, 'old.txt')

  const { service } = makeService(root)
  const diff = await service.fileDiff('old.txt')
  const dels = diff.hunks.flatMap(h => h.lines).filter(l => l.startsWith('-'))
  assert.ok(dels.some(l => l.includes('gone line')))
})

test('service: log + commitDetail 往返', { skip: !hasGit() }, async t => {
  const root = await makeRepo()
  t.after(() => cleanup(root))
  writeFile(root, 'a.txt', '1\n')
  gitSync(root, ['add', '.'])
  gitSync(root, ['commit', '-q', '-m', 'c1 subject'])
  writeFile(root, 'a.txt', '1\n2\n')
  writeFile(root, 'b.txt', 'x\n')
  gitSync(root, ['add', '.'])
  gitSync(root, ['commit', '-q', '-m', 'c2 subject'])

  const { service } = makeService(root)
  const lg = await service.log(10)
  assert.equal(lg.commits.length, 2)
  assert.equal(lg.commits[0].subject, 'c2 subject')
  assert.ok(lg.commits[0].hash && lg.commits[0].short)

  const detail = await service.commitDetail(lg.commits[0].hash)
  assert.equal(detail.files.length, 2)
  const bRow = detail.files.find(f => f.path === 'b.txt')
  assert.equal(bRow.adds, 1)
  const aRow = detail.files.find(f => f.path === 'a.txt')
  assert.equal(aRow.adds, 1)
  assert.ok(detail.hunks.length >= 1)

  const bad = await service.commitDetail('not-a-hash!')
  assert.equal(bad.error, 'bad-hash')
})

test('service: onSnapshot 订阅与 pushSnapshot 广播', { skip: !hasGit() }, async t => {
  const root = await makeRepo()
  t.after(() => cleanup(root))
  writeFile(root, 'a.txt', '1\n')
  gitSync(root, ['add', '.'])
  gitSync(root, ['commit', '-q', '-m', 'base'])

  const { service } = makeService(root)
  const seen = []
  const off = service.onSnapshot(p => seen.push(p))
  const p1 = await service.pushSnapshot('test')
  assert.equal(p1.reason, 'test')
  assert.equal(p1.version, 1)
  await service.pushSnapshot('test2')
  assert.equal(seen.length, 2)
  assert.equal(seen[1].version, 2)
  assert.equal(seen[1].snapshot.repo, true)

  off()
  await service.pushSnapshot('after-off')
  assert.equal(seen.length, 2, '退订后不再接收')

  service.dispose()
})

test('service: expandDir 直通 + 异常不抛', { skip: !hasGit() }, async t => {
  const root = await makeRepo()
  t.after(() => cleanup(root))
  writeFile(root, '.gitignore', '')
  writeFile(root, 'pack/inner/a.txt', 'A\n')
  writeFile(root, 'pack/inner/b.txt', 'B\n')
  gitSync(root, ['add', '.'])
  gitSync(root, ['commit', '-q', '-m', 'base'])
  writeFile(root, 'pack/new.txt', 'new\n')

  const { service } = makeService(root)
  const res = await service.expandDir('pack')
  const paths = res.files.map(f => f.path)
  assert.ok(paths.includes('pack/inner/a.txt'))
  assert.ok(paths.includes('pack/new.txt'))
})

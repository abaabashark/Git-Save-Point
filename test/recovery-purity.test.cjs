'use strict'
// 阶段 1 · P0-1：安全回退点必须"零副作用"
// 老实现用 git stash push -u：既会清空用户整个工作区，又污染 refs/stash。
// 新实现用临时索引 + write-tree + commit-tree，只写对象与自定义 ref。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')
const H = require('./helpers.cjs')
const { createGitExecutor } = require('../lib/git-exec.cjs')
const I = require('../lib/intent.cjs')

const hasGit = H.hasGit()

function repoWithChanges() {
  const root = H.makeRepo()
  H.writeFile(root, 'a.txt', 'one\n')
  H.gitSync(root, ['add', '-A'])
  H.gitSync(root, ['commit', '-q', '-m', 'first'])
  H.writeFile(root, 'a.txt', 'one\ntwo\n')   // 已跟踪文件的修改
  H.writeFile(root, 'draft.txt', 'draft\n')   // 未跟踪新文件
  return root
}

test('makeRecovery：不碰工作区、不碰暂存区、不碰 refs/stash', { skip: !hasGit }, async () => {
  const root = repoWithChanges()
  const ex = createGitExecutor({ cwd: root })

  const statusBefore = H.gitSync(root, ['status', '--porcelain'])
  const aBefore = fs.readFileSync(path.join(root, 'a.txt'), 'utf8')
  const stashBefore = H.gitSync(root, ['stash', 'list'])

  const out = await I.makeRecovery(ex, { label: '测试快照' })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.ok(out.recovery, '应产出恢复点')
  assert.equal(out.recovery.kind, 'tree')
  assert.match(out.recovery.ref, /^refs\/git-save-point\/recoveries\//)

  // 工作区文件、未跟踪文件、暂存区、refs/stash 全部原样
  assert.equal(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), aBefore)
  assert.ok(fs.existsSync(path.join(root, 'draft.txt')), '未跟踪文件不能被收走')
  assert.equal(H.gitSync(root, ['status', '--porcelain']), statusBefore)
  assert.equal(H.gitSync(root, ['stash', 'list']), stashBefore)
  assert.equal(H.gitSync(root, ['diff', '--cached', '--name-only']).trim(), '')

  // 恢复点本身是完整树（含未跟踪文件）
  const names = H.gitSync(root, ['ls-tree', '-r', '--name-only', out.recovery.ref]).split('\n').filter(Boolean)
  assert.deepEqual(names.sort(), ['a.txt', 'draft.txt'])
  H.cleanup(root)
})

test('makeRecovery：工作区干净时如实报告 nothing-to-save', { skip: !hasGit }, async () => {
  const root = H.makeRepo()
  H.writeFile(root, 'a.txt', 'one\n')
  H.gitSync(root, ['add', '-A'])
  H.gitSync(root, ['commit', '-q', '-m', 'first'])
  const ex = createGitExecutor({ cwd: root })
  const out = await I.makeRecovery(ex, { label: '空' })
  assert.equal(out.ok, true)
  assert.equal(out.reason, 'nothing-to-save')
  assert.equal(out.recovery, null)
  H.cleanup(root)
})

test('recoveryDetail：列出恢复点里的文件与增删行', { skip: !hasGit }, async () => {
  const root = repoWithChanges()
  const ex = createGitExecutor({ cwd: root })
  const made = await I.makeRecovery(ex, { label: '看内容' })
  const detail = await I.recoveryDetail(ex, made.recovery)
  assert.equal(detail.ok, true, JSON.stringify(detail))
  const byPath = Object.fromEntries(detail.files.map(f => [f.path, f]))
  assert.ok(byPath['a.txt'], 'a.txt 应在恢复点里')
  assert.ok(byPath['draft.txt'], 'draft.txt 应在恢复点里')
  assert.ok(detail.summary.files >= 2)
  assert.ok(detail.summary.adds >= 2)
  H.cleanup(root)
})

test('applyRecovery：先保护当前进度，再完整还原快照（含未跟踪文件）', { skip: !hasGit }, async () => {
  const root = repoWithChanges()
  const ex = createGitExecutor({ cwd: root })
  const snap = await I.makeRecovery(ex, { label: '还原目标' })

  // 破坏：删掉未跟踪文件、改坏已跟踪文件
  fs.rmSync(path.join(root, 'draft.txt'))
  H.writeFile(root, 'a.txt', 'ruined\n')

  const applied = await I.applyRecovery(ex, snap.recovery)
  assert.equal(applied.ok, true, JSON.stringify(applied))
  assert.equal(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'one\ntwo\n')
  assert.equal(fs.readFileSync(path.join(root, 'draft.txt'), 'utf8'), 'draft\n')
  // 还原前另存了一份"保护快照"，被改坏的内容还能找回
  assert.ok(applied.protectedId, '还原前必须先留下恢复点')
  const list = await I.loadRecoveries(ex)
  assert.ok(list.length >= 2)
  H.cleanup(root)
})

test('discard：未跟踪新文件先建恢复点再删除，且能原样找回', { skip: !hasGit }, async () => {
  const root = H.makeRepo()
  H.writeFile(root, 'a.txt', 'one\n')
  H.gitSync(root, ['add', '-A'])
  H.gitSync(root, ['commit', '-q', '-m', 'first'])
  H.writeFile(root, 'new-file.txt', 'precious\n')
  const ex = createGitExecutor({ cwd: root })

  const plan = I.buildPlan('discard', { paths: ['new-file.txt'] }, await snapshotOf(ex))
  assert.equal(plan.ok, true)
  const out = await I.executePlan(ex, plan, { confirmed: true })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(fs.existsSync(path.join(root, 'new-file.txt')), false, '未跟踪文件应被删除')

  const list = await I.loadRecoveries(ex)
  assert.ok(list.length >= 1, '删除前必须建恢复点')
  const back = await I.applyRecovery(ex, list[list.length - 1])
  assert.equal(back.ok, true, JSON.stringify(back))
  assert.equal(fs.readFileSync(path.join(root, 'new-file.txt'), 'utf8'), 'precious\n')
  H.cleanup(root)
})

test('rollback：连目标提交之后新增的文件一起清理', { skip: !hasGit }, async () => {
  const root = H.makeRepo()
  H.writeFile(root, 'a.txt', 'one\n')
  H.gitSync(root, ['add', '-A'])
  H.gitSync(root, ['commit', '-q', '-m', 'first'])
  const first = H.gitSync(root, ['rev-parse', 'HEAD']).trim()

  H.writeFile(root, 'a.txt', 'two\n')
  H.writeFile(root, 'later.txt', 'later\n')
  H.gitSync(root, ['add', '-A'])
  H.gitSync(root, ['commit', '-q', '-m', 'second'])

  const ex = createGitExecutor({ cwd: root })
  const plan = I.buildPlan('rollback', { hash: first }, await snapshotOf(ex))
  assert.equal(plan.ok, true)
  const out = await I.executePlan(ex, plan, { confirmed: true })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'one\n')
  assert.equal(fs.existsSync(path.join(root, 'later.txt')), false, '目标提交之后新增的文件应被清理')
  // 结果留在工作区等待确认（不自动提交）
  assert.match(H.gitSync(root, ['status', '--porcelain']), /later\.txt/)
  H.cleanup(root)
})

async function snapshotOf(ex) {
  const { createRepository } = require('../lib/repository.cjs')
  return createRepository({ executor: ex }).read()
}

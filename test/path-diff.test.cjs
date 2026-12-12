'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const H = require('./helpers.cjs')
const { createGitExecutor } = require('../lib/git-exec.cjs')
const { createRepository } = require('../lib/repository.cjs')
const { createGitSavePointService } = require('../lib/service.cjs')
const { parseNumstatZ, parseNameStatusZ } = require('../lib/git-model.cjs')

function setup(t) {
  const cwd = H.makeRepo()
  t.after(() => H.cleanup(cwd))
  const executor = createGitExecutor({ cwd })
  const repository = createRepository({ executor })
  const service = createGitSavePointService({ executor, repository })
  const git = (...args) => H.gitSync(cwd, args)
  const write = (p, text) => H.writeFile(cwd, p, text)
  const read = p => fs.readFileSync(path.join(cwd, p), 'utf8')
  const commit = () => {
    git('add', '-A')
    git('commit', '-qm', 'test')
    return git('rev-parse', 'HEAD').trim()
  }
  return { git, write, read, service, commit }
}

test('NUL 文件列表保留制表符、换行、首尾空格及字面箭头，重命名/复制各消耗两个路径', () => {
  const from = '旧\n名'
  const to = ' 新\t名 '
  const arrow = 'src/{a => b}.txt'
  const pair = from + '\0' + to + '\0'
  assert.deepEqual(parseNumstatZ('1\t2\t\0' + pair + '-\t-\t' + arrow + '\0'), [
    { path: to, renameFrom: from, adds: 1, dels: 2 },
    { path: arrow, adds: null, dels: null, binary: true },
  ])
  for (const code of ['R', 'C']) {
    assert.deepEqual(parseNameStatusZ(code + '100\0' + pair + 'D\0' + arrow + '\0'),
      new Map([[to, { code, renameFrom: from }], [arrow, { code: 'D' }]]))
  }
})

test('未跟踪文件预览在 64 KiB 截断时不会切开 UTF-8 字符', async t => {
  const { write, service } = setup(t)
  const content = '稿'.repeat(22000)
  write('稿件.md', content)
  const preview = await service.fileDiff('稿件.md')
  assert.equal(preview.truncated, true)
  assert.equal(preview.text.length, Math.floor(65536 / 3))
  assert.ok(content.startsWith(preview.text))
})

test('暂存删除只看 HEAD 对索引，磁盘缺失或同名新文件都不改变暂存差异', async t => {
  const { git, write, service, commit } = setup(t)
  const p = '删除.ts'
  write(p, '旧内容\n')
  commit()
  git('rm', '-q', p)
  const removed = await service.fileDiff(p, 'staged')
  assert.equal(removed.mode, 'staged')
  assert.deepEqual(removed.hunks[0].lines, ['-旧内容'])
  assert.equal((await service.fileDiff(p, 'worktree')).empty, true)
  write(p, '同名新内容\n')
  assert.deepEqual((await service.fileDiff(p, 'staged')).hunks, removed.hunks)
  assert.equal((await service.fileDiff(p, 'worktree')).text, '同名新内容\n')
  const snap = await service.snapshot()
  const row = snap.tree.children.find(node => node.path === p)
  assert.ok(row.staged && row.unstaged, '同名新文件不能盖掉暂存删除')
  assert.equal(snap.stats.byPath[p].dels, 1)
})

test('工作区、暂存和历史 Diff 只比较 [id].js，历史还原保留相似文件的两份内容', async t => {
  const { git, write, read, service, commit } = setup(t)
  const files = ['[id].js', 'i.js', 'd.js']
  for (const p of files) write(p, 'base ' + p + '\n')
  const base = commit()
  for (const p of files) write(p, 'edited ' + p + '\n')
  const edited = commit()
  for (const p of files) write(p, 'index ' + p + '\n')
  git('add', '-A')
  for (const p of files) write(p, 'disk ' + p + '\n')
  for (const [diff, version] of [
    [await service.fileDiff(files[0], 'worktree'), 'disk'],
    [await service.fileDiff(files[0], 'staged'), 'index'],
    [await service.compareFile(base, edited, files[0]), 'edited'],
  ]) {
    assert.deepEqual(diff.hunks.flatMap(h => h.lines.filter(l => l.startsWith('+'))), ['+' + version + ' [id].js'])
  }
  const restored = await service.restoreFile(base, files[0])
  assert.equal(restored.action, 'restored')
  for (const p of files) {
    assert.equal(read(p), (p === files[0] ? 'base ' : 'disk ') + p + '\n')
    assert.equal(git('show', ':' + p), (p === files[0] ? 'base ' : 'index ') + p + '\n')
  }
})

test('目录仍递归枚举，方括号目录只展开本目录', async t => {
  const { write, service, commit } = setup(t)
  for (const dir of ['[id]', 'i', 'd']) write(dir + '/子/中文.js', 'base\n')
  commit()
  for (const dir of ['[id]', 'i', 'd']) write(dir + '/新.js', 'one\n')
  const { files } = await service.expandDir('[id]')
  assert.deepEqual(files.map(f => f.path).sort(), ['[id]/子/中文.js', '[id]/新.js'])
})

test('中文重命名的暂存、历史和两版本对比保留两端，单文件恢复使用真实新路径', async t => {
  const { git, write, read, service, commit } = setup(t)
  const from = 'src/旧名.ts'
  const to = 'src/新名.ts'
  const content = 'one\ntwo\nthree\n'
  write(from, content)
  const base = commit()
  git('mv', from, to)
  const staged = await service.fileDiff(to, 'staged')
  assert.equal(staged.renameFrom, from)
  assert.match(staged.text, /rename from src\/旧名.ts/)
  const head = commit()
  const detail = await service.commitDetail(head)
  const compare = await service.compareCommits(base, head)
  for (const { files } of [detail, compare]) {
    assert.equal(files.length, 1)
    assert.deepEqual([files[0].renameFrom, files[0].path], [from, to])
  }
  assert.equal(compare.files[0].state, 'renamed')
  const file = await service.compareFile(base, head, detail.files[0].path)
  assert.equal(file.empty, false)
  assert.equal(file.renameFrom, from)
  assert.match(file.text, /rename to src\/新名.ts/)
  write(to, 'dirty\n')
  const out = await service.restoreFile(head, detail.files[0].path)
  assert.equal(out.action, 'restored')
  assert.ok(out.recoveryId)
  assert.equal(read(to), content)
  assert.equal(git('status', '--porcelain'), '')
})

test('草稿中的重命名和二进制文件各按一个真实路径列出', async t => {
  const { git, write, service, commit } = setup(t)
  write('旧.ts', 'content\n')
  commit()
  git('mv', '旧.ts', '新.ts')
  write('图.bin', Buffer.from([0, 1, 2]))
  git('stash', 'push', '-qu')
  const { files } = await service.stashDetail()
  assert.equal(files.length, 2)
  assert.equal(files.find(f => f.path === '新.ts')?.renameFrom, '旧.ts')
  assert.equal(files.find(f => f.path === '图.bin')?.binary, true)
  assert.equal((await service.stashList()).items[0].files, 2)
})

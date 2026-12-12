'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createGitExecutor } = require('../lib/git-exec.cjs')
const { createRepository } = require('../lib/repository.cjs')
const { createGitSavePointService } = require('../lib/service.cjs')

for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) delete process.env[key]
process.env.GIT_CONFIG_NOSYSTEM = '1'
process.env.GIT_CONFIG_GLOBAL = process.platform === 'win32' ? 'NUL' : '/dev/null'
const H = require('./helpers.cjs')

function repo(t) {
  const cwd = H.makeRepo()
  t.after(() => H.cleanup(cwd))
  const git = (...args) => H.gitSync(cwd, args)
  const write = (name, data) => H.writeFile(cwd, name, data)
  const commit = subject => {
    git('add', '-A')
    git('commit', '-qm', subject)
  }
  const executor = createGitExecutor({ cwd })
  const repository = createRepository({ executor })
  return { git, write, commit, ...createGitSavePointService({ executor, repository }) }
}

test('35 联合差异保留双方与 diff3 祖先的所有行和双列前缀', { skip: !H.hasGit() }, async t => {
  const { git, write, commit, fileDiff } = repo(t)
  git('config', 'merge.conflictStyle', 'diff3')
  const version = side => {
    write('f.txt', 'header\n' + side + ' 1\n' + side + ' 2\nfooter\n')
    write('f.bin', Buffer.from('\0' + side))
    commit(side)
  }
  version('base')
  const branch = git('branch', '--show-current').trim()
  git('checkout', '-qb', 'side')
  version('theirs')
  git('checkout', '-q', branch)
  version('ours')
  assert.throws(() => git('merge', 'side'))
  assert.equal(git('ls-files', '-u').trim().split('\n').length, 6)

  const diff = await fileDiff('f.txt')
  assert.equal(diff.error, undefined)
  assert.equal(diff.hunks.length, 1)
  const [hunk] = diff.hunks
  assert.equal(hunk.combined, true)
  assert.deepEqual(hunk.parentStarts, [1, 1])
  assert.equal(hunk.newStart, 1)
  assert.match(hunk.header, /^@@@ /)
  assert.deepEqual(hunk.lines.slice(0, 4), ['  header', '++<<<<<<< HEAD', ' +ours 1', ' +ours 2'])
  assert.match(hunk.lines[4], /^\+\+\|{7}/)
  assert.deepEqual(hunk.lines.slice(5), [
    '++base 1', '++base 2', '++=======', '+ theirs 1', '+ theirs 2', '++>>>>>>> side', '  footer',
  ])
  assert.equal((await fileDiff('f.bin')).binary, true)
  const staged = await fileDiff('f.txt', 'staged')
  assert.equal(staged.empty, true, '未合并的索引没有单份暂存文本差异')
  assert.equal(staged.error, undefined)
})

test('35 已跟踪的二进制修改与空差异在工作区和暂存区分别识别', { skip: !H.hasGit() }, async t => {
  const { git, write, commit, fileDiff } = repo(t)
  write('f.bin', Buffer.from([0, 1, 2]))
  commit('base')
  write('f.bin', Buffer.from([0, 9, 9]))
  for (const mode of ['worktree', 'staged']) {
    if (mode === 'staged') git('add', '--', 'f.bin')
    const diff = await fileDiff('f.bin', mode)
    assert.equal(diff.binary, true)
    assert.equal(diff.empty, false)
    assert.deepEqual(diff.hunks, [])
    const other = await fileDiff('f.bin', mode === 'staged' ? 'worktree' : 'staged')
    assert.equal(other.empty, true)
    assert.equal(other.error, undefined)
    assert.ok(!other.binary)
  }
})

test('35 仅模式变化没有文本差异，普通补丁中的二进制提示字符串仍是文本', { skip: !H.hasGit() }, async t => {
  const { git, write, commit, fileDiff } = repo(t)
  write('a', 'old\n')
  commit('base')
  git('update-index', '--chmod=+x', '--', 'a')
  const mode = await fileDiff('a', 'staged')
  assert.match(mode.text, /^old mode /m)
  assert.equal(mode.empty, true)
  assert.equal(mode.error, undefined)
  write('a', 'Binary files differ\n')
  const text = await fileDiff('a')
  assert.ok(!text.binary)
  assert.deepEqual(text.hunks[0].lines, ['-old', '+Binary files differ'])
})

test('35 解析失败保留原始差异，不能报告无文本改动', async () => {
  // Git 正常输出不会包含损坏的块头，故仅在执行器边界注入这类输出。
  for (const text of [
    'unexpected patch format\n',
    'diff --cc a\n--- a/a\n+++ b/a\n@@@ -1 -1 +1 @@\n++example\n',
    'diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-old\n',
    'diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n+new\n',
  ]) {
    const repository = { read: async () => ({ repo: true, tracked: ['a'] }) }
    const executor = { runSafe: async () => ({ ok: true, stdout: text }) }
    const { fileDiff } = createGitSavePointService({ repository, executor })
    const diff = await fileDiff('a')
    assert.equal(diff.error, 'parse')
    assert.equal(diff.empty, false)
    assert.equal(diff.text, text)
    assert.ok(diff.plain)
  }
})

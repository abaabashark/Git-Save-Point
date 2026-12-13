'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const H = require('./helpers.cjs')
const { panel } = require('./panel-helpers.cjs')

process.env.GIT_SAVE_POINT_NO_WATCH = '1'

const group = name => ({ message: 'save ' + name, paths: [name] })
const main = 'refs/heads/main'
const other = 'refs/heads/other'

async function repo(t, mode) {
  const root = H.makeRepo()
  t.after(() => H.cleanup(root))
  let cwd = root
  const git = (...args) => H.gitSync(cwd, args).trim()
  const write = (name, data) => H.writeFile(cwd, name, data)
  const read = name => fs.readFileSync(path.join(cwd, name), 'utf8')
  git('symbolic-ref', 'HEAD', main)
  if (mode !== 'unborn') {
    write('a.txt', 'base')
    git('add', '-A')
    git('commit', '-qm', 'base')
    git('branch', 'other')
  }
  if (mode === 'linked') {
    const linked = H.makePlainDir()
    t.after(() => H.cleanup(linked))
    git('worktree', 'add', '-q', '-b', 'team/topic', linked)
    cwd = linked
  }
  const hook = (name, body) => {
    const dir = git('rev-parse', '--absolute-git-dir')
    git('config', 'core.hooksPath', path.join(dir, 'hooks'))
    const file = H.writeFile(dir, 'hooks/' + name, '#!/bin/sh\nset -eu\n' + body + '\n')
    fs.chmodSync(file, 0o755)
    return () => fs.unlinkSync(file)
  }
  const host = await import('../index.js')
  let tool, route
  host.apply({
    workingDirectory: { defaultDirectory: cwd }, sessions: { get: () => undefined },
    tools: { register: t => { tool = t } },
    connection: { fetch: { register: r => { route = r } } },
    effect: fn => t.after(fn()),
  })
  const call = async body => (await route.fetch({ json: async () => body })).json()
  async function propose(...names) {
    const res = await tool.execute({ action: 'propose_commits', groups: names.map(group) }, {})
    assert.ok(res.ok, res.message)
    return res.proposalId
  }
  const apply = (id, extra) => call({ action: 'applyCommitProposal', id, ...extra })
  const pending = async () => (await call({ action: 'snapshot' })).proposals.flatMap(p => p.groups.map(g => g.paths))
  write('b.txt', 'selected')
  return { cwd, git, read, write, hook, propose, apply, pending }
}

test('同一起点，pre-commit 切换真实分支后不推进任一引用，原组留待重试', async t => {
  const { git, read, hook, propose, apply, pending } = await repo(t)
  const id = await propose('b.txt')
  const refs = () => [main, other].map(ref => git('reflog', 'show', '--format=%H %gs', ref))
  const before = refs()
  const remove = hook('pre-commit', 'unset GIT_INDEX_FILE\ngit switch -q other\ngit symbolic-ref HEAD > .git/switched')
  const out = await apply(id)
  assert.equal(read('.git/switched').trim(), other)
  assert.deepEqual(refs(), before)
  assert.equal(git('symbolic-ref', 'HEAD'), other)
  assert.equal(git('ls-files'), 'a.txt')
  assert.equal(read('b.txt'), 'selected')
  assert.equal(out.ok, false)
  assert.equal(out.targetBranch, main)
  assert.equal(out.actualBranch, other)
  assert.equal(out.failed.committed, false)
  assert.deepEqual(out.completed, [])
  assert.deepEqual(await pending(), [['b.txt']])
  assert.equal((await apply(id)).error, 'stale-proposal')
  remove()
  git('switch', '-q', 'main')
  assert.ok((await apply(id)).ok)
  assert.equal(git('rev-parse', 'HEAD^'), git('rev-parse', other))
  assert.equal(refs()[1], before[1])
})

for (const when of ['review', 'hook']) {
  test('原分支前进不可覆盖，保留外部新提交和待处理组 · ' + when, async t => {
    const { git, propose, apply, hook, pending } = await repo(t)
    const id = await propose('b.txt')
    const old = git('rev-parse', 'HEAD')
    const external = git('commit-tree', 'HEAD^{tree}', '-p', old, '-m', 'external')
    if (when === 'review') git('update-ref', main, external, old)
    else hook('pre-commit', 'git update-ref ' + main + ' ' + external + ' ' + old)
    const out = await apply(id)
    assert.equal(git('rev-parse', main), external)
    assert.equal(git('rev-parse', other), old)
    assert.equal(git('ls-files'), 'a.txt')
    assert.equal(out.ok, false)
    assert.equal(out.actualBranch, main)
    assert.deepEqual(out.completed, [])
    assert.deepEqual(out.remaining.map(g => g.paths), [['b.txt']])
    assert.deepEqual(await pending(), [['b.txt']])
  })
}

test('post-commit 切到另一分支并另存 c.txt，报告已提交未同步，只重试余组', async t => {
  const { git, read, write, hook, propose, apply, pending } = await repo(t)
  write('c.txt', 'external')
  write('d.txt', 'later')
  const old = git('rev-parse', other)
  const id = await propose('b.txt', 'd.txt')
  const remove = hook('post-commit', [
    'git rev-parse HEAD > .git/committed',
    'unset GIT_INDEX_FILE',
    'git switch -qc same-tip',
    'git add -- c.txt',
    'git ls-files --stage > .git/actual',
  ].join('\n'))
  const out = await apply(id)
  const first = read('.git/committed').trim()
  assert.equal(git('symbolic-ref', 'HEAD'), 'refs/heads/same-tip')
  assert.equal(git('rev-parse', 'HEAD'), first)
  assert.equal(git('rev-parse', other), old)
  assert.equal(git('rev-parse', main), first)
  assert.equal(git('rev-parse', main + '^'), old)
  assert.equal(git('ls-tree', '--name-only', main), 'a.txt\nb.txt')
  assert.equal(git('ls-files', '--stage'), read('.git/actual').trim())
  assert.equal(git('show', ':c.txt'), 'external')
  assert.equal(out.ok, false)
  assert.equal(out.actualBranch, 'refs/heads/same-tip')
  assert.equal(out.failed.committed, true)
  assert.equal(out.completed.length, 1)
  assert.equal(out.completed[0].hash, first)
  assert.equal(out.completed[0].branch, main)
  assert.equal(out.completed[0].synced, false)
  assert.deepEqual(await pending(), [['d.txt']])
  remove()
  assert.equal((await apply(id)).error, 'stale-proposal')
  git('switch', '-q', 'main')
  assert.equal((await apply(id, { groups: [group('b.txt')] })).error, 'stale-proposal')
  assert.ok((await apply(id)).ok)
  assert.equal(git('rev-parse', 'HEAD^'), first)
  assert.equal(git('show', ':c.txt'), 'external')
  assert.deepEqual(await pending(), [])
})

test('钩子可编辑说明和拒绝第二组，重试仅生成剩余提交，保留并行暂存', async t => {
  const { git, read, write, hook, propose, apply, pending } = await repo(t)
  write('c.txt', 'external')
  write('d.txt', 'later')
  hook('pre-commit', 'git diff --cached --name-only >> .git/seen\nunset GIT_INDEX_FILE\ngit add c.txt')
  hook('prepare-commit-msg', 'test "$2" = message\nprintf "\\nprepared\\n" >> "$1"')
  const remove = hook('commit-msg', 'if grep -q "save d.txt" "$1"; then exit 1; fi\nprintf "approved\\n" >> "$1"')
  const id = await propose('b.txt', 'd.txt')
  const out = await apply(id)
  assert.equal(out.ok, false)
  assert.equal(out.completed.length, 1)
  const first = git('rev-parse', main)
  assert.equal(out.completed[0].hash, first)
  assert.equal(out.completed[0].synced, true)
  assert.equal(out.failed.committed, false)
  assert.equal(git('log', '-1', '--format=%B'), 'save b.txt\n\nprepared\napproved')
  assert.equal(git('diff', '--cached', '--name-only'), 'c.txt')
  assert.deepEqual(await pending(), [['d.txt']])
  remove()
  assert.ok((await apply(id)).ok)
  assert.equal(git('rev-parse', 'HEAD^'), first)
  assert.equal(git('show', ':c.txt'), 'external')
  assert.equal(read('.git/seen'), 'b.txt\nd.txt\nd.txt\n')
})

for (const mode of ['unborn', 'linked']) {
  test('正常提交绑定实际工作树的完整分支和索引 · ' + mode, async t => {
    const { git, propose, apply } = await repo(t, mode)
    const branch = git('symbolic-ref', 'HEAD')
    const out = await apply(await propose('b.txt'))
    assert.ok(out.ok, JSON.stringify(out.failed))
    assert.equal(out.completed[0].hash, git('rev-parse', branch))
    assert.equal(out.completed[0].branch, branch)
    assert.equal(git('status', '--porcelain'), '')
    if (mode === 'linked') assert.equal(git('rev-parse', 'HEAD^'), git('rev-parse', main))
    else assert.equal(git('show', '-s', '--format=%P'), '')
  })
}

test('面板实际提交按钮显示目标与当前分支、失败原因和待处理组', async t => {
  const { cwd, hook, git } = await repo(t)
  const ui = await panel(t, cwd, 'zh', false, {
    proposal: { action: 'propose_commits', groups: [group('b.txt')] },
  })
  hook('pre-commit', 'unset GIT_INDEX_FILE\ngit switch -q other')
  ui.find(n => n.props?.className?.includes('gsp-hub-primary')).props.onClick()
  await ui.button(ui.t('proposal.commits.one')).onClick()
  await ui.settle()
  assert.ok(ui.actions.includes('applyCommitProposal'))
  assert.equal(git('symbolic-ref', 'HEAD'), other)
  const text = ui.render().at(-1).text
  for (const s of ['refs/heads/main', 'refs/heads/other', '未提交', 'save b.txt']) assert.ok(text.includes(s), text)
})

test('真实索引替换期间同时保护 HEAD、分支与暂存区，释放后均可操作', async t => {
  const { git, read, write, hook, propose, apply } = await repo(t)
  write('c.txt', 'separate')
  hook('post-commit', 'touch .git/watch-sync')
  hook('post-index-change', [
    'test -e .git/watch-sync && test -e .git/index.lock || exit 0',
    'mv .git/watch-sync .git/in-sync',
    'unset GIT_INDEX_FILE',
    'attempt () { name=$1; shift; rc=0; git "$@" 2>".git/$name.err" || rc=$?; echo "$rc" >".git/$name.rc"; }',
    'attempt switch switch -q other',
    'attempt sym symbolic-ref HEAD refs/heads/other',
    'attempt ref update-ref refs/heads/main HEAD HEAD',
    'attempt add add -- c.txt',
  ].join('\n'))
  const out = await apply(await propose('b.txt'))
  assert.ok(out.ok, JSON.stringify(out.failed))
  for (const cmd of ['switch', 'sym', 'ref', 'add']) {
    assert.ok(Number(read('.git/' + cmd + '.rc')) > 0)
    assert.match(read('.git/' + cmd + '.err'), /lock/i)
  }
  assert.equal(git('symbolic-ref', 'HEAD'), main)
  assert.equal(git('ls-files'), 'a.txt\nb.txt')
  git('update-ref', main, 'HEAD', 'HEAD')
  git('symbolic-ref', 'HEAD', main)
  git('add', 'c.txt')
  git('switch', '-q', 'other')
  assert.equal(git('symbolic-ref', 'HEAD'), other)
  assert.equal(git('show', ':c.txt'), 'separate')
})

test('要求签名时签名程序失败必须拒绝，不得暗中降级为普通提交', async t => {
  const { git, propose, apply, pending } = await repo(t)
  const id = await propose('b.txt')
  git('config', 'gpg.format', 'openpgp')
  git('config', 'gpg.program', 'gsp-test-missing-gpg')
  git('config', 'commit.gpgSign', 'true')
  const out = await apply(id)
  assert.equal(out.ok, false)
  assert.match(out.failed.raw, /sign|gpg/i)
  assert.equal(git('rev-parse', 'HEAD'), git('rev-parse', other))
  assert.deepEqual(await pending(), [['b.txt']])
  git('config', 'commit.gpgSign', 'false')
  assert.ok((await apply(id)).ok)
})

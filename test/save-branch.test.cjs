'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const H = require('./helpers.cjs')

process.env.GIT_SAVE_POINT_NO_WATCH = '1'
const main = 'refs/heads/main'
const other = 'refs/heads/other'

async function fixture(t, action, mode) {
  let cwd = H.makeRepo()
  const root = cwd
  t.after(() => H.cleanup(root))
  const git = (...args) => H.gitSync(cwd, args).trim()
  const write = (name, value) => H.writeFile(cwd, name, value)
  const read = name => fs.readFileSync(path.join(cwd, name), 'utf8')
  const stages = () => git('ls-files', '--stage')
  const refs = () => [main, other].map(ref => git('reflog', 'show', '--format=%H %gs', ref))
  git('symbolic-ref', 'HEAD', main)
  let first, old
  if (mode !== 'unborn') {
    write('a.txt', 'first')
    git('add', '-A')
    git('commit', '-qm', 'first')
    first = git('rev-parse', 'HEAD')
    write('a.txt', 'current')
    git('commit', '--author=Original <original@example.test>', '--date=@946684800 -0230', '-qam', 'original\n\nbody')
    old = git('rev-parse', 'HEAD')
    git('branch', 'other')
  }
  if (mode === 'linked') {
    const linked = H.makePlainDir()
    t.after(() => H.cleanup(linked))
    git('worktree', 'add', '-qb', 'topic/test', linked)
    cwd = linked
  }
  const dir = git('rev-parse', '--absolute-git-dir')
  git('config', 'core.hooksPath', path.join(dir, 'hooks'))
  const hook = (name, body) => {
    const file = H.writeFile(dir, 'hooks/' + name, '#!/bin/sh\nset -eu\n' + body + '\n')
    fs.chmodSync(file, 0o755)
    return () => fs.unlinkSync(file)
  }
  write('b.txt', 'selected')
  git('add', 'b.txt')
  write('b.txt', 'on disk')
  const host = await import('../index.js')
  let route
  host.apply({
    workingDirectory: { defaultDirectory: cwd }, sessions: { get: () => undefined },
    connection: { fetch: { register: r => { route = r } } }, tools: { register() {} },
    effect: fn => t.after(fn()),
  })
  const call = async body => (await route.fetch({ json: async () => body })).json()
  async function preview() {
    if (action === 'amend') {
      const snapshot = (await call({ action: 'snapshot' })).snapshot
      const input = { repo: snapshot.root, branch: snapshot.branch, head: snapshot.head.hash }
      const review = await call({ action: 'amendPreview', ...input })
      assert.ok(review.ok, review.message)
      return { action: 'amendLastSave', ...input, token: review.token }
    }
    const request = { actionKey: action, input: action === 'rollbackSave' ? { hash: first } : {} }
    const { plan } = await call({ action: 'plan', ...request })
    assert.ok(plan.ok, JSON.stringify(plan))
    return { ...request, action: 'execute', confirmed: true, token: plan.token, previewScripts: plan.scripts }
  }
  return { git, write, read, stages, refs, hook, first, old, call, preview }
}

for (const action of ['save', 'amend', 'rollbackSave']) {
  test('42 预演之后换到同起点分支，拒绝旧确认 · ' + action, async t => {
    const f = await fixture(t, action)
    const req = await f.preview()
    assert.ok(req.token)
    const before = f.refs(), index = f.stages()
    f.git('symbolic-ref', 'HEAD', other)
    assert.equal((await f.call(req)).ok, false)
    if (action === 'rollbackSave') {
      assert.equal((await f.call({ ...req, previewScripts: undefined })).ok, false)
      assert.equal((await f.call({ ...req, token: undefined })).ok, false)
    }
    assert.deepEqual(f.refs(), before)
    assert.equal(f.stages(), index)
    assert.equal(f.read('a.txt'), 'current')
    assert.equal(f.read('b.txt'), 'on disk')
  })

  test('42 pre-commit 中切换 HEAD 不得推进任一分支 · ' + action, async t => {
    const f = await fixture(t, action)
    const req = await f.preview()
    const before = f.refs(), index = f.stages()
    f.hook('pre-commit', 'git symbolic-ref HEAD ' + other + '\ngit symbolic-ref HEAD > .git/seen')
    const out = await f.call(req)
    assert.equal(f.read('.git/seen').trim(), other)
    assert.equal(f.git('symbolic-ref', 'HEAD'), other)
    assert.equal(out.ok, false)
    assert.deepEqual(f.refs(), before)
    assert.equal(f.stages(), index)
  })

  test('42 post-commit 中切换 HEAD，回执定位已写入分支，重放不重复提交 · ' + action, async t => {
    const f = await fixture(t, action)
    const req = await f.preview()
    const index = f.stages()
    const remove = f.hook('post-commit', 'git rev-parse HEAD > .git/oid\ngit symbolic-ref HEAD ' + other)
    const out = await f.call(req)
    const receipt = out.result || out
    const oid = f.read('.git/oid').trim()
    assert.equal(f.git('symbolic-ref', 'HEAD'), other)
    assert.equal(f.git('rev-parse', other), f.old)
    assert.equal(f.git('rev-parse', main), oid)
    assert.equal(f.git('rev-parse', main + '^'), action === 'amend' ? f.first : f.old)
    if (action === 'rollbackSave') assert.equal(f.git('rev-parse', main + '^{tree}'), f.git('rev-parse', f.first + '^{tree}'))
    else assert.equal(f.git('show', main + ':b.txt'), 'selected')
    assert.equal(out.ok, false)
    assert.equal(receipt.committed, true)
    assert.equal(receipt.branch, main)
    assert.equal(receipt.hash, oid)
    assert.equal(f.stages(), index)
    const before = f.refs()
    remove()
    assert.equal((await f.call(req)).ok, false)
    f.git('symbolic-ref', 'HEAD', main)
    assert.equal((await f.call(req)).ok, false)
    assert.deepEqual(f.refs(), before)
  })
}

test('42 并入保留父链、原作者、时区、说明以及钩子参数和映射', async t => {
  const f = await fixture(t, 'amend')
  const before = f.git('show', '-s', '--format=%an %ae %ai %P')
  f.hook('prepare-commit-msg', 'echo "$2 $3 $GIT_AUTHOR_DATE" > .git/source')
  f.hook('commit-msg', 'printf "\\napproved\\n" >> "$1"')
  f.hook('post-rewrite', 'echo "$1" > .git/kind\ncat > .git/map')
  const out = await f.call(await f.preview())
  assert.ok(out.ok, JSON.stringify(out))
  assert.equal(f.git('show', '-s', '--format=%an %ae %ai %P'), before)
  assert.equal(f.git('show', '-s', '--format=%B'), 'original\n\nbody\n\napproved')
  assert.equal(f.read('.git/source').trim(), 'commit HEAD @946684800 -0230')
  assert.equal(f.read('.git/kind').trim(), 'amend')
  assert.equal(f.read('.git/map').trim(), f.old + ' ' + out.amended.newHash)
  assert.equal(f.read('b.txt'), 'on disk')
})

for (const [action, mode] of [['save', 'unborn'], ['save', 'linked'], ['amend', 'linked'], ['rollbackSave', 'linked']]) {
  test('42 正常存档只更新目标工作树 · ' + action + ' ' + mode, async t => {
    const f = await fixture(t, action, mode)
    const out = await f.call(await f.preview())
    assert.ok(out.ok, JSON.stringify(out))
    const head = f.git('rev-parse', 'HEAD')
    assert.equal(out.amended?.newHash || out.result.hash, head)
    assert.equal(f.git('show', '-s', '--format=%P'), (action === 'amend' ? f.first : f.old) || '')
    assert.equal(f.git('write-tree'), f.git('rev-parse', 'HEAD^{tree}'))
    if (mode === 'linked') assert.equal(f.git('rev-parse', main), f.old)
    if (action === 'rollbackSave') assert.equal(f.read('a.txt'), 'first')
    else {
      assert.equal(f.git('show', 'HEAD:b.txt'), 'selected')
      assert.equal(f.read('b.txt'), 'on disk')
    }
  })
}

test('42 读档写回在提交钩子中被改动，仍拒绝发布并保留回执', async t => {
  const f = await fixture(t, 'rollbackSave')
  const before = f.refs(), index = f.stages()
  f.hook('pre-commit', 'printf external > a.txt')
  const out = await f.call(await f.preview())
  assert.equal(f.read('a.txt'), 'external')
  assert.equal(out.ok, false)
  assert.equal(out.result.code, 'writeback-incomplete')
  assert.deepEqual(f.refs(), before)
  assert.equal(f.stages(), index)
  assert.ok(out.result.writeback.affected.includes('a.txt'))
})

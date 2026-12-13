'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const H = require('./helpers.cjs')

process.env.GIT_SAVE_POINT_NO_WATCH = '1'

async function fixture(t, action) {
  const cwd = H.makeRepo()
  t.after(() => H.cleanup(cwd))
  const git = (...args) => H.gitSync(cwd, args).trim()
  const write = (p, v) => H.writeFile(cwd, p, v)
  const read = p => fs.readFileSync(path.join(cwd, p), 'utf8').trim()
  const hook = (name, body) => {
    git('config', 'core.hooksPath', '.git/hooks')
    const file = write('.git/hooks/' + name, '#!/bin/sh\nset -eu\n' + body + '\n')
    fs.chmodSync(file, 0o755)
  }
  write('a.txt', 'first')
  git('add', '-A')
  git('commit', '-qm', 'first')
  const first = git('rev-parse', 'HEAD')
  write('a.txt', 'second')
  git('commit', '-qam', 'second')
  const old = git('rev-parse', 'HEAD')
  if (action !== 'rollbackSave') {
    write('b.txt', 'staged')
    git('add', 'b.txt')
    write('b.txt', 'working')
  }
  let route, tool
  const host = await import('../index.js')
  host.apply({
    workingDirectory: { defaultDirectory: cwd }, sessions: { get: () => undefined },
    connection: { fetch: { register: r => { route = r } } }, tools: { register: value => { tool = value } },
    effect: fn => t.after(fn()),
  })
  const call = async body => (await route.fetch({ json: async () => body })).json()
  async function save(file = 'b.txt') {
    if (action === 'ai') {
      const proposal = await tool.execute({ action: 'propose_commits', groups: [{ paths: [file], message: 'update' }] }, {})
      assert.ok(proposal.ok, proposal.message)
      return call({ action: 'applyCommitProposal', id: proposal.proposalId })
    }
    if (action === 'amend') {
      const snapshot = (await call({ action: 'snapshot' })).snapshot
      const input = { repo: snapshot.root, branch: snapshot.branch, head: snapshot.head.hash }
      const review = await call({ action: 'amendPreview', ...input })
      assert.ok(review.ok)
      return call({ action: 'amendLastSave', ...input, token: review.token })
    }
    const request = { actionKey: action, input: action === 'rollbackSave' ? { hash: first } : {} }
    const { plan } = await call({ action: 'plan', ...request })
    assert.ok(plan.ok)
    return call({ ...request, action: 'execute', confirmed: true, token: plan.token })
  }
  return { git, hook, write, read, old, save }
}

for (const action of ['save', 'amend', 'rollbackSave', 'ai']) {
  test('43 钩子的 *.txt 能命中私有索引里的真实路径并拒绝 · ' + action, async t => {
    const f = await fixture(t, action)
    const target = action === 'rollbackSave' ? 'a.txt' : 'b.txt'
    const before = f.git('ls-files', '--stage')
    f.hook('pre-commit', [
      'printf "%s\\n" "$GIT_INDEX_FILE" "$GIT_EDITOR" "$GIT_AUTHOR_EMAIL" > .git/env',
      'git diff --cached --name-only > .git/all',
      'git diff --cached --name-only -- "*.txt" > .git/txt',
      'git show :' + target + ' > .git/blob',
      'test ! -s .git/txt || exit 1',
    ].join('\n'))
    const out = await f.save()
    assert.equal(f.read('.git/all'), target)
    assert.equal(f.read('.git/txt'), target)
    assert.equal(f.read('.git/blob'), action === 'rollbackSave' ? 'first' : action === 'ai' ? 'working' : 'staged')
    const [index, editor, email] = f.read('.git/env').split('\n')
    assert.notEqual(path.resolve(index), path.resolve(f.git('rev-parse', '--absolute-git-dir'), 'index'))
    assert.equal(editor, ':')
    assert.equal(email, 'test@git-save-point.dev')
    assert.equal(out.ok, false)
    assert.equal(f.git('rev-parse', 'HEAD'), f.old)
    assert.equal(f.git('ls-files', '--stage'), before)
  })
}

test('43 字面选取 [id].txt，钩子使用通配符，未选文件与其暂存版本不混入', async t => {
  const f = await fixture(t, 'ai')
  f.write('[id].txt', 'literal')
  f.write('i.txt', 'not selected')
  for (const name of ['pre-commit', 'prepare-commit-msg', 'commit-msg']) {
    f.hook(name, 'git diff --cached --name-only -- "*.txt" > .git/' + name)
  }
  f.hook('post-commit', 'git ls-files -- "*.txt" > .git/post')
  const out = await f.save('[id].txt')
  assert.ok(out.ok, JSON.stringify(out.failed))
  for (const name of ['pre-commit', 'prepare-commit-msg', 'commit-msg']) assert.equal(f.read('.git/' + name), '[id].txt')
  assert.equal(f.read('.git/post'), '[id].txt\na.txt')
  assert.equal(f.git('ls-tree', '--name-only', 'HEAD'), '[id].txt\na.txt')
  assert.equal(f.git('show', ':b.txt'), 'staged')
  assert.equal(f.read('i.txt'), 'not selected')
  assert.equal(f.read('b.txt'), 'working')
})

for (const action of ['save', 'amend', 'rollbackSave']) {
  test('43 要求签名时拒绝静默降级，修复配置后允许提交 · ' + action, async t => {
    const f = await fixture(t, action)
    f.git('config', 'gpg.format', 'openpgp')
    f.git('config', 'gpg.program', 'gsp-test-missing-gpg')
    f.git('config', 'commit.gpgSign', 'true')
    const before = f.git('ls-files', '--stage')
    f.hook('pre-commit', 'git diff --cached --name-only -- "*.txt" > .git/seen')
    const out = await f.save()
    assert.equal(out.ok, false)
    assert.equal(f.git('rev-parse', 'HEAD'), f.old)
    assert.equal(f.git('ls-files', '--stage'), before)
    assert.equal(f.read('.git/seen'), action === 'rollbackSave' ? 'a.txt' : 'b.txt')
    f.git('config', 'commit.gpgSign', 'false')
    const retry = await f.save()
    assert.ok(retry.ok, JSON.stringify(retry))
    assert.notEqual(f.git('rev-parse', 'HEAD'), f.old)
  })
}

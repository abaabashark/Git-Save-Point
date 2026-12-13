'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const H = require('./helpers.cjs')
const { translateGitError } = require('../lib/git-exec.cjs')

test('10 同步区分缺少目标、认证失败与暂时无法访问远程仓库', () => {
  for (const message of ['No configured push destination.', 'No remote repository specified.']) {
    const err = translateGitError('fatal: ' + message)
    assert.equal(err.kind, 'no-push-destination')
    assert.ok(err.commands.some(cmd => cmd.includes('remote add')))
  }
  const unreadable = 'fatal: Could not read from remote repository.'
  assert.equal(translateGitError('Permission denied (publickey).\n' + unreadable).kind, 'ssh-key')
  assert.equal(translateGitError('fatal: Authentication failed for origin\n' + unreadable).kind, 'auth-failed')
  assert.equal(translateGitError('fatal: terminal prompts disabled\n' + unreadable).kind, 'auth-missing')
  for (const message of [
    unreadable, "fatal: 'remote.git' does not appear to be a git repository",
    "fatal: unable to access 'origin': Could not resolve host: offline",
  ]) {
    const err = translateGitError(message)
    assert.equal(err.kind, 'remote-unavailable')
    assert.match(err.plain, /无法访问远程仓库/)
    assert.match(err.hint, /重试/)
    assert.deepEqual(err.commands, [])
  }
})

test('10 已配置上游离线时只尝试拉取，不引导添加远端，恢复后重新确认才上传', async t => {
  const root = H.makeRepo()
  t.after(() => H.cleanup(root))
  const git = (...args) => H.gitSync(root, args).trim()
  const bare = path.join(root, '.git', 'local-only.git')
  const gone = bare + '.offline'
  git('symbolic-ref', 'HEAD', 'refs/heads/main')
  H.writeFile(root, 'f', 'base\n')
  git('add', 'f')
  git('commit', '-qm', 'base')
  git('init', '--bare', '-q', bare)
  git('remote', 'add', 'origin', bare)
  git('push', '-qu', 'origin', 'HEAD')
  H.writeFile(root, 'f', 'local\n')
  git('commit', '-qam', 'local')

  let route
  const host = await import('../index.js')
  host.apply({
    workingDirectory: { defaultDirectory: root }, sessions: { get: () => undefined },
    connection: { fetch: { register(spec) { route = spec } } },
    effect(fn) { t.after(fn()) },
  })
  const call = (action, data) => route.fetch({ json: async () => ({ action, actionKey: 'sync', ...data }) }).then(r => r.json())
  const preview = async () => (await call('plan', { input: { force: false } })).plan
  const run = p => call('execute', { input: p.input, confirmed: true, previewId: p.previewId, previewScripts: p.scripts })
  const state = dir => ({
    url: git('remote', 'get-url', 'origin'), upstream: git('rev-parse', '--abbrev-ref', '@{u}'),
    local: git('rev-parse', 'HEAD'), remote: git('--git-dir=' + dir, 'rev-parse', 'refs/heads/main'),
    index: git('ls-files', '--stage'), disk: fs.readFileSync(path.join(root, 'f'), 'utf8'),
  })
  const before = state(bare)
  assert.equal(before.upstream, 'origin/main')
  assert.notEqual(before.local, before.remote)
  const plan = await preview()
  assert.deepEqual(plan.scripts, ['git pull --rebase origin main', 'git push origin refs/heads/main:refs/heads/main'])
  fs.renameSync(bare, gone)
  try {
    const failed = await run(plan)
    assert.equal(failed.ok, false)
    assert.deepEqual(failed.logs.map(log => log.cmd), [plan.scripts[0]])
    assert.deepEqual(state(gone), before)
    assert.match(failed.result.error, /无法访问远程仓库/)
    assert.match(failed.result.hint, /权限.*重试/)
    assert.doesNotMatch(failed.result.error + failed.result.hint, /未绑定|还没绑定|添加上传地址|remote add/)
    assert.equal(failed.result.needsConfig, null)
  } finally {
    fs.renameSync(gone, bare)
  }
  const retry = await preview()
  assert.deepEqual(state(bare), before)
  const result = await run(retry)
  assert.equal(result.ok, true)
  assert.deepEqual(result.logs.map(log => log.cmd), retry.scripts)
  assert.deepEqual(state(bare), { ...before, remote: before.local })
})

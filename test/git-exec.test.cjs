'use strict'
// Tests for lib/git-exec.cjs — the Git core execution layer.
// Translation table tests are pure (synthetic stderr); executor tests use real git.

const test = require('node:test')
const assert = require('node:assert/strict')
const { nodeSpawn, makeRepo, makePlainDir, writeFile, appendFile, gitSync, cleanup, hasGit } = require('./helpers.cjs')
const { createGitExecutor, translateGitError, GitError } = require('../lib/git-exec.cjs')

// ---------- translation table (pure) ----------

test('translateGitError: 非 git 仓库 → 白话提示', () => {
  const t = translateGitError('fatal: not a git repository (or any of the parent directories): .git', { code: 128 })
  assert.equal(t.kind, 'not-a-repo')
  assert.ok(/仓库/.test(t.plain), 'plain text should mention 仓库')
  assert.ok(t.hint.length >= 6, 'should carry a hint')
})

test('translateGitError: HTTPS 认证失败 → 白话 + 可复制排查命令', () => {
  const t = translateGitError("fatal: Authentication failed for 'https://github.com/x/y.git/'", { code: 128 })
  assert.equal(t.kind, 'auth-failed')
  assert.ok(/认证|登录/.test(t.plain))
  assert.ok(Array.isArray(t.commands) && t.commands.some(c => c.includes('credential.helper')), 'should offer credential helper command')
  assert.ok(t.commands.some(c => /github|token|Token/i.test(c)), 'should mention token check')
})

test('translateGitError: 凭证缺失且无法交互输入 → 引导终端登录', () => {
  const t = translateGitError("fatal: could not read Username for 'https://github.com': terminal prompts disabled", { code: 128 })
  assert.equal(t.kind, 'auth-missing')
  assert.ok(t.commands.some(c => c.includes('credential.helper')))
})

test('translateGitError: SSH publickey 拒绝 → ssh 排查命令', () => {
  const t = translateGitError("git@github.com: Permission denied (publickey).", { code: 128 })
  assert.equal(t.kind, 'ssh-key')
  assert.ok(t.commands.some(c => c.includes('ssh -T git@github.com') || c.includes('ssh-add')))
})

test('translateGitError: 索引锁冲突 → 白话 + 清锁指引', () => {
  const t = translateGitError('fatal: Another git process seems to be running in this repository. Please remove all lock files: .git/index.lock', { code: 128 })
  assert.equal(t.kind, 'locked')
  assert.ok(/另一个/.test(t.plain))
  assert.ok(t.commands.some(c => c.includes('index.lock')))
})

test('translateGitError: 远程领先需先拉取', () => {
  const t = translateGitError("To github.com:x/y.git\n ! [rejected]        main -> main (non-fast-forward)\nerror: failed to push some refs (hint: Updates were rejected because the tip of your current branch is behind its remote counterpart...)", { code: 1 })
  assert.equal(t.kind, 'behind-remote')
  assert.ok(t.commands.some(c => c.includes('pull')))
})

test('translateGitError: 无上游分支', () => {
  const t = translateGitError("fatal: no upstream configured for branch 'master'", { code: 128 })
  assert.equal(t.kind, 'no-upstream')
  assert.ok(t.commands.some(c => c.includes('--set-upstream')))
})

test('translateGitError: pull 报"没有跟踪信息"也识别为无上游，并给出画面上游配置', () => {
  const t = translateGitError('There is no tracking information for the current branch.\nPlease specify which branch you want to merge with.', { code: 1 })
  assert.equal(t.kind, 'no-upstream')
  assert.ok(/还没有和云端分支建立关联/.test(t.plain), t.plain)
  assert.deepEqual(t.needsConfig, { kind: 'upstream', fields: [] })
  assert.ok(t.commands.some(c => c.includes('--set-upstream')))
})

test('translateGitError: push 报"没有上游分支"也识别为无上游', () => {
  const t = translateGitError('fatal: The current branch master has no upstream branch.\nTo push the current branch and set the remote as upstream, use\n\n    git push --set-upstream origin master\n', { code: 128 })
  assert.equal(t.kind, 'no-upstream')
  assert.ok(/还没有和云端分支建立关联/.test(t.plain), t.plain)
  assert.deepEqual(t.needsConfig, { kind: 'upstream', fields: [] })
  assert.ok(t.commands.some(c => c.includes('--set-upstream')))
})

test('translateGitError: 空仓库还没有提交', () => {
  const t = translateGitError("fatal: your current branch 'master' does not have any commits yet", { code: 128 })
  assert.ok(t.kind === 'no-commits')
})

test('translateGitError: 合并冲突', () => {
  const t = translateGitError('Automatic merge failed; fix conflicts and then commit the result.', { code: 1 })
  assert.equal(t.kind, 'conflict')
})

test('translateGitError: 命令参数错误', () => {
  const t = translateGitError("error: unknown switch `x'\nusage: git status ...", { code: 129 })
  assert.equal(t.kind, 'bad-args')
})

test('translateGitError: 未知错误保留原文', () => {
  const t = translateGitError('fatal: something very exotic happened', { code: 128 })
  assert.equal(t.kind, 'unknown')
  assert.ok(t.raw.includes('something very exotic'), 'raw message preserved')
})

test('translateGitError: 常见提交/暂存报错有清晰白话解释', () => {
  const emb = translateGitError("error: 'sub/' does not have a commit checked out\nfatal: adding files failed", { code: 128 })
  assert.equal(emb.kind, 'embedded-repo')
  assert.match(emb.plain, /嵌套|子仓库|仓库/)

  const empty = translateGitError('On branch main\nnothing to commit, working tree clean', { code: 1 })
  assert.equal(empty.kind, 'nothing-to-commit')
  assert.match(empty.plain, /没有.*存档|没有.*改动/)

  const unm = translateGitError('error: Committing is not possible because you have unmerged files.', { code: 128 })
  assert.equal(unm.kind, 'unmerged-files')
  assert.match(unm.plain, /冲突/)

  const own = translateGitError("fatal: detected dubious ownership in repository at 'C:/repo'", { code: 128 })
  assert.equal(own.kind, 'dubious-ownership')
  assert.ok(own.commands.some(c => c.includes('safe.directory')))

  const gpg = translateGitError('error: gpg failed to sign the data\nfatal: failed to write commit object', { code: 128 })
  assert.equal(gpg.kind, 'gpg-failed')
  assert.ok(gpg.commands.some(c => c.includes('commit.gpgsign')))

  const ident = translateGitError('fatal: empty ident name (for <a@b.c>) not allowed', { code: 128 })
  assert.equal(ident.kind, 'identity-missing')
  assert.ok(ident.needsConfig)

  const longp = translateGitError('error: open("a/very/long/path"): Filename too long\nerror: unable to index file \'a/very/long/path\'\nfatal: adding files failed', { code: 128 })
  assert.equal(longp.kind, 'filename-too-long', '长路径报错绝不能误判成 embedded-repo')
  assert.ok(longp.commands.some(c => c.includes('core.longpaths')))

  const perm = translateGitError('error: open("locked.db"): Permission denied\nerror: unable to index file \'locked.db\'\nfatal: adding files failed', { code: 128 })
  assert.equal(perm.kind, 'permission-denied')
})

test('executor: 默认带上 core.longpaths=true 防 Windows 260 字符限制', async () => {
  let seenArgv = null
  const ex = createGitExecutor({
    cwd: process.cwd(),
    spawn: async (argv) => { seenArgv = argv; return { code: 0, stdout: '', stderr: '' } },
  })
  await ex.run(['add', '-A'])
  assert.ok(seenArgv.includes('core.longpaths=true'), 'argv 应带 core.longpaths=true：' + seenArgv.join(' '))
})

// ---------- executor (real git) ----------

test('executor: run 成功返回 stdout，中文与空格路径不转义', { skip: !hasGit() }, async t => {
  const root = await makeRepo()
  t.after(() => cleanup(root))
  writeFile(root, '中文 目录/文件 名.txt', 'hello\n')
  // 暂存后状态才显示完整路径（未跟踪时整个新目录会被折叠成一条目录记录）。
  gitSync(root, ['add', '.'])
  const ex = createGitExecutor({ spawn: nodeSpawn, cwd: root })
  const res = await ex.run(['status', '--porcelain=v1', '-z'])
  assert.equal(res.code, 0)
  assert.ok(res.stdout.includes('中文 目录/文件 名.txt'), `path should stay raw, got: ${JSON.stringify(res.stdout)}`)
})

test('executor: 非 git 仓库 → 抛出带白话的 GitError', { skip: !hasGit() }, async t => {
  const plain = await makePlainDir()
  t.after(() => cleanup(plain))
  const ex = createGitExecutor({ spawn: nodeSpawn, cwd: plain })
  await assert.rejects(
    () => ex.run(['status', '--porcelain=v1', '-z']),
    err => {
      assert.ok(err instanceof GitError, 'should be GitError, got ' + err.constructor.name)
      assert.equal(err.kind, 'not-a-repo')
      assert.ok(/仓库/.test(err.plain))
      return true
    },
  )
})

test('executor: runSafe 不抛出并保留翻译结果', { skip: !hasGit() }, async t => {
  const plain = await makePlainDir()
  t.after(() => cleanup(plain))
  const ex = createGitExecutor({ spawn: nodeSpawn, cwd: plain })
  const res = await ex.runSafe(['status', '--porcelain=v1', '-z'])
  assert.equal(res.ok, false)
  assert.equal(res.error.kind, 'not-a-repo')
  assert.equal(typeof res.stdout, 'undefined')
})

test('executor: 成功命令即使 stderr 有警告也返回 ok', { skip: !hasGit() }, async t => {
  const root = await makeRepo()
  t.after(() => cleanup(root))
  writeFile(root, 'a.txt', 'line1\nline2\n')
  gitSync(root, ['add', '.'])
  gitSync(root, ['commit', '-q', '-m', 'init'])
  appendFile(root, 'a.txt', 'line3\n')
  const ex = createGitExecutor({ spawn: nodeSpawn, cwd: root })
  const res = await ex.run(['diff', '--numstat'])
  assert.equal(res.code, 0)
  assert.ok(/^\d+\t\d+\ta\.txt/.test(res.stdout), `numstat line expected, got ${JSON.stringify(res.stdout)}`)
})

test('executor: version() 解析版本号', { skip: !hasGit() }, async t => {
  const ex = createGitExecutor({ spawn: nodeSpawn, cwd: process.cwd() })
  const v = await ex.version()
  assert.ok(v.raw.startsWith('git version'), `raw should start with "git version", got ${v.raw}`)
  assert.ok(Number.isInteger(v.major) && v.major >= 2)
  assert.ok(Number.isInteger(v.minor))
})

test('executor: cwd 参数可覆盖默认工作目录', { skip: !hasGit() }, async t => {
  const root = await makeRepo()
  const other = await makePlainDir()
  t.after(() => { cleanup(root); cleanup(other) })
  const ex = createGitExecutor({ spawn: nodeSpawn, cwd: root })
  const inRepo = await ex.runSafe(['rev-parse', '--is-inside-work-tree'])
  const outside = await ex.runSafe(['rev-parse', '--is-inside-work-tree'], { cwd: other })
  assert.equal(inRepo.ok, true)
  assert.equal(outside.ok, false)
})

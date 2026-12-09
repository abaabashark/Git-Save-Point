'use strict'
// 撤回刚才这次存档：以 git reset --soft 为行为契约的集成测试。
// 所有场景都用临时 Git 仓库跑真 git；宿主接口通过 index.js 注册的 HTTP 路由调用。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const H = require('./helpers.cjs')

const ENTRY = path.join(__dirname, '..', 'index.js')
const loadMod = () => import(pathToFileURL(ENTRY).href)

function mount(cwd) {
  const routes = []
  const ctx = {
    sessions: { get: () => undefined },
    workingDirectory: { defaultDirectory: cwd },
    connection: { fetch: { register(spec) { routes.push(spec); return () => {} } } },
    effect(fn) { return fn() },
  }
  return { ctx, routes }
}

async function mountRepo(root) {
  const mod = await loadMod()
  const { ctx, routes } = mount(root)
  mod.apply(ctx, {})
  const call = body => routes[0].fetch({ json: async () => body }).then(r => r.json())
  return { mod, routes, call }
}

function head(repo) {
  return H.gitSync(repo, ['rev-parse', 'HEAD']).trim()
}

function treeOf(repo, rev) {
  return H.gitSync(repo, ['rev-parse', rev + '^{tree}']).trim()
}

function status(repo) {
  return H.gitSync(repo, ['status', '--porcelain=v1'])
}

function commitAll(repo, message) {
  H.gitSync(repo, ['add', '-A'])
  H.gitSync(repo, ['commit', '-q', '-m', message])
  return head(repo)
}

function readBuf(root, rel) {
  return fs.readFileSync(path.join(root, ...rel.split('/')))
}

function readText(root, rel) {
  return fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8')
}

async function snapshotOf(call) {
  const out = await call({ action: 'snapshot' })
  assert.equal(out.ok, true)
  assert.equal(out.snapshot.repo, true)
  return out.snapshot
}

function requestOf(snap, hash, overrides = {}) {
  return {
    action: 'undoLastSave',
    repo: snap.root,
    branch: snap.branch,
    head: hash,
    ...overrides,
  }
}

test('撤回：只改说明，soft reset 保留暂存区，重新提交文件树一致', async (t) => {
  const repo = H.makeRepo()
  t.after(() => H.cleanup(repo))
  H.writeFile(repo, 'login.txt', 'v1\n')
  commitAll(repo, '初始存档')
  H.writeFile(repo, 'login.txt', 'v2\n')
  H.gitSync(repo, ['add', 'login.txt'])
  const message = '修复登录页\n\n正文第一行\n正文第二行'
  H.gitSync(repo, ['commit', '-q', '-m', message])
  const saveHash = head(repo)
  const parentHash = H.gitSync(repo, ['rev-parse', 'HEAD~1']).trim()
  const saveTree = treeOf(repo, saveHash)

  const { call } = await mountRepo(repo)
  const snap = await snapshotOf(call)
  const worktreeBefore = readBuf(repo, 'login.txt')

  const out = await call(requestOf(snap, saveHash))
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(out.undone.hash, saveHash)
  assert.equal(out.undone.parent, parentHash)
  assert.equal(out.undone.message.trim(), message)
  assert.equal(out.snapshot.head.hash, parentHash)
  assert.equal(head(repo), parentHash)
  // 索引未动：写出的树仍等于被撤回提交的树。
  assert.equal(H.gitSync(repo, ['write-tree']).trim(), saveTree)
  assert.deepEqual(readBuf(repo, 'login.txt'), worktreeBefore)

  // 只改说明并保存：不 add，直接 commit 暂存区内容。
  H.gitSync(repo, ['commit', '-q', '-m', '修复登录页（订正）'])
  assert.equal(treeOf(repo, 'HEAD'), saveTree)
  assert.equal(H.gitSync(repo, ['log', '-1', '--format=%s']).trim(), '修复登录页（订正）')
  assert.equal(H.gitSync(repo, ['log', '-1', '--format=%B']).trim(), '修复登录页（订正）')
})

test('撤回：漏选的新文件仍在工作区，补选后重新存档包含它', async (t) => {
  const repo = H.makeRepo()
  t.after(() => H.cleanup(repo))
  H.writeFile(repo, 'app.txt', 'v1\n')
  commitAll(repo, '初始存档')

  H.writeFile(repo, 'app.txt', 'v2\n')
  H.writeFile(repo, 'missed.txt', 'new file\n')
  H.writeFile(repo, 'other.txt', 'untracked other\n')
  // 快速存档：只把已选中的 app.txt 加入暂存区。
  H.gitSync(repo, ['add', 'app.txt'])
  H.gitSync(repo, ['commit', '-q', '-m', '修复登录页'])
  const saveHash = head(repo)

  const { call } = await mountRepo(repo)
  const snap = await snapshotOf(call)
  const out = await call(requestOf(snap, saveHash))
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(readText(repo, 'missed.txt'), 'new file\n')
  assert.equal(readText(repo, 'other.txt'), 'untracked other\n')

  // 用户补选漏掉的文件，再存档。
  H.gitSync(repo, ['add', 'missed.txt'])
  H.gitSync(repo, ['commit', '-q', '-m', '补上漏掉的文件'])
  const files = H.gitSync(repo, ['ls-tree', '-r', '--name-only', 'HEAD']).trim().split('\n')
  assert.deepEqual(files.sort(), ['app.txt', 'missed.txt'])
  assert.equal(H.gitSync(repo, ['show', 'HEAD:app.txt']).trim(), 'v2')
  assert.match(status(repo), /\?\? other\.txt/)
})

test('撤回：同一文件有已提交/已暂存/工作区三个版本，索引与工作区都不动', async (t) => {
  const repo = H.makeRepo()
  t.after(() => H.cleanup(repo))
  H.writeFile(repo, 'three.txt', 'v1\n')
  commitAll(repo, '初始存档')

  H.writeFile(repo, 'three.txt', 'v2\n')
  H.gitSync(repo, ['add', 'three.txt'])
  H.gitSync(repo, ['commit', '-q', '-m', '存档 v2'])
  const saveHash = head(repo)

  // v3 进暂存区，v4 留在工作区。
  H.writeFile(repo, 'three.txt', 'v3\n')
  H.gitSync(repo, ['add', 'three.txt'])
  H.writeFile(repo, 'three.txt', 'v4\n')
  const indexTreeBefore = H.gitSync(repo, ['write-tree']).trim()
  const worktreeBefore = readBuf(repo, 'three.txt')

  const { call } = await mountRepo(repo)
  const snap = await snapshotOf(call)
  const out = await call(requestOf(snap, saveHash))
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(H.gitSync(repo, ['write-tree']).trim(), indexTreeBefore)
  assert.deepEqual(readBuf(repo, 'three.txt'), worktreeBefore)
  assert.equal(H.gitSync(repo, ['show', ':three.txt']).trim(), 'v3')
  assert.equal(H.gitSync(repo, ['show', 'HEAD:three.txt']).trim(), 'v1')

  // 只改说明时，重新存档仍是暂存区的 v3，不包含工作区 v4。
  H.gitSync(repo, ['commit', '-q', '-m', '只改说明'])
  assert.equal(H.gitSync(repo, ['show', 'HEAD:three.txt']).trim(), 'v3')

  // 撤销这次只改说明的提交，回到 soft 撤回后的状态，再走插件「加入存档」路径。
  H.gitSync(repo, ['reset', '--soft', 'HEAD~1'])
  const staged = await call({
    action: 'execute', actionKey: 'stage', input: { paths: ['three.txt'] }, confirmed: true,
  })
  assert.equal(staged.ok, true, JSON.stringify(staged))
  assert.equal(H.gitSync(repo, ['show', ':three.txt']).trim(), 'v4')

  const resaved = await call({
    action: 'execute', actionKey: 'save', input: { message: '补上工作区最新版' }, confirmed: true,
  })
  assert.equal(resaved.ok, true, JSON.stringify(resaved))
  assert.equal(H.gitSync(repo, ['show', 'HEAD:three.txt']).trim(), 'v4')
})

test('撤回：删除、二进制修改、未跟踪文件都保持原样', async (t) => {
  const repo = H.makeRepo()
  t.after(() => H.cleanup(repo))
  H.writeFile(repo, 'keep.txt', 'keep\n')
  H.writeFile(repo, 'delete.txt', 'delete me\n')
  H.writeFile(repo, 'bin.dat', Buffer.from([0, 1, 2, 3]))
  commitAll(repo, '初始存档')

  fs.rmSync(path.join(repo, 'delete.txt'))
  const binV2 = Buffer.from([0, 255, 7, 8, 9, 0])
  H.writeFile(repo, 'bin.dat', binV2)
  H.gitSync(repo, ['add', '-A'])
  H.gitSync(repo, ['commit', '-q', '-m', '删除并改二进制'])
  const saveHash = head(repo)
  const saveTree = treeOf(repo, saveHash)
  // 存档之后才出现的未跟踪文件：撤回不能碰它。
  H.writeFile(repo, 'untracked.txt', 'untracked\n')

  const { call } = await mountRepo(repo)
  const snap = await snapshotOf(call)
  const out = await call(requestOf(snap, saveHash))
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(fs.existsSync(path.join(repo, 'delete.txt')), false)
  assert.deepEqual(readBuf(repo, 'bin.dat'), binV2)
  assert.equal(readText(repo, 'untracked.txt'), 'untracked\n')
  assert.equal(H.gitSync(repo, ['write-tree']).trim(), saveTree)
  assert.match(status(repo), /\?\? untracked\.txt/)
})

test('不支持：根提交、合并提交、空仓库、游离 HEAD、Git 操作中途', async (t) => {
  // 根提交
  {
    const repo = H.makeRepo()
    H.writeFile(repo, 'a.txt', 'a\n')
    const hash = commitAll(repo, 'first')
    const { call } = await mountRepo(repo)
    const snap = await snapshotOf(call)
    const out = await call(requestOf(snap, hash))
    assert.equal(out.ok, false)
    assert.equal(out.error, 'no-parent')
    assert.equal(head(repo), hash)
    H.cleanup(repo)
  }

  // 合并提交
  {
    const repo = H.makeRepo()
    H.writeFile(repo, 'base.txt', 'base\n')
    commitAll(repo, 'base')
    const main = H.gitSync(repo, ['rev-parse', '--abbrev-ref', 'HEAD']).trim()
    H.gitSync(repo, ['checkout', '-q', '-b', 'feature'])
    H.writeFile(repo, 'feature.txt', 'f\n')
    commitAll(repo, 'feature')
    H.gitSync(repo, ['checkout', '-q', main])
    H.writeFile(repo, 'main.txt', 'm\n')
    commitAll(repo, 'main')
    H.gitSync(repo, ['merge', '-q', '--no-ff', 'feature', '-m', 'merge feature'])
    const mergeHash = head(repo)
    const { call } = await mountRepo(repo)
    const snap = await snapshotOf(call)
    const out = await call(requestOf(snap, mergeHash))
    assert.equal(out.ok, false)
    assert.equal(out.error, 'merge-commit')
    assert.equal(head(repo), mergeHash)
    H.cleanup(repo)
  }

  // 空仓库
  {
    const repo = H.makeRepo()
    const { call } = await mountRepo(repo)
    const out = await call({
      action: 'undoLastSave', repo, branch: 'master', head: '0'.repeat(40),
    })
    assert.equal(out.ok, false)
    assert.equal(out.error, 'empty-repo')
    H.cleanup(repo)
  }

  // 游离 HEAD
  {
    const repo = H.makeRepo()
    H.writeFile(repo, 'a.txt', 'a\n')
    const hash = commitAll(repo, 'first')
    H.gitSync(repo, ['checkout', '-q', '--detach', hash])
    const { call } = await mountRepo(repo)
    const out = await call({
      action: 'undoLastSave', repo, branch: 'master', head: hash,
    })
    assert.equal(out.ok, false)
    assert.equal(out.error, 'detached')
    assert.equal(head(repo), hash)
    H.cleanup(repo)
  }

  // 合并进行中
  {
    const repo = H.makeRepo()
    H.writeFile(repo, 'a.txt', 'a\n')
    const hash = commitAll(repo, 'first')
    H.writeFile(repo, 'a.txt', 'b\n')
    H.gitSync(repo, ['add', 'a.txt'])
    H.gitSync(repo, ['commit', '-q', '-m', 'second'])
    const second = head(repo)
    fs.writeFileSync(path.join(repo, '.git', 'MERGE_HEAD'), hash + '\n')
    const { call } = await mountRepo(repo)
    const out = await call({
      action: 'undoLastSave', repo, branch: 'master', head: second,
    })
    assert.equal(out.ok, false)
    assert.equal(out.error, 'in-progress')
    assert.equal(head(repo), second)
    fs.rmSync(path.join(repo, '.git', 'MERGE_HEAD'))
    H.cleanup(repo)
  }
})

test('不支持：本地已知远端包含提交；解除 upstream 仍拒绝，删除远端跟踪引用后才允许', async (t) => {
  const repo = H.makeRepo()
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), 'gsp-remote-'))
  t.after(() => { H.cleanup(repo); H.cleanup(remote) })
  H.gitSync(remote, ['init', '--bare', '-q'])
  H.gitSync(repo, ['remote', 'add', 'origin', remote])

  H.writeFile(repo, 'a.txt', 'v1\n')
  commitAll(repo, '初始存档')
  H.writeFile(repo, 'a.txt', 'v2\n')
  H.gitSync(repo, ['add', 'a.txt'])
  H.gitSync(repo, ['commit', '-q', '-m', '修复登录页'])
  const saveHash = head(repo)
  const branch = H.gitSync(repo, ['rev-parse', '--abbrev-ref', 'HEAD']).trim()
  H.gitSync(repo, ['push', '-q', '-u', 'origin', branch])

  const { call } = await mountRepo(repo)
  let snap = await snapshotOf(call)
  const pushed = await call(requestOf(snap, saveHash))
  assert.equal(pushed.ok, false)
  assert.equal(pushed.error, 'pushed')
  assert.equal(head(repo), saveHash)

  H.gitSync(repo, ['branch', '--unset-upstream'])
  snap = await snapshotOf(call)
  const noUpstream = await call(requestOf(snap, saveHash))
  assert.equal(noUpstream.ok, false)
  assert.equal(noUpstream.error, 'pushed')

  H.gitSync(repo, ['update-ref', '-d', 'refs/remotes/origin/' + branch])
  snap = await snapshotOf(call)
  const parentBeforeUndo = H.gitSync(repo, ['rev-parse', 'HEAD~1']).trim()
  const allowed = await call(requestOf(snap, saveHash))
  assert.equal(allowed.ok, true, JSON.stringify(allowed))
  assert.equal(head(repo), parentBeforeUndo)
})

test('过期抽屉：新提交、切到同一 HEAD 的另一分支、切仓库都被拒绝', async (t) => {
  const repo = H.makeRepo()
  t.after(() => H.cleanup(repo))
  H.writeFile(repo, 'a.txt', 'v1\n')
  commitAll(repo, '初始存档')
  H.writeFile(repo, 'a.txt', 'v2\n')
  H.gitSync(repo, ['add', 'a.txt'])
  H.gitSync(repo, ['commit', '-q', '-m', '修复登录页'])
  const saveHash = head(repo)

  const { call } = await mountRepo(repo)
  const snap = await snapshotOf(call)
  const request = requestOf(snap, saveHash)

  // 新提交后旧 head 过期
  H.writeFile(repo, 'b.txt', 'new commit\n')
  const newer = commitAll(repo, '之后的新存档')
  const staleHead = await call(request)
  assert.equal(staleHead.ok, false)
  assert.equal(staleHead.error, 'stale')
  assert.equal(head(repo), newer)

  // 同一提交上的另一分支：请求仍写旧分支名 → 拒绝
  H.gitSync(repo, ['branch', 'other', newer])
  H.gitSync(repo, ['checkout', '-q', 'other'])
  const staleBranch = await call(request)
  assert.equal(staleBranch.ok, false)
  assert.equal(staleBranch.error, 'stale')
  assert.equal(head(repo), newer)

  // 切到另一个仓库：仓库身份不符 → 拒绝
  const otherRepo = H.makeRepo()
  H.writeFile(otherRepo, 'x.txt', 'x\n')
  commitAll(otherRepo, '别的仓库')
  const staleRepo = await call({ ...request, repo: otherRepo })
  assert.equal(staleRepo.ok, false)
  assert.equal(staleRepo.error, 'stale')
  assert.equal(head(otherRepo), H.gitSync(otherRepo, ['rev-parse', 'HEAD']).trim())
  H.cleanup(otherRepo)
})

test('并发双击只撤回一次，另一次提示存档记录有变化', async (t) => {
  const repo = H.makeRepo()
  t.after(() => H.cleanup(repo))
  H.writeFile(repo, 'a.txt', 'v1\n')
  commitAll(repo, '初始存档')
  H.writeFile(repo, 'a.txt', 'v2\n')
  H.gitSync(repo, ['add', 'a.txt'])
  H.gitSync(repo, ['commit', '-q', '-m', '修复登录页'])
  const saveHash = head(repo)
  const parent = H.gitSync(repo, ['rev-parse', 'HEAD~1']).trim()

  const { call } = await mountRepo(repo)
  const snap = await snapshotOf(call)
  const results = await Promise.all([
    call(requestOf(snap, saveHash)),
    call(requestOf(snap, saveHash)),
  ])
  const ok = results.filter(r => r.ok)
  const stale = results.filter(r => !r.ok)
  assert.equal(ok.length, 1, JSON.stringify(results))
  assert.equal(stale.length, 1, JSON.stringify(results))
  assert.equal(stale[0].error, 'stale')
  assert.equal(head(repo), parent)
})

test('远端引用查询失败是明确错误，不当作空结果继续撤回', async () => {
  const { createGitSavePointService } = require('../lib/service.cjs')
  const { createRepository } = require('../lib/repository.cjs')
  const { createGitExecutor } = require('../lib/git-exec.cjs')

  const repo = H.makeRepo()
  try {
    H.writeFile(repo, 'a.txt', 'v1\n')
    commitAll(repo, '初始存档')
    H.writeFile(repo, 'a.txt', 'v2\n')
    H.gitSync(repo, ['add', 'a.txt'])
    H.gitSync(repo, ['commit', '-q', '-m', '修复登录页'])
    const saveHash = head(repo)
    const branch = H.gitSync(repo, ['rev-parse', '--abbrev-ref', 'HEAD']).trim()

    const real = createGitExecutor({ cwd: repo, spawn: H.nodeSpawn })
    const flaky = {
      run: (...args) => real.run(...args),
      runSafe: async (args, opts) => {
        if (args[0] === 'for-each-ref' && args.some(a => String(a).startsWith('--contains'))) {
          return { ok: false, error: { plain: '模拟远端引用查询失败' } }
        }
        return real.runSafe(args, opts)
      },
    }
    const repository = createRepository({ executor: real })
    const service = createGitSavePointService({ executor: flaky, repository })
    const out = await service.undoLastSave({ repo, branch, head: saveHash })
    assert.equal(out.ok, false)
    assert.equal(out.error, 'remote-check-failed')
    assert.match(out.plain, /远端|引用|查询/)
    assert.equal(head(repo), saveHash)
  } finally {
    H.cleanup(repo)
  }
})

'use strict'
// Integration tests for lib/repository.cjs — read() full snapshot + expandDir,
// against real temp git repos. This is the Phase 1 public surface the UI will call.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { nodeSpawn, gitSync, makeRepo, makePlainDir, writeFile, appendFile, rmFile, cleanup, hasGit } = require('./helpers.cjs')
const { createRepository } = require('../lib/repository.cjs')

const skip = { skip: !hasGit() }

test('read(): 非 git 目录 → repo:false 不抛错', skip, async t => {
  const dir = await makePlainDir()
  t.after(() => cleanup(dir))
  const repo = createRepository({ spawn: nodeSpawn, cwd: dir })
  const snap = await repo.read()
  assert.equal(snap.repo, false)
  assert.equal(snap.notRepo, true)
})

test('read(): 空仓库（无提交）→ emptyRepo 且分支可用', skip, async t => {
  const root = await makeRepo()
  t.after(() => cleanup(root))
  const repo = createRepository({ spawn: nodeSpawn, cwd: root })
  const snap = await repo.read()
  assert.equal(snap.repo, true)
  assert.equal(snap.emptyRepo, true)
  assert.equal(snap.head, null)
  assert.ok(/^(master|main|trunk)$/.test(snap.branch), `branch should be a default init name, got ${snap.branch}`)
  assert.equal(snap.entries.length, 0)
  assert.equal(snap.summary.changed, 0)
  assert.equal(snap.aheadBehind, null)
})

test('read(): 完整快照 —— 状态/统计/树/分支/HEAD', skip, async t => {
  const root = await makeRepo()
  t.after(() => cleanup(root))
  // 基线提交：README(3行) src/app.js(2行) src/lib.js(1行) old.txt(2行) .gitignore
  writeFile(root, 'README.md', 'line1\nline2\nline3\n')
  writeFile(root, 'src/app.js', 'a\nb\n')
  writeFile(root, 'src/lib.js', 'x\n')
  writeFile(root, 'old.txt', 'o1\no2\n')
  writeFile(root, '.gitignore', 'ignored.log\nnode_modules/\n')
  gitSync(root, ['add', '.'])
  gitSync(root, ['commit', '-q', '-m', '初始提交：添加基线'])

  // 变更：README 追加2行（未暂存）；app.js 修改并暂存(+1)；old.txt 删除(未暂存)；
  // new.txt 新增(3行，未跟踪)；未跟踪目录；忽略文件与忽略目录
  appendFile(root, 'README.md', 'line4\nline5\n')
  appendFile(root, 'src/app.js', 'c\n')
  gitSync(root, ['add', 'src/app.js'])
  rmFile(root, 'old.txt')
  writeFile(root, 'new.txt', 'n1\nn2\nn3\n')
  writeFile(root, 'untracked dir/deep/x.js', 'u\n')
  writeFile(root, 'ignored.log', 'noise\n')
  writeFile(root, 'node_modules/pkg/index.js', 'm\n')

  const repo = createRepository({ spawn: nodeSpawn, cwd: root })
  const snap = await repo.read()

  assert.equal(snap.repo, true)
  assert.equal(snap.emptyRepo, false)
  assert.ok(snap.head && /^[0-9a-f]{40}$/.test(snap.head.hash), 'full hash')
  assert.equal(snap.head.subject, '初始提交：添加基线')
  assert.ok(/^(master|main)$/.test(snap.branch))

  // 状态条目（含 --ignored 列出的忽略项）
  const paths = snap.entries.map(e => e.path).sort()
  assert.deepEqual(paths, [
    'README.md', 'ignored.log', 'new.txt', 'node_modules', 'old.txt', 'src/app.js', 'untracked dir',
  ])
  const ren = Object.fromEntries(snap.entries.map(e => [e.path, e]))
  assert.equal(ren['old.txt'].state, 'deleted')
  assert.equal(ren['new.txt'].untracked, true)
  assert.equal(ren['src/app.js'].staged, true)

  // 汇总数字（忽略项不计入 changed）
  assert.equal(snap.summary.changed, 5)
  assert.equal(snap.summary.untracked, 2)       // new.txt + untracked dir
  assert.equal(snap.summary.ignored, 2)         // ignored.log + node_modules
  assert.equal(snap.summary.conflicts, 0)
  // 行数统计：README +2, app.js +1, new.txt +3 → adds 6；old.txt -2 → dels 2
  assert.equal(snap.stats.adds, 6, `adds, got ${snap.stats.adds}`)
  assert.equal(snap.stats.dels, 2, `dels, got ${snap.stats.dels}`)

  // 树：目录折叠 + 状态汇总
  const nm = snap.tree.children.find(n => n.name === 'node_modules')
  assert.ok(nm && nm.ignored === true && nm.collapsed === true)
  const src = snap.tree.children.find(n => n.name === 'src')
  assert.equal(src.staged, true)
  const ud = snap.tree.children.find(n => n.name === 'untracked dir')
  assert.equal(ud.collapsed, true)

  // 分支列表含当前分支
  assert.ok(snap.branches.some(b => b.name === snap.branch && b.current === true))
  assert.equal(snap.aheadBehind, null) // 无远程
})

test('read(): 暂存重命名 → renameFrom 保留且行统计正常', skip, async t => {
  const root = await makeRepo()
  t.after(() => cleanup(root))
  writeFile(root, 'README.md', 'line1\nline2\n')
  gitSync(root, ['add', '.'])
  gitSync(root, ['commit', '-q', '-m', 'init'])
  gitSync(root, ['mv', 'README.md', 'README-renamed.md'])

  const repo = createRepository({ spawn: nodeSpawn, cwd: root })
  const snap = await repo.read()
  const ren = snap.entries.find(e => e.state === 'renamed')
  assert.ok(ren, 'rename entry exists')
  assert.equal(ren.path, 'README-renamed.md')
  assert.equal(ren.renameFrom, 'README.md')
  // 纯重命名不产生行统计
  assert.equal(snap.stats.adds, 0)
  assert.equal(snap.stats.dels, 0)
})

test('read(): detached HEAD → detached:true', skip, async t => {
  const root = await makeRepo()
  t.after(() => cleanup(root))
  writeFile(root, 'a.txt', 'x\n')
  gitSync(root, ['add', '.'])
  gitSync(root, ['commit', '-q', '-m', 'init'])
  gitSync(root, ['checkout', '-q', '--detach'])
  const repo = createRepository({ spawn: nodeSpawn, cwd: root })
  const snap = await repo.read()
  assert.equal(snap.detached, true)
  assert.equal(snap.branch, null)
  assert.ok(snap.head)
})

test('read(): ahead/behind 相对本地 upstream', skip, async t => {
  const root = await makeRepo()
  const cloneDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsp-clone-'))
  t.after(() => { cleanup(root); cleanup(cloneDir) })
  writeFile(root, 'a.txt', 'x\n')
  gitSync(root, ['add', '.'])
  gitSync(root, ['commit', '-q', '-m', 'origin-1'])
  gitSync(root, ['config', 'user.email', 'test@git-save-point.dev'])
  gitSync(root, ['config', 'user.name', 'GSP Tester'])
  const remote = path.join(root, '.git', 'test-remote.git')
  gitSync(root, ['init', '--bare', '-q', remote])
  gitSync(root, ['push', '-q', remote, 'HEAD'])
  gitSync(root, ['clone', '-q', remote, cloneDir])
  gitSync(cloneDir, ['config', 'user.email', 'test@git-save-point.dev'])
  gitSync(cloneDir, ['config', 'user.name', 'GSP Tester'])

  // clone 里再提交 → ahead 1
  writeFile(cloneDir, 'b.txt', 'y\n')
  gitSync(cloneDir, ['add', '.'])
  gitSync(cloneDir, ['commit', '-q', '-m', 'clone-1'])
  const repo = createRepository({ spawn: nodeSpawn, cwd: cloneDir })
  let snap = await repo.read()
  assert.deepEqual(snap.aheadBehind, { ahead: 1, behind: 0 })

  // origin 前进并 fetch → behind 1
  writeFile(root, 'c.txt', 'z\n')
  gitSync(root, ['add', '.'])
  gitSync(root, ['commit', '-q', '-m', 'origin-2'])
  gitSync(root, ['push', '-q', remote, 'HEAD'])
  gitSync(cloneDir, ['fetch', '-q'])
  snap = await repo.read()
  assert.deepEqual(snap.aheadBehind, { ahead: 1, behind: 1 })
})

test('read(): 冲突文件计入 conflicts', skip, async t => {
  const root = await makeRepo()
  t.after(() => cleanup(root))
  writeFile(root, 'a.txt', 'base\n')
  gitSync(root, ['add', '.'])
  gitSync(root, ['commit', '-q', '-m', 'base'])
  gitSync(root, ['checkout', '-q', '-b', 'side'])
  writeFile(root, 'a.txt', 'side\n')
  gitSync(root, ['add', '.'])
  gitSync(root, ['commit', '-q', '-m', 'side'])
  gitSync(root, ['checkout', '-q', 'master'])
  writeFile(root, 'a.txt', 'main\n')
  gitSync(root, ['add', '.'])
  gitSync(root, ['commit', '-q', '-m', 'main-change'])
  await nodeSpawn(['git', 'merge', 'side'], { cwd: root }) // 冲突，允许失败
  const repo = createRepository({ spawn: nodeSpawn, cwd: root })
  const snap = await repo.read()
  assert.equal(snap.summary.conflicts, 1)
  const uu = snap.entries.find(e => e.path === 'a.txt')
  assert.equal(uu.state, 'conflict')
})

test('expandDir(): 未跟踪目录展开为子文件', skip, async t => {
  const root = await makeRepo()
  t.after(() => cleanup(root))
  writeFile(root, 'untracked dir/deep/x.js', 'u\n')
  writeFile(root, 'untracked dir/top.txt', 't\n')
  const repo = createRepository({ spawn: nodeSpawn, cwd: root })
  const { files } = await repo.expandDir('untracked dir')
  const paths = files.map(f => f.path).sort()
  assert.deepEqual(paths, ['untracked dir/deep/x.js', 'untracked dir/top.txt'])
  assert.ok(files.every(f => f.untracked === true))
})

test('expandDir(): 忽略目录用 ls-files 枚举（默认折叠不误报为空）', skip, async t => {
  const root = await makeRepo()
  t.after(() => cleanup(root))
  writeFile(root, 'node_modules/pkg/index.js', 'm\n')
  writeFile(root, 'node_modules/pkg/util.js', 'u\n')
  writeFile(root, '.gitignore', 'node_modules/\n')
  const repo = createRepository({ spawn: nodeSpawn, cwd: root })
  const { files } = await repo.expandDir('node_modules')
  assert.equal(files.length, 2)
  assert.ok(files.every(f => f.ignored === true))
  assert.ok(files.some(f => f.path === 'node_modules/pkg/index.js'))
})

test('expandDir(): 普通目录 = 跟踪文件 + 变更状态标注（含 clean）', skip, async t => {
  const root = await makeRepo()
  t.after(() => cleanup(root))
  writeFile(root, 'src/app.js', 'a\n')
  writeFile(root, 'src/lib.js', 'x\n')
  writeFile(root, 'src/new-untracked.js', 'n\n')
  gitSync(root, ['add', 'src/app.js', 'src/lib.js'])
  gitSync(root, ['commit', '-q', '-m', 'init'])
  appendFile(root, 'src/app.js', 'b\n')
  const repo = createRepository({ spawn: nodeSpawn, cwd: root })
  const { files } = await repo.expandDir('src')
  const byPath = Object.fromEntries(files.map(f => [f.path, f]))
  assert.equal(byPath['src/app.js'].state, 'modified')
  assert.equal(byPath['src/lib.js'].state, 'clean')
  assert.equal(byPath['src/new-untracked.js'].state, 'untracked')
  assert.equal(files.length, 3)
})

test('expandDir(): 中文与空格目录名', skip, async t => {
  const root = await makeRepo()
  t.after(() => cleanup(root))
  writeFile(root, '中文 目录/文件 名.txt', '你好\n')
  const repo = createRepository({ spawn: nodeSpawn, cwd: root })
  const { files } = await repo.expandDir('中文 目录')
  assert.equal(files.length, 1)
  assert.equal(files[0].path, '中文 目录/文件 名.txt')
  assert.equal(files[0].untracked, true)
})

test('read(): 大量未跟踪文件不逐个读行数（目录折叠保护性能）', skip, async t => {
  const root = await makeRepo()
  t.after(() => cleanup(root))
  writeFile(root, '.gitignore', 'ignored.log\n')
  gitSync(root, ['add', '.'])
  gitSync(root, ['commit', '-q', '-m', 'init'])
  writeFile(root, 'bigdir/f1.txt', 'x\n')
  const repo = createRepository({ spawn: nodeSpawn, cwd: root })
  const snap = await repo.read()
  const bigdir = snap.entries.find(e => e.path === 'bigdir')
  assert.ok(bigdir && bigdir.dir === true && bigdir.collapsed !== false, 'untracked dir stays folded')
  assert.equal(snap.stats.adds, 0, 'dir contents not scanned during read()')
})

'use strict'
// Tests for lib/git-model.cjs — parsers + working-tree building (pure functions).
// Fixture strings are REAL git outputs captured by _work/probe-git.js (git 2.56.1).

const test = require('node:test')
const assert = require('node:assert/strict')
const {
  parseStatusZ, parseNumstat, parseLog, parseBranches, parseAheadBehind,
  buildTree, DEFAULT_LAZY_DIRS,
} = require('../lib/git-model.cjs')

// Probe-confirmed: rename entries in -z mode are "XY <new>\0<old>\0".
const STATUS_Z =
  'RM README-renamed.md\u0000README.md\u0000' +
  'AD gone.txt\u0000' +
  'A  src/中文 目录/文件 名.txt\u0000' +
  '?? .gitignore\u0000' +
  '?? new-untracked.js\u0000' +
  '?? untracked dir/\u0000' +
  '!! ignored.log\u0000' +
  '!! node_modules/\u0000'

const TRACKED = ['README-renamed.md', 'gone.txt', 'src/中文 目录/文件 名.txt']

function byName(nodes, name) { return nodes.find(n => n.path === name || n.name === name) }

test('parseStatusZ: 重命名（-z 顺序为新路径在前）', () => {
  const { entries } = parseStatusZ(STATUS_Z)
  const ren = entries.find(e => e.state === 'renamed')
  assert.ok(ren, 'rename entry should exist')
  assert.equal(ren.path, 'README-renamed.md')
  assert.equal(ren.renameFrom, 'README.md')
  assert.equal(ren.staged, true)
  assert.equal(ren.unstaged, true)
})

test('parseStatusZ: 暂存新增但工作区已删除（AD）保留两列状态', () => {
  const { entries } = parseStatusZ(STATUS_Z)
  const gone = byName(entries, 'gone.txt')
  assert.equal(gone.x, 'A')
  assert.equal(gone.y, 'D')
  assert.equal(gone.state, 'added')
  assert.equal(gone.staged, true)
  assert.equal(gone.unstaged, true)
})

test('parseStatusZ: 中文路径原样保留', () => {
  const { entries } = parseStatusZ(STATUS_Z)
  const zh = entries.find(e => e.path === 'src/中文 目录/文件 名.txt')
  assert.ok(zh, 'Chinese path entry should exist')
  assert.equal(zh.staged, true)
  assert.equal(zh.unstaged, false)
})

test('parseStatusZ: 未跟踪目录折叠为 dir 节点（去尾斜杠）', () => {
  const { entries } = parseStatusZ(STATUS_Z)
  const dir = entries.find(e => e.path === 'untracked dir')
  assert.ok(dir, 'untracked dir entry (no trailing slash) should exist')
  assert.equal(dir.dir, true)
  assert.equal(dir.untracked, true)
})

test('parseStatusZ: 忽略项带 ignored 标记', () => {
  const { entries } = parseStatusZ(STATUS_Z)
  const ig = byName(entries, 'ignored.log')
  assert.equal(ig.state, 'ignored')
  const nm = entries.find(e => e.path === 'node_modules')
  assert.equal(nm.dir, true)
  assert.equal(nm.ignored, true)
})

test('parseStatusZ: 冲突与工作区删除', () => {
  const { entries } = parseStatusZ('UU both.txt\u0000 D del.txt\u0000')
  assert.equal(byName(entries, 'both.txt').state, 'conflict')
  const del = byName(entries, 'del.txt')
  assert.equal(del.state, 'deleted')
  assert.equal(del.staged, false)
  assert.equal(del.unstaged, true)
})

test('parseNumstat: 普通行与二进制', () => {
  const rows = parseNumstat('1\t0\tREADME-renamed.md\n0\t1\tgone.txt\n-\t-\tb.bin\n')
  assert.deepEqual(rows[0], { adds: 1, dels: 0, path: 'README-renamed.md' })
  assert.equal(rows[2].binary, true)
  assert.equal(rows[2].adds, null)
})

test('parseNumstat: 重命名行（旧 => 新）', () => {
  const rows = parseNumstat('0\t0\tREADME.md => README-renamed.md\n')
  assert.equal(rows[0].path, 'README-renamed.md')
  assert.equal(rows[0].renameFrom, 'README.md')
})

test('parseLog: 字段分隔符解析 + 中文主题保留', () => {
  const out = '0746eafdd72808849383e48cc2d4b3ee52d6dcb6\u001f0746eaf\u001fTester\u001f2026-12-06T14:40:49+08:00\u001f初始提交：添加 README\u001f\u001e'
  const commits = parseLog(out)
  assert.equal(commits.length, 1)
  const c = commits[0]
  assert.equal(c.hash, '0746eafdd72808849383e48cc2d4b3ee52d6dcb6')
  assert.equal(c.short, '0746eaf')
  assert.equal(c.author, 'Tester')
  assert.equal(c.date, '2026-12-06T14:40:49+08:00')
  assert.equal(c.subject, '初始提交：添加 README')
  assert.equal(c.body, '')
})

test('parseBranches: NUL 分隔字段，当前分支带 * 标记', () => {
  const out = 'master\u0000*\u00000746eaf\u00002026-12-06 14:40:49 +0800\u0000初始提交：添加 README\n' +
    'dev\u0000\u0000abc1234\u00002026-12-06 15:00:00 +0800\u0000dev line\n'
  const branches = parseBranches(out)
  assert.equal(branches.length, 2)
  const master = branches.find(b => b.name === 'master')
  assert.equal(master.current, true)
  assert.equal(master.hash, '0746eaf')
  assert.equal(master.subject, '初始提交：添加 README')
  const dev = branches.find(b => b.name === 'dev')
  assert.equal(dev.current, false)
})

test('parseAheadBehind: 左侧 behind 右侧 ahead', () => {
  assert.deepEqual(parseAheadBehind('2\t5\n'), { ahead: 5, behind: 2 })
})

// ---------- buildTree ----------

test('buildTree: 目录树 + 状态汇总 + 默认折叠大目录', () => {
  const { entries } = parseStatusZ(STATUS_Z)
  const tree = buildTree(entries, TRACKED)
  const kids = tree.children
  // 目录排前面，文件排后面
  const dirs = kids.filter(n => n.type === 'dir').map(n => n.name)
  const files = kids.filter(n => n.type === 'file').map(n => n.name)
  assert.ok(dirs.includes('src') && dirs.includes('untracked dir') && dirs.includes('node_modules'))
  assert.ok(files.includes('README-renamed.md') && files.includes('gone.txt'))
  // src 汇总为有暂存变更
  const src = byName(kids, 'src')
  assert.equal(src.staged, true)
  assert.equal(src.summary.changed, 1)
  // 折叠目录不枚举子项
  assert.equal(byName(kids, 'untracked dir').collapsed, true)
  const nm = byName(kids, 'node_modules')
  assert.equal(nm.collapsed, true)
  assert.equal(nm.ignored, true)
  // 根汇总：忽略项不计入 changed
  assert.equal(tree.summary.changed, 6)
})

test('buildTree: 大目录默认裁剪（tracked 路径不展开）', () => {
  const { entries } = parseStatusZ(STATUS_Z)
  const trackedWithNm = TRACKED.concat(['node_modules/pkg/index.js'])
  const tree = buildTree(entries, trackedWithNm)
  const nm = byName(tree.children, 'node_modules')
  assert.equal(nm.collapsed, true, 'node_modules stays collapsed')
  assert.equal(nm.fileCount, 1, 'pruned file count recorded')
  assert.ok(!nm.children || nm.children.length === 0, 'pruned children not attached')
})

test('buildTree: 永不出现 .git 节点', () => {
  const { entries } = parseStatusZ('?? weird/.git\u0000') // defensive fixture
  const tree = buildTree(entries, ['a/.git/never', 'ok.txt'])
  const names = JSON.stringify(tree)
  assert.ok(!/"name":"\.git"/.test(names), 'no node named .git')
})

test('buildTree: 排序稳定（目录在前，同级按名称）', () => {
  const { entries } = parseStatusZ(STATUS_Z)
  const tree = buildTree(entries, TRACKED)
  const names = tree.children.map(n => n.name)
  const firstFileIdx = names.findIndex(n => n === 'README-renamed.md')
  assert.ok(firstFileIdx > 0, 'files come after dirs')
  assert.ok(names.indexOf('src') < firstFileIdx)
})

test('DEFAULT_LAZY_DIRS 包含常见大目录', () => {
  assert.ok(DEFAULT_LAZY_DIRS.includes('node_modules'))
})

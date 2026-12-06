const fs = require('fs')
const p = 'test/client-ui.test.cjs'
let s = fs.readFileSync(p, 'utf8')

s = s.replace(`test('buildSubTree：懒加载结果生成目录树，并把增删行一路累加', () => {
  const nodes = T.buildSubTree([
    { path: 'src/a.js', state: 'modified', stats: { adds: 3, dels: 1 } },
    { path: 'src/b.js', state: 'added', untracked: true, adds: 5 },
  ], 'src')
  assert.equal(nodes.length, 1)
  const dir = nodes[0]
  assert.equal(dir.type, 'dir')
  assert.equal(dir.path, 'src')
  assert.equal(dir.children.length, 2)
  assert.equal(dir.summary.changed, 2)
  assert.equal(dir.stats.adds, 8)
  assert.equal(dir.stats.dels, 1)
  const a = dir.children.find(n => n.name === 'a.js')
  assert.equal(a.stats.adds, 3)
  assert.equal(a.dir, false)
})`,
`test('buildSubTree：懒加载结果生成目录树，并把增删行一路累加', () => {
  // basePath 内的直接成员 → 根层文件节点（它们本来就属于被展开的那个目录）
  const files = [
    { path: 'src/a.js', state: 'modified', stats: { adds: 3, dels: 1 } },
    { path: 'src/b.js', state: 'added', untracked: true, adds: 5 },
  ]
  const nodes = T.buildSubTree(files, 'src')
  assert.equal(nodes.length, 2)
  const a = nodes.find(n => n.name === 'a.js')
  assert.equal(a.dir, false)
  assert.equal(a.stats.adds, 3)
  assert.equal(a.stats.dels, 1)
  assert.equal(nodes.find(n => n.name === 'b.js').stats.adds, 5)

  // 子目录成员 → 目录节点聚合 summary 与 stats
  const nested = T.buildSubTree([
    { path: 'src/lib/x.js', state: 'modified', stats: { adds: 4, dels: 2 } },
    { path: 'src/lib/y.js', state: 'added', adds: 1 },
  ], 'src')
  assert.equal(nested.length, 1)
  const dir = nested[0]
  assert.equal(dir.type, 'dir')
  assert.equal(dir.path, 'src/lib')
  assert.equal(dir.name, 'lib')
  assert.equal(dir.children.length, 2)
  assert.equal(dir.summary.changed, 2)
  assert.equal(dir.stats.adds, 5)
  assert.equal(dir.stats.dels, 2)
})`)

s = s.replace(`      { type: 'dir', path: 'lib', name: 'lib', children: [{ type: 'file', path: 'lib/x.js', name: 'x.js', state: 'added' }] },`,
`      { type: 'dir', path: 'lib', name: 'lib', stats: { adds: 2, dels: 0 }, children: [{ type: 'file', path: 'lib/x.js', name: 'x.js', state: 'added', stats: { adds: 2, dels: 0 } }] },`)

s = s.replace(`    await T.api('session-a', 'snapshot')
    await T.api('session-b', 'snapshot')`,
`    await T.refreshSnapshot('session-a')
    await T.refreshSnapshot('session-b')`)

fs.writeFileSync(p, s, 'utf8')
console.log('tests fixed')

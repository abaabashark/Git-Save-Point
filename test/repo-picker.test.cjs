// 工作区根不是仓库时，要能下钻选中子目录里的仓库。
// 这是「当前目录不管版本，仓库在下一级」这个真实需求的回归测试。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const H = require('./helpers.cjs')

const ENTRY = path.join(__dirname, '..', 'index.js')
const loadMod = () => import(pathToFileURL(ENTRY).href)

// 这些用例只验证 HTTP 路由，不需要真实文件监听（否则轮询定时器会拖住测试进程）。
process.env.GIT_SAVE_POINT_NO_WATCH = '1'

function mount(root) {
  const routes = []
  const ctx = {
    sessions: { get: () => undefined },
    workingDirectory: { defaultDirectory: root },
    connection: { fetch: { register(spec) { routes.push(spec); return () => {} } } },
    effect(fn) { return fn() },
    on() { return () => {} },
    get() { return undefined },
  }
  return { ctx, routes }
}

async function mountWorkspace() {
  const mod = await loadMod()
  const root = H.makePlainDir()
  fs.mkdirSync(path.join(root, 'projects', 'web-app'), { recursive: true })
  fs.mkdirSync(path.join(root, 'projects', 'docs'), { recursive: true })
  fs.mkdirSync(path.join(root, 'node_modules', 'junk'), { recursive: true })
  H.gitSync(path.join(root, 'projects', 'web-app'), ['init', '-q'])
  H.writeFile(path.join(root, 'projects', 'web-app'), 'index.js', 'console.log(1)\n')
  H.writeFile(path.join(root, 'projects', 'docs'), 'readme.md', '# docs\n')
  const h = mount(root)
  mod.apply(h.ctx, {})
  const call = body => h.routes[0].fetch({ json: async () => body }).then(r => r.json())
  return { mod, root, call, ...h }
}

test('browse：列出子目录并标出哪些是仓库，跳过 node_modules', async () => {
  const w = await mountWorkspace()
  const out = await w.call({ action: 'browse' })
  assert.equal(out.ok, true)
  assert.equal(path.resolve(out.dir), path.resolve(w.root))
  assert.equal(out.isRepo, false, '工作区根自己不是仓库')
  assert.equal(out.parent, null, '已经是根目录就没有上一级')
  const names = out.dirs.map(d => d.name)
  assert.ok(names.includes('projects'))
  assert.ok(!names.includes('node_modules'), 'node_modules 不该出现在候选里')
  const projects = out.dirs.find(d => d.name === 'projects')
  assert.equal(projects.isRepo, false)

  const inside = await w.call({ action: 'browse', dir: path.join(w.root, 'projects') })
  assert.equal(inside.ok, true)
  assert.deepEqual(inside.rel, ['projects'])
  const web = inside.dirs.find(d => d.name === 'web-app')
  assert.equal(web.isRepo, true, 'web-app 是仓库')
  assert.equal(inside.repos.length, 1)
  assert.equal(path.resolve(inside.parent), path.resolve(w.root))
  H.cleanup(w.root)
})

test('selectRepo：切到子目录仓库后，snapshot 跟着换根', async () => {
  const w = await mountWorkspace()
  const before = await w.call({ action: 'snapshot' })
  assert.equal(before.snapshot.repo, false, '默认根不是仓库')

  const target = path.join(w.root, 'projects', 'web-app')
  const picked = await w.call({ action: 'selectRepo', dir: target })
  assert.equal(picked.ok, true)
  assert.equal(path.resolve(picked.cwd), path.resolve(target))
  assert.equal(picked.snapshot.repo, true)
  assert.ok(picked.snapshot.entries.some(e => e.path === 'index.js'))

  const again = await w.call({ action: 'snapshot' })
  assert.equal(path.resolve(again.cwd), path.resolve(target), '选择会记住')
  assert.equal(again.snapshot.repo, true)

  const cleared = await w.call({ action: 'selectRepo', dir: w.root })
  assert.equal(cleared.ok, true)
  assert.equal(cleared.selected, null)
  const back = await w.call({ action: 'snapshot' })
  assert.equal(back.snapshot.repo, false, '选回工作区根即清除选择')
  H.cleanup(w.root)
})

test('browse / selectRepo 不能越出工作区根', async () => {
  const w = await mountWorkspace()
  const up = await w.call({ action: 'browse', dir: path.dirname(w.root) })
  assert.equal(up.ok, false)
  assert.equal(up.error, 'outside-root')
  const steal = await w.call({ action: 'selectRepo', dir: path.dirname(w.root) })
  assert.equal(steal.ok, false)
  assert.equal(steal.error, 'outside-root')
  H.cleanup(w.root)
})

test('browse：目录不存在时给结构化错误而不是抛异常', async () => {
  const w = await mountWorkspace()
  const out = await w.call({ action: 'browse', dir: path.join(w.root, 'nope', 'deeper') })
  assert.equal(out.ok, false)
  assert.equal(out.error, 'missing')
  H.cleanup(w.root)
})

test('initRepo 支持在子目录就地开启版本保护并切过去', async () => {
  const w = await mountWorkspace()
  const target = path.join(w.root, 'projects', 'docs')
  const out = await w.call({ action: 'initRepo', dir: target })
  assert.equal(out.ok, true)
  assert.equal(path.resolve(out.cwd), path.resolve(target))
  assert.equal(out.snapshot.repo, true)
  assert.ok(fs.existsSync(path.join(target, '.git')), '真的建了仓库')
  const after = await w.call({ action: 'snapshot' })
  assert.equal(after.snapshot.repo, true)
  assert.equal(path.resolve(after.cwd), path.resolve(target))
  H.cleanup(w.root)
})

test('父目录是仓库时：子目录 initRepo 真正创建独立仓库，绝不回落到上级目录', async () => {
  const mod = await loadMod()
  const outer = H.makeRepo()
  H.writeFile(outer, 'parent-only.txt', 'from parent\n')
  H.gitSync(outer, ['add', '-A'])
  H.gitSync(outer, ['commit', '-q', '-m', 'parent init'])
  H.writeFile(outer, 'parent-dirty.txt', 'dirty in parent\n')

  const child = path.join(outer, 'child-app')
  fs.mkdirSync(child, { recursive: true })
  H.writeFile(child, 'child.js', 'console.log(1)\n')

  const h = mount(outer)
  mod.apply(h.ctx, {})
  const call = body => h.routes[0].fetch({ json: async () => body }).then(r => r.json())

  // 未初始化的子目录不能被 selectRepo 当作仓库选中（否则会爬到上级 .git）
  const badPick = await call({ action: 'selectRepo', dir: child })
  assert.equal(badPick.ok, false)
  assert.equal(badPick.error, 'not-repo')

  // 在子目录开启版本保护：必须真正在 child/.git 初始化，而不是命中 outer/.git
  const inited = await call({ action: 'initRepo', dir: child })
  assert.equal(inited.ok, true, JSON.stringify(inited))
  assert.ok(fs.existsSync(path.join(child, '.git')), '子目录必须真正创建 .git')
  assert.equal(path.resolve(inited.snapshot.root), path.resolve(child), '快照根必须是子目录而非上级目录')
  assert.equal(typeof inited.version, 'number', '应返回新仓库版本号供前端对齐')
  const paths = (inited.snapshot.entries || []).map(e => e.path)
  assert.ok(paths.includes('child.js'), '应包含子目录自己的文件')
  assert.ok(!paths.some(p => p.includes('parent-dirty.txt') || p.includes('parent-only.txt')), '绝不能泄露上级目录的文件')

  // 临时子仓库有独立配置，测试不依赖用户的全局身份。
  H.gitSync(child, ['config', '--local', 'user.name', 'GSP Tester'])
  H.gitSync(child, ['config', '--local', 'user.email', 'test@example.invalid'])
  // 在子目录里存档应成功，不受上级目录影响
  const saved = await call({ action: 'execute', actionKey: 'save', input: { message: '子仓首次存档' }, confirmed: true })
  assert.equal(saved.ok, true, JSON.stringify(saved))
  assert.equal(saved.snapshot.summary.changed, 0)
  assert.equal(path.resolve(saved.snapshot.root), path.resolve(child))
  H.cleanup(outer)
})

test('工作区本身在某个上级仓库的子目录里时，不越界爬到上级目录显示文件', async () => {
  const mod = await loadMod()
  const outer = H.makeRepo()
  H.writeFile(outer, 'outer-secret.txt', 'outer\n')
  const sub = path.join(outer, 'workspace-sub')
  fs.mkdirSync(sub, { recursive: true })
  H.writeFile(sub, 'sub.txt', 'sub\n')

  const h = mount(sub)
  mod.apply(h.ctx, {})
  const call = body => h.routes[0].fetch({ json: async () => body }).then(r => r.json())

  const snap = await call({ action: 'snapshot' })
  assert.equal(snap.ok, true)
  assert.equal(snap.snapshot.repo, false, '子目录自己没有 .git 时不应爬到上级目录')
  H.cleanup(outer)
})

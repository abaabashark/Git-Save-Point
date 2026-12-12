// 宿主入口集成测试：把 index.js 当作 DSH 会加载的 ESM 模块导入，
// 用假 ctx 捕获注册结果，再直接调用注册出来的 HTTP 路由。
// 这样能在不启动宿主的情况下验证「插件真能装载并响应」。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const H = require('./helpers.cjs')

const ENTRY = path.join(__dirname, '..', 'index.js')
// index.js 是 ESM：CJS 测试里用动态 import() 延迟加载（首次调用时求值一次）。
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

test('host 入口：导出 name/inject/apply，且注册了 POST 路由', async () => {
  const mod = await loadMod()
  assert.equal(mod.name, 'git-save-point')
  assert.ok(Array.isArray(mod.inject) && mod.inject.includes('connection'))
  const { ctx, routes } = mount(process.cwd())
  mod.apply(ctx, {})
  assert.equal(routes.length, 1)
  assert.equal(routes[0].path, '/api/git-save-point')
  assert.deepEqual(routes[0].methods, ['POST'])
  assert.equal(routes[0].requestBody, 'buffered')
})

test('host 入口：snapshot 路由返回工作区状态', async () => {
  const root = H.makeRepo()
  H.writeFile(root, '中文 文件.txt', 'hello\n')
  const { call } = await mountRepo(root)
  const res = await call({ action: 'snapshot' })
  assert.equal(res.ok, true)
  assert.equal(res.cwd, root)
  assert.ok(res.snapshot && Array.isArray(res.snapshot.entries))
  assert.ok(res.snapshot.entries.some(e => e.path === '中文 文件.txt'))
  // 每个文件节点都挂上了增删行，树里才能显示 +N/-N
  assert.ok(res.snapshot.tree && Array.isArray(res.snapshot.tree.children))
  H.cleanup(root)
})

test('host 入口：suggestMessage 给中文说明，plan→execute 能存档', async () => {
  const root = H.makeRepo()
  H.writeFile(root, 'note.md', '# 文档\n')
  const { call } = await mountRepo(root)

  const sug = await call({ action: 'suggestMessage' })
  assert.equal(sug.ok, true)
  assert.match(sug.suggestion.zh, /文档|新增/)

  const planned = await call({ action: 'plan', actionKey: 'save', input: { message: '首次存档' } })
  assert.equal(planned.ok, true)
  assert.ok(planned.plan.scripts.some(s => s.includes('git commit')))

  const done = await call({ action: 'execute', actionKey: 'save', input: { message: '首次存档' }, confirmed: true })
  assert.equal(done.ok, true, JSON.stringify(done))
  assert.equal(done.snapshot.summary.changed, 0)
  assert.match(H.gitSync(root, ['log', '-1', '--format=%s']), /首次存档/)
  H.cleanup(root)
})

test('host 入口：未知 action 返回结构化错误而不是抛异常', async () => {
  const root = H.makeRepo()
  const { routes } = await mountRepo(root)
  const res = await routes[0].fetch({ json: async () => ({ action: 'nope' }) })
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.ok, false)
  assert.match(body.error.message, /未知操作/)
  H.cleanup(root)
})

// ── 阶段 1 新增：缺参数不再是错误，而是结构化可识别结果 ──────────────────────
test('host 入口：plan 缺参数返回 needInput 而不是 ok:false 报错', async () => {
  const root = H.makeRepo()
  const { call } = await mountRepo(root)

  const branch = await call({ action: 'plan', actionKey: 'branch', input: {} })
  assert.equal(branch.ok, true, JSON.stringify(branch))
  assert.equal(branch.needInput, true)
  assert.equal(branch.plan.ok, false)
  assert.equal(branch.plan.error, 'need-branch-name')
  assert.deepEqual(branch.missing, ['branchName'])

  // 补上参数后就能得到可执行的计划（前端 ActionCard 的"补参数"路径）
  const filled = await call({ action: 'plan', actionKey: 'branch', input: { branchName: 'experiment' } })
  assert.equal(filled.needInput, false)
  assert.ok(filled.plan.scripts.some(s => s.includes('checkout -b experiment')))

  // execute 缺参数时不抛异常，回给前端同样的结构化信息
  const exec = await call({ action: 'execute', actionKey: 'branch', input: {}, confirmed: true })
  assert.equal(exec.ok, false)
  assert.equal(exec.needInput, true)
  assert.deepEqual(exec.missing, ['branchName'])
  H.cleanup(root)
})

test('host 入口：分支切换 / 草稿箱 / 恢复点 路由可用', async () => {
  const root = H.makeRepo()
  H.writeFile(root, 'a.txt', 'one\n')
  const { call } = await mountRepo(root)
  await call({ action: 'execute', actionKey: 'save', input: { message: '初版' }, confirmed: true })
  H.gitSync(root, ['checkout', '-b', 'side'])

  // 分支切换提示：告诉前端工作区脏不脏、目标分支在不在
  const hint = await call({ action: 'branchSwitchHint', branchName: 'side' })
  assert.equal(hint.ok, true)
  assert.equal(hint.hint.dirty, false)
  assert.equal(hint.hint.exists, true)

  // 草稿箱：把改动收进 stash 后列得出来
  H.writeFile(root, 'a.txt', 'two\n')
  const st = await call({ action: 'execute', actionKey: 'stash', input: {}, confirmed: true })
  assert.equal(st.ok, true, JSON.stringify(st))
  const list = await call({ action: 'stashList' })
  assert.equal(list.ok, true)
  assert.equal(list.stashes.items.length, 1)
  assert.match(list.stashes.items[0].ref, /^stash@\{0\}$/)

  // 恢复点：破坏性操作前会自动留下一份快照，并且能查看它包含的文件
  H.writeFile(root, 'draft.txt', 'temp\n')
  const cl = await call({ action: 'execute', actionKey: 'clean', input: {}, confirmed: true })
  assert.equal(cl.ok, true, JSON.stringify(cl))
  const rec = await call({ action: 'recoveries' })
  assert.equal(rec.ok, true)
  assert.ok(rec.list.length >= 1, '破坏性操作前必须留下恢复点')
  const detail = await call({ action: 'recoveryDetail', id: rec.list[rec.list.length - 1].id })
  assert.equal(detail.ok, true, JSON.stringify(detail))
  assert.ok(Array.isArray(detail.detail.files))
  H.cleanup(root)
})

test('host 入口：草稿箱按 paths 只收起选中的文件', async () => {
  const root = H.makeRepo()
  H.writeFile(root, 'a.txt', 'one\n')
  H.writeFile(root, 'b.txt', 'one\n')
  const { call } = await mountRepo(root)
  await call({ action: 'execute', actionKey: 'save', input: { message: '初版' }, confirmed: true })

  H.writeFile(root, 'a.txt', 'two\n')
  H.writeFile(root, 'b.txt', 'two\n')
  H.writeFile(root, 'notes/one.md', 'idea\n')
  const st = await call({ action: 'execute', actionKey: 'stash', input: { paths: ['a.txt', 'notes'] }, confirmed: true })
  assert.equal(st.ok, true, JSON.stringify(st))

  const status = H.gitSync(root, ['status', '--porcelain'])
  assert.match(status, /b\.txt/)
  assert.doesNotMatch(status, /a\.txt/)
  assert.doesNotMatch(status, /notes/)
  const list = await call({ action: 'stashList' })
  assert.equal(list.stashes.items.length, 1)
  // -u 让未跟踪文件也进入统计和预览，避免「明明收了 2 个却显示 1 个」。
  assert.equal(list.stashes.items[0].files, 2)
  const detail = await call({ action: 'stashDetail', ref: 'stash@{0}' })
  assert.equal(detail.ok, true, JSON.stringify(detail))
  assert.equal(detail.detail.files.length, 2)
  assert.ok(detail.detail.files.some(f => f.path === 'notes/one.md'))
  assert.match(detail.detail.text, /notes\/one\.md/)

  const pop = await call({ action: 'execute', actionKey: 'stashPop', input: list.stashes.items[0], confirmed: true })
  assert.equal(pop.ok, true, JSON.stringify(pop))
  assert.equal(fs.readFileSync(path.join(root, 'notes', 'one.md'), 'utf8'), 'idea\n')
  H.cleanup(root)
})

test('host 入口：repoConfig 暴露身份与远程绑定状态（供内嵌配置表单）', async () => {
  const root = H.makeRepo()
  const { call } = await mountRepo(root)
  const out = await call({ action: 'repoConfig' })
  assert.equal(out.ok, true)
  assert.equal(typeof out.config.name, 'string')
  assert.equal(typeof out.config.email, 'string')
  assert.equal(Array.isArray(out.config.remotes), true)
  assert.equal(typeof out.config.needsIdentity, 'boolean')
  H.cleanup(root)
})

test('host 入口：干净工作区执行 save 时返回白话 nothing-to-commit，而不是未识别错误', async () => {
  const root = H.makeRepo()
  H.writeFile(root, 'a.txt', 'hello\n')
  const { call } = await mountRepo(root)
  const first = await call({ action: 'execute', actionKey: 'save', input: { message: 'init' }, confirmed: true })
  assert.equal(first.ok, true)

  const second = await call({ action: 'execute', actionKey: 'save', input: {}, confirmed: true })
  assert.equal(second.ok, false)
  assert.doesNotMatch(second.result.error, /未识别/)
  assert.match(second.result.error, /没有.*存档|没有.*改动/)
  assert.match(second.result.raw, /nothing to commit/i)
  H.cleanup(root)
})

test('host 入口：nlIntent 支持「存个档」，复合需求返回 needsAI 并可通过 diagnose(nl) 转交 AI', async () => {
  const root = H.makeRepo()
  H.writeFile(root, 'app.js', 'console.log(1)\n')
  const { call } = await mountRepo(root)

  const simple = await call({ action: 'nlIntent', text: '存个档叫完成初版' })
  assert.equal(simple.ok, true)
  assert.equal(simple.classified.action, 'save')
  assert.equal(simple.plan.ok, true)
  assert.match(simple.plan.scripts.join('\n'), /完成初版/)

  const complex = await call({ action: 'nlIntent', text: '存个档，并排除一些不需要的内容' })
  assert.equal(complex.ok, true)
  assert.equal(complex.classified, null)
  assert.equal(complex.needsAI, true)
  assert.equal(complex.complex, true)

  const handoff = await call({ action: 'diagnose', kind: 'nl', text: '存个档，并排除一些不需要的内容' })
  assert.equal(handoff.ok, true)
  assert.match(handoff.prompt, /存个档，并排除一些不需要的内容/)
  assert.match(handoff.prompt, /app\.js/)
  H.cleanup(root)
})

test('host 入口：graph 路由返回完整提交图（含正确 headHash、对象数组 refs、根提交单文件对比）', async () => {
  const root = H.makeRepo()
  H.writeFile(root, 'a.txt', 'hello\n')
  const { call } = await mountRepo(root)
  const s1 = await call({ action: 'execute', actionKey: 'save', input: { message: '第一档' }, confirmed: true })
  assert.equal(s1.ok, true)

  const out = await call({ action: 'graph', limit: 30, scope: 'all' })
  assert.equal(out.ok, true)
  const payload = out.graph
  assert.ok(payload && Array.isArray(payload.commits) && payload.commits.length === 1)
  assert.ok(Array.isArray(payload.commits[0].refs), 'refs 必须是解析后的对象数组，不能是原始字符串')
  assert.ok(payload.graph && Array.isArray(payload.graph.rows) && payload.graph.rows.length === 1)
  assert.equal(payload.graph.headHash, payload.commits[0].hash, 'headHash 必须匹配 HEAD 提交（不能传对象导致 null）')
  assert.equal(payload.graph.rows[0].isHead, true)

  // 根提交没有父提交时，compareFile(hash, hash, path) 也要能看到新增内容
  const rootHash = payload.commits[0].hash
  const fdiff = await call({ action: 'compareFile', from: rootHash, to: rootHash, path: 'a.txt' })
  assert.equal(fdiff.ok, true)
  assert.ok(fdiff.file && fdiff.file.hunks && fdiff.file.hunks.length > 0, '根提交单文件 diff 不应为空')
  H.cleanup(root)
})

test('host 入口：commitStyle 与 commitStyleCustom 可配置持久化并联动 suggestMessage / agentTask', async () => {
  const root = H.makeRepo()
  H.writeFile(root, 'docs/guide.md', '# hello\n')
  const { call, mod } = await mountRepo(root)

  const initSnap = await call({ action: 'snapshot' })
  assert.equal(initSnap.config.commitStyle, 'zh-summary')
  assert.equal(initSnap.config.commitStyleCustom, '')

  const bad = await call({ action: 'config', commitStyle: 'not-a-style' })
  assert.equal(bad.ok, false)
  assert.equal(bad.error, 'bad-style')

  const saved = await call({ action: 'config', commitStyle: 'conventional-en' })
  assert.equal(saved.ok, true)
  assert.equal(saved.config.commitStyle, 'conventional-en')

  const sugEn = await call({ action: 'suggestMessage' })
  assert.equal(sugEn.ok, true)
  assert.equal(sugEn.suggestion.style, 'conventional-en')
  assert.match(sugEn.suggestion.text, /^docs: add documentation/)

  const customSaved = await call({
    action: 'config',
    commitStyle: 'custom',
    commitStyleCustom: '【文档】',
  })
  assert.equal(customSaved.ok, true)
  assert.equal(customSaved.config.commitStyle, 'custom')
  assert.equal(customSaved.config.commitStyleCustom, '【文档】')

  const sugCustom = await call({ action: 'suggestMessage' })
  assert.equal(sugCustom.ok, true)
  assert.ok(sugCustom.suggestion.text.startsWith('【文档】'), sugCustom.suggestion.text)

  const preview = await call({ action: 'agentTask', kind: 'nlOrchestrate', query: '整理存档', preview: true })
  assert.equal(preview.ok, true)

  // 重新挂载插件实例后仍能从 .git/git-save-point-config.json 读到持久化的规范配置
  const { ctx: ctx2, routes: routes2 } = mount(root)
  mod.apply(ctx2, {})
  const snap2 = await routes2[0].fetch({ json: async () => ({ action: 'snapshot' }) }).then(r => r.json())
  assert.equal(snap2.config.commitStyle, 'custom')
  assert.equal(snap2.config.commitStyleCustom, '【文档】')
  H.cleanup(root)
})

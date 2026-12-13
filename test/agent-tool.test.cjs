// 阶段 3 宿主融合测试：Agent 工具权限边界、自动检查点、事件驱动刷新、
// 冲突路由与配置开关。用假 ctx 模拟 DSH：tools.register / on / agents / effect。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const H = require('./helpers.cjs')

const ENTRY = path.join(__dirname, '..', 'index.js')
const loadMod = () => import(pathToFileURL(ENTRY).href)

// 这些用例只验证事件/工具接线，不开真实 fs 监听（否则测试进程会被 watcher 挂住）。
// 真实文件监听的联调在 test/watcher-integration.test.cjs 里单独验证。
process.env.GIT_SAVE_POINT_NO_WATCH = '1'

function mount(root, extra = {}) {
  const routes = []
  const tools = []
  const events = new Map()
  const injected = []
  const ctx = {
    sessions: { get: () => undefined },
    workingDirectory: { defaultDirectory: root },
    connection: { fetch: { register(spec) { routes.push(spec); return () => {} } } },
    tools: {
      register(definition, options) {
        tools.push({ definition, options })
        return () => {}
      },
    },
    on(event, handler) {
      if (!events.has(event)) events.set(event, [])
      events.get(event).push(handler)
      return () => {}
    },
    agents: {
      currentInitiator() {
        return {
          followup(message) { injected.push(message) },
        }
      },
    },
    effect(fn) { return fn() },
    ...extra,
  }
  return { ctx, routes, tools, events, injected }
}

async function mountRepo(root, config = {}) {
  const mod = await loadMod()
  const h = mount(root)
  mod.apply(h.ctx, config)
  const call = body => h.routes[0].fetch({ json: async () => body }).then(r => r.json())
  return { mod, call, ...h }
}

test('注册了 git_save_point Agent 工具，且描述里写明破坏性操作 user-only', async () => {
  const root = H.makeRepo()
  const { tools } = await mountRepo(root)
  assert.equal(tools.length, 1)
  const def = tools[0].definition
  assert.equal(def.name, 'git_save_point')
  assert.equal(typeof def.execute, 'function')
  assert.equal(def.parameters.type, 'object')
  assert.ok(def.parameters.properties.action.enum.includes('snapshot'))
  assert.ok(def.parameters.properties.action.enum.includes('discard'))
  assert.match(def.description, /user-only/)
  // output.render 给模型一个文本块，避免宿主拿到 undefined
  assert.deepEqual(def.output.render({}, { ok: true }), [{ type: 'text', text: '{"ok":true}' }])
  H.cleanup(root)
})

test('Agent 不能执行破坏性操作：只返回 plan 与 requiresUserConfirmation', async () => {
  const root = H.makeRepo()
  H.writeFile(root, 'keep.txt', 'v1\n')
  H.gitSync(root, ['add', '-A'])
  H.gitSync(root, ['commit', '-q', '-m', 'v1'])
  H.writeFile(root, 'keep.txt', 'v2\n')
  const { tools, call } = await mountRepo(root)
  const def = tools[0].definition

  const res = await def.execute({ action: 'discard', paths: ['keep.txt'] }, {})
  assert.equal(res.ok, false)
  assert.equal(res.requiresUserConfirmation, true)
  assert.equal(res.reason, 'user-only')
  assert.equal(res.plan.action, 'discard')
  // 工作区内容完全没动
  assert.equal(fs.readFileSync(path.join(root, 'keep.txt'), 'utf8'), 'v2\n')
  // 也没有偷偷留下恢复点
  const rec = await call({ action: 'recoveries' })
  assert.equal(rec.list.length, 0)

  for (const action of ['revert', 'rollback', 'resetHard', 'clean', 'delete_branch', 'force_push', 'stashDrop']) {
    const r = await def.execute({ action, branch: 'x' }, {})
    assert.equal(r.ok, false, action)
    assert.equal(r.requiresUserConfirmation, true, action)
  }
  assert.equal(fs.readFileSync(path.join(root, 'keep.txt'), 'utf8'), 'v2\n')
  H.cleanup(root)
})

test('Agent 可以只读查询与安全动作：snapshot / branches / suggest_message / create_branch', async () => {
  const root = H.makeRepo()
  H.writeFile(root, 'a.md', '# hi\n')
  const { tools } = await mountRepo(root)
  const def = tools[0].definition

  const snap = await def.execute({ action: 'snapshot' }, {})
  assert.equal(snap.ok, true)
  assert.ok(snap.snapshot.entries.some(e => e.path === 'a.md'))

  const branches = await def.execute({ action: 'branches' }, {})
  assert.equal(branches.ok, true)
  assert.ok(branches.branches.some(b => b.name === branches.current))

  const sug = await def.execute({ action: 'suggest_message' }, {})
  assert.equal(sug.ok, true)
  assert.ok(sug.suggestion.zh.length > 0)

  const created = await def.execute({ action: 'create_branch', branch: 'ai/lab' }, {})
  assert.equal(created.ok, true, JSON.stringify(created))
  // 空仓库里 checkout -b 得到的是"未出生"分支，git branch 不列出它；
  // 用 HEAD 指向判断更稳。
  assert.equal(H.gitSync(root, ['symbolic-ref', '--short', 'HEAD']).trim(), 'ai/lab')

  const unknown = await def.execute({ action: 'nonsense' }, {})
  assert.equal(unknown.ok, false)
  assert.equal(unknown.error, 'unknown-action')
  H.cleanup(root)
})

test('checkpoint 工具产出 source=agent 的恢复点，面板能区分 AI 与手动', async () => {
  const root = H.makeRepo()
  H.writeFile(root, 'dirty.txt', 'x\n')
  const { tools, call } = await mountRepo(root)
  const def = tools[0].definition

  const cp = await def.execute({ action: 'checkpoint', label: 'AI 改码前' }, {})
  assert.equal(cp.ok, true)
  assert.equal(cp.checkpoint.source, 'agent')

  const manual = await call({ action: 'checkpoint', label: '我自己存的' })
  assert.equal(manual.ok, true)
  assert.equal(manual.recovery.source, 'manual')

  const list = await call({ action: 'recoveries' })
  const sources = list.list.map(r => r.source).sort()
  assert.deepEqual(sources, ['agent', 'manual'])
  H.cleanup(root)
})

test('tools/pre-execute 钩子：写文件类工具前自动拍保护点，且受开关与冷却约束', async () => {
  const root = H.makeRepo()
  H.writeFile(root, 'a.txt', 'dirty\n')
  const { events, call } = await mountRepo(root)
  const pre = events.get('tools/pre-execute') || []
  assert.equal(pre.length, 1)
  let nextCalled = false
  const next = () => { nextCalled = true; return undefined }

  await pre[0]({ toolName: 'write_file' }, next)
  assert.equal(nextCalled, true, '必须放行写入，不能阻断 Agent')
  let list = await call({ action: 'recoveries' })
  assert.equal(list.list.length, 1)
  assert.equal(list.list[0].source, 'agent')

  // 冷却窗口内不重复拍
  await pre[0]({ toolName: 'edit_file' }, next)
  list = await call({ action: 'recoveries' })
  assert.equal(list.list.length, 1)

  // 只读工具不拍
  await pre[0]({ toolName: 'read_file' }, next)
  list = await call({ action: 'recoveries' })
  assert.equal(list.list.length, 1)

  // 关掉开关后不再拍（换一个工作区，避免冷却影响）
  const root2 = H.makeRepo()
  H.writeFile(root2, 'b.txt', 'dirty\n')
  const second = await mountRepo(root2)
  await second.call({ action: 'config', autoCheckpointBeforeAgent: false })
  const pre2 = (second.events.get('tools/pre-execute') || [])[0]
  await pre2({ toolName: 'write_file' }, next)
  const list2 = await second.call({ action: 'recoveries' })
  assert.equal(list2.list.length, 0)
  assert.equal(list2.config.autoCheckpointBeforeAgent, false)
  assert.ok(fs.existsSync(path.join(root2, '.git', 'git-save-point-config.json')))

  H.cleanup(root)
  H.cleanup(root2)
})

function turnRepo(t) {
  const root = H.makeRepo()
  t.after(() => H.cleanup(root))
  const write = text => H.writeFile(root, 'file.txt', text)
  const read = () => fs.readFileSync(path.join(root, 'file.txt'), 'utf8')
  const git = (...args) => H.gitSync(root, args)
  write('base')
  git('add', '-A')
  git('commit', '-qm', 'base')
  return { root, write, read, git }
}

test('18 同 HEAD 两轮写入以各自第一次写入为准，旧确认不得还原，干净起点还原到 HEAD', async t => {
  const { root, write, read, git } = turnRepo(t)
  const { call, events } = await mountRepo(root)
  const pre = events.get('tools/pre-execute')[0]
  const stop = events.get('agent/turn-stopping')[0]
  const agent = { id: 'A', session: { id: 'A' } }
  const snapshot = () => call({ action: 'snapshot', sessionId: 'A' })
  const undo = id => call({ action: 'restoreRecovery', sessionId: 'A', id, agentTurn: true })
  write('abandoned')
  await pre({ agent, name: 'edit' }, () => write('first'))
  stop({ agent, turn: 1 })
  const first = (await snapshot()).latestAgentRecovery
  assert.equal(git('show', first.ref + ':file.txt'), 'abandoned')
  git('restore', '--', 'file.txt')
  await pre({ agent, name: 'edit' }, () => write('second'))
  stop({ agent, turn: 2 })
  const second = (await snapshot()).latestAgentRecovery
  assert.ok(second)
  assert.notEqual(second.id, first.id)
  assert.equal(git('show', second.ref + ':file.txt'), 'base')
  assert.equal((await undo(first.id)).ok, false)
  assert.equal(read(), 'second')
  assert.equal((await undo(second.id)).ok, true)
  assert.equal(read(), 'base')
  assert.equal(git('status', '--porcelain'), '')
  const restored = await snapshot()
  assert.equal(restored.latestAgentRecovery, null)
  assert.equal(restored.agentProtection, undefined)
})

test('18 真实 pre-step 轮次跨多步和并行工具共用起点，下一轮不受冷却影响', async t => {
  const { root, write, git } = turnRepo(t)
  const { call, events } = await mountRepo(root)
  const agent = { id: 'A' }
  const step = async (turn, step) => {
    const pass = { kind: 'enter' }
    assert.equal(await events.get('agent/pre-step')[0]({ agent, turn, step }, () => pass), pass)
  }
  const edit = value => events.get('tools/pre-execute')[0]({ agent, name: 'write' }, () => write(value))
  const snapshot = () => call({ action: 'snapshot', sessionId: 'A' })
  write('draft')
  await step(1, 1)
  await Promise.all([edit('a'), edit('b')])
  await step(1, 2)
  await edit('last')
  const one = (await snapshot()).latestAgentRecovery
  assert.equal(git('show', one.ref + ':file.txt'), 'draft')
  assert.equal((await call({ action: 'recoveries' })).list.length, 1)
  await step(2, 1)
  await edit('new turn')
  const two = (await snapshot()).latestAgentRecovery
  assert.notEqual(two.id, one.id)
  assert.equal(git('show', two.ref + ':file.txt'), 'last')
})

test('18 同仓库不同会话和宿主重载不猜测旧起点，旧点仍可从保险箱读取', async t => {
  const { root, write, git } = turnRepo(t)
  const host = await mountRepo(root)
  const edit = host.events.get('tools/pre-execute')[0]
  const latest = async sessionId => (await host.call({ action: 'snapshot', sessionId })).latestAgentRecovery
  write('before A')
  await edit({ sessionId: 'A', name: 'edit', turn: 1 }, () => write('after A'))
  const a = await latest('A')
  assert.ok(a)
  assert.equal(await latest('B'), null)
  const reboot = await mountRepo(root)
  assert.equal((await reboot.call({ action: 'snapshot', sessionId: 'A' })).latestAgentRecovery, null)
  assert.equal((await reboot.call({ action: 'recoveries' })).list[0].id, a.id)
  await edit({ sessionId: 'B', name: 'edit', turn: 1 }, () => write('after B'))
  const b = await latest('B')
  assert.notEqual(b.id, a.id)
  assert.equal(git('show', b.ref + ':file.txt'), 'after A')
  assert.equal(await latest('A'), null)
  git('update-ref', '-d', b.ref)
  assert.equal(await latest('B'), null)
})

test('18 自动保护失败或关闭均放行 AI，明确报告状态，本轮不再用中途版本冒充起点', async t => {
  const { root, write, read } = turnRepo(t)
  const { call, events } = await mountRepo(root)
  const edit = (turn, text) => events.get('tools/pre-execute')[0]({ name: 'edit', turnId: turn }, () => write(text))
  write('before')
  await edit('one', 'after')
  const lock = '.git/git-save-point-recoveries.json.lock'
  H.writeFile(root, lock, 'locked')
  await edit('two', 'still works')
  assert.equal(read(), 'still works')
  let out = await call({ action: 'snapshot' })
  assert.equal(out.latestAgentRecovery, null)
  assert.equal(out.agentProtection.status, 'failed')
  assert.match(out.agentProtection.reason, /EEXIST|锁/)
  H.rmFile(root, lock)
  await edit('two', 'middle')
  assert.equal((await call({ action: 'snapshot' })).latestAgentRecovery, null)
  await call({ action: 'config', autoCheckpointBeforeAgent: false })
  await edit('three', 'disabled')
  out = await call({ action: 'snapshot' })
  assert.equal(read(), 'disabled')
  assert.equal(out.agentProtection.status, 'disabled')
  assert.equal(out.latestAgentRecovery, null)
  assert.equal((await call({ action: 'recoveries' })).list.length, 1)
})

test('18 同一 HEAD 切换分支后不能用原分支的确认撤回', async t => {
  const { root, git, write, read } = turnRepo(t)
  const { call, events } = await mountRepo(root)
  await events.get('tools/pre-execute')[0]({ name: 'edit' }, () => write('changed'))
  const { latestAgentRecovery } = await call({ action: 'snapshot' })
  assert.ok(latestAgentRecovery)
  git('switch', '-qc', 'other')
  assert.equal((await call({ action: 'snapshot' })).latestAgentRecovery, null)
  assert.equal((await call({ action: 'restoreRecovery', id: latestAgentRecovery.id, agentTurn: true })).ok, false)
  assert.equal(read(), 'changed')
})

test('18 放弃本轮改动后再手工编辑，同 HEAD 不再显示旧起点', async t => {
  const { root, git, write } = turnRepo(t)
  const { call, events } = await mountRepo(root)
  write('draft')
  await events.get('tools/pre-execute')[0]({ name: 'edit', turn: 1 }, () => write('ai'))
  events.get('agent/turn-stopping')[0]({ turn: 1 })
  assert.ok((await call({ action: 'snapshot' })).latestAgentRecovery)
  git('restore', '--', 'file.txt')
  assert.equal((await call({ action: 'snapshot' })).snapshot.summary.changed, 0)
  write('manual')
  assert.equal((await call({ action: 'snapshot' })).latestAgentRecovery, null)
})

test('18 缺少轮次边界时不猜测第二次写入的起点，不接纳冲突的会话标识', async t => {
  const { root, write, read } = turnRepo(t)
  const { call, events } = await mountRepo(root)
  const edit = events.get('tools/pre-execute')[0]
  write('before')
  await edit({ name: 'edit' }, () => write('one'))
  await edit({ name: 'edit' }, () => write('two'))
  const out = await call({ action: 'snapshot' })
  assert.equal(out.latestAgentRecovery, null)
  assert.equal(out.agentProtection.status, 'uncertain')
  await edit({ name: 'edit', sessionId: 'A', agent: { id: 'B' } }, () => write('three'))
  assert.equal(read(), 'three')
  assert.equal((await call({ action: 'snapshot', sessionId: 'A' })).latestAgentRecovery, null)
  assert.equal((await call({ action: 'snapshot', sessionId: 'B' })).latestAgentRecovery, null)
})

test('config 路由：读写 autoCheckpointBeforeAgent 并持久化', async () => {
  const root = H.makeRepo()
  const { call } = await mountRepo(root, { autoCheckpointBeforeAgent: false })
  const initial = await call({ action: 'snapshot' })
  assert.equal(initial.config.autoCheckpointBeforeAgent, false)
  const on = await call({ action: 'config', autoCheckpointBeforeAgent: true })
  assert.equal(on.config.autoCheckpointBeforeAgent, true)
  const saved = JSON.parse(fs.readFileSync(path.join(root, '.git', 'git-save-point-config.json'), 'utf8'))
  assert.equal(saved.autoCheckpointBeforeAgent, true)
  H.cleanup(root)
})

test('conflicts / resolveConflict / resolveAllConflicts 路由真正改文件', async () => {
  const root = H.makeRepo()
  const body = ['top', '<<<<<<< HEAD', 'mine', '=======', 'theirs', '>>>>>>> other', 'bottom'].join('\n')
  H.writeFile(root, 'merge 冲突.txt', `${body}\n`)
  const { call } = await mountRepo(root)

  const info = await call({ action: 'conflicts', path: 'merge 冲突.txt' })
  assert.equal(info.ok, true)
  assert.equal(info.count, 1)
  assert.equal(info.blocks[0].oursPreview, 'mine')

  const resolved = await call({ action: 'resolveConflict', path: 'merge 冲突.txt', blockId: 0, choice: 'both' })
  assert.equal(resolved.ok, true)
  assert.equal(resolved.remaining, 0)
  assert.equal(fs.readFileSync(path.join(root, 'merge 冲突.txt'), 'utf8'), 'top\nmine\ntheirs\nbottom\n')

  // 越界路径被拒绝
  const bad = await call({ action: 'conflicts', path: '../../etc/passwd' })
  assert.equal(bad.ok, false)
  assert.equal(bad.error, 'bad-path')

  // 一次性全解决
  H.writeFile(root, 'merge 冲突.txt', `${body}\n${body}\n`)
  const all = await call({ action: 'resolveAllConflicts', path: 'merge 冲突.txt', choice: 'theirs' })
  assert.equal(all.ok, true)
  assert.equal(all.remaining, 0)
  assert.equal(fs.readFileSync(path.join(root, 'merge 冲突.txt'), 'utf8').includes('theirs'), true)
  H.cleanup(root)
})

for (const slow of [false, true]) {
  test('waitChange 长轮询：' + (slow ? '拍点跨过超时后唤醒续询' : '保护点登记后唤醒等待者'), async t => {
    const root = H.makeRepo()
    t.after(() => H.cleanup(root))
    H.writeFile(root, 'x.txt', 'hello\n')
    const { call } = await mountRepo(root)
    const { version } = await call({ action: 'snapshot' })
    assert.ok(version >= 0)

    // 5000 ms 限制的是单次轮询。先让真实 Git 完成对象回读，在登记清单前挂起轮询。
    // 慢拍点还要等第一轮实际超时，确认登记前没有通知，续询能收到同一次拍点的变化。
    const poll = () => call({ action: 'waitChange', version, timeoutMs: 5000 })
    const bytes = require('../lib/recovery-bytes.cjs')
    const readBlobs = bytes.readBlobs
    const start = performance.now()
    const first = slow ? poll() : null
    let pending, pollingAt
    t.mock.method(bytes, 'readBlobs', async (...args) => {
      await readBlobs(...args)
      if (first) await first
      pollingAt = performance.now()
      pending = poll()
      await new Promise(setImmediate) // 让路由在清单写入前处理轮询请求
    }, { times: 1 })

    const write = await call({ action: 'checkpoint', label: '变化' })
    const savedAt = performance.now()
    assert.equal(write.ok, true, write.reason)
    assert.ok(write.recovery?.id)
    assert.ok(pending, '未命中保护点登记前的对象回读')
    if (first) {
      const expired = await first
      assert.equal(expired.ok, true)
      assert.equal(expired.changed, false)
      assert.equal(expired.reason, 'timeout')
      assert.equal(expired.version, version)
    }
    const changed = await pending
    assert.equal(changed.ok, true)
    assert.equal(changed.changed, true)
    assert.equal(changed.reason, 'checkpoint')
    assert.equal(changed.version, version + 1)
    assert.ok(changed.waited < 5000)
    const next = await poll()
    assert.equal(next.ok, true)
    assert.equal(next.changed, true)
    assert.equal(next.version, changed.version)
    assert.equal(next.waited, 0)
    assert.deepEqual((await call({ action: 'recoveries' })).list, [write.recovery])
    assert.equal(H.gitSync(root, ['show', write.recovery.ref + ':x.txt']), 'hello\n')
    t.diagnostic(JSON.stringify({ id: write.recovery.id, version, slow, pollingMs: pollingAt - start,
      checkpointMs: savedAt - start, waited: changed.waited, notified: changed.version, next: next.version }))
  })
}

test('diagnose：把上下文塞进当前会话；没有 Agent 时降级返回 prompt', async () => {
  const root = H.makeRepo()
  const { call, injected } = await mountRepo(root)
  const res = await call({ action: 'diagnose', kind: 'error', raw: 'fatal: 认证失败', plain: '登录信息过期' })
  assert.equal(res.ok, true)
  assert.equal(res.injected, true)
  assert.equal(injected.length, 1)
  assert.equal(injected[0].role, 'user')
  assert.match(injected[0].content[0].text, /认证失败/)
  assert.match(injected[0].content[0].text, /为什么失败/)

  // 没有 agents 服务时优雅降级
  const mod = await loadMod()
  const h = mount(root, { agents: undefined })
  mod.apply(h.ctx, {})
  const plainCall = b => h.routes[0].fetch({ json: async () => b }).then(r => r.json())
  const res2 = await plainCall({ action: 'diagnose', kind: 'conflict', path: 'a.js', count: 1, text: '<<<<<<< HEAD\nx\n' })
  assert.equal(res2.ok, true)
  assert.equal(res2.injected, false)
  assert.match(res2.prompt, /<<<<<<< HEAD/)
  H.cleanup(root)
})

test('tools/result 与 agent/turn-stopping 会触发版本推进（事件驱动刷新）', async () => {
  const root = H.makeRepo()
  const { events, call } = await mountRepo(root)
  const base = (await call({ action: 'snapshot' })).version

  const toolHandlers = events.get('tools/result') || []
  assert.equal(toolHandlers.length, 1)
  toolHandlers[0]({ toolName: 'write_file' }, { ok: true })

  const after = await call({ action: 'waitChange', version: base, timeoutMs: 3000 })
  assert.equal(after.changed, true, 'tools/result 应该推动版本号')

  const turn = (events.get('agent/turn-stopping') || [])[0]
  assert.equal(typeof turn, 'function')
  turn({ agent: { id: 'a' }, turn: 1 })
  const after2 = await call({ action: 'waitChange', version: after.version, timeoutMs: 3000 })
  assert.equal(after2.changed, true, 'turn-stopping 也应该推动版本号')
  H.cleanup(root)
})

test('没有 tools / agents 服务的老宿主仍能装载并服务 HTTP', async () => {
  const root = H.makeRepo()
  H.writeFile(root, 'a.txt', 'x\n')
  const mod = await loadMod()
  const routes = []
  const ctx = {
    sessions: { get: () => undefined },
    workingDirectory: { defaultDirectory: root },
    connection: { fetch: { register(spec) { routes.push(spec); return () => {} } } },
    effect(fn) { return fn() },
  }
  mod.apply(ctx, {})
  const call = b => routes[0].fetch({ json: async () => b }).then(r => r.json())
  const snap = await call({ action: 'snapshot' })
  assert.equal(snap.ok, true)
  assert.ok(Array.isArray(snap.snapshot.entries))
  H.cleanup(root)
})

// 真实宿主里 ctx.<service> 是注入守卫：没写进 inject 就读会抛
// cannot get property "tools" without inject，整个插件装不起来。
// 这里用一个"访问就抛"的 ctx 复现该行为，确保插件仍能装载（优雅降级）。
test('宿主注入守卫拒绝直接访问 tools/agents 时，插件仍能装载并服务 HTTP', async () => {
  const root = H.makeRepo()
  H.writeFile(root, 'guard.txt', 'x\n')
  const mod = await loadMod()
  const routes = []
  const guard = name => {
    throw new Error(`cannot get property "${name}" without inject`)
  }
  const ctx = {
    sessions: { get: () => undefined },
    workingDirectory: { defaultDirectory: root },
    connection: { fetch: { register(spec) { routes.push(spec); return () => {} } } },
    effect(fn) { return fn() },
    on() { return () => {} },
    get(name) {
      if (name === 'tools' || name === 'agents') return undefined
      return undefined
    },
    get tools() { return guard('tools') },
    get agents() { return guard('agents') },
  }
  assert.doesNotThrow(() => mod.apply(ctx, {}))
  const call = b => routes[0].fetch({ json: async () => b }).then(r => r.json())
  const snap = await call({ action: 'snapshot' })
  assert.equal(snap.ok, true)
  assert.ok(snap.snapshot.entries.some(e => e.path === 'guard.txt'))
  const diag = await call({ action: 'diagnose', raw: 'boom', plain: '炸了' })
  assert.equal(diag.ok, true)
  assert.equal(diag.injected, false)
  assert.ok(diag.prompt.length > 0)
  H.cleanup(root)
})


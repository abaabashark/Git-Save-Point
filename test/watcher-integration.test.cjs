// 变更监听联调：真实 fs.watch + 版本号长轮询。
// 这是「Agent 改完代码后毫秒级刷新」的核心链路，必须真跑一次。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const H = require('./helpers.cjs')

const ENTRY = path.join(__dirname, '..', 'index.js')

// 必须在这个文件里开着监听（全局默认是开的，agent-tool 测试自己关掉了）。
delete process.env.GIT_SAVE_POINT_NO_WATCH

const wait = ms => new Promise(r => setTimeout(r, ms))

async function mountWithWatch(root) {
  const mod = await import(`${pathToFileURL(ENTRY).href}?watch=${Date.now()}`)
  const routes = []
  const disposers = []
  const events = new Map()
  const ctx = {
    sessions: { get: () => undefined },
    workingDirectory: { defaultDirectory: root },
    connection: { fetch: { register(spec) { routes.push(spec); return () => {} } } },
    on(event, handler) {
      if (!events.has(event)) events.set(event, [])
      events.get(event).push(handler)
      return () => {}
    },
    effect(fn) {
      const off = fn()
      if (typeof off === 'function') disposers.push(off)
      return () => { try { off?.() } catch { /* best effort */ } }
    },
  }
  mod.apply(ctx, {})
  const call = body => routes[0].fetch({ json: async () => body }).then(r => r.json())
  return {
    call,
    events,
    dispose() {
      for (const off of disposers) {
        try { off() } catch { /* best effort */ }
      }
    },
  }
}

test('真实写文件会推动版本号，长轮询毫秒级返回（不再等 8 秒）', async t => {
  const root = H.makeRepo()
  const h = await mountWithWatch(root)
  t.after(() => { h.dispose(); H.cleanup(root) })

  const first = await h.call({ action: 'snapshot' })
  assert.equal(first.ok, true)
  const base = first.version

  // 挂一个长轮询，然后从"外面"改文件（模拟 Agent 的写入）。
  const pending = h.call({ action: 'waitChange', version: base, timeoutMs: 15000 })
  await wait(120)
  H.writeFile(root, 'agent-改的.txt', 'hello\n')
  const started = Date.now()
  const res = await pending
  const elapsed = Date.now() - started

  assert.equal(res.ok, true)
  assert.equal(res.changed, true, '写文件必须推动版本号')
  assert.ok(res.version > base)
  assert.ok(elapsed < 5000, `应该在防抖窗口后马上返回，实际 ${elapsed}ms`)
})

test('连续的多次写入被防抖合并，只推进一次版本', async t => {
  const root = H.makeRepo()
  const h = await mountWithWatch(root)
  t.after(() => { h.dispose(); H.cleanup(root) })

  const base = (await h.call({ action: 'snapshot' })).version
  H.writeFile(root, 'a.txt', '1\n')
  H.writeFile(root, 'b.txt', '2\n')
  H.writeFile(root, 'c.txt', '3\n')
  const res = await h.call({ action: 'waitChange', version: base, timeoutMs: 15000 })
  assert.equal(res.changed, true)
  const bumped = res.version - base
  assert.ok(bumped >= 1)
  // 防抖窗口 250ms：三次写入落在一个窗口里，通常只 +1；
  // 即便机器慢被拆成两批，也不该是一文件一版本。
  assert.ok(bumped <= 2, `防抖后版本只应推进 1~2 次，实际 ${bumped}`)
})

test('只动 .git/objects 之类的内部文件不会触发刷新（避免自激）', async t => {
  const root = H.makeRepo()
  const h = await mountWithWatch(root)
  t.after(() => { h.dispose(); H.cleanup(root) })

  // 先提交一次，确保 .git/objects 里真的会写东西
  H.writeFile(root, 'seed.txt', 'x\n')
  H.gitSync(root, ['add', '-A'])
  H.gitSync(root, ['commit', '-q', '-m', 'seed'])
  await wait(400)
  const base = (await h.call({ action: 'snapshot' })).version

  H.writeFile(root, '.git/objects/ignored-by-watcher.bin', 'noise')
  const res = await h.call({ action: 'waitChange', version: base, timeoutMs: 900 })
  assert.equal(res.changed, false, '.git/objects 的噪声应被忽略')
})

test('Agent 事件（tools/result）在真实监听下也能唤醒长轮询', async t => {
  const root = H.makeRepo()
  const h = await mountWithWatch(root)
  t.after(() => { h.dispose(); H.cleanup(root) })

  const base = (await h.call({ action: 'snapshot' })).version
  const pending = h.call({ action: 'waitChange', version: base, timeoutMs: 15000 })
  await wait(100)
  const handler = (h.events.get('tools/result') || [])[0]
  assert.equal(typeof handler, 'function')
  handler({ toolName: 'write_file' }, { ok: true })
  const res = await pending
  assert.equal(res.changed, true)
})

test('卸载时关掉监听：dispose 后不再有 watcher 拖着进程', async t => {
  const root = H.makeRepo()
  const h = await mountWithWatch(root)
  h.dispose()
  // 能走到这里且测试进程结束时没有残留句柄，就说明 watcher 被关干净了。
  assert.ok(fs.existsSync(root))
  H.cleanup(root)
})

test('31 只更新暂存区也能唤醒当前 Diff，不用等下一次工作区写入', async t => {
  const root = H.makeRepo()
  H.writeFile(root, 'tracked.txt', 'index change\n')
  const h = await mountWithWatch(root)
  t.after(() => { h.dispose(); H.cleanup(root) })
  const base = (await h.call({ action: 'snapshot' })).version
  H.gitSync(root, ['add', '--', 'tracked.txt'])
  const result = await h.call({ action: 'waitChange', version: base, timeoutMs: 2500 })
  assert.equal(result.changed, true)
  assert.equal(result.reason, 'fs')
  const { diff } = await h.call({ action: 'fileDiff', path: 'tracked.txt', mode: 'staged' })
  assert.match(diff.text, /^\+index change$/m)
})

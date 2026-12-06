// 版本中枢单测：用假时钟精确验证防抖、立即 bump、长轮询的唤醒与超时。
const test = require('node:test')
const assert = require('node:assert/strict')
const { createVersionHub, DEFAULT_DEBOUNCE_MS, MAX_WAIT_MS } = require('../lib/hub.cjs')

function fakeClock() {
  const timers = new Map()
  let nextId = 1
  let now = 0
  return {
    schedule(fn, ms) {
      const id = nextId
      nextId += 1
      timers.set(id, { fn, at: now + Math.max(0, ms || 0) })
      return id
    },
    unschedule(id) {
      timers.delete(id)
    },
    advance(ms) {
      const target = now + ms
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, t]) => t.at <= target)
          .sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        const [id, timer] = due
        timers.delete(id)
        now = timer.at
        timer.fn()
      }
      now = target
    },
    now: () => now,
    size: () => timers.size,
  }
}

function makeHub(opts = {}) {
  const clock = fakeClock()
  const hub = createVersionHub({
    debounceMs: opts.debounceMs != null ? opts.debounceMs : 250,
    schedule: clock.schedule,
    unschedule: clock.unschedule,
    now: clock.now,
    onBump: opts.onBump,
  })
  return { hub, clock }
}

test('touch 会做尾随防抖：窗口内多次信号只 +1', () => {
  const { hub, clock } = makeHub()
  assert.equal(hub.version(), 0)
  hub.touch('fs')
  clock.advance(100)
  hub.touch('fs')
  clock.advance(100)
  hub.touch('tools')
  assert.equal(hub.version(), 0, '防抖窗口里还没发出去')
  clock.advance(250)
  assert.equal(hub.version(), 1)
  const last = hub.history().at(-1)
  assert.deepEqual(last.sources.sort(), ['fs', 'tools'])
  assert.equal(last.reason, 'many')
})

test('bump 立即生效并清掉待发信号', () => {
  const { hub, clock } = makeHub()
  hub.touch('fs')
  hub.bump('execute')
  assert.equal(hub.version(), 1)
  clock.advance(500)
  assert.equal(hub.version(), 1, '防抖里的旧信号被吃掉，没有二次 +1')
  assert.equal(hub.history().at(-1).reason, 'execute')
})

test('flush 立即把窗口内信号发出去；空窗口不 +1', () => {
  const { hub } = makeHub()
  assert.equal(hub.flush(), 0)
  hub.touch('poll')
  assert.equal(hub.flush(), 1)
  assert.equal(hub.flush(), 1)
})

test('onBump 观察者收到版本、原因与来源', () => {
  const seen = []
  const { hub, clock } = makeHub({ onBump: p => seen.push(p) })
  hub.touch('fs')
  clock.advance(250)
  assert.equal(seen.length, 1)
  assert.equal(seen[0].version, 1)
  assert.deepEqual(seen[0].sources, ['fs'])
})

test('wait 在版本前进时立即返回 changed:true', async () => {
  const { hub } = makeHub()
  const p = hub.wait(0, 20000)
  const settled = await Promise.resolve('pending')
  assert.equal(settled, 'pending')
  hub.bump('execute')
  const r = await p
  assert.equal(r.changed, true)
  assert.equal(r.version, 1)
})

test('wait 已过期版本号（since 落后）会立刻返回，不会挂住', async () => {
  const { hub } = makeHub()
  hub.bump('a')
  hub.bump('b')
  const r = await hub.wait(1, 1000)
  assert.equal(r.changed, true)
  assert.equal(r.version, 2)
  assert.equal(r.waited, 0)
})

test('wait 超时返回 changed:false，且不泄漏 waiter', async () => {
  const { hub, clock } = makeHub()
  const p = hub.wait(0, 5000)
  assert.equal(hub.state().waiters, 1)
  clock.advance(5000)
  const r = await p
  assert.equal(r.changed, false)
  assert.equal(r.reason, 'timeout')
  assert.equal(hub.state().waiters, 0)
  assert.ok(r.waited >= 5000)
})

test('wait 的 timeout 被夹在 MAX_WAIT_MS 里', async () => {
  const { hub, clock } = makeHub()
  const p = hub.wait(0, 10 * 60 * 1000)
  clock.advance(MAX_WAIT_MS)
  const r = await p
  assert.equal(r.changed, false)
})

test('dispose 会唤醒所有等待者并停止接受新信号', async () => {
  const { hub, clock } = makeHub()
  const p = hub.wait(0, 20000)
  hub.dispose()
  const r = await p
  assert.equal(r.changed, false)
  assert.equal(r.reason, 'disposed')
  assert.equal(hub.touch('fs'), 0, 'dispose 后版本号不再推进')
  clock.advance(1000)
  assert.equal(hub.version(), 0)
})

test('默认参数与常量可被外部读取', () => {
  assert.equal(DEFAULT_DEBOUNCE_MS, 250)
  assert.equal(MAX_WAIT_MS, 60000)
})

'use strict'
// Tests for lib/watcher.cjs — signal hub with debounce coalescing + fallback polling.
// Uses the fake clock from helpers so timing is deterministic.

const test = require('node:test')
const assert = require('node:assert/strict')
const { fakeClock } = require('./helpers.cjs')
const { createChangeHub } = require('../lib/watcher.cjs')

test('突发信号合并为一次刷新，来源被聚合', () => {
  const clock = fakeClock()
  const hub = createChangeHub({ debounceMs: 100, schedule: clock.schedule, unschedule: clock.unschedule })
  const events = []
  hub.subscribe(e => events.push(e))

  hub.notify('fs')
  clock.advance(30)
  hub.notify('session')
  clock.advance(30)
  hub.notify('tools')
  clock.advance(50) // t=110 < 重置后的 t=160，不触发
  assert.equal(events.length, 0)
  clock.advance(60) // t=170 ≥ 160
  assert.equal(events.length, 1)
  assert.deepEqual([...events[0].sources].sort(), ['fs', 'session', 'tools'])
  assert.ok(events[0].seq >= 1, 'flush carries a sequence number')
})

test('防抖为尾随式：窗口内新信号推迟刷新', () => {
  const clock = fakeClock()
  const hub = createChangeHub({ debounceMs: 100, schedule: clock.schedule, unschedule: clock.unschedule })
  const events = []
  hub.subscribe(e => events.push(e))
  hub.notify('fs')
  clock.advance(90) // t=90，未触发
  hub.notify('session') // 重置到 t=190
  clock.advance(50) // t=140，仍未触发
  assert.equal(events.length, 0)
  clock.advance(60) // t=200 ≥ 190
  assert.equal(events.length, 1)
})

test('刷新结束后新信号再次触发（无丢失）', () => {
  const clock = fakeClock()
  const hub = createChangeHub({ debounceMs: 50, schedule: clock.schedule, unschedule: clock.unschedule })
  const events = []
  hub.subscribe(e => events.push(e))
  hub.notify('fs')
  clock.advance(60)
  assert.equal(events.length, 1)
  hub.notify('session')
  clock.advance(60)
  assert.equal(events.length, 2)
  assert.deepEqual(events[1].sources, ['session'])
})

test('订阅可退订', () => {
  const clock = fakeClock()
  const hub = createChangeHub({ debounceMs: 10, schedule: clock.schedule, unschedule: clock.unschedule })
  let a = 0
  let b = 0
  const offA = hub.subscribe(() => a++)
  hub.subscribe(() => b++)
  hub.notify('fs')
  clock.advance(20)
  offA()
  hub.notify('fs')
  clock.advance(20)
  assert.equal(a, 1)
  assert.equal(b, 2)
})

test('轮询兜底按间隔注入 poll 信号', () => {
  const clock = fakeClock()
  const hub = createChangeHub({ debounceMs: 10, pollMs: 1000, schedule: clock.schedule, unschedule: clock.unschedule })
  const events = []
  hub.subscribe(e => events.push(e))
  hub.startPolling()
  clock.advance(1000) // 第一次 tick → notify
  clock.advance(10) // 防抖到期
  assert.equal(events.length, 1)
  assert.deepEqual(events[0].sources, ['poll'])
  clock.advance(1010) // 第二个 tick 周期
  assert.equal(events.length, 2)
  hub.stopPolling()
  clock.advance(3000)
  assert.equal(events.length, 2, 'stopPolling halts further ticks')
})

test('stopPolling 后 notify 仍然可用', () => {
  const clock = fakeClock()
  const hub = createChangeHub({ debounceMs: 10, schedule: clock.schedule, unschedule: clock.unschedule })
  const events = []
  hub.subscribe(e => events.push(e))
  hub.startPolling()
  hub.stopPolling()
  hub.notify('fs')
  clock.advance(20)
  assert.equal(events.length, 1)
})

test('dispose 清理全部定时器', () => {
  const clock = fakeClock()
  const hub = createChangeHub({ debounceMs: 10, pollMs: 100, schedule: clock.schedule, unschedule: clock.unschedule })
  hub.startPolling()
  hub.notify('fs')
  assert.ok(clock.pendingCount() >= 1)
  hub.dispose()
  assert.equal(clock.pendingCount(), 0)
})

test('同源重复信号不重复刷新', () => {
  const clock = fakeClock()
  const hub = createChangeHub({ debounceMs: 30, schedule: clock.schedule, unschedule: clock.unschedule })
  const events = []
  hub.subscribe(e => events.push(e))
  hub.notify('fs')
  clock.advance(10)
  hub.notify('fs')
  clock.advance(40)
  assert.equal(events.length, 1)
  assert.deepEqual(events[0].sources, ['fs'])
})

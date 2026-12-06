'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const G = require('../lib/git-graph.cjs')

/** 造一条提交：c('a3', ['a2'], {...}) */
function c(hash, parents, extra) {
  return Object.assign(
    { hash, short: hash, parents: parents || [], author: 'me', date: '2026-12-01T08:00:00+08:00', subject: '变更 ' + hash, files: 1, adds: 3, dels: 1 },
    extra || {},
  )
}

const laneOf = (g, hash) => g.rows.find(r => r.hash === hash).lane
const edge = (g, from, to) => g.edges.find(e => e.from === from && e.to === to)

test('git-graph：线性历史只有一条轨道', () => {
  const g = G.buildGraph({
    commits: [c('a3', ['a2']), c('a2', ['a1']), c('a1', [])],
    head: 'a3',
    primaryBranch: 'main',
  })
  assert.equal(g.rows.length, 3)
  assert.equal(g.laneCount, 1)
  assert.deepEqual(g.rows.map(r => r.lane), [0, 0, 0])
  assert.equal(g.edges.length, 2)
  assert.equal(g.edges[0].kind, 'normal')
  assert.match(g.edges[0].path, /^M9 26L9 78$/)
  assert.equal(g.rows[0].isHead, true)
  assert.equal(g.rows[1].isHead, false)
})

test('git-graph：单分叉——主线锁 0 号轨道，新副本走右侧轨道再并回主线', () => {
  const g = G.buildGraph({
    commits: [c('f2', ['f1']), c('m2', ['m1']), c('f1', ['m1']), c('m1', [])],
    head: 'f2',
    primaryBranch: 'main',
    primaryTip: 'm2',
  })
  assert.equal(laneOf(g, 'f2'), 1)
  assert.equal(laneOf(g, 'm2'), 0)
  assert.equal(laneOf(g, 'f1'), 1)
  assert.equal(laneOf(g, 'm1'), 0)
  assert.equal(g.laneCount, 2)
  // f1 → m1 是换轨，画贝塞尔而不是直线
  const e = edge(g, 'f1', 'm1')
  assert.ok(e)
  assert.equal(e.fromLane, 1)
  assert.equal(e.toLane, 0)
  assert.match(e.path, /C/)
  // 主线自身始终是直线
  assert.match(edge(g, 'm2', 'm1').path, /L/)
})

test('git-graph：多条并行分支各占一条轨道，颜色互不相同', () => {
  const g = G.buildGraph({
    commits: [
      c('x2', ['x1']),
      c('y2', ['y1']),
      c('x1', ['base']),
      c('y1', ['base']),
      c('base', []),
    ],
    head: 'x2',
    primaryBranch: 'main',
    primaryTip: 'base',
  })
  const lanes = ['x2', 'y2', 'x1', 'y1', 'base'].map(h => laneOf(g, h))
  assert.equal(new Set([lanes[0], lanes[1]]).size, 2) // x/y 各占一条，互不重叠
  assert.equal(new Set(lanes).size, 3) // 加上 base 的主线轨道
  assert.equal(lanes[4], 0)
  const colors = new Set(['x2', 'y2', 'x1', 'y1'].map(h => g.rows.find(r => r.hash === h).colorIndex))
  assert.ok(colors.size >= 2, '并行分支应该有不同颜色')
  assert.ok(g.laneCount >= 3)
})

test('git-graph：Merge 合流——合并节点双亲各连一条线，第二条是 merge 曲线', () => {
  const g = G.buildGraph({
    commits: [c('m3', ['a2', 'b2']), c('a2', ['m1']), c('b2', ['m1']), c('m1', [])],
    head: 'm3',
    primaryBranch: 'main',
    primaryTip: 'm3',
  })
  const merge = g.rows[0]
  assert.equal(merge.isMerge, true)
  assert.equal(merge.parents.length, 2)
  assert.equal(laneOf(g, 'a2'), 0)
  assert.equal(laneOf(g, 'b2'), 1)
  assert.equal(edge(g, 'm3', 'a2').kind, 'normal')
  assert.equal(edge(g, 'm3', 'b2').kind, 'merge')
  assert.match(edge(g, 'm3', 'b2').path, /C/)
})

test('git-graph：章鱼合并（三亲）与无父初始提交都不崩', () => {
  const g = G.buildGraph({
    commits: [c('oct', ['p1', 'p2', 'p3']), c('p1', []), c('p2', []), c('p3', [])],
    head: 'oct',
    primaryBranch: 'main',
    primaryTip: 'oct',
  })
  assert.equal(g.rows[0].isMerge, true)
  assert.equal(g.rows[0].parents.length, 3)
  const lanes = new Set(['p1', 'p2', 'p3'].map(h => laneOf(g, h)))
  assert.equal(lanes.size, 3)
  assert.equal(g.laneCount, 3)
  assert.equal(g.edges.filter(e => e.kind === 'merge').length, 2)

  const root = G.buildGraph({ commits: [c('r1', [])], head: 'r1' })
  assert.equal(root.rows.length, 1)
  assert.equal(root.edges.length, 0)
  assert.equal(root.laneCount, 1)
})

test('git-graph：WIP 虚节点挂在 HEAD 同轨，且整体下移一行', () => {
  const g = G.buildGraph({
    commits: [c('a2', ['a1']), c('a1', [])],
    head: 'a2',
    wip: true,
    changed: 4,
    stashes: [{ ref: 'stash@{0}' }],
    primaryBranch: 'main',
  })
  assert.equal(g.rows[0].kind, 'wip')
  assert.equal(g.rows[0].hash, '__wip__')
  assert.equal(g.rows[0].y, 0)
  assert.equal(g.rows[1].hash, 'a2')
  assert.equal(g.rows[1].lane, g.rows[0].lane)
  assert.equal(g.rows[0].changed, 4)
  assert.equal(g.rows[0].stashCount, 1)
  const e = edge(g, '__wip__', 'a2')
  assert.ok(e)
  assert.equal(e.kind, 'wip')
  assert.match(e.path, /^M9 26L9 78$/)
  assert.equal(g.height, 3 * g.rowHeight)
})

test('git-graph：空仓库返回空图（没有 WIP 时不凭空造节点）', () => {
  const g = G.buildGraph({ commits: [] })
  assert.equal(g.rows.length, 0)
  assert.equal(g.edges.length, 0)
  assert.equal(g.empty, true)
  assert.equal(g.height, 0)

  const wipOnly = G.buildGraph({ commits: [], wip: true, changed: 2 })
  assert.equal(wipOnly.rows.length, 1)
  assert.equal(wipOnly.rows[0].kind, 'wip')
  assert.equal(wipOnly.edges.length, 0)
})

test('git-graph：%D 装饰解析出 HEAD / 分支 / 远端 / Tag', () => {
  const refs = G.parseRefDecor('HEAD -> main, origin/main, tag: v1.0, feature/x')
  assert.deepEqual(refs.map(r => r.type + ':' + r.name), [
    'head:main', 'remote:origin/main', 'tag:v1.0', 'branch:feature/x',
  ])
  assert.equal(G.parseRefDecor('')[0], undefined)
  // 徽章优先露 Tag，其次 HEAD
  const badge = G.primaryRef(refs)
  assert.equal(badge.type, 'tag')
  assert.equal(G.shortRefLabel({ name: 'origin/main', type: 'remote' }), 'main')
})

test('git-graph：heatBuckets 按天分桶，越界提交被丢弃', () => {
  const now = Date.parse('2026-12-06T12:00:00+08:00')
  const buckets = G.heatBuckets([
    { date: '2026-12-06T09:00:00+08:00' },
    { date: '2026-12-06T10:00:00+08:00' },
    { date: '2026-12-04T10:00:00+08:00' },
    { date: '2025-01-01T10:00:00+08:00' },
    { date: 'not-a-date' },
  ], 5, now)
  assert.equal(buckets.length, 5)
  assert.equal(buckets[4], 2) // 今天
  assert.equal(buckets[2], 1) // 两天前
  assert.equal(buckets.reduce((s, n) => s + n, 0), 3)
})

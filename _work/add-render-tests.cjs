
const fs = require('fs')
let t = fs.readFileSync('test/git-graph-ui.test.cjs', 'utf8')
const extra = `
test('版本树整体渲染（真实组合）：SVG 泳道 + 存档卡片 + 工具栏 + 活跃度条', () => {
  const commits = [
    { hash: 'a', parents: ['b'], refs: [{ type: 'head', name: 'main' }, { type: 'branch', name: 'main' }], subject: '第三次存档', files: 2, adds: 8, dels: 1, date: '2026-12-05T10:00:00+08:00', author: 'me' },
    { hash: 'b', parents: ['c'], refs: [{ type: 'tag', name: 'v1' }], subject: '第二次存档', files: 1, adds: 3, dels: 0, date: '2026-12-04T10:00:00+08:00', author: 'me' },
    { hash: 'c', parents: [], refs: [{ type: 'branch', name: 'try' }], subject: '第一次存档', files: 1, adds: 1, dels: 0, date: '2026-12-03T10:00:00+08:00', author: 'me' },
  ]
  const rows = [
    { kind: 'wip', hash: 'wip', lane: 0, colorIndex: 0, parents: ['a'], changed: 3 },
    { kind: 'commit', index: 0, hash: 'a', short: 'a', lance: 0, lane: 0, colorIndex: 0, parents: ['b'], subject: '第三次存档', isHead: true, refs: commits[0].refs, adds: 8, dels: 1, files: 2, date: commits[0].date },
    { kind: 'commit', index: 1, hash: 'b', short: 'b', lane: 1, colorIndex: 1, parents: ['c'], subject: '第二次存档', refs: commits[1].refs, adds: 3, dels: 0, files: 1, date: commits[1].date },
    { kind: 'commit', index: 2, hash: 'c', short: 'c', lane: 0, colorIndex: 0, parents: [], subject: '第一次存档', refs: commits[2].refs, adds: 1, dels: 0, files: 1, date: commits[2].date },
  ]
  const data = {
    ok: true, commits, tags: [{ name: 'v1' }], heat: [{ date: '2026-12-05', count: 2 }, { date: '2026-12-04', count: 1 }],
    graph: { rows }, empty: false,
  }
  const el = T.CommitGraph({
    api2: () => new Promise(() => {}), t, gitMode: false, snap: { summary: { changed: 3, files: 3, conflicts: 0 } },
    onStart: () => {}, onQuickSave: () => {}, onMutated: () => {}, onGoFiles: () => {},
    __initialData: data,
  })
  const text = flat(el)
  assert.match(text, /显示 3 颗存档/)
  assert.match(text, /#3/, '最新一颗编号应为 #3')
  assert.match(text, /#1/, '最老一颗编号应为 #1')
  assert.match(text, /✨|第三次存档/)
  assert.match(text, /最近三周的推进节奏|3 次存档/)
  const svg = JSON.stringify(el)
  assert.match(svg, /gg-gsvg/)
  assert.match(svg, /^.*"path".*$/, '泳道要有折线/曲线')
  assert.match(svg, /gg-wip/, '进行中节点要渲染成虚线卡片')
})

test('存档抽屉：四个读档入口 + 里程碑输入 + 收起', () => {
  const row = { hash: 'a', short: 'a1', subject: '第三次存档', index: 0, parents: ['b'], files: 2, author: 'me', date: '2026-12-05T10:00:00+08:00' }
  const el = T.SaveDrawer({
    api2: () => new Promise(() => {}), t, gitMode: false, row, total: 3, snap: {},
    base: null, onStart: () => {}, onMutated: () => {}, onSetBase: () => {},
    onCompare: () => {}, onClose: () => {}, onRestored: () => {},
  })
  const text = flat(el)
  assert.match(text, /从此处开新副本/)
  assert.match(text, /回档到此版本/)
  assert.match(text, /回档并记为新存档/)
  assert.match(text, /设为对比基准/)
  assert.match(text, /这次存档改了什么/)
  assert.match(text, /创建里程碑/)
  assert.match(text, /#3/)
})
`
t = t.replace(/\n$/, '') + extra
fs.writeFileSync('test/git-graph-ui.test.cjs', t, 'utf8')
console.log('appended')

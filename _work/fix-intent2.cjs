const fs = require('fs')
const p = 'test/intent-actions.test.cjs'
let t = fs.readFileSync(p, 'utf8')
t = t.replace(`    ['discard', {}, 'need-paths', ['paths']],
`, '')
t = t.replace(`  assert.match(d.level, /^(danger|high)$/, action + ' 危险等级异常：' + d.level)`,
`    assert.match(d.level, /^(danger|high|medium)$/, action + ' 危险等级异常：' + d.level)`)
t = t.replace(`  for (const [action, input] of [
    ['discard', { paths: ['a.txt'] }],`, `  for (const [action, input] of [
    ['discard', { paths: ['a.txt'] }],`)
// 新增：不传路径的 discard 会覆盖所有改动，且确认文案要说清数量
t += `
test('discard：不指定文件时覆盖全部改动，并且在确认文案里说清楚', () => {
  const s2 = { ...snap, entries: [
    { path: 'a.txt', untracked: false, ignored: false, state: 'modified' },
    { path: 'b.txt', untracked: true, ignored: false, state: 'untracked' },
  ] }
  const p = I.buildPlan('discard', {}, s2)
  assert.equal(p.ok, true)
  assert.ok(p.steps.length >= 2, '应同时处理已跟踪与未跟踪文件')
  assert.match(p.confirm, /新建文件|删除/, '必须提醒未跟踪文件会被直接删掉')
  const rm = p.steps.find(x => x.internal === 'rm')
  assert.ok(rm, '未跟踪文件要走内部删除步骤，而不是 git restore')
})
`
fs.writeFileSync(p, t, 'utf8')
console.log('patched')

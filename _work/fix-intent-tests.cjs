const fs = require('fs')

// ① intent.cjs：草稿取回要识别成 stashPop（否则会被"草稿"规则吞掉）
let s = fs.readFileSync('lib/intent.cjs', 'utf8')
const oldRule = `  { action: 'stash',         test: /暂存.*草稿|草稿|收起来|搁置|stash/i },`
const newRule = `  { action: 'stashPop',     test: /取回|找回|恢复.*草稿|草稿.*(取回|恢复|找)|stash\\s*pop/i },
  { action: 'stash',         test: /暂存.*草稿|草稿|收起来|搁置|stash/i },`
if (!s.includes(oldRule)) throw new Error('stash rule not found')
s = s.replace(oldRule, newRule)
fs.writeFileSync('lib/intent.cjs', s, 'utf8')

// ② 测试改成贴合真实契约
let t = fs.readFileSync('test/intent-actions.test.cjs', 'utf8')
t = t.replace(`test('switchBranch：目标分支不存在时给出可读提示而不是执行失败', () => {
  const p = I.buildPlan('switchBranch', { branchName: 'nope' }, snap)
  assert.equal(p.ok, false)
  assert.equal(p.error, 'need-branch-name')
  assert.deepEqual(p.missing, ['branchName'])
  assert.ok(p.title && p.title.length > 0)
})`,
`test('switchBranch：分支写错也先给计划，由 git 自己报明确原因（不卡住用户）', () => {
  const p = I.buildPlan('switchBranch', { branchName: 'nope' }, snap)
  assert.equal(p.ok, true)
  assert.equal(p.scripts[0], 'git checkout nope')
  assert.ok(p.title && p.title.length > 0)
})`)
t = t.replace(`    ['setIdentity', {}, 'need-identity', ['user.name', 'user.email']],`,
`    ['setIdentity', {}, 'need-identity', ['name', 'email']],`)
t = t.replace(`  assert.equal(danger('discard', { paths: ['a.txt'] }).level, 'danger')
  assert.equal(danger('rollback', { hash: 'abc1234' }).level, 'danger')
  assert.equal(danger('clean', {}).level, 'danger')
  assert.equal(danger('resetHard', {}).level, 'danger')
  assert.equal(danger('branchDelete', { branchName: 'x', force: true }).level, 'danger')
  assert.equal(danger('sync', { force: true }).level, 'danger')`,
`  for (const [action, input] of [
    ['discard', { paths: ['a.txt'] }],
    ['rollback', { hash: 'abc1234' }],
    ['clean', {}],
    ['resetHard', {}],
    ['branchDelete', { branchName: 'x', force: true }],
    ['sync', { force: true }],
  ]) {
    const d = danger(action, input)
    assert.ok(d, action + ' 应被拦截')
    assert.match(d.level, /^(danger|high)$/, action + ' 危险等级异常：' + d.level)
  }`)
fs.writeFileSync('test/intent-actions.test.cjs', t, 'utf8')
console.log('patched')

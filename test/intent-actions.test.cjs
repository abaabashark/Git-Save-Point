'use strict'
// 阶段 1 · P0-2 / P2-9：动作清单、缺参结构、双模式文案与危险分级
const test = require('node:test')
const assert = require('node:assert/strict')
const I = require('../lib/intent.cjs')

const snap = {
  repo: true, root: process.cwd(), branch: 'main', detached: false, emptyRepo: false,
  branches: [{ name: 'main', current: true }, { name: 'try', current: false }],
  remotes: [{ name: 'origin', url: 'git@github.com:me/repo.git' }],
  entries: [], summary: { changed: 1, untracked: 1 }, aheadBehind: { ahead: 0, behind: 0 },
}

test('NL_ACTIONS：自然语言名与 Git 名成对存在', () => {
  const keys = Object.keys(I.NL_ACTIONS)
  assert.ok(keys.length >= 21, '动作数量应覆盖阶段 1 全部闭环，实际 ' + keys.length)
  for (const key of keys) {
    const a = I.NL_ACTIONS[key]
    assert.match(a.label, /\S/, key + ' 缺自然语言名')
    assert.ok(a.gitLabel && a.gitLabel.length > 2, key + ' 缺 Git 名')
  }
  assert.equal(I.NL_ACTIONS.rollback.label, '读档')
  assert.equal(I.NL_ACTIONS.rollbackSave.label, '读档并新建存档')
  // 阶段 1 新增的闭环动作必须在清单里
  for (const key of ['switchBranch', 'merge', 'branchDelete', 'stashPop', 'stashApply', 'stashDrop', 'rollbackSave', 'setIdentity', 'setRemote']) {
    assert.ok(I.NL_ACTIONS[key], '缺少动作 ' + key)
  }
})

test('GIT_TUTOR：每个动作都有教学说明', () => {
  for (const key of Object.keys(I.NL_ACTIONS)) {
    if (key === 'stage') continue // stage 由文件勾选触发，无独立教学卡
    assert.ok(I.GIT_TUTOR[key], key + ' 缺 GIT_TUTOR')
    assert.ok(I.GIT_TUTOR[key].cmd && I.GIT_TUTOR[key].teach, key + ' 教学卡不完整')
  }
})

test('switchBranch：三种处理改动的办法各自生成正确脚本', () => {
  const carry = I.buildPlan('switchBranch', { branchName: 'try', mode: 'carry' }, snap)
  assert.equal(carry.ok, true)
  assert.deepEqual(carry.scripts, ['git checkout try'])

  const stashPlan = I.buildPlan('switchBranch', { branchName: 'try', mode: 'stash' }, snap)
  assert.deepEqual(stashPlan.scripts, [
    'git stash push -u -m "切换到 try 前的自动草稿"',
    'git checkout try',
  ])

  const save = I.buildPlan('switchBranch', { branchName: 'try', mode: 'save' }, snap)
  assert.deepEqual(save.scripts, [
    'git add -A',
    'git commit -m "切换分支前自动存档（try）"',
    'git checkout try',
  ])
})

test('switchBranch：分支写错也先给计划，由 git 自己报明确原因（不卡住用户）', () => {
  const p = I.buildPlan('switchBranch', { branchName: 'nope' }, snap)
  assert.equal(p.ok, true)
  assert.equal(p.scripts[0], 'git checkout nope')
  assert.ok(p.title && p.title.length > 0)
})

test('缺参数：统一返回 ok:false + error + missing，前端才能"回填参数"', () => {
  const cases = [
    ['setIdentity', {}, 'need-identity', ['name', 'email']],
    ['setRemote', {}, 'need-remote', ['url']],
    ['branch', {}, 'need-branch-name', ['branchName']],
    ['rollback', {}, 'need-hash', ['hash']],
    ['unknown-thing', {}, 'unknown-action', []],
  ]
  for (const [action, input, error, missing] of cases) {
    const p = I.buildPlan(action, input, snap)
    assert.equal(p.ok, false, action + ' 应当缺参数')
    assert.equal(p.error, error, action + ' 错误码不对：' + p.error)
    assert.deepEqual(p.missing, missing, action + ' missing 不对')
    assert.ok(p.title, action + ' 缺标题（不能只有错误码）')
  }
})

test('危险分级：只有真正会丢代码的操作才是 danger', () => {
  const danger = (action, input) => I.isDangerous(action, input)
  for (const [action, input] of [
    ['discard', { paths: ['a.txt'] }],
    ['rollback', { hash: 'abc1234' }],
    ['clean', {}],
    ['resetHard', {}],
    ['branchDelete', { branchName: 'x', force: true }],
    ['sync', { force: true }],
  ]) {
    const d = danger(action, input)
    assert.ok(d, action + ' 应被拦截')
      assert.match(d.level, /^(danger|high|medium)$/, action + ' 危险等级异常：' + d.level)
  }
  // 这些不该拦截
  assert.equal(danger('save', { message: 'x' }), null)
  assert.equal(danger('stage', { paths: ['a.txt'] }), null)
  assert.equal(danger('pull', {}), null)
  assert.equal(danger('sync', { force: false }), null)
})

test('危险说明必须给出"后果 + 建议"，且提到恢复点', () => {
  const d = I.isDangerous('discard', { paths: ['a.txt'] })
  assert.match(d.why, /删|丢|覆盖|无法/)
  assert.match(d.advice, /恢复点|快照/)
  assert.ok(d.key)
})

test('classifyIntent：自然语言能识别阶段 1 新增的几个意图', () => {
  assert.equal(I.classifyIntent('把副本合入当前分支').action, 'merge')
  assert.equal(I.classifyIntent('切到 try 分支').action, 'switchBranch')
  assert.equal(I.classifyIntent('把草稿取回来').action, 'stashPop')
})

test('displayOf：命令行预览对中文/空格路径都加引号', () => {
  assert.equal(I.displayOf(['add', '-A']), 'git add -A')
  assert.equal(I.displayOf(['checkout', 'feature/中文 分支']), 'git checkout "feature/中文 分支"')
  assert.equal(I.displayOf(['add', '--', 'a b.txt']), 'git add -- "a b.txt"')
})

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

'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const H = require('./helpers.cjs')
const { panel } = require('./panel-helpers.cjs')

async function vault(ctx, lang, gitMode = false, prepare) {
  const root = H.makeRepo()
  ctx.after(() => H.cleanup(root))
  const git = (...args) => H.gitSync(root, args)
  H.writeFile(root, 'draft.txt', 'base\n')
  git('add', 'draft.txt')
  git('commit', '-qm', 'base')
  prepare?.(root, git)
  const ui = await panel(ctx, root, lang)
  const { button, t, render, settle } = ui
  button(t('bench.vault')).onClick()
  button(t('bench.recovery')).onClick()
  if (gitMode) button('Git').onClick()
  render()
  await settle()
  const rows = () => render().filter(n => n.props?.className === 'gsp-hist-item')
  const refs = () => git('for-each-ref', '--format=%(refname)', 'refs/git-save-point/recoveries').split('\n').filter(Boolean)
  const text = () => render().find(n => n.props?.className === 'gsp-root').text
  return { ...ui, git, root, rows, refs, text }
}

for (const lang of ['zh', 'en']) for (const gitMode of [false, true]) {
  test(`14 保险箱 ${lang} ${gitMode ? 'Git' : '自然'}：双击只创建一个可读的手动恢复点，并立即显示一行`, async ctx => {
    const { button, t, root, git, actions, rows, refs, settle } = await vault(ctx, lang, gitMode)
    H.writeFile(root, 'draft.txt', 'staged\n')
    git('add', 'draft.txt')
    H.writeFile(root, 'draft.txt', 'worktree\n')
    assert.equal(rows().length, 0)
    const take = button(t('home.recovery.add')).onClick
    await Promise.all([take(), take()])
    await settle()
    assert.deepEqual(actions.filter(a => a === 'execute' || a === 'checkpoint'), ['checkpoint'])
    assert.equal(refs().length, 1)
    assert.equal(git('show', refs()[0] + ':draft.txt'), 'worktree\n')
    assert.equal(git('show', ':draft.txt'), 'staged\n')
    assert.deepEqual(rows().map(r => r.props.key), [refs()[0].split('/').pop()])
    assert.ok(rows()[0].text.includes(t('recovery.source.manual')))
    assert.ok(!rows()[0].text.includes(t('recovery.legacyBytes')))
  })
}

test('14 干净仓库给出提示，元数据锁冲突显示原因，解锁后可在原处重试', async ctx => {
  const { button, t, root, text, refs, rows, settle } = await vault(ctx, 'en')
  await button(t('home.recovery.add')).onClick()
  assert.deepEqual(refs(), [])
  assert.ok(text().includes(t('common.noChanges')))
  H.writeFile(root, 'draft.txt', 'valuable\n')
  const lock = '.git/git-save-point-recoveries.json.lock'
  H.writeFile(root, lock, 'busy')
  await button(t('home.recovery.add')).onClick()
  assert.match(text(), /EEXIST|\.lock/)
  assert.deepEqual(refs(), [])
  assert.equal(rows().length, 0)
  H.rmFile(root, lock)
  await button(t('result.retry')).onClick()
  await settle()
  assert.equal(rows().length, 1)
  assert.equal(refs().length, 1)
  assert.doesNotMatch(text(), /EEXIST|\.lock/)
})

test('20/28 旧清单中同 ID 的无日期记录可见一次，合并中还原显示阻止原因', async ctx => {
  const { button, t, git, rows, render } = await vault(ctx, 'en', true, (root, git) => {
    const ref = 'refs/git-guard/recoveries/old'
    git('update-ref', ref, 'HEAD')
    const old = { id: 'old', kind: 'tree', ref, label: 'legacy' }
    H.writeFile(root, '.git/git-guard-recoveries.json', JSON.stringify([old, old]))
    const branch = git('branch', '--show-current').trim()
    git('checkout', '-qb', 'incoming-change')
    H.writeFile(root, 'draft.txt', 'theirs\n')
    git('commit', '-qam', 'theirs')
    git('checkout', '-q', branch)
    H.writeFile(root, 'draft.txt', 'ours\n')
    git('commit', '-qam', 'ours')
    assert.throws(() => git('merge', 'incoming-change'))
  })
  assert.deepEqual(rows().map(r => r.props.key), ['old'])
  assert.ok(rows()[0].text.includes(t('recovery.legacyBytes')))
  const marker = git('rev-parse', 'MERGE_HEAD')
  const stages = git('ls-files', '-u')
  assert.equal(stages.trim().split('\n').length, 3)
  await button(t('recovery.restore')).onClick()
  assert.ok(render().some(n => n.props?.role === 'alert' && /Finish or abort/.test(n.text)))
  assert.equal(git('rev-parse', 'MERGE_HEAD'), marker)
  assert.equal(git('ls-files', '-u'), stages)
})

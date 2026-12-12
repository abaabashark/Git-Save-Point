'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const H = require('./helpers.cjs')
const { panel } = require('./panel-helpers.cjs')

function setup(ctx) {
  const root = H.makeRepo()
  ctx.after(() => H.cleanup(root))
  const git = (...args) => H.gitSync(root, args)
  H.writeFile(root, '.gitignore', '*.local\n')
  git('add', '.gitignore')
  git('commit', '-qm', 'base')
  return { root, git }
}

for (const [lang, gitMode] of [['zh', false], ['en', true]]) {
  const mode = lang + (gitMode ? '/Git' : '/自然')
  const action = 'home.files.stashRest' + (gitMode ? '.git' : '')
  for (const partial of [false, true]) {
    test('32 仅新目录，收起' + (partial ? '未选子文件 ' : '全部文件 ') + mode, async ctx => {
      const { root, git } = setup(ctx)
      const moved = '新模块/[id].js'
      const file = H.writeFile(root, moved, 'move\n')
      const ignored = H.writeFile(root, '新模块/private.local', 'ignored\n')
      const kept = partial && H.writeFile(root, '新模块/i.js', 'keep\n')
      const { t, render, button, expand, pick, settle } = await panel(ctx, root, lang)
      if (gitMode) button('Git').onClick()
      if (partial) {
        expand('新模块')
        await settle()
        pick('新模块/i.js')
      }
      await button(t(action)).onClick()
      if (!gitMode) button(t('confirm.scriptsShow')).onClick()
      const cmd = render().find(n => n.props?.className === 'gsp-term-cmd').text
      assert.ok(cmd.includes(moved), cmd)
      assert.doesNotMatch(cmd, /i\.js|private\.local/)
      assert.equal(git('stash', 'list'), '')
      const later = H.writeFile(root, '新模块/after-preview.js', 'later\n')
      await button(t('confirm.execute')).onClick()
      await settle()
      assert.equal(fs.existsSync(file), false)
      assert.equal(fs.readFileSync(later, 'utf8'), 'later\n')
      assert.equal(fs.readFileSync(ignored, 'utf8'), 'ignored\n')
      if (partial) assert.equal(fs.readFileSync(kept, 'utf8'), 'keep\n')
      assert.equal(git('ls-tree', '-rz', '--name-only', 'stash^3'), moved + '\0')
      git('stash', 'pop', '-q')
      assert.equal(fs.readFileSync(file, 'utf8'), 'move\n')
      if (partial) assert.equal(fs.readFileSync(kept, 'utf8'), 'keep\n')
    })
  }

  test('32 新目录内文件全部勾选，解释无可收起项且不生成全量计划 ' + mode, async ctx => {
    const { root, git } = setup(ctx)
    const file = H.writeFile(root, '新模块/a.js', 'keep\n')
    const { t, render, button, expand, pick, settle, actions } = await panel(ctx, root, lang)
    if (gitMode) button('Git').onClick()
    expand('新模块')
    await settle()
    pick('新模块/a.js')
    await button(t(action)).onClick()
    const message = lang === 'zh' ? /没有可收起的未勾选改动/ : /No unselected changes/
    assert.ok(render().some(n => message.test(n.text)))
    assert.ok(!actions.includes('plan') && !actions.includes('execute'))
    assert.equal(git('stash', 'list'), '')
    assert.equal(fs.readFileSync(file, 'utf8'), 'keep\n')
  })
}

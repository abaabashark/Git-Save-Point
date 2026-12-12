'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const H = require('./helpers.cjs')
const { panel } = require('./panel-helpers.cjs')
const { createGitExecutor, defaultSpawn } = require('../lib/git-exec.cjs')
const { createRepository } = require('../lib/repository.cjs')
const { createGitSavePointService } = require('../lib/service.cjs')

test('38 列表和时光机的 Git 调用不随草稿数增长，能从面板预览第 32 条', async t => {
  const cwd = H.makeRepo()
  t.after(() => H.cleanup(cwd))
  const git = (...args) => H.gitSync(cwd, args)
  const write = value => H.writeFile(cwd, 'f.txt', value + '\n')
  write('base')
  git('add', '-A')
  git('commit', '-qm', 'base')
  const commands = []
  const executor = createGitExecutor({ cwd, spawn(argv, opts) {
    commands.push(argv.join(' '))
    return defaultSpawn(argv, opts)
  } })
  const service = createGitSavePointService({ executor, repository: createRepository({ executor }) })
  assert.equal((await service.stashList()).count, 0)
  for (const name of ['first', 'second']) {
    write(name)
    git('stash', 'push', '-qm', name)
  }
  const hashes = git('stash', 'list', '--format=%H').trim().split('\n')
  for (let i = 0; i < 30; i++) git('stash', 'store', '-m', 'draft-' + i, hashes[(i + 1) % 2])
  commands.length = 0
  const list = await service.stashList()
  assert.equal(list.count, 32)
  assert.equal(list.items[31].ref, 'stash@{31}')
  assert.match(list.items[31].subject, /first/)
  assert.ok(commands.length <= 2, '列表只读元数据，最多另取最新一条统计')
  commands.length = 0
  assert.ok((await service.graph()).graph)
  assert.equal(commands.filter(cmd => cmd.includes(' stash ')).length, 0, '没有工作区节点时无需草稿计数')
  write('work')
  commands.length = 0
  assert.equal((await service.graph()).graph.wip.stashCount, 32)
  assert.equal(commands.filter(cmd => cmd.includes(' stash show ')).length, 0)

  const ui = await panel(t, cwd, 'zh')
  ui.button(ui.t('bench.vault')).onClick()
  const rows = () => ui.render().filter(n => n.props?.className === 'gsp-stash-item')
  rows()
  await ui.settle()
  assert.equal(rows().length, 30)
  assert.doesNotMatch(rows()[29].text, /0 个文件/)
  ui.button('查看更早的草稿').onClick()
  assert.equal(rows().length, 32)
  assert.match(rows()[31].text, /stash@\{31\}.*first/)
  const previews = ui.render().filter(n => n.type === 'button' && n.text === ui.t('stash.preview'))
  await previews[31].props.onClick()
  await ui.settle()
  const detail = ui.render().find(n => n.props?.className === 'gsp-body')
  assert.match(detail.text, /f\.txt/)
  assert.match(detail.text, /first/)
  assert.doesNotMatch(detail.text, /second/)
  ui.button(ui.t('stash.back')).onClick()
  await ui.settle()
  assert.equal(rows().length, 32)
})

test('38 草稿列表加载失败时显示错误和重试，不会误报空列表', async t => {
  const cwd = H.makeRepo()
  t.after(() => H.cleanup(cwd))
  let attempts = 0
  const ui = await panel(t, cwd, 'en', false, { intercept(body) {
    if (body.action === 'stashList' && ++attempts === 1) {
      return Response.json({ ok: false, stashes: { error: true, plain: 'Cannot read drafts', items: [] } })
    }
  } })
  ui.button(ui.t('bench.vault')).onClick()
  ui.render()
  await ui.settle()
  assert.ok(ui.render().some(n => n.props?.role === 'alert' && /Cannot read drafts/.test(n.text)))
  ui.button(ui.t('common.retry')).onClick()
  await ui.settle()
  assert.equal(attempts, 2)
  assert.ok(ui.render().some(n => n.text === ui.t('stash.list.empty')))
})

test('38 返回清单后，旧草稿的迟到预览不会重新打开详情', async t => {
  const cwd = H.makeRepo()
  t.after(() => H.cleanup(cwd))
  const pending = Promise.withResolvers()
  const item = { ref: 'stash@{0}', oid: 'b'.repeat(40), subject: 'test draft', files: 1 }
  const ui = await panel(t, cwd, 'en', false, { intercept(body) {
    if (body.action === 'stashList') return Response.json({ ok: true, stashes: { items: [item] } })
    if (body.action === 'stashDetail') return pending.promise
  } })
  ui.button(ui.t('bench.vault')).onClick()
  ui.button('Git').onClick()
  await ui.settle()
  assert.match(ui.render().find(n => n.props?.className === 'gsp-stash-item').text, /1 file\b/)
  const preview = ui.button(ui.t('stash.preview.git')).onClick()
  ui.button(ui.t('stash.back')).onClick()
  pending.resolve(Response.json({ ok: true, detail: { ...item, files: [], hunks: [] } }))
  await preview
  await ui.settle()
  assert.ok(ui.render().some(n => n.props?.className === 'gsp-stash-item' && n.text.includes(item.subject)))
})

test('34/38 时光机请求失败显示具体原因和重试，退出加载状态', async t => {
  const cwd = H.makeRepo()
  t.after(() => H.cleanup(cwd))
  const ui = await panel(t, cwd, 'en', false, { intercept(body) {
    if (body.action === 'graph') return Response.json({ ok: false, graph: { plain: 'history unavailable' } })
  } })
  ui.button(ui.t('bench.history')).onClick()
  ui.render()
  await ui.settle()
  assert.ok(ui.render().some(n => n.props?.role === 'alert' && /history unavailable/.test(n.text)))
  assert.ok(!ui.render().some(n => n.text.includes(ui.t('graph.loading'))))
  assert.ok(ui.button(ui.t('common.retry')))
})

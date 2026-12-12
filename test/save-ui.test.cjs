'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const H = require('./helpers.cjs')
const { panel } = require('./panel-helpers.cjs')

function repo(ctx) {
  const root = H.makeRepo()
  ctx.after(() => H.cleanup(root))
  const git = (...args) => H.gitSync(root, args)
  const write = (path, text) => H.writeFile(root, path, text)
  write('a.txt', 'base')
  git('add', '-A')
  git('commit', '-qm', 'base')
  const head = () => git('rev-parse', 'HEAD')
  return { root, git, write, head, base: head() }
}

const run = ui => ui.find(n => n.props?.className === 'gsp-dock-run')
async function openHistory(ui) {
  ui.find(n => n.props?.className === 'gsp-hub-latest').props.onClick()
  ui.render()
  await ui.settle()
  ui.render()
  await ui.settle()
}

for (const lang of ['zh', 'en']) for (const mode of ['plain', 'git']) {
  test('勾选只作批量操作，按钮的实际数量、范围与提交一致 ' + lang + '/' + mode, async ctx => {
    const { root, git, write } = repo(ctx)
    write('a.txt', 'edited')
    write('new/b.txt', 'new')
    write('new/c.txt', 'other')
    if (mode === 'git') git('add', 'new/b.txt')
    const ui = await panel(ctx, root, lang)
    if (mode === 'git') ui.button('Git').onClick()
    ui.pick('a.txt')
    const info = ui.find(n => n.props?.className === 'gsp-batchbar-n').text
    assert.match(info, lang === 'zh' ? /批量/ : /batch/i)
    assert.doesNotMatch(info, /保持不动|不提交|untouched|excluded/)
    const btn = run(ui)
    assert.match(btn.text, mode === 'git' ? /1/ : /3/)
    assert.match(btn.props.title, mode === 'git' ? /暂存.*1|1.*暂存|staged.*1/i : /全部 3|all.*3/i)
    await btn.props.onClick()
    await ui.settle()
    assert.equal(git('diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD'),
      mode === 'git' ? 'new/b.txt\n' : 'a.txt\nnew/b.txt\nnew/c.txt\n')
    assert.equal(git('diff', '--cached', '--name-only'), '')
  })
}

test('按说明存档遇到安检失败时显示错误，禁止发出 execute', async ctx => {
  const { root, write, head, base } = repo(ctx)
  write('.env', 'dummy')
  const ui = await panel(ctx, root, 'en', false, {
    intercept: body => body.action === 'preSaveCheck'
      ? { ok: true, json: async () => ({ ok: false, error: { message: 'check unavailable' } }) }
      : null,
  })
  ui.find(n => n.props?.placeholder === ui.t('bench.input')).props.onChange({ target: { value: 'fix login' } })
  await run(ui).props.onClick()
  await ui.settle()
  assert.deepEqual(ui.actions.filter(x => x === 'execute' || x === 'preSaveCheck'), ['preSaveCheck'])
  assert.equal(head(), base)
  assert.match(ui.render().at(-1).text, /check unavailable/)
})

test('时光机快存遇到已暂存的 .env 提示忽略无效；明确接受后仅提交暂存版本', async ctx => {
  const { root, write, git, head, base } = repo(ctx)
  write('.env', 'index')
  git('add', '.env')
  write('.env', 'disk')
  const ui = await panel(ctx, root, 'zh')
  await openHistory(ui)
  await ui.find(n => n.type === 'button' && n.text.includes('快速存档')).props.onClick()
  const card = ui.find(n => n.props?.className === 'gsp-safety gsp-attn')
  assert.match(card.text, /已暂存/)
  assert.doesNotMatch(card.text, /自动忽略/)
  assert.equal(head(), base)
  await ui.button(ui.t('safety.force')).onClick()
  await ui.settle()
  assert.equal(git('show', 'HEAD:.env'), 'index')
  assert.equal(git('status', '--porcelain'), ' M .env\n')
})

test('自动忽略后需确认新范围，按说明存档保留本地文件和说明', async ctx => {
  const { root, write, git, head, base } = repo(ctx)
  const file = write('dir/key.pem', 'dummy')
  write('a.txt', 'safe')
  const ui = await panel(ctx, root, 'en')
  ui.find(n => n.props?.placeholder === ui.t('bench.input')).props.onChange({ target: { value: 'fix login' } })
  await run(ui).props.onClick()
  await ui.button(ui.t('safety.ignore')).onClick()
  await ui.settle()
  assert.equal(head(), base)
  assert.ok(ui.actions.includes('ignoreSaveWarnings'))
  assert.match(run(ui).props.title, /all.*2/i)
  await run(ui).props.onClick()
  await ui.settle()
  assert.equal(git('ls-tree', '-r', '--name-only', 'HEAD'), '.gitignore\na.txt\n')
  assert.equal(git('log', '-1', '--format=%s').trim(), 'fix login')
  assert.equal(fs.readFileSync(file, 'utf8'), 'dummy')
  assert.equal(git('status', '--porcelain'), '')
})

test('并入仅改说明确认失效后重新展示新增文件，再确认才提交', async ctx => {
  const { root, write, git, head, base } = repo(ctx)
  const ui = await panel(ctx, root, 'zh')
  await openHistory(ui)
  ui.find(n => n.type === 'button' && n.text.includes(ui.t('graph.amend.action'))).props.onClick()
  await ui.settle()
  ui.find(n => n.props?.placeholder === ui.t('graph.amend.placeholder')).props.onChange({ target: { value: 'new title' } })
  await new Promise(resolve => setTimeout(resolve, 300))
  await ui.settle()
  assert.match(ui.drawerText(), /仅修改提交说明/)
  write('surprise.txt', 'surprise')
  await ui.button(ui.t('graph.amend.confirm')).onClick()
  await ui.settle()
  assert.equal(head(), base)
  assert.match(ui.drawerText(), /surprise\.txt/)
  await ui.button(ui.t('graph.amend.confirm')).onClick()
  await ui.settle()
  assert.equal(git('log', '-1', '--format=%s').trim(), 'new title')
  assert.equal(git('show', 'HEAD:surprise.txt'), 'surprise')
})

test('身份缺失后继续编辑，重试展示新的确认卡，重新安检后才保存新内容', async ctx => {
  const { root, write, git, head, base } = repo(ctx)
  write('b.txt', 'before')
  git('config', 'user.name', '')
  const ui = await panel(ctx, root, 'zh')
  await run(ui).props.onClick()
  await ui.settle()
  assert.equal(git('status', '--porcelain'), '?? b.txt\n')
  write('b.txt', 'after')
  git('config', 'user.name', 'tester')
  await ui.button(ui.t('result.retry')).onClick()
  await ui.settle()
  assert.equal(head(), base)
  assert.match(ui.find(n => n.props?.className?.includes('gsp-actioncard')).text, /b\.txt/)
  await ui.button(ui.t('confirm.execute')).onClick()
  await ui.settle()
  assert.equal(ui.actions.filter(a => a === 'preSaveCheck').length, 2)
  assert.equal(git('show', 'HEAD:b.txt'), 'after')
  assert.equal(git('status', '--porcelain'), '')
})

test('AI 分组勾选的敏感文件必须先明确确认，未选文件仍留在工作区', async ctx => {
  const { root, git, write, head, base } = repo(ctx)
  write('.env', 'dummy')
  write('c.txt', 'separate')
  const ui = await panel(ctx, root, 'en', false, {
    proposal: { action: 'propose_commits', groups: [{ message: 'one', paths: ['.env'] }] },
  })
  ui.find(n => n.props?.className?.includes('gsp-hub-primary')).props.onClick()
  await ui.button(ui.t('proposal.commits.one')).onClick()
  assert.equal(head(), base)
  await ui.button(ui.t('safety.force')).onClick()
  await ui.settle()
  assert.equal(git('diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD'), '.env\n')
  assert.equal(git('status', '--porcelain'), '?? c.txt\n')
})

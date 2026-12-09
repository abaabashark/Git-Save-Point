'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')
const {
  nodeSpawn, gitSync, makeRepo, makePlainDir, writeFile, appendFile, cleanup,
} = require('./helpers.cjs')
const { createGitExecutor } = require('../lib/git-exec.cjs')
const { createRepository } = require('../lib/repository.cjs')
const { createGitSavePointService } = require('../lib/service.cjs')
const { parseLogGraph, parseShortstat } = require('../lib/git-model.cjs')

function makeService(cwd) {
  const executor = createGitExecutor({ spawn: nodeSpawn, cwd })
  const repository = createRepository({ executor })
  return { executor, repository, service: createGitSavePointService({ executor, repository }) }
}

function commit(root, file, content, message) {
  writeFile(root, file, content)
  gitSync(root, ['add', '-A'])
  gitSync(root, ['commit', '-q', '-m', message])
}

test('parseShortstat：三种形态都能解析，没有统计时归零', () => {
  assert.deepEqual(parseShortstat(' 3 files changed, 12 insertions(+), 4 deletions(-)'), { files: 3, adds: 12, dels: 4 })
  assert.deepEqual(parseShortstat(' 1 file changed, 2 insertions(+)'), { files: 1, adds: 2, dels: 0 })
  assert.deepEqual(parseShortstat(' 2 files changed, 5 deletions(-)'), { files: 2, adds: 0, dels: 5 })
  assert.deepEqual(parseShortstat(''), { files: 0, adds: 0, dels: 0 })
})

test('parseLogGraph：解析出父提交、装饰与每条存档的增删行', () => {
  const raw = [
    '\x1eabc111\x1fa1\x1fdef222 999888\x1f甲\x1f2026-12-01T10:00:00+08:00\x1fHEAD -> main, origin/main\x1f合并实验分支',
    ' 2 files changed, 7 insertions(+), 1 deletion(-)',
    '\x1edef222\x1fd1\x1f\x1f乙\x1f2026-11-30T10:00:00+08:00\x1f\x1f初始提交',
    '',
  ].join('\n')
  const commits = parseLogGraph(raw)
  assert.equal(commits.length, 2)
  assert.deepEqual(commits[0].parents, ['def222', '999888'])
  assert.equal(commits[0].subject, '合并实验分支')
  assert.equal(commits[0].files, 2)
  assert.equal(commits[0].adds, 7)
  assert.equal(commits[0].dels, 1)
  assert.match(commits[0].decor, /HEAD -> main/)
  assert.deepEqual(commits[1].parents, [])
  assert.equal(commits[1].files, 0)
})

test('graph：两条世界线 + WIP 节点 + 主线固定左轨', async () => {
  const root = makeRepo()
  try {
    commit(root, 'a.txt', 'one\n', '第一次存档')
    gitSync(root, ['checkout', '-q', '-b', 'try-ui'])
    commit(root, 'ui.txt', 'ui\n', '实验：加界面')
    gitSync(root, ['checkout', '-q', 'master'].concat([]))
    // 兼容 default branch 叫 main 的 git 版本
    try { gitSync(root, ['checkout', '-q', 'master']) } catch { gitSync(root, ['checkout', '-q', 'main']) }
    commit(root, 'b.txt', 'two\n', '主线继续')
    writeFile(root, 'draft.txt', '未存档草稿\n')

    const { service } = makeService(root)
    const out = await service.graph(30, 'all')
    assert.ok(out.graph, 'graph 必须返回布局')
    assert.equal(out.graph.rows[0].kind, 'wip')
    assert.equal(out.graph.wip.changed >= 1, true)
    const names = out.graph.rows.filter(r => r.kind === 'commit').map(r => r.subject)
    assert.ok(names.includes('实验：加界面'), '默认显示全部分支')
    assert.ok(names.includes('主线继续'))
    // 主线（master/main）上的提交必须在 0 号轨道
    const primaryRow = out.graph.rows.find(r => r.isPrimary && r.subject === '主线继续')
    assert.ok(primaryRow)
    assert.equal(primaryRow.lane, 0)
    // 实验分支在右侧轨道
    const feature = out.graph.rows.find(r => r.subject === '实验：加界面')
    assert.ok(feature.lane > 0)
    assert.ok(out.graph.laneCount >= 2)
    assert.equal(out.heat.length, 21)

    const current = await service.graph(30, 'current')
    const curNames = current.graph.rows.filter(r => r.kind === 'commit').map(r => r.subject)
    assert.ok(!curNames.includes('实验：加界面'), '仅当前分支时不应出现别的世界线')
  } finally {
    cleanup(root)
  }
})

test('compareCommits / compareFile：任意两个存档之间的穿越对比', async () => {
  const root = makeRepo()
  try {
    commit(root, 'a.txt', 'one\n', '存档一')
    gitSync(root, ['tag', 'v1'])
    commit(root, 'a.txt', 'one\ntwo\n', '存档二')
    commit(root, 'b.txt', 'new\n', '存档三')
    const v1 = gitSync(root, ['rev-parse', 'v1']).trim()
    const head = gitSync(root, ['rev-parse', 'HEAD']).trim()

    const { service } = makeService(root)
    const out = await service.compareCommits(v1, head)
    assert.ok(!out.error, out.plain)
    const byPath = new Map(out.files.map(f => [f.path, f]))
    assert.equal(byPath.get('a.txt').adds, 1)
    assert.equal(byPath.get('a.txt').state, 'modified')
    assert.equal(byPath.get('b.txt').state, 'added')
    assert.equal(out.summary.files, 2)
    assert.equal(out.summary.adds, 2)

    const file = await service.compareFile(v1, head, 'a.txt')
    assert.ok(!file.error, file.plain)
    assert.match(file.text, /\+two/)
    assert.ok(file.hunks.length >= 1)

    const bad = await service.compareCommits('not-a-hash', head)
    assert.equal(bad.error, 'bad-hash')
  } finally {
    cleanup(root)
  }
})

test('restoreFile：单文件时光机还原旧内容，并在目标版本没有该文件时删除它', async () => {
  const root = makeRepo()
  try {
    commit(root, 'a.txt', 'old\n', '存档一')
    const first = gitSync(root, ['rev-parse', 'HEAD']).trim()
    commit(root, 'a.txt', 'new\n', '存档二')
    commit(root, 'later.txt', 'later\n', '存档三')

    const { service } = makeService(root)
    const back = await service.restoreFile(first, 'a.txt')
    assert.equal(back.ok, true)
    assert.equal(back.action, 'restored')
    assert.equal(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'old\n')

    // later.txt 在 first 那个存档里还不存在 → 还原 = 删除
    const gone = await service.restoreFile(first, 'later.txt')
    assert.equal(gone.ok, true)
    assert.equal(gone.action, 'removed')
    assert.equal(fs.existsSync(path.join(root, 'later.txt')), false)

    const escape = await service.restoreFile(first, '../../etc/passwd')
    assert.equal(escape.error, 'bad-path')
  } finally {
    cleanup(root)
  }
})

test('createTag / deleteTag：里程碑可打可删，非法名字被拦下', async () => {
  const root = makeRepo()
  try {
    commit(root, 'a.txt', 'one\n', '存档一')
    const head = gitSync(root, ['rev-parse', 'HEAD']).trim()
    const { service } = makeService(root)

    const made = await service.createTag(head, 'v1.0')
    assert.equal(made.ok, true)
    assert.equal(gitSync(root, ['tag', '-l']).trim(), 'v1.0')

    const g = await service.graph(10, 'all')
    assert.ok(g.tags.includes('v1.0'), '版本树应把里程碑带出来')
    const row = g.graph.rows.find(r => r.hash === head)
    assert.equal(row.badge.type, 'tag')

    const bad = await service.createTag(head, 'bad name')
    assert.equal(bad.error, 'bad-tag')
    const badDel = await service.deleteTag('not exists')
    assert.equal(badDel.error, 'bad-tag')

    const del = await service.deleteTag('v1.0')
    assert.equal(del.ok, true)
    assert.equal(gitSync(root, ['tag', '-l']).trim(), '')
  } finally {
    cleanup(root)
  }
})

test('log / graph / searchLog：插件自己的恢复点引用不会混进时间轴', async () => {
  const root = makeRepo()
  try {
    commit(root, 'a.txt', 'one\n', '真实存档一')
    commit(root, 'a.txt', 'one\ntwo\n', '真实存档二')

    // 造一枚"孤儿"恢复点：内容与真实历史无关，但被 refs/git-save-point/recoveries/* 引用。
    writeFile(root, 'ghost.txt', 'ghost-only-marker\n')
    gitSync(root, ['add', 'ghost.txt'])
    const tree = gitSync(root, ['write-tree']).trim()
    gitSync(root, ['reset', '-q'])
    fs.rmSync(path.join(root, 'ghost.txt'))
    const ghost = gitSync(root, ['commit-tree', tree, '-m', 'Git Save Point 安全回退点：AI 改码前自动保护点']).trim()
    gitSync(root, ['update-ref', 'refs/git-save-point/recoveries/test-ghost', ghost])
    // 草稿箱有独立页面，stash 提交也不该出现在版本树里。
    writeFile(root, 'stash-draft.txt', 'stash-only-marker\n')
    gitSync(root, ['stash', 'push', '-u', '-q', '-m', '现场收藏'])

    const { service } = makeService(root)
    const lg = await service.log(30, 'all')
    assert.equal(lg.commits.length, 2, '只应看到两条真实存档')
    assert.ok(!lg.commits.some(c => c.hash === ghost), '恢复点不应在时间轴里')

    const g = await service.graph(30, 'all')
    assert.equal(g.graph.laneCount, 1, '单线历史不应该被幽灵引用撑出多条泳道')
    assert.ok(!g.graph.rows.some(r => r.hash === ghost))

    const sl = await service.searchLog('ghost-only-marker', 30, 'all')
    assert.equal(sl.commits.length, 0, '代码考古也不应翻出插件内部恢复点')
    assert.ok(!g.graph.rows.some(r => /On .*: |WIP on /.test(r.subject || '')), '草稿箱提交不应出现在版本树里')
    const sl2 = await service.searchLog('stash-only-marker', 30, 'all')
    assert.equal(sl2.commits.length, 0, '代码考古也不应翻出草稿箱')
  } finally {
    cleanup(root)
  }
})

test('graph：非仓库目录返回结构化错误而不是抛异常', async () => {
  const dir = makePlainDir()
  try {
    const { service } = makeService(dir)
    const out = await service.graph(10, 'all')
    assert.equal(out.error, 'not-repo')
    assert.match(out.plain, /不是 Git 仓库/)
  } finally {
    cleanup(dir)
  }
})

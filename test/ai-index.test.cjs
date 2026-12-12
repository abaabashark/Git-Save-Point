'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const H = require('./helpers.cjs')

process.env.GIT_SAVE_POINT_NO_WATCH = '1'

async function setup(t) {
  const cwd = H.makeRepo()
  t.after(() => H.cleanup(cwd))
  const git = (...args) => H.gitSync(cwd, args)
  const write = (file, data) => H.writeFile(cwd, file, data)
  const read = file => fs.readFileSync(path.join(cwd, file))
  const hook = (name, data) => {
    git('config', 'core.hooksPath', '.git/hooks')
    fs.chmodSync(write('.git/hooks/' + name, '#!/bin/sh\n' + data + '\n'), 0o755)
  }
  write('a.txt', 'base\n')
  git('add', 'a.txt')
  git('commit', '-qm', 'base')
  const head = git('rev-parse', 'HEAD').trim()
  let tool, route
  const host = await import('../index.js')
  host.apply({
    workingDirectory: { defaultDirectory: cwd },
    sessions: { get: () => undefined },
    tools: { register: value => { tool = value } },
    connection: { fetch: { register: value => { route = value } } },
    effect: fn => t.after(fn()),
  })
  async function saveGroups(groups) {
    const proposal = await tool.execute({ action: 'propose_commits', groups }, {})
    assert.equal(proposal.ok, true, proposal.message)
    const response = await route.fetch({ json: async () => ({ action: 'applyCommitProposal', id: proposal.proposalId }) })
    return response.json()
  }
  const save = (...paths) => saveGroups([{ message: 'save selected', paths }])
  return { git, write, read, hook, head, save, saveGroups }
}

test('AI 分组仅提交所选文件，未选文件的独立暂存版本同时保存在真索引和保护点', async t => {
  const { git, write, read, head, save } = await setup(t)
  write('a.txt', 'INDEX-ONLY\n')
  git('add', 'a.txt')
  write('a.txt', 'base\n')
  write('b.txt', 'selected\n')
  const out = await save('b.txt')
  assert.equal(out.ok, true, JSON.stringify(out.failed))
  assert.equal(git('show', ':a.txt'), 'INDEX-ONLY\n')
  assert.equal(git('show', 'HEAD:a.txt'), 'base\n')
  assert.deepEqual(read('a.txt'), Buffer.from('base\n'))
  assert.equal(git('show', 'HEAD:b.txt'), 'selected\n')
  assert.equal(git('show', ':b.txt'), 'selected\n')
  assert.equal(git('rev-parse', 'HEAD^').trim(), head)
  assert.equal(git('show', out.recovery.ref + ':a.txt'), 'base\n')
  assert.equal(git('show', out.recovery.indexTree + ':a.txt'), 'INDEX-ONLY\n')
})

for (const problem of ['missing-file', 'rejected-commit', 'failed-backup']) {
  test('AI 分组失败后保留 HEAD、暂存区和工作区原内容 · ' + problem, async t => {
    const { git, write, read, head, save, hook } = await setup(t)
    write('a.txt', 'intermediate')
    git('add', 'a.txt')
    write('a.txt', 'final')
    write('b.txt', 'selected')
    if (problem === 'failed-backup') write('.git/git-save-point', 'blocked')
    if (problem === 'rejected-commit') hook('pre-commit', 'exit 1')
    const index = read('.git/index')
    const out = await save(problem === 'missing-file' ? 'gone.txt' : 'b.txt')
    assert.equal(out.ok, false)
    assert.equal(git('rev-parse', 'HEAD').trim(), head)
    assert.equal(git('show', ':a.txt'), 'intermediate')
    assert.deepEqual(read('a.txt'), Buffer.from('final'))
    assert.deepEqual(read('b.txt'), Buffer.from('selected'))
    assert.deepEqual(read('.git/index'), index)
    if (problem === 'failed-backup') {
      assert.match(out.message, /EEXIST|mkdir-failed/)
      assert.equal(git('for-each-ref', 'refs/git-save-point/recoveries'), '')
    }
  })
}

test('AI 分组按字面提交方括号和前导空格，不扩大路径选择', async t => {
  const { git, write, save } = await setup(t)
  for (const file of ['[id].js', 'i.js', 'd.js', ' 中文.txt', '中文.txt']) write(file, file)
  const out = await save('[id].js', ' 中文.txt')
  assert.equal(out.ok, true, JSON.stringify(out.failed))
  assert.deepEqual(git('diff-tree', '--no-commit-id', '-r', '-z', '--name-only', 'HEAD').split('\0').filter(Boolean).sort(),
    [' 中文.txt', '[id].js'])
})

test('AI 提交期间另一个 Git 进程暂存的文件不混入提交，也不会被旧索引覆盖', async t => {
  const { git, write, save, hook } = await setup(t)
  write('b.txt', 'selected')
  write('c.txt', 'concurrent')
  hook('pre-commit', 'unset GIT_INDEX_FILE\ngit add -- c.txt')
  const out = await save('b.txt')
  assert.equal(out.ok, true, JSON.stringify(out.failed))
  assert.equal(git('diff-tree', '--no-commit-id', '-r', '--name-only', 'HEAD'), 'b.txt\n')
  assert.equal(git('show', ':c.txt'), 'concurrent')
  assert.equal(git('diff', '--cached', '--name-only'), 'c.txt\n')
})

test('提交成功后所选路径已被重新暂存时，保留并发版本并报告本组已提交', async t => {
  const { git, write, save, hook } = await setup(t)
  write('a.txt', 'selected')
  hook('post-commit', 'unset GIT_INDEX_FILE\nprintf newer >a.txt\ngit add -- a.txt')
  const out = await save('a.txt')
  assert.equal(out.ok, false)
  assert.equal(out.completed.length, 1)
  assert.equal(out.remaining.length, 0)
  assert.equal(git('show', 'HEAD:a.txt'), 'selected')
  assert.equal(git('show', ':a.txt'), 'newer')
})

test('AI 分组拒绝覆盖目录指向的多个未选文件', async t => {
  const { git, head, write, save } = await setup(t)
  write('nested/first.txt', 'staged')
  git('add', 'nested/first.txt')
  write('nested/first.txt', 'later')
  write('nested/second.txt', 'other')
  const out = await save('nested')
  assert.equal(out.ok, false)
  assert.equal(git('rev-parse', 'HEAD').trim(), head)
  assert.equal(git('show', ':nested/first.txt'), 'staged')
})

test('多组 AI 存档期间出现合并状态，后续组不消费 MERGE_HEAD', async t => {
  const { git, head, write, read, hook, saveGroups } = await setup(t)
  write('b.txt', 'one')
  write('c.txt', 'two')
  hook('post-commit', 'git rev-parse HEAD^ > .git/MERGE_HEAD')
  const out = await saveGroups([{ message: 'one', paths: ['b.txt'] }, { message: 'two', paths: ['c.txt'] }])
  assert.equal(out.ok, false)
  assert.equal(out.completed.length, 1)
  assert.equal(out.remaining[0].message, 'two')
  assert.equal(read('.git/MERGE_HEAD').toString().trim(), head)
  assert.equal(git('rev-parse', 'HEAD^').trim(), head)
  assert.deepEqual(read('c.txt'), Buffer.from('two'))
})

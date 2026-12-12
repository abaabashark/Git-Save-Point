'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const H = require('./helpers.cjs')

test('真实 EOF 冲突按所选一侧的原始末尾换行写回和暂存，手改行不擅自截断', async t => {
  const root = H.makeRepo()
  let route, close
  t.after(() => { close?.(); H.cleanup(root) })
  const git = (...args) => H.gitSync(root, args)
  const fixtures = [
    // Git 会给无换行的末行补上换行，以便在下一行放置分隔符或结束标记。
    { file: 'ours.txt', choice: 'ours', eol: '\n', ours: 'mine', theirs: 'side\n', want: 'mine' },
    { file: 'theirs.txt', choice: 'theirs', eol: '\r\n', ours: 'mine\r\n', theirs: 'side', want: 'side' },
    { file: 'both.txt', choice: 'both', eol: '\r\n', ours: 'mine', theirs: 'side', want: 'mine\r\nside' },
    { file: 'newline.txt', choice: 'theirs', eol: '\n', ours: 'mine', theirs: 'side\n', want: 'side\n' },
    { file: 'edited.txt', choice: 'ours', eol: '\n', ours: 'mine', theirs: 'side\n', want: 'edited\n' },
  ]
  function commit(side) {
    for (const f of fixtures) H.writeFile(root, f.file, 'top' + f.eol + (f[side] ?? 'base' + f.eol))
    git('add', '-A')
    git('commit', '-qm', side)
  }
  commit('base')
  const branch = git('branch', '--show-current').trim()
  git('checkout', '-qb', 'peer')
  commit('theirs')
  git('checkout', '-q', branch)
  commit('ours')
  assert.throws(() => git('merge', 'peer'))
  const read = file => fs.readFileSync(path.join(root, file))
  H.writeFile(root, 'edited.txt', read('edited.txt').toString().replace('mine', 'edited'))

  const host = await import('../index.js')
  host.apply({
    sessions: { get() {} }, workingDirectory: { defaultDirectory: root },
    connection: { fetch: { register(r) { route = r } } },
    tools: { register() {} }, effect(fn) { close = fn() }, on() {},
  })
  for (const f of fixtures) {
    assert.equal(git('show', ':2:' + f.file), 'top' + f.eol + f.ours)
    assert.equal(git('show', ':3:' + f.file), 'top' + f.eol + f.theirs)
    const action = f.choice === 'both' ? 'resolveConflict' : 'resolveAllConflicts'
    const response = await route.fetch({ json: async () => ({ action, path: f.file, blockId: 0, choice: f.choice }) })
    const out = await response.json()
    assert.equal(out.ok, true, out.message)
  }
  assert.equal(git('ls-files', '-u'), '')
  const tree = git('write-tree').trim()
  for (const f of fixtures) {
    const expected = 'top' + f.eol + f.want
    assert.deepEqual(read(f.file), Buffer.from(expected), f.file)
    assert.equal(git('show', tree + ':' + f.file), expected, f.file)
  }
})

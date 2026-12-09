// 代码内容考古：git log -S <keyword> 的行为封装。
// 只关心「哪个存档让关键词出现次数发生变化」，不返回补丁正文。
const test = require('node:test')
const assert = require('node:assert/strict')
const H = require('./helpers.cjs')
const { createGitExecutor } = require('../lib/git-exec.cjs')
const { createRepository } = require('../lib/repository.cjs')
const { createGitSavePointService } = require('../lib/service.cjs')

function open(root) {
  const executor = createGitExecutor({ spawn: H.nodeSpawn, cwd: root })
  const repository = createRepository({ executor })
  return createGitSavePointService({ executor, repository })
}

test('代码检索：git log -S 找出真正改动过关键词的存档', { skip: !H.hasGit() }, async t => {
  const root = H.makeRepo()
  t.after(() => H.cleanup(root))
  H.gitSync(root, ['config', 'user.email', 'test@git-save-point.dev'])
  H.gitSync(root, ['config', 'user.name', 'GSP Tester'])

  H.writeFile(root, 'src/config.js', "const API_URL = 'dev'\n")
  H.gitSync(root, ['add', '-A'])
  H.gitSync(root, ['commit', '-q', '-m', 'init config'])

  H.writeFile(root, 'src/config.js', "const API_URL = 'prod'\nconst BACKUP_URL = API_URL\n")
  H.gitSync(root, ['add', '-A'])
  H.gitSync(root, ['commit', '-q', '-m', 'use prod endpoint'])

  H.writeFile(root, 'src/other.js', '// nothing here\n')
  H.gitSync(root, ['add', '-A'])
  H.gitSync(root, ['commit', '-q', '-m', 'add unrelated file'])

  const svc = open(root)
  const out = await svc.searchLog('API_URL', 20)
  assert.equal(out.ok, true)
  assert.equal(out.keyword, 'API_URL')
  assert.equal(out.commits.length, 2)
  assert.deepEqual(out.commits.map(c => c.subject), ['use prod endpoint', 'init config'])
  assert.deepEqual(out.hashes, out.commits.map(c => c.hash))
  assert.ok(out.commits[0].author, '提交应解析出作者')
  assert.ok(!out.commits.some(c => c.subject === 'add unrelated file'))

  const onlyNew = await svc.searchLog('nothing here', 20)
  assert.equal(onlyNew.commits.length, 1)
  assert.equal(onlyNew.commits[0].subject, 'add unrelated file')
})

test('代码检索：空关键词与无命中都返回空结果', { skip: !H.hasGit() }, async t => {
  const root = H.makeRepo()
  t.after(() => H.cleanup(root))
  H.writeFile(root, 'a.txt', 'hello\n')
  H.gitSync(root, ['add', '-A'])
  H.gitSync(root, ['commit', '-q', '-m', 'init'])

  const svc = open(root)
  const empty = await svc.searchLog('   ', 10)
  assert.equal(empty.ok, true)
  assert.deepEqual(empty.commits, [])
  assert.deepEqual(empty.hashes, [])

  const miss = await svc.searchLog('不存在的关键词-zzz', 10)
  assert.equal(miss.ok, true)
  assert.deepEqual(miss.commits, [])
  assert.deepEqual(miss.hashes, [])
})

test('代码检索：limit 与 scope=current 生效', { skip: !H.hasGit() }, async t => {
  const root = H.makeRepo()
  t.after(() => H.cleanup(root))
  H.writeFile(root, 'num.js', 'const MAGIC = 1\n')
  H.gitSync(root, ['add', '-A'])
  H.gitSync(root, ['commit', '-q', '-m', 'magic 1'])

  H.writeFile(root, 'num.js', 'const MAGIC = 1\nconst COPY = MAGIC\n')
  H.gitSync(root, ['add', '-A'])
  H.gitSync(root, ['commit', '-q', '-m', 'magic 2'])

  H.writeFile(root, 'num.js', 'const MAGIC = 1\nconst COPY = MAGIC\n// MAGIC\n')
  H.gitSync(root, ['add', '-A'])
  H.gitSync(root, ['commit', '-q', '-m', 'magic 3'])

  const svc = open(root)
  const limited = await svc.searchLog('MAGIC', 2)
  assert.equal(limited.commits.length, 2)
  assert.equal(limited.scope, 'all')

  const current = await svc.searchLog('MAGIC', 10, 'current')
  assert.equal(current.scope, 'current')
  assert.ok(current.commits.length >= 1)
})

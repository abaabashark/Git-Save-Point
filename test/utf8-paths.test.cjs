'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { PassThrough } = require('node:stream')
const { finished } = require('node:stream/promises')

for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) delete process.env[key]
process.env.GIT_CONFIG_NOSYSTEM = '1'
process.env.GIT_CONFIG_GLOBAL = process.platform === 'win32' ? 'NUL' : '/dev/null'
process.env.GIT_SAVE_POINT_NO_WATCH = '1'
const H = require('./helpers.cjs')

test('22 stdout 和 stderr 交错逐字节输出时，中文、四字节字符和 NUL 都完整', async t => {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() })
  t.mock.method(require('node:child_process'), 'spawn', () => child)
  // git-exec 在加载时捕获 spawn，隔离模拟对象和真实仓库用的执行器。
  const entry = require.resolve('../lib/git-exec.cjs')
  const original = require.cache[entry]
  delete require.cache[entry]
  t.after(() => {
    if (original) require.cache[entry] = original
    else delete require.cache[entry]
  })
  const result = require(entry).defaultSpawn(['git', 'ls-files', '-z'])
  const stdout = '稿件/中文🙂.md\0第二个.txt\0'
  const stderr = '警告：路径名含有🦊\n'
  const out = Buffer.from(stdout)
  const err = Buffer.from(stderr)
  // 直接写到已绑定 data 监听器的流，不依赖计时或操作系统的管道分块。
  for (let i = 0; i < Math.max(out.length, err.length); i++) {
    if (i < out.length) child.stdout.write(out.subarray(i, i + 1))
    if (i < err.length) child.stderr.write(err.subarray(i, i + 1))
  }
  child.stdout.end()
  child.stderr.end()
  await Promise.all([finished(child.stdout), finished(child.stderr)])
  child.emit('close', 0)
  assert.deepEqual(await result, { code: 0, stdout, stderr })
})

async function setup(t) {
  const cwd = H.makeRepo()
  t.after(() => H.cleanup(cwd))
  const host = await import('../index.js')
  let route
  host.apply({
    workingDirectory: { defaultDirectory: cwd },
    sessions: { get: () => undefined },
    connection: { fetch: { register: spec => { route = spec } } },
    effect: fn => t.after(fn()),
  })
  async function call(action, params = {}) {
    const response = await route.fetch({ json: async () => ({ action, ...params }) })
    const body = await response.json()
    assert.equal(body.ok, true, body.result?.raw || body.error?.message)
    return body
  }
  return { call, git: (...args) => H.gitSync(cwd, args), write: (file, data) => H.writeFile(cwd, file, data) }
}

test('22 两次长中文 Diff 的 18,000 行与原文逐行一致', async t => {
  const { call, git, write } = await setup(t)
  const path = '稿件.md'
  write(path, 'x\n')
  git('add', '-A')
  git('commit', '-qm', 'base')
  const lines = Array.from({ length: 18000 }, (_, i) => '这是逐行比对用的内容。没有表情也没有特殊编码。' + i)
  const content = lines.join('\n') + '\n'
  assert.equal(Buffer.byteLength(content), 1338890)
  write(path, content)
  for (let round = 1; round <= 2; round++) {
    const { diff } = await call('fileDiff', { path })
    const added = diff.hunks.flatMap(h => h.lines).filter(line => line.startsWith('+'))
    assert.equal(added.length, lines.length)
    lines.forEach((line, i) => assert.equal(added[i], '+' + line, `Diff #${round}, 第 ${i + 1} 行`))
  }
})

test('22 3,500 个中文路径在未跟踪、暂存、已跟踪和六次并发快照中逐项一致', async t => {
  const { call, git, write } = await setup(t)
  const files = Array.from({ length: 3500 }, (_, i) => '临时文件编号' + String(i).padStart(5, '0') + '的说明文档测试.md')
  for (const file of files) write(file, 'v1\n')
  function check(paths, phase) {
    const sorted = paths.slice().sort()
    assert.equal(sorted.length, files.length, phase)
    files.forEach((file, i) => assert.equal(sorted[i], file, `${phase} #${i}`))
  }
  const { snapshot } = await call('snapshot')
  check(snapshot.entries.map(e => e.path), 'untracked')
  assert.equal(snapshot.stats.adds, files.length)
  const selected = snapshot.entries[1750].path
  const staged = await call('execute', { actionKey: 'stage', input: { paths: [selected] }, confirmed: true })
  assert.equal(git('ls-files', '-z'), selected + '\0')
  check(staged.snapshot.entries.map(e => e.path), 'after staging')
  assert.deepEqual(staged.snapshot.entries.filter(e => e.staged).map(e => e.path), [selected])
  git('add', '-A')
  git('commit', '-qm', 'large repository')
  check((await call('snapshot')).snapshot.tracked, 'tracked')
  const all = await Promise.all(Array.from({ length: 6 }, () => call('snapshot')))
  all.forEach(({ snapshot }, i) => check(snapshot.tracked, `parallel #${i + 1}`))
})

'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const H = require('./helpers.cjs')
const { withPreviewIndex } = require('../lib/save-plan.cjs')
const { createGitExecutor } = require('../lib/git-exec.cjs')

test('预览清理会删掉只读的临时对象', async t => {
  const cwd = H.makeRepo()
  t.after(() => H.cleanup(cwd))
  let dir
  await withPreviewIndex(createGitExecutor({ cwd }), async ({ env }) => {
    dir = env.GIT_OBJECT_DIRECTORY
    // Git for Windows 把松散对象写成只读，Electron 自带 Node 的 rmSync 删它会 EPERM。
    const obj = path.join(dir, '4e', '40d383e2f62f0f3193fd32ab0ee8be1e6a3651')
    fs.mkdirSync(path.dirname(obj), { recursive: true })
    fs.writeFileSync(obj, 'object')
    fs.chmodSync(obj, 0o444)
  })
  assert.equal(fs.existsSync(dir), false)
})

test('清理失败不能让已完成的预览失败', async t => {
  const cwd = H.makeRepo()
  t.after(() => H.cleanup(cwd))
  let dir, out
  const realRm = fs.rmSync
  fs.rmSync = () => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }) }
  try {
    out = await withPreviewIndex(createGitExecutor({ cwd }), async ({ env }) => {
      dir = env.GIT_OBJECT_DIRECTORY
      return 'previewed'
    })
  } finally {
    fs.rmSync = realRm
  }
  assert.equal(out, 'previewed')
  H.cleanup(dir)
})

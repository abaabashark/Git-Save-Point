'use strict'
const path = require('path')
const { pathToFileURL } = require('url')
const H = require('../test/helpers.cjs')

;(async () => {
  const root = H.makeRepo()
  H.writeFile(root, '中文 文件.txt', 'hello\n')
  console.log('root =', root)
  console.log('files =', H.gitSync(root, ['status', '--porcelain']).trim())
  const mod = await import(pathToFileURL(path.join(__dirname, '..', 'index.js')).href)
  const routes = []
  const ctx = {
    sessions: { get: () => undefined },
    workingDirectory: { defaultDirectory: root },
    connection: { fetch: { register(spec) { routes.push(spec); return () => {} } } },
    effect(fn) { return fn() },
  }
  mod.apply(ctx, {})
  const res = await routes[0].fetch({ json: async () => ({ action: 'snapshot' }) })
  const body = await res.json()
  console.log('keys =', Object.keys(body))
  console.log('ok =', body.ok, 'cwd =', body.cwd)
  console.log('snapshot keys =', body.snapshot ? Object.keys(body.snapshot) : body)
  if (body.snapshot) {
    console.log('notRepo =', body.snapshot.notRepo, 'emptyRepo =', body.snapshot.emptyRepo)
    console.log('entries =', JSON.stringify(body.snapshot.entries && body.snapshot.entries.slice(0, 3)))
  }
  H.cleanup(root)
})().catch(e => { console.error('FATAL', e); process.exit(1) })

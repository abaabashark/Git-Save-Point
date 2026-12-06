'use strict'
// 用真实 index.js 走一遍「选择子目录仓库 → 再读快照」，确认宿主端是否真的切换。
// 不依赖 GUI：假 ctx 注册 fetch 路由，然后按前端的顺序发请求。
process.env.GIT_GUARD_NO_WATCH = '1'

const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const { execFileSync } = require('node:child_process')
const { pathToFileURL } = require('node:url')

const ENTRY = path.join(__dirname, '..', 'index.js')
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-switch-'))

function git(cwd, args) {
  execFileSync('git', args, { cwd, stdio: 'ignore', env: { ...process.env, LC_ALL: 'C' } })
}

function makeRepo(dir) {
  fs.mkdirSync(dir, { recursive: true })
  git(dir, ['init', '-q'])
  git(dir, ['config', 'user.email', 'a@b.c'])
  git(dir, ['config', 'user.name', 'T'])
  git(dir, ['config', 'commit.gpgsign', 'false'])
  fs.writeFileSync(path.join(dir, 'readme.txt'), 'hi\n')
  git(dir, ['add', '-A'])
  git(dir, ['commit', '-q', '-m', 'init'])
}

;(async () => {
  const outer = path.join(ROOT, 'outer')
  const inner = path.join(outer, 'inner')
  makeRepo(outer)
  makeRepo(inner)
  fs.writeFileSync(path.join(inner, 'inner-only.txt'), 'x\n')

  const mod = await import(pathToFileURL(ENTRY).href)
  const routes = []
  const ctx = {
    sessions: { get: () => undefined },
    workingDirectory: { defaultDirectory: outer },
    connection: { fetch: { register: spec => { routes.push(spec); return () => {} } } },
    effect: fn => fn(),
    get: () => undefined,
    on: () => () => {},
  }
  mod.apply(ctx, {})
  const call = async payload => {
    const res = await routes[0].fetch({ json: async () => payload })
    return res.json()
  }

  const before = await call({ action: 'snapshot' })
  const browsed = await call({ action: 'browse' })
  const picked = await call({ action: 'selectRepo', dir: inner })
  const after = await call({ action: 'snapshot' })

  console.log('outer =', outer)
  console.log('inner =', inner)
  console.log('---')
  console.log('snapshot before  root =', before.snapshot && before.snapshot.root)
  console.log('browse dirs      =', (browsed.dirs || []).map(d => d.name + (d.isRepo ? '(repo)' : '')).join(', '))
  console.log('selectRepo ok    =', picked.ok, '| cwd =', picked.cwd, '| snapshot.root =', picked.snapshot && picked.snapshot.root)
  console.log('snapshot after   root =', after.snapshot && after.snapshot.root)
  console.log('after entries    =', (after.snapshot.entries || []).map(e => e.path).join(', '))
  console.log('---')
  const ok = picked.ok && picked.snapshot && picked.snapshot.root === inner && after.snapshot.root === inner
  console.log(ok ? 'PASS 宿主切换生效' : 'FAIL 宿主没有切换')

  const back = await call({ action: 'selectRepo', dir: outer })
  const backSnap = await call({ action: 'snapshot' })
  console.log('回到根 root      =', backSnap.snapshot && backSnap.snapshot.root, '| 期望', outer)

  fs.rmSync(ROOT, { recursive: true, force: true })
  process.exit(ok ? 0 : 1)
})().catch(err => {
  console.error(err)
  process.exit(1)
})

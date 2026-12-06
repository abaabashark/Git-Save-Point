'use strict'
// 让 initRepo 支持“在指定子目录开启版本保护”。
const fs = require('node:fs')
const path = require('node:path')
const file = path.join(__dirname, '..', 'index.js')
let s = fs.readFileSync(file, 'utf8')

const oldCase = `      case 'initRepo': {
        const r = await GINTENT.initRepo(executor)
        hub.bump('init')
        const fresh = await service.snapshot()
        return { ok: r.ok, cwd, result: r, snapshot: fresh }
      }`
const newCase = `      case 'initRepo': {
        // 允许在选中的子目录里初始化：执行器换到那个目录，面板随之切过去。
        const wantDir = body && typeof body.dir === 'string' && body.dir ? path.resolve(body.dir) : ''
        if (wantDir && !insidePath(allowedRoot(sessionId), wantDir)) {
          return { ok: false, cwd, error: 'outside-root', message: '只能在工作区目录里初始化仓库' }
        }
        const targetCwd = wantDir || cwd
        const targetEntry = wantDir ? entryFor(targetCwd) : entry
        const r = await GINTENT.initRepo(targetEntry.executor)
        if (r.ok && wantDir) {
          dirSelections.set(sessionId || '', targetCwd)
          targetEntry.hub.bump('init')
        } else {
          hub.bump('init')
        }
        const fresh = await targetEntry.service.snapshot()
        return { ok: r.ok, cwd: r.ok && wantDir ? targetCwd : cwd, result: r, snapshot: fresh }
      }`

if (!s.includes(oldCase)) throw new Error('initRepo case not found')
s = s.replace(oldCase, newCase)
fs.writeFileSync(file, s)
console.log('initRepo patched')

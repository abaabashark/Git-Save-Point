const fs = require('fs')

// ① service 补 require
{
  const p = 'lib/service.cjs'
  let s = fs.readFileSync(p, 'utf8')
  s = s.replace("const fs = require('fs')\nconst { parseLog, parseLogGraph } = require('./git-model.cjs')",
    "const fs = require('fs')\nconst path = require('path')\nconst { parseLog, parseLogGraph, parseNumstat } = require('./git-model.cjs')")
  fs.writeFileSync(p, s, 'utf8')
  console.log('service require ok')
}

// ② index.js：log 支持 scope + 新增 6 条路由
{
  const p = 'index.js'
  let s = fs.readFileSync(p, 'utf8')
  const oldLogCase = /      case 'log': \{[\s\S]*?\n      \}\n/
  if (!oldLogCase.test(s)) throw new Error('log case not found')
  s = s.replace(oldLogCase, `      case 'log': {
        const log = await service.log(body.limit, body.scope === 'current' ? 'current' : 'all')
        return { ok: true, cwd, log }
      }
      case 'graph': {
        const graph = await service.graph(body.limit, body.scope === 'current' ? 'current' : 'all')
        return { ok: !graph.error, cwd, graph }
      }
      case 'compareCommits': {
        const compare = await service.compareCommits(body.from, body.to)
        return { ok: !compare.error, cwd, compare }
      }
      case 'compareFile': {
        const file = await service.compareFile(body.from, body.to, String(body.path ?? ''))
        return { ok: !file.error, cwd, file }
      }
      case 'restoreFile': {
        const hash = String(body.hash ?? '')
        const filePath = String(body.path ?? '')
        // 单文件时光机也会覆盖用户当前内容：先拍安全恢复点
        const protect = await GINTENT.makeRecovery(executor, { label: '还原文件前：' + filePath })
        const restored = await service.restoreFile(hash, filePath)
        try { service.pushSnapshot('after-restore-file') } catch { /* best effort */ }
        const fresh = await service.snapshot()
        return {
          ok: !!restored.ok, cwd, restored, snapshot: fresh,
          recoveryId: protect && protect.recovery ? protect.recovery.id : null,
        }
      }
      case 'createTag': {
        const tag = await service.createTag(String(body.hash ?? ''), String(body.name ?? ''))
        try { service.pushSnapshot('after-tag') } catch { /* best effort */ }
        return { ok: !!tag.ok, cwd, tag }
      }
      case 'deleteTag': {
        const tag = await service.deleteTag(String(body.name ?? ''))
        try { service.pushSnapshot('after-untag') } catch { /* best effort */ }
        return { ok: !!tag.ok, cwd, tag }
      }
`)
  fs.writeFileSync(p, s, 'utf8')
  console.log('index routes ok')
}

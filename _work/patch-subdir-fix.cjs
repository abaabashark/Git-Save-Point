'use strict'
// 修正：browse/selectRepo 被误插到 Agent 工具的 switch 里，挪回 handleApi。
const fs = require('node:fs')
const path = require('node:path')
const file = path.join(__dirname, '..', 'index.js')
let s = fs.readFileSync(file, 'utf8')

const start = s.indexOf("      switch (action) {\n        case 'browse': {")
if (start < 0) throw new Error('misplaced block not found')
const endMarker = "      case 'snapshot': {"
const end = s.indexOf(endMarker, start)
if (end < 0) throw new Error('snapshot reset marker not found')
const block = s.slice(start, end)
// 还原成原来的 switch 开头
s = s.slice(0, start) + "      switch (action) {\n" + s.slice(end)

// 插到 handleApi 的 snapshot 分支之前（用带 hub.version 的特征做锚点）
const apiAnchor = `      case 'snapshot': {
        const snapshot = await service.snapshot()
        return { ok: true, cwd, snapshot, version: hub.version(), config: configFor(cwd) }
      }`
if (!s.includes(apiAnchor)) throw new Error('handleApi snapshot anchor not found')
const moved = block
  .replace("      switch (action) {\n        case 'browse': {", "      case 'browse': {")
  .trimEnd()
s = s.replace(apiAnchor, moved + '\n' + apiAnchor)

fs.writeFileSync(file, s)
console.log('browse/selectRepo moved into handleApi')

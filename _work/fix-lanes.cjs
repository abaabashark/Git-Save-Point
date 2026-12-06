const fs = require('fs')
const p = 'lib/git-graph.cjs'
let s = fs.readFileSync(p, 'utf8')
const oldBlock = `    let lane = -1
    for (let i = 0; i < lanes.length; i++) {
      if (lanes[i] && lanes[i].expect === c.hash) { lane = i; break }
    }
    if (lane < 0 && isPrimary && reserveLane0) lane = 0
    if (lane < 0) {`
const newBlock = `    let lane = -1
    if (isPrimary && reserveLane0) {
      // 主线提交无论被多少条支线"期待"，都必须落回 0 号轨道
      lane = 0
    } else {
      for (let i = 0; i < lanes.length; i++) {
        if (lanes[i] && lanes[i].expect === c.hash) { lane = i; break }
      }
    }
    if (lane < 0) {`
if (!s.includes(oldBlock)) throw new Error('lane block not found')
s = s.replace(oldBlock, newBlock)

const anchor = `    if (!lanes[lane]) lanes[lane] = { expect: null }`
const add = `    if (!lanes[lane]) lanes[lane] = { expect: null }
    // 其它轨道若也在等这条提交（分叉后并回主线的情形），一并解约，避免轨道被永久占住
    for (let i = 0; i < lanes.length; i++) {
      if (i !== lane && lanes[i] && lanes[i].expect === c.hash) lanes[i].expect = null
    }`
if (!s.includes(anchor)) throw new Error('anchor not found')
s = s.replace(anchor, add)
fs.writeFileSync(p, s, 'utf8')
console.log('patched assignLanes')

const fs = require('fs')

let c = fs.readFileSync('client.js', 'utf8')
const from = `          edges.push({
            from: r.hash, to: p, kind,`
if (!c.includes(from)) throw new Error('edge anchor miss')
c = c.replace(from, `          edges.push({
            from: r.hash, to: p, kind,
            fromLane: r.lane, toLane: to.lane,`)
fs.writeFileSync('client.js', c, 'utf8')

let t = fs.readFileSync('test/git-graph-ui.test.cjs', 'utf8')
t = t.replace(`  const cross = laid.edges.find(e => e.kind === 'normal' && e.toLane !== e.fromLane)`,
  `  const cross = laid.edges.find(e => e.from === 'a' && e.to === 'b')
  assert.equal(cross.fromLane, 0)
  assert.equal(cross.toLane, 1)`)
t = t.replace(`  assert.match(wipText, /WIP/)`, `  assert.match(wipText, /进行中/)`)
fs.writeFileSync('test/git-graph-ui.test.cjs', t, 'utf8')
console.log('ok')

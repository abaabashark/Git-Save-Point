const fs = require('fs')
const p = 'test/recovery-purity.test.cjs'
let s = fs.readFileSync(p, 'utf8')
s = s.replace(`  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(out.reason, 'saved')
  assert.match(out.recovery.ref, /^refs\\/git-guard\\/recoveries\\//)`,
`  assert.equal(out.ok, true, JSON.stringify(out))
  assert.ok(out.recovery, '应产出恢复点')
  assert.equal(out.recovery.kind, 'tree')
  assert.match(out.recovery.ref, /^refs\\/git-guard\\/recoveries\\//)`)
s = s.replace(`  assert.ok(applied.recoveryId, '还原前必须先留下恢复点')`,
`  assert.ok(applied.protectedId, '还原前必须先留下恢复点')`)
s = s.replace(`  assert.match(H.gitSync(root, ['status', '--porcelain']), /later\\.txt?|^ D later\\.txt| D later\\.txt/m)`,
`  assert.match(H.gitSync(root, ['status', '--porcelain']), /later\\.txt/)`)
fs.writeFileSync(p, s, 'utf8')
console.log('patched')

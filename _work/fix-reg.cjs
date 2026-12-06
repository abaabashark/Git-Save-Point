const fs = require('fs')
const p = 'lib/intent.cjs'
let s = fs.readFileSync(p, 'utf8')
const before = s

// ① makeRecovery 自己登记到清单（否则恢复点只存在于 ref 里，面板看不到）
const oldRet = `    return {
      ok: true,
      recovery: {
        id, kind: 'tree', ref, commit, tree,
        label: label || '',
        createdAt: Date.now(),
      },
    }`
const newRet = `    const recovery = {
      id, kind: 'tree', ref, commit, tree,
      label: label || '',
      createdAt: Date.now(),
    }
    // 恢复点必须能被面板找到，否则用户没法"误操作恢复"。
    // 清单写失败不影响快照本身（ref 已经写好，仍可通过 ref 找回）。
    try {
      const all = await loadRecoveries(ex)
      all.push(recovery)
      await saveRecoveries(ex, all)
    } catch { /* 忽略清单写入失败 */ }
    return { ok: true, recovery }`
if (!s.includes(oldRet)) throw new Error('makeRecovery return block not found')
s = s.replace(oldRet, newRet)

// ② applyRecovery 不再重复登记
const oldPush = `  let protectedId = null
  if (protect.recovery) {
    protectedId = protect.recovery.id
    const all = await loadRecoveries(ex)
    all.push(protect.recovery)
    await saveRecoveries(ex, all)
  }`
const newPush = `  const protectedId = protect.recovery ? protect.recovery.id : null`
if (!s.includes(oldPush)) throw new Error('applyRecovery push block not found')
s = s.replace(oldPush, newPush)

fs.writeFileSync(p, s, 'utf8')
console.log('changed', before.length, '->', s.length)

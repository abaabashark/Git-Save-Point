'use strict'
// 检查：①中英字典键完全对齐；②源码里出现的每个文案 key 都有定义。
const fs = require('node:fs')
const path = require('node:path')
const ROOT = path.join(__dirname, '..')
const SRC = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')

const ReactStub = new Proxy({}, { get: () => function stub() { return null } })
let def = null
const window = { __ModuleLoader__: { load: d => { def = d } } }
new Function('window', 'require', 'document', SRC)(window, () => ReactStub, {
  hidden: false, addEventListener() {}, removeEventListener() {},
})
const mod = def.factory(() => ReactStub)
const DICTS = mod.__test.DICTS
const zh = Object.keys(DICTS.zh).sort()
const en = Object.keys(DICTS.en).sort()

const onlyZh = zh.filter(k => !(k in DICTS.en))
const onlyEn = en.filter(k => !(k in DICTS.zh))
console.log('zh keys:', zh.length, '| en keys:', en.length)
console.log('only zh:', onlyZh.length ? onlyZh : 'none')
console.log('only en:', onlyEn.length ? onlyEn : 'none')

// 收集源码中的所有文案 key
const used = new Set()
const re = /(?:fmt|tl|tr)\([^,]+,[^,]*?,\s*'([^']+)'/g
let m
while ((m = re.exec(SRC))) used.add(m[1])
// 多行写法：fmt(t,\n  'key'
const re2 = /(?:fmt|tl|tr)\(\s*[A-Za-z0-9_.]+,\s*(?:[A-Za-z0-9_.]+,\s*)?'([^']+)'/g
while ((m = re2.exec(SRC))) used.add(m[1])
// 三元：gitMode ? t('a.git') : t('a')
const re3 = /\bt\('([^']+)'\)/g
while ((m = re3.exec(SRC))) used.add(m[1])

const missing = []
for (const key of used) {
  if (!/^[a-z][A-Za-z0-9]*(\.[A-Za-z0-9]+)+$/.test(key)) continue
  if (!(key in DICTS.zh)) missing.push('zh:' + key)
  if (!(key in DICTS.en)) missing.push('en:' + key)
}
console.log('used keys:', used.size, '| missing:', missing.length ? missing : 'none')

// 双模式成对术语
const pairs = zh.filter(k => DICTS.zh[k + '.git'])
console.log('dual-mode pairs:', pairs.length)
const badPairs = pairs.filter(k => !DICTS.en[k + '.git'])
console.log('pairs missing en:', badPairs.length ? badPairs : 'none')

if (onlyZh.length || onlyEn.length || missing.length || badPairs.length) process.exitCode = 1

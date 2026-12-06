const fs = require('fs')
const src = fs.readFileSync('client.js', 'utf8')
let captured = null
const fakeWindow = { __ModuleLoader__: { load(payload) { captured = payload } } }
const fakeDocument = {}
const fakeReact = new Proxy({}, { get: () => () => null })
const req = (n) => { if (n === 'react') return fakeReact; throw new Error('unexpected require ' + n) }
new Function('window', 'require', 'document', src)(fakeWindow, req, fakeDocument)
if (!captured) throw new Error('module did not load')
console.log('module id:', captured.id)
const mod = captured.factory(req)
const t = mod.__test
const zh = t.DICTS.zh, en = t.DICTS.en
const patterns = [/fmt\(t,\s*'([^']+)'/g, /tl\(t,\s*gitMode,\s*'([^']+)'/g]
const keys = new Set()
for (const re of patterns) { let m; while ((m = re.exec(src))) keys.add(m[1]) }
for (const s of ['untracked','ignored','conflict','renamed','added','deleted','modified','changed']) keys.add('status.' + s)
for (const a of ['quickSave','save','revert','branch','sync','stash','discard','restore','unstage','stage']) keys.add('actions.' + a)
keys.add('nav.files'); keys.add('nav.history'); keys.add('nav.stash'); keys.add('nav.recovery')
for (const k of ['plain','git','plainHint','gitHint']) keys.add('mode.' + k)
const missZh = [...keys].filter(k => typeof zh[k] !== 'string')
const missEn = [...keys].filter(k => typeof en[k] !== 'string')
const zhOnly = Object.keys(zh).filter(k => !(k in en))
const enOnly = Object.keys(en).filter(k => !(k in zh))
console.log('used:', keys.size, 'zh:', Object.keys(zh).length, 'en:', Object.keys(en).length)
console.log('missing zh:', missZh)
console.log('missing en:', missEn)
console.log('zh-only:', zhOnly, 'en-only:', enOnly)
console.log('tl:', ['actions.save','tree.viewChanged','nav.stash','recovery.title','branch.mode.save'].map(k => [k, t.tl(zh, true, k), t.tl(zh, false, k)].join(' | ')))

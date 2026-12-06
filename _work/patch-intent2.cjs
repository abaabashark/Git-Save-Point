const fs = require('fs')
const p = 'lib/intent.cjs'
let s = fs.readFileSync(p, 'utf8')

s = s.replace(`  pull:        { id: 'pull',        label: '拉取远程更新',               gitLabel: 'Pull',               hint: '把远程的新存档拉到本地' },`,
`  pull:        { id: 'pull',        label: '拉取远程更新',               gitLabel: 'Pull',               hint: '把远程的新存档拉到本地' },
  setRemote:   { id: 'setRemote',   label: '绑定远程仓库',               gitLabel: 'Remote add / set-url', hint: '给本地仓库指定一个上传/拉取的目标地址' },`)

s = s.replace(`  pull:        { cmd: 'git pull --rebase', teach: 'pull 拉取远程更新并变基到本地存档之后' },`,
`  pull:        { cmd: 'git pull --rebase', teach: 'pull 拉取远程更新并变基到本地存档之后' },
  setRemote:   { cmd: 'git remote add origin <地址>', teach: 'remote 给仓库记下远端地址；之后 push/pull 就知道该传到哪' },`)

s = s.replace(`    case 'setIdentity': {`, `    case 'setRemote': {
      const url = (input.url && String(input.url).trim()) || ''
      if (!url || !REMOTE_URL_RE.test(url)) return need(action, 'need-remote', ['url'], NL_ACTIONS.setRemote.label)
      const name = (input.name && String(input.name).trim()) || 'origin'
      const exists = ((snap && snap.remotes) || []).some(r => r && r.name === name)
      const steps = exists
        ? [{ args: ['remote', 'set-url', name, url], display: \`git remote set-url \${name} \${quoteIfNeeded(url)}\` }]
        : [{ args: ['remote', 'add', name, url], display: \`git remote add \${name} \${quoteIfNeeded(url)}\` }]
      return {
        action, ok: true, title: NL_ACTIONS.setRemote.label, titleGit: steps[0].display,
        steps, scripts: steps.map(x => x.display), destructive: false, paths: [], input, remoteName: name, url,
      }
    }
    case 'setIdentity': {`)

s = s.replace(`const HASH_RE = /^[0-9a-f]{4,40}$/i`,
`const HASH_RE = /^[0-9a-f]{4,40}$/i
// 远程地址：https / ssh / git@host:path / 本地路径（含 Windows 盘符）都算合法
const REMOTE_URL_RE = /^(https?:\\/\\/|ssh:\\/\\/|git:\\/\\/|file:\\/\\/|git@[^:]+:|[A-Za-z]:[\\\\/]|\\/|[^\\s]+\\/)[^\\s]+$/`)

fs.writeFileSync(p, s, 'utf8')
console.log('intent setRemote added')

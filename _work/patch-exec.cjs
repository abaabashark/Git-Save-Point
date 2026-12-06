const fs = require('fs')
const p = 'lib/git-exec.cjs'
let s = fs.readFileSync(p, 'utf8')

// 1) translateGitError 透出 needsConfig
s = s.replace(`      return { kind: rule.kind, plain: rule.plain, hint: rule.hint, commands: rule.commands.slice() }`,
`      return {
        kind: rule.kind, plain: rule.plain, hint: rule.hint, commands: rule.commands.slice(),
        ...(rule.needsConfig ? { needsConfig: rule.needsConfig } : {}),
      }`)

// 2) GitError 携带 needsConfig
s = s.replace(`    this.commands = fields.commands || []`,
`    this.commands = fields.commands || []
    this.needsConfig = fields.needsConfig || null`)

// 3) run() 把 needsConfig 传进 GitError
s = s.replace(`      commands: t.commands,
      raw: t.raw !== undefined ? t.raw : combined,`,
`      commands: t.commands,
      needsConfig: t.needsConfig || null,
      raw: t.raw !== undefined ? t.raw : combined,`)

// 4) 每次调用可覆盖 env（恢复点快照需要临时 GIT_INDEX_FILE）
s = s.replace(`    return spawn(argv, { cwd: opts.cwd || cwd, env: BASE_ENV })`,
`    // opts.env 叠加在 BASE_ENV 之上：恢复点快照用临时 GIT_INDEX_FILE，绝不碰用户暂存区。
    return spawn(argv, { cwd: opts.cwd || cwd, env: { ...BASE_ENV, ...(opts.env || {}) } })`)

fs.writeFileSync(p, s, 'utf8')
console.log('git-exec patched')

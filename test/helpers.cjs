'use strict'
// Test-only helpers: temp repos + a bare-Node spawn adapter that git-exec.js
// also uses by default. Keep production code out of this file.

const { spawn, spawnSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const ENV_BASE = { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0' }

/** Bare-Node spawn adapter: argv[0] is the executable. Resolves {code, stdout, stderr}. */
function nodeSpawn(argv, opts = {}) {
  if (opts.input !== undefined || opts.onStdout) {
    return require('../lib/git-exec.cjs').defaultSpawn(argv, opts)
  }
  return new Promise((resolve, reject) => {
    if (!Array.isArray(argv) || argv.length === 0) {
      reject(new TypeError('nodeSpawn: argv must be a non-empty array'))
      return
    }
    const child = spawn(argv[0], argv.slice(1), {
      cwd: opts.cwd,
      env: { ...ENV_BASE, ...(opts.env || {}) },
      windowsHide: true,
    })
    const cap = opts.maxChars || 32 * 1024 * 1024
    let stdout = ''
    let stderr = ''
    let killed = false
    child.stdout.on('data', d => { stdout += d; if (stdout.length > cap) { killed = true; child.kill() } })
    child.stderr.on('data', d => { stderr += d; if (stderr.length > cap) { killed = true; child.kill() } })
    child.on('error', reject)
    child.on('close', code => {
      if (killed) { reject(new Error('git-save-point: output exceeded ' + cap + ' chars')); return }
      resolve({ code: code === null ? 1 : code, stdout, stderr })
    })
  })
}

/** Synchronous git for test setup only. Throws on failure. */
function gitSync(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: ENV_BASE })
  if (r.status !== 0) throw new Error('git ' + args.join(' ') + ' failed: ' + (r.stderr || ''))
  return r.stdout
}

/** Fresh temp git repo with local identity configured. */
function makeRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gsp-test-'))
  gitSync(root, ['init', '-q'])
  gitSync(root, ['config', 'user.email', 'test@git-save-point.dev'])
  gitSync(root, ['config', 'user.name', 'GSP Tester'])
  // 关闭换行符自动转换：断言按字节比较，不受宿主平台 autocrlf 影响。
  gitSync(root, ['config', 'core.autocrlf', 'false'])
  return root
}

/** Fresh temp directory with NO git repo inside. */
function makePlainDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'gsp-plain-'))
}

function writeFile(root, rel, content) {
  const abs = path.join(root, ...rel.split('/'))
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, content)
  return abs
}

function appendFile(root, rel, content) {
  const abs = path.join(root, ...rel.split('/'))
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.appendFileSync(abs, content)
}

function rmFile(root, rel) {
  fs.rmSync(path.join(root, ...rel.split('/')))
}

function cleanup(root) {
  try { fs.rmSync(root, { recursive: true, force: true }) } catch { /* best effort */ }
}

function hasGit() {
  try {
    const r = spawnSync('git', ['--version'], { encoding: 'utf8' })
    return r.status === 0 && /git version/i.test(r.stdout || '')
  } catch { return false }
}

/** Deterministic fake clock for watcher tests. */
function fakeClock() {
  let now = 0
  let next = 1
  const jobs = new Map()
  return {
    schedule(fn, ms) { const id = next++; jobs.set(id, { fn, at: now + ms }); return id },
    unschedule(id) { jobs.delete(id) },
    advance(ms) {
      const target = now + ms
      for (;;) {
        let earliestId = null
        let earliestAt = Infinity
        for (const [id, j] of jobs) {
          if (j.at <= target && j.at < earliestAt) { earliestAt = j.at; earliestId = id }
        }
        if (earliestId === null) break
        const j = jobs.get(earliestId)
        jobs.delete(earliestId)
        now = j.at // 执行时刻=计划时刻：嵌套调度按真实时间锚定
        j.fn()
      }
      now = target
    },
    pendingCount() { return jobs.size },
  }
}

module.exports = {
  nodeSpawn, gitSync, makeRepo, makePlainDir, writeFile, appendFile, rmFile,
  cleanup, hasGit, fakeClock,
}

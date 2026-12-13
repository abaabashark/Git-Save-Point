'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { PassThrough } = require('node:stream')
const { checkOperation, currentHead, git, indexPath } = require('./write-guard.cjs')
const { gitDirPath } = require('./storage-names.cjs')

async function branchOf(ex) {
  const sym = await ex.runSafe(['symbolic-ref', '-q', 'HEAD'])
  if (!sym.ok && sym.error?.code === 1) return null
  const ref = sym.stdout?.replace(/\r?\n$/, '')
  if (!sym.ok || !/^refs\/heads\/[^\0-\x20\x7f\ufffd]+$/.test(ref)) throw new Error('无法确认当前分支。')
  return ref
}

// 同一仓库的关联工作树共用分支，但 HEAD、索引及进行中的操作都属于各自的工作树。
async function location(ex) {
  const [branch, head, dir, index, root] = await Promise.all([
    branchOf(ex), currentHead(ex), gitDirPath(ex), indexPath(ex), git(ex, ['rev-parse', '--show-toplevel']),
  ])
  if (!branch || !dir) throw new Error('请切换到本地分支后重新生成存档方案。')
  return { branch, head, dir, index, root: root.replace(/\r?\n$/, '') }
}

function matches(a, b) {
  return ['branch', 'head', 'dir', 'index', 'root'].every(key => a[key] === b[key])
}

async function checkTarget(ex, target) {
  if (!matches(await location(ex), target)) throw new Error('工作树、分支或当前版本已变化，请重新检查。')
  checkOperation(target.dir)
}

// 引用事务在 prepare 成功后一直持锁，直到收到 commit 或 abort。
// 写入时显式指定完整分支、禁止解引用、比较旧 OID。即使 HEAD 漂移也不可能改写另一分支。
// 同步时只 verify HEAD（连同它指向的分支），锁内再次确认分支身份，直至真实索引替换完成。
async function transaction(ex, target, { env, hash, reason }, apply) {
  const input = new PassThrough()
  const args = ['update-ref', '--stdin']
  let command = 'verify HEAD ' + target.head
  if (hash) {
    const old = target.head || '0'.repeat(hash.length)
    command = ['update', target.branch, hash, old].join(' ')
    args.push('--no-deref', '-m', reason)
  }
  input.write('start\n' + command + '\nprepare\n')
  let reply = ''
  let task, failure
  const result = await ex.runSafe(args, {
    env, input,
    onStdout(chunk) {
      reply += chunk.toString('ascii')
      if (task || !reply.endsWith('prepare: ok\n')) return
      task = checkTarget(ex, target).then(apply).then(
        () => input.end(hash ? 'commit\n' : 'abort\n'),
        error => { failure = error; input.end('abort\n') },
      )
    },
  })
  await task
  if (failure) throw failure
  if (!result.ok) throw result.error
  if (!task || !reply.endsWith(hash ? 'commit: ok\n' : 'abort: ok\n')) throw new Error('无法确认 Git 引用事务结果。')
}

async function config(ex, key, bool = false) {
  const result = await ex.runSafe(['config', ...(bool ? ['--bool'] : []), '--get', key])
  if (result.ok) return result.stdout.trim()
  if (result.error.code !== 1) throw result.error
}

// commit-tree 只创建不可变对象。按 git commit -m 的顺序运行钩子并保留签名、说明清理和拒绝语义。
// 私有说明文件与私有索引同行，避免另一个进程的 COMMIT_EDITMSG 覆盖本组说明。
async function publish(ex, target, message, opts) {
  const [ident, cleanup, sign] = await Promise.all([
    ex.run(['var', 'GIT_AUTHOR_IDENT']), config(ex, 'commit.cleanup'), config(ex, 'commit.gpgSign', true),
  ])
  const author = /^(.*) <([^>]*)> (\d+ [+-]\d+)$/.exec(ident.stdout.trim())
  if (!author) throw new Error('无法确认提交作者。')
  const env = { ...opts.env, GIT_EDITOR: ':', GIT_AUTHOR_NAME: author[1], GIT_AUTHOR_EMAIL: author[2], GIT_AUTHOR_DATE: '@' + author[3] }
  const hook = (name, ...args) => ['hook', 'run', '--ignore-missing', name, ...(args.length ? ['--', ...args] : [])]
  const file = path.join(path.dirname(env.GIT_INDEX_FILE), 'COMMIT_EDITMSG')
  if (cleanup && !['default', 'strip', 'whitespace', 'verbatim', 'scissors'].includes(cleanup)) {
    throw new Error('无法识别 Git 的 commit.cleanup 配置。')
  }
  await ex.run(hook('pre-commit'), { env })
  const clean = async (input, strip) => cleanup === 'verbatim' ? input
    : (await ex.run(['stripspace', ...(strip ? ['-s'] : [])], { input })).stdout
  fs.writeFileSync(file, await clean(message + '\n'), { flag: 'wx' })
  await ex.run(hook('prepare-commit-msg', file, 'message'), { env })
  await ex.run(hook('commit-msg', file), { env })
  const input = await clean(fs.readFileSync(file, 'utf8'), cleanup === 'strip')
  if (!input || input.includes('\0')) throw new Error('提交说明为空或包含无效字符。')
  if ((await git(ex, ['write-tree'], opts)).trim() !== target.tree) {
    throw new Error('Git 钩子改动了已审阅的提交树，请核对后重新生成方案。')
  }
  const args = ['commit-tree', target.tree]
  if (target.head) args.push('-p', target.head)
  if (sign === 'true') args.push('-S')
  const hash = (await ex.run(args, { env, input })).stdout.trim()
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash)) throw new Error('无法确认本组提交对象。')
  const reason = (target.head ? 'commit: ' : 'commit (initial): ') + input.split('\n')[0]
  await transaction(ex, target, { hash, reason, env })
  // 和 git commit 一样，post-commit 的退出码不能撤销成功的引用更新。
  await ex.runSafe(hook('post-commit'), { env })
  return hash
}

module.exports = { branchOf, location, matches, checkTarget, publish, transaction }

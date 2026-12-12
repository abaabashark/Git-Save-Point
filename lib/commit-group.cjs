'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { checkOperation, currentHead, git, indexPath, inventory, literal, pathsZ, validPath, withLockedIndex } = require('./write-guard.cjs')
const { parseNameStatusZ } = require('./git-model.cjs')

// 审阅时从索引识别配对，执行时只相信刚拍下的两棵树，不接受 AI 传入的旧路径。
async function attachRenames(ex, groups, recovery, reviewed = []) {
  const range = recovery ? [recovery.head, recovery.indexTree] : ['--cached']
  const raw = recovery && !recovery.head ? '' :
    await git(ex, ['diff', '-M', '--name-status', '-z', '--diff-filter=R', ...range, '--'])
  const renames = parseNameStatusZ(raw)
  const owners = new Map()
  for (const group of groups) {
    for (const p of group.paths) owners.set(p, group)
  }
  for (const group of reviewed) {
    const previous = new Map((group.renames || []).map(pair => [pair.path, pair.renameFrom]))
    for (const p of group.paths) {
      if (owners.has(p) && previous.get(p) !== renames.get(p)?.renameFrom) {
        throw new Error('重命名关系已变化，请重新检查存档方案：' + p)
      }
    }
  }
  for (const [path, { renameFrom }] of renames) {
    const group = owners.get(path)
    if (!group) continue
    if (!validPath(renameFrom)) throw new Error('无法确认重命名前的文件路径：' + path)
    if (owners.has(renameFrom) && owners.get(renameFrom) !== group) {
      throw new Error('一次重命名不能拆到两组，请放在同一组：' + renameFrom + ' → ' + path)
    }
    group.renames ||= []
    group.renames.push({ path, renameFrom })
  }
}

async function changed(ex, opts, tree, paths = []) {
  const args = ['diff', '--cached', '--no-renames', '--name-only', '-z']
  if (tree) args.push(tree)
  return pathsZ(await git(ex, [...args, '--', ...paths], opts))
}

function checkScope(names, selected) {
  for (const name of names) {
    if (!selected.has(name)) throw new Error('操作会影响未选择的文件：' + name)
  }
}

// 提交完成后才锁定真索引。在锁内从最新版本起步，只同步本组已提交路径；
// 其他进程已再次暂存这些路径时，保留对方的内容，绝不回填旧快照。
async function syncIndex(ex, selected, indexTree, hash, gitDir) {
  await withLockedIndex(ex, async env => {
    checkOperation(gitDir)
    const opts = { env }
    const paths = [...selected]
    if ((await changed(ex, opts, indexTree, paths)).size) {
      throw new Error('所选文件的暂存版本已变化，已保留新的暂存内容。')
    }
    const update = await changed(ex, opts, hash, paths)
    if (!update.size) return { ok: true }
    checkScope(update, selected)
    const before = (await git(ex, ['write-tree'], opts)).trim()
    await git(ex, ['restore', '--staged', '--source=' + hash, '--', ...update], opts)
    // 目录和文件互换时，即使是字面路径，Git 也可能移除父项或子项。
    checkScope(await changed(ex, opts, before), selected)
    return { ok: true }
  })
}

// 每组的 add、diff、commit 及 Git 钩子都使用独立索引。返回 null 表示没有
// 可提交的改动。commit 成功后即使同步真索引失败，也要从待执行队列移除此组。
async function commitGroup(ex, group, recovery, head) {
  const files = await inventory(ex)
  for (const p of group.paths) files.inspect(p)
  const scope = new Set(group.paths)
  const removed = []
  for (const { renameFrom } of group.renames || []) {
    if (!scope.has(renameFrom)) {
      scope.add(renameFrom)
      removed.push(renameFrom)
    }
  }
  const gitDir = (await git(ex, ['rev-parse', '--absolute-git-dir'])).replace(/\r?\n$/, '')
  if (!path.isAbsolute(gitDir) || gitDir.includes('\ufffd')) throw new Error('无法确认 Git 目录。')
  const index = await indexPath(ex)
  const tmp = index + '.gsp-' + randomUUID()
  const opts = { env: { ...literal, GIT_INDEX_FILE: tmp } }
  try {
    await git(ex, ['read-tree', head || '--empty'], opts)
    await ex.run(['add', '-A', '--', ...group.paths], opts)
    // 旧名可能已被另一个未跟踪文件占用。只从临时索引移除旧项，
    // 不读取或暂存该路径当前的磁盘内容。
    if (removed.length) await git(ex, ['rm', '--cached', '-f', '--', ...removed], opts)
    const selected = await changed(ex, opts, head)
    checkScope(selected, scope)
    if (!selected.size) return null
    if ((await changed(ex, opts, recovery.tree, group.paths)).size) {
      throw new Error('保护点建立后，所选文件已变化，请重新检查。')
    }
    if (fs.existsSync(index + '.lock') || (await changed(ex, { env: literal }, recovery.indexTree, [...scope])).size) {
      throw new Error('暂存区正在使用或所选文件的暂存版本已变化，请重新检查。')
    }
    const tree = (await git(ex, ['write-tree'], opts)).trim()
    if (await currentHead(ex) !== head) throw new Error('当前版本已变化，请重新检查。')
    checkOperation(gitDir)
    await ex.run(['commit', '-m', group.message], opts)
    let hash = ''
    try {
      const info = (await git(ex, ['log', '-1', '--format=%H%x00%P%x00%T'])).trim().split('\0')
      if (info[1] !== (head || '') || info[2] !== tree) throw new Error('提交结果与本组预期不一致。')
      hash = info[0]
      await syncIndex(ex, selected, recovery.indexTree, hash, gitDir)
      return { hash }
    } catch (error) {
      return { hash, error: '本组已提交，未同步暂存区，请检查后继续。' + error.message }
    }
  } finally {
    for (const file of [tmp, tmp + '.lock']) {
      try { fs.rmSync(file, { force: true }) } catch { /* 清理失败不能让下一次重复提交。 */ }
    }
  }
}

module.exports = { attachRenames, commitGroup }

'use strict'
// dsh-git-guard · web client (DeepSeek Harness).
// Registers a right-sidebar page (kind "git-guard"), its title, and a
// composer dock strip that surfaces pending changes. All data comes from
// the host plugin's /api/git-guard JSON API.
//
// Conventions (per DSH plugin practices):
// - No external deps: React comes from the module table, styles are inline
//   <style> elements scoped with .gg-* classes, all visible strings go
//   through the locale service.
// - Colours come from the DSH theme tokens (--dsw-alias-*), so the panel is
//   readable in both light and dark themes; only semantic status dots keep
//   fixed hues.

/* eslint-disable no-undef */
window.__ModuleLoader__.load({
  id: 'dsh-git-guard',
  factory(require) {
    const React = require('react')
    const { createElement: h, useState, useEffect, useMemo, useCallback, useRef } = React

    const NS = 'dsh-git-guard'
    const TAB_KIND = 'git-guard'
    const TAB_ID = 'dsh-git-guard'
    const API_PATH = '/api/git-guard'

    // ── locale dictionaries (mirrors locale/*.json panel keys) ────────────────
    // Keys ending in ".git" hold the command-mode wording of the same term;
    // helper tl() falls back to the plain wording when a twin is missing.
    const DICTS = {
      zh: {
        'tab.title': 'Git Guard',
        'guide.title': 'Git Guard',
        'guide.description': '可视化查看工作区变更：完整文件树、Diff、提交历史。新手模式用"存档/回档"的说法操作 Git；命令模式直接看真实 Git 命令与术语。',
        'banner.pending': 'Git Guard 检测到 {n} 个文件有变更',
        'banner.view': '查看变更',
        'common.loading': '加载中…',
        'common.refresh': '刷新',
        'common.error': '出错了',
        'common.retry': '重试',
        'common.close': '关闭',
        'common.cancel': '取消',
        'common.notRepoTitle': '当前目录还不是 Git 仓库',
        'common.notRepoBody': '开启版本保护后，Agent 的每次改动都可以存档、对比和撤销。',
        'common.initRepo': '开启版本保护',
        'common.noChanges': '工作区很干净，没有待处理的变更',
        'common.files': '共 {n} 个文件',
        'common.changedFiles': '待处理变更',
        'mode.plain': '自然语言',
        'mode.git': 'Git 命令',
        'mode.plainHint': '用存档/回档的语言操作，隐藏 Git 术语',
        'mode.gitHint': '显示真实 Git 命令与术语',
        'tree.viewAll': '完整工作树',
        'tree.viewAll.git': '工作树 · 全部文件',
        'tree.viewChanged': '只看变更',
        'tree.viewChanged.git': '仅变更文件',
        'tree.more': '点击加载目录内容…',
        'tree.empty': '没有可显示的文件',
        'tree.loading': '加载中…',
        'tree.dirStats': '',
        'status.modified': '已修改', 'status.added': '新增', 'status.deleted': '已删除',
        'status.untracked': '未跟踪', 'status.renamed': '重命名', 'status.conflict': '冲突',
        'status.ignored': '已忽略', 'status.changed': '有变更', 'status.clean': '无变更',
        'status.stagedTag': '已暂存', 'status.untrackedTag': '新文件',
        'status.branch': '分支', 'status.ahead': '领先远程 {n} 个提交', 'status.behind': '落后远程 {n} 个提交',
        'conflict.title': '检测到 {n} 个文件的内容冲突',
        'conflict.body': '冲突的意思：两个人（或两次操作）改了同一个文件的同一个位置，Git 不知道听谁的，把两份都保留了下来，等你拍板。这不是出错，文件都还在。',
        'conflict.steps': '怎么处理：① 点开带「冲突」标记的文件，找到黄色高亮的 <<<<<<< 到 >>>>>>> 区块；② 两份内容都看一眼，留下想要的（可以都留或改写），删掉标记行；③ 回来点「保存当前进度」，这次冲突就解决了。',
        'nav.files': '文件',
        'nav.files.git': '工作树 Worktree',
        'nav.history': '历史',
        'nav.history.git': '提交日志 Log',
        'nav.recovery': '恢复点',
        'nav.recovery.git': '恢复点 Recovery',
        'nav.stash': '草稿箱',
        'nav.stash.git': '草稿 Stash',
        'diff.back': '返回文件列表',
        'diff.stagedMode': '暂存区对比',
        'diff.worktreeMode': '工作区对比',
        'diff.binary': '二进制文件，无法显示文本对比',
        'diff.truncated': '文件过大，仅显示前 64KB',
        'diff.newFile': '全新文件，将整体加入存档',
        'diff.newFileTitle': '新文件全文（{n} 行）',
        'diff.ignored': '该文件被 .gitignore 忽略，不参与版本管理',
        'diff.empty': '没有可显示的差异',
        'diff.adds': '{n} 行新增', 'diff.dels': '{n} 行删除',
        'history.title': '提交历史',
        'history.title.git': '提交日志 git log',
        'history.empty': '还没有任何提交',
        'history.viewChanges': '改动明细',
        'history.you': '（你）',
        'history.loadingDetail': '正在读取改动…',
        'history.rollback': '回滚到此处',
        'history.rollback.git': 'checkout <hash> -- .',
        'history.rollbackSave': '回档并记为新存档',
        'history.rollbackSave.git': 'checkout + commit',
        'actions.save': '保存当前进度（存档）',
        'actions.save.git': '提交 Commit',
        'actions.quickSave': '快速存档',
        'actions.quickSave.git': '一键 Commit',
        'actions.revert': '撤销刚才的修改（回档）',
        'actions.revert.git': '还原 Restore',
        'actions.branch': '创建实验分支（开副本）',
        'actions.branch.git': '新建分支 checkout -b',
        'actions.sync': '同步到远程仓库',
        'actions.sync.git': '同步 pull + push',
        'actions.stash': '暂存当前草稿',
        'actions.stash.git': '暂存 stash push',
        'actions.stashPop': '取回草稿',
        'actions.stashPop.git': '取回 stash pop',
        'actions.discard': '丢弃选中修改',
        'actions.discard.git': '丢弃 restore',
        'actions.restore': '恢复选中文件',
        'actions.restore.git': '恢复 restore',
        'actions.unstage': '取消暂存选中',
        'actions.unstage.git': '取消暂存 unstage',
        'actions.stage': '暂存选中',
        'actions.stage.git': '暂存 stage',
        'actions.recoveries': '误操作恢复',
        'actions.recoveries.git': '恢复点 reflog',
        'actions.aiSuggest': 'AI 生成说明',
        'actions.aiSuggestHint': '根据本次变更内容自动生成一句提交说明',
        'actions.moreBranch': '分支操作',
        'branch.label': '当前分支',
        'branch.label.git': 'HEAD',
        'branch.select': '切换分支（切换世界线）',
        'branch.select.git': 'checkout',
        'branch.current': '（当前）',
        'branch.new': '新建分支',
        'branch.new.git': 'checkout -b',
        'branch.merge': '合并分支',
        'branch.merge.git': 'merge',
        'branch.delete': '删除分支',
        'branch.delete.git': 'branch -d',
        'branch.dirtyTitle': '切换前，工作区还有没存档的改动',
        'branch.dirtyBody': '{n} 个文件有改动。先决定这些改动怎么处理，再切到「{name}」。',
        'branch.cleanTitle': '准备切换到「{name}」',
        'branch.cleanBody': '工作区是干净的，可以直接切换。',
        'branch.mode.carry': '带着改动一起切过去',
        'branch.mode.carryHint': '最快；两边文件差异大时可能出现冲突',
        'branch.mode.stash': '先把改动收进草稿箱（推荐）',
        'branch.mode.stashHint': '切过去是干净的，原分支的改动随时能取回',
        'branch.mode.save': '先把改动存成一次存档',
        'branch.mode.saveHint': '把当前进度固定在原分支上，再切走',
        'params.message': '存档说明（留空自动生成）',
        'params.message.git': 'commit -m 说明',
        'params.stashMessage': '草稿备注（留空自动生成）',
        'params.branchName': '分支名',
        'params.branchName.git': 'branch 名',
        'params.branchPh': '例如 try-new-idea',
        'params.pickBranch': '选择分支',
        'params.files': '将作用于勾选的 {n} 个文件',
        'params.noFiles': '未勾选文件时将作用于全部改动',
        'params.needBranch': '请填写分支名',
        'params.needBranchPick': '请先选择分支',
        'params.force': '强制覆盖远程（--force-with-lease）',
        'params.input': '需要补充的信息',
        'params.identityName': '你的名字',
        'params.identityEmail': '你的邮箱',
        'config.title': '需要先完成这项设置',
        'config.apply': '保存并重试',
        'config.saving': '保存中…',
        'config.remoteName': '远程名字（默认 origin）',
        'config.remoteUrl': '远程仓库地址（例如 https://github.com/你/仓库.git）',
        'error.identityTitle': 'Git 还不知道该署谁的名字',
        'error.identityBody': '每次存档都要记下"谁改的"。填好名字和邮箱就能继续，只需设置一次（只影响当前仓库）。',
        'error.remoteTitle': '还没告诉 Git 往哪上传',
        'error.remoteBody': '填上远程仓库地址就能上传/拉取。地址通常以 .git 结尾，可以在 GitHub/Gitee 的仓库页面复制。',
        'confirm.title': '操作确认',
        'confirm.execute': '确认执行',
        'confirm.cancel': '再想想',
        'confirm.overwriteMsg': '输入框里已有说明，用 AI 生成的内容替换它吗？',
        'confirm.scriptsTitle': '即将执行的真实 Git 命令',
        'confirm.scriptsShow': '展开命令预览',
        'confirm.scriptsHide': '收起命令预览',
        'confirm.tutor': '这句话的意思',
        'confirm.needInfo': '还差一项信息：{what}',
        'result.ok': '已完成',
        'result.failed': '没有完成',
        'result.recoveryNote': '已自动创建安全回退点，可从「误操作恢复」找回。',
        'result.recoveryFailed': '注意：自动创建回退点失败，本次操作没有安全网。',
        'result.retry': '重试',
        'stash.title': '草稿箱',
        'stash.title.git': '草稿 Stash 列表',
        'stash.empty': '草稿箱是空的',
        'stash.hint': '存进来的改动会列在这里，随时能预览内容、取回或清理。',
        'stash.files': '{n} 个文件',
        'stash.preview': '看内容',
        'stash.preview.git': '预览 diff',
        'stash.pop': '取回并删除这条',
        'stash.pop.git': 'stash pop',
        'stash.apply': '取回（保留备份）',
        'stash.apply.git': 'stash apply',
        'stash.drop': '删掉这条草稿',
        'stash.drop.git': 'stash drop',
        'stash.loading': '读取草稿内容…',
        'stash.back': '返回草稿列表',
        'recovery.title': '安全回退点',
        'recovery.title.git': '恢复点 refs/git-guard',
        'recovery.empty': '暂无恢复点记录',
        'recovery.restore': '恢复到这个点',
        'recovery.restoring': '恢复中…',
        'recovery.label': '备注',
        'recovery.at': '创建于 {time}',
        'recovery.detail': '看包含的文件',
        'recovery.files': '{n} 个文件',
        'recovery.detailLoading': '读取恢复点内容…',
        'recovery.legacy': '旧版恢复点（stash 快照）',
        'initRepo.busy': '正在开启版本保护…',
        'done.selectedCleared': '',
      },
      en: {
        'tab.title': 'Git Guard',
        'guide.title': 'Git Guard',
        'guide.description': 'Visually inspect workspace changes: full file tree, diffs, commit history. Beginner mode drives Git with save/restore wording; command mode shows real Git commands and terms.',
        'banner.pending': 'Git Guard detected changes in {n} files',
        'banner.view': 'Review changes',
        'common.loading': 'Loading…',
        'common.refresh': 'Refresh',
        'common.error': 'Something went wrong',
        'common.retry': 'Retry',
        'common.close': 'Close',
        'common.cancel': 'Cancel',
        'common.notRepoTitle': 'This directory is not a Git repository yet',
        'common.notRepoBody': 'Turn on version protection so every agent change can be saved, compared, and undone.',
        'common.initRepo': 'Turn on version protection',
        'common.noChanges': 'Working tree is clean — nothing pending',
        'common.files': '{n} files',
        'common.changedFiles': 'Pending changes',
        'mode.plain': 'Natural language',
        'mode.git': 'Git commands',
        'mode.plainHint': 'Save/restore wording, Git jargon hidden',
        'mode.gitHint': 'Real Git terms and commands',
        'tree.viewAll': 'Full working tree',
        'tree.viewAll.git': 'worktree · all files',
        'tree.viewChanged': 'Changes only',
        'tree.viewChanged.git': 'changed files only',
        'tree.more': 'Click to load directory contents…',
        'tree.empty': 'No files to show',
        'tree.loading': 'Loading…',
        'tree.dirStats': '',
        'status.modified': 'Modified', 'status.added': 'Added', 'status.deleted': 'Deleted',
        'status.untracked': 'Untracked', 'status.renamed': 'Renamed', 'status.conflict': 'Conflict',
        'status.ignored': 'Ignored', 'status.changed': 'Changed', 'status.clean': 'Clean',
        'status.stagedTag': 'Staged', 'status.untrackedTag': 'New',
        'status.branch': 'Branch', 'status.ahead': '{n} commits ahead of remote', 'status.behind': '{n} commits behind remote',
        'conflict.title': '{n} file(s) have merge conflicts',
        'conflict.body': 'A conflict means two changes touched the same spot in one file. Git kept both versions and is waiting for you to decide. Nothing is lost — this is not an error.',
        'conflict.steps': 'How to fix: ① open the file(s) marked "Conflict" and find the highlighted <<<<<<< to >>>>>>> block; ② look at both versions, keep what you want (or rewrite), delete the marker lines; ③ come back and "Save progress" — done.',
        'nav.files': 'Files',
        'nav.files.git': 'Worktree',
        'nav.history': 'History',
        'nav.history.git': 'Log',
        'nav.recovery': 'Recovery',
        'nav.recovery.git': 'Recovery points',
        'nav.stash': 'Drafts',
        'nav.stash.git': 'Stash',
        'diff.back': 'Back to file list',
        'diff.stagedMode': 'Staged comparison',
        'diff.worktreeMode': 'Working-tree comparison',
        'diff.binary': 'Binary file — no text diff available',
        'diff.truncated': 'File too large — showing first 64KB only',
        'diff.newFile': 'Brand-new file — will be saved whole',
        'diff.newFileTitle': 'New file contents ({n} lines)',
        'diff.ignored': 'This file is ignored by .gitignore and not versioned',
        'diff.empty': 'No visible differences',
        'diff.adds': '{n} lines added', 'diff.dels': '{n} lines deleted',
        'history.title': 'Commit history',
        'history.title.git': 'git log',
        'history.empty': 'No commits yet',
        'history.viewChanges': 'Show changes',
        'history.you': '(you)',
        'history.loadingDetail': 'Loading changes…',
        'history.rollback': 'Roll back to this commit',
        'history.rollback.git': 'checkout <hash> -- .',
        'history.rollbackSave': 'Roll back and save as a new commit',
        'history.rollbackSave.git': 'checkout + commit',
        'actions.save': 'Save progress (checkpoint)',
        'actions.save.git': 'Commit',
        'actions.quickSave': 'Quick save',
        'actions.quickSave.git': 'Commit now',
        'actions.revert': 'Undo recent changes (revert)',
        'actions.revert.git': 'Restore',
        'actions.branch': 'Create experiment branch (copy)',
        'actions.branch.git': 'Branch (checkout -b)',
        'actions.sync': 'Sync with remote',
        'actions.sync.git': 'Pull + push',
        'actions.stash': 'Shelve current draft',
        'actions.stash.git': 'Stash push',
        'actions.stashPop': 'Take draft back',
        'actions.stashPop.git': 'Stash pop',
        'actions.discard': 'Discard selected changes',
        'actions.discard.git': 'Restore (discard)',
        'actions.restore': 'Restore selected files',
        'actions.restore.git': 'Restore',
        'actions.unstage': 'Unstage selected',
        'actions.unstage.git': 'Unstage',
        'actions.stage': 'Stage selected',
        'actions.stage.git': 'Stage',
        'actions.recoveries': 'Undo rescue',
        'actions.recoveries.git': 'Recovery points',
        'actions.aiSuggest': 'AI message',
        'actions.aiSuggestHint': 'Generate a commit message from the current changes',
        'actions.moreBranch': 'Branch actions',
        'branch.label': 'Branch',
        'branch.label.git': 'HEAD',
        'branch.select': 'Switch branch',
        'branch.select.git': 'checkout',
        'branch.current': '(current)',
        'branch.new': 'New branch',
        'branch.new.git': 'checkout -b',
        'branch.merge': 'Merge branch',
        'branch.merge.git': 'merge',
        'branch.delete': 'Delete branch',
        'branch.delete.git': 'branch -d',
        'branch.dirtyTitle': 'Unsaved changes — decide before switching',
        'branch.dirtyBody': '{n} files changed. Choose what to do with them, then switch to "{name}".',
        'branch.cleanTitle': 'Switching to "{name}"',
        'branch.cleanBody': 'The working tree is clean — you can switch directly.',
        'branch.mode.carry': 'Bring the changes along',
        'branch.mode.carryHint': 'Fastest; may conflict when branches differ a lot',
        'branch.mode.stash': 'Shelve them into drafts first (recommended)',
        'branch.mode.stashHint': 'Target branch stays clean; changes are one click away',
        'branch.mode.save': 'Save them as a checkpoint first',
        'branch.mode.saveHint': 'Fixes the current progress on this branch, then switches',
        'params.message': 'Checkpoint message (blank = auto)',
        'params.message.git': 'commit -m message',
        'params.stashMessage': 'Draft note (blank = auto)',
        'params.branchName': 'Branch name',
        'params.branchName.git': 'branch name',
        'params.branchPh': 'e.g. try-new-idea',
        'params.pickBranch': 'Pick a branch',
        'params.files': 'Will affect {n} selected files',
        'params.noFiles': 'No files selected — affects all changes',
        'params.needBranch': 'Please enter a branch name',
        'params.needBranchPick': 'Please pick a branch first',
        'params.force': 'Force overwrite remote (--force-with-lease)',
        'params.input': 'Needs more information',
        'params.identityName': 'Your name',
        'params.identityEmail': 'Your email',
        'config.title': 'One setting is needed first',
        'config.apply': 'Save and retry',
        'config.saving': 'Saving…',
        'config.remoteName': 'Remote name (default origin)',
        'config.remoteUrl': 'Remote URL (e.g. https://github.com/you/repo.git)',
        'error.identityTitle': 'Git does not know who you are yet',
        'error.identityBody': 'Every checkpoint records who made it. Set a name and email once (per repository) and continue.',
        'error.remoteTitle': 'Git does not know where to upload',
        'error.remoteBody': 'Add a remote URL to push and pull. It usually ends with .git — copy it from the GitHub/Gitee repository page.',
        'confirm.title': 'Confirm action',
        'confirm.execute': 'Execute',
        'confirm.cancel': 'Let me think',
        'confirm.overwriteMsg': 'The message box already has text — replace it with the AI suggestion?',
        'confirm.scriptsTitle': 'Real Git commands to run',
        'confirm.scriptsShow': 'Show command preview',
        'confirm.scriptsHide': 'Hide command preview',
        'confirm.tutor': 'What this means',
        'confirm.needInfo': 'Missing information: {what}',
        'result.ok': 'Done',
        'result.failed': 'Not completed',
        'result.recoveryNote': 'A safety snapshot was created — find it under "Undo rescue".',
        'result.recoveryFailed': 'Warning: creating the safety snapshot failed; this action has no safety net.',
        'result.retry': 'Retry',
        'stash.title': 'Drafts',
        'stash.title.git': 'Stash list',
        'stash.empty': 'The drafts box is empty',
        'stash.hint': 'Shelved changes show up here — preview, take back, or clear them anytime.',
        'stash.files': '{n} files',
        'stash.preview': 'Preview',
        'stash.preview.git': 'preview diff',
        'stash.pop': 'Take back and drop',
        'stash.pop.git': 'stash pop',
        'stash.apply': 'Take back (keep backup)',
        'stash.apply.git': 'stash apply',
        'stash.drop': 'Drop this draft',
        'stash.drop.git': 'stash drop',
        'stash.loading': 'Reading draft…',
        'stash.back': 'Back to drafts',
        'recovery.title': 'Safety snapshots',
        'recovery.title.git': 'recovery points',
        'recovery.empty': 'No snapshots recorded yet',
        'recovery.restore': 'Restore to this point',
        'recovery.restoring': 'Restoring…',
        'recovery.label': 'Note',
        'recovery.at': 'Created {time}',
        'recovery.detail': 'Show files',
        'recovery.files': '{n} files',
        'recovery.detailLoading': 'Reading snapshot…',
        'recovery.legacy': 'Legacy (stash) snapshot',
        'initRepo.busy': 'Enabling version protection…',
        'done.selectedCleared': '',
      },
    }

    // ── per-session snapshot store ───────────────────────────────────────────
    // Each chat session keeps its own snapshot/poll state, so concurrent
    // panels (or a session switch mid-poll) can never overwrite each other.
    const stores = new Map() // sessionId -> { snap, inflight, tick, listeners }
    const pollTimer = { id: 0 }

    function storeFor(sessionId) {
      const key = sessionId || ''
      let st = stores.get(key)
      if (!st) {
        st = { sessionId: key, snap: null, inflight: false, tick: 0, listeners: new Set() }
        stores.set(key, st)
      }
      return st
    }

    function notify(st) {
      st.tick += 1
      for (const fn of st.listeners) {
        try { fn(st.tick) } catch { /* listener errors must not break polling */ }
      }
    }

    async function api(sessionId, action, payload = {}) {
      const res = await fetch(API_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, sessionId: sessionId || '', ...payload }),
      })
      if (!res.ok) {
        return { ok: false, error: { code: 'http/' + res.status, message: 'HTTP ' + res.status } }
      }
      return res.json()
    }

    function makeApi(sessionId) {
      return (action, payload) => api(sessionId, action, payload)
    }

    async function refreshSnapshot(sessionId, reason = 'poll') {
      const st = storeFor(sessionId)
      if (st.inflight) return null
      st.inflight = true
      try {
        const out = await api(sessionId, 'snapshot')
        // 会话已切走：丢弃迟到的响应，避免写串另一个会话的状态。
        if (out && out.ok && stores.get(st.sessionId) === st) {
          st.snap = out.snapshot
          notify(st)
        }
        return out
      } catch (err) {
        return { ok: false, error: { code: 'network', message: String((err && err.message) || err) } }
      } finally {
        st.inflight = false
      }
    }

    function hasActiveListeners() {
      for (const st of stores.values()) if (st.listeners.size > 0) return true
      return false
    }

    function ensurePolling() {
      if (pollTimer.id) return
      pollTimer.id = setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return
        for (const st of stores.values()) {
          if (st.listeners.size > 0) refreshSnapshot(st.sessionId, 'poll')
        }
      }, 8000)
    }

    function stopPollingIfIdle() {
      if (hasActiveListeners()) return
      if (pollTimer.id) {
        clearInterval(pollTimer.id)
        pollTimer.id = 0
      }
    }

    function useGGStore(sessionId) {
      const [, force] = useState(0)
      const st = storeFor(sessionId)
      useEffect(() => {
        const cur = storeFor(sessionId)
        const fn = () => force(t => t + 1)
        cur.listeners.add(fn)
        ensurePolling()
        if (!cur.snap) refreshSnapshot(sessionId, 'mount')
        return () => {
          cur.listeners.delete(fn)
          stopPollingIfIdle()
        }
      }, [sessionId])
      return st
    }

    // ── small helpers ────────────────────────────────────────────────────────
    function fmt(t, key, vars) {
      let s
      try { s = t(key) } catch { s = undefined }
      if (typeof s !== 'string') s = key
      if (vars) {
        for (const [k, v] of Object.entries(vars)) s = s.split('{' + k + '}').join(String(v))
      }
      return s
    }

    /**
     * 双模式术语：gitMode 时优先取 "<key>.git"，缺失则回落 plain 文案，
     * 这样切换模式时按钮/标签/面板名全部同步变化，且永不显示裸 key。
     */
    function tl(t, gitMode, key, vars) {
      if (gitMode) {
        const gk = key + '.git'
        let g
        try { g = t(gk) } catch { g = undefined }
        if (typeof g === 'string' && g !== gk && g !== '') return fmt(t, gk, vars)
      }
      return fmt(t, key, vars)
    }

    function shortDate(iso) {
      if (!iso) return ''
      const d = new Date(iso)
      if (Number.isNaN(d.getTime())) return iso
      const now = new Date()
      const sameDay = d.toDateString() === now.toDateString()
      if (sameDay) {
        const mins = Math.max(1, Math.round((now.getTime() - d.getTime()) / 60000))
        if (mins < 60) return mins + 'm'
        return Math.round(mins / 60) + 'h'
      }
      const y = d.getFullYear() === now.getFullYear() ? '' : '/' + String(d.getFullYear()).slice(2)
      return (d.getMonth() + 1) + '/' + d.getDate() + y
    }

    const STATUS_ORDER = { conflict: 0, untracked: 1, modified: 2, added: 3, deleted: 4, renamed: 5, changed: 6, clean: 9, ignored: 10 }
    // 状态点/徽标保留固定色值（图形语义），文字与背景走主题变量。
    const STATE_COLOR = {
      modified: '#d29922', added: '#2ea043', deleted: '#f85149', untracked: '#58a6ff',
      renamed: '#a371f7', conflict: '#f85149', ignored: '#6e7681', changed: '#d29922', clean: '#6e7681',
    }

    /** 把 expandDir 返回的平铺文件列表组装为子树（目录在前，stats 一并保留）。*/
    function buildSubTree(files, basePath) {
      const cleanBase = (basePath || '').replace(/\/+$/, '')
      const rootChildren = []
      const dirIndex = new Map()
      const ensureDir = (p) => {
        if (!p) return null
        let node = dirIndex.get(p)
        if (node) return node
        const segs = p.split('/')
        let parentChildren = rootChildren
        let acc = ''
        let parentNode = null
        for (const seg of segs) {
          acc = acc ? acc + '/' + seg : seg
          node = dirIndex.get(acc)
          if (!node) {
            node = {
              type: 'dir', dir: true, name: seg, path: acc, state: null,
              staged: false, unstaged: false, untracked: false, ignored: false,
              collapsed: false, fileCount: 0, children: [], stats: { adds: 0, dels: 0 },
              summary: { changed: 0, files: 0 },
            }
            parentChildren.push(node)
            dirIndex.set(acc, node)
          }
          parentNode = node
          parentChildren = node.children
        }
        return parentNode
      }
      for (const f of files || []) {
        if (!f || !f.path) continue
        const rel = cleanBase && f.path.startsWith(cleanBase + '/') ? f.path.slice(cleanBase.length + 1) : f.path
        const segs = rel.split('/')
        if (segs.length > 1) ensureDir(segs.slice(0, -1).join('/'))
        const parent = segs.length > 1 ? dirIndex.get(segs.slice(0, -1).join('/')) : null
        const node = {
          type: 'file', dir: false, name: segs[segs.length - 1], path: f.path,
          state: f.state || 'clean', staged: !!f.staged, unstaged: !!f.unstaged,
          untracked: !!f.untracked, ignored: !!f.ignored,
          stats: { adds: (f.stats && f.stats.adds) || f.adds || 0, dels: (f.stats && f.stats.dels) || f.dels || 0 },
        }
        if (f.renameFrom) node.renameFrom = f.renameFrom
        ;(parent ? parent.children : rootChildren).push(node)
        // bubble change counts + stats
        let p = segs.slice(0, -1).join('/')
        while (p) {
          const d = dirIndex.get(p)
          if (d) {
            if (!node.ignored) d.summary.changed += 1
            d.stats.adds += node.stats.adds
            d.stats.dels += node.stats.dels
          }
          p = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''
        }
      }
      const sortRec = (children) => {
        children.sort((a, b) => {
          if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
          return a.name < b.name ? -1 : a.name > b.name ? 1 : 0
        })
        for (const c of children) if (c.children) sortRec(c.children)
      }
      sortRec(rootChildren)
      return rootChildren
    }

    /** 只保留有变更（或被忽略）的节点副本；stats 跟着一起带过去。*/
    function pruneChanged(node) {
      if (node.type === 'file') {
        if (node.ignored) return null
        if (node.state && node.state !== 'clean') return node
        return null
      }
      const out = { ...node, children: [] }
      const kids = node.children || []
      for (const c of kids) {
        const kept = pruneChanged(c)
        if (kept) out.children.push(kept)
      }
      if (out.children.length === 0 && !(node.state && node.state !== 'clean' && node.state !== 'ignored')) return null
      return out
    }

    /**
     * 未跟踪文件的"全新增行"视图：把 readNewFile 的纯文本包装成 pseudo hunk，
     * 让新人看到的就是一张全部为绿色的新增 diff，而不是"没有可显示的差异"。
     */
    function normalizeNewFileDiff(diff) {
      if (!diff || diff.mode !== 'new' || diff.binary) return diff
      if (typeof diff.text !== 'string' || diff.text === '') return diff
      const lines = diff.text.split('\n')
      if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
      return {
        ...diff,
        hunks: [{
          header: '',
          oldStart: 0,
          newStart: 1,
          lines: lines.map(l => '+' + l),
        }],
        lineCount: lines.length,
      }
    }

    // 冲突标记行：兼容 unified / combined diff 的行首前缀（+ / - / 空格 / ++ / -- 等）
    const CONFLICT_LINE_RE = /^[+\- ]*(?:<{7}|={7}|>{7}|\|{7})/
    function isConflictLine(line) {
      return CONFLICT_LINE_RE.test(String(line || ''))
    }

    // ── styles (single <style> element, .gg-* scoped) ───────────────────────
    const GG_CSS = `
.gg-root{--gg-bg:var(--dsw-alias-bg-base,#fff);--gg-bg1:var(--dsw-alias-bg-layer-1,#f6f8fa);--gg-bg2:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.04));--gg-border:var(--dsw-alias-border-l2,rgba(0,0,0,.12));--gg-border2:var(--dsw-alias-border-l3,rgba(0,0,0,.2));--gg-text:var(--dsw-alias-label-primary,#1f2328);--gg-text2:var(--dsw-alias-label-secondary,#59636e);--gg-text3:var(--dsw-alias-label-tertiary,#818b98);--gg-accent:var(--dsw-alias-brand-primary,#0969da);--gg-success:var(--dsw-alias-state-success-primary,#1a7f37);--gg-warn:var(--dsw-alias-state-warn-primary,#9a6700);--gg-danger:var(--dsw-alias-state-error-primary,#cf222e);--gg-add:var(--dsw-alias-code-diff-added,#1a7f37);--gg-del:var(--dsw-alias-code-diff-deleted,#cf222e);--gg-add-bg:var(--dsw-alias-file-diff-added-bg,rgba(46,160,67,.14));--gg-del-bg:var(--dsw-alias-file-diff-deleted-bg,rgba(248,81,73,.12));--gg-mono:ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;display:flex;flex-direction:column;height:100%;min-height:0;font:12px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--gg-text);background:var(--gg-bg)}
.gg-head{padding:8px 10px 6px;display:flex;align-items:center;gap:8px;border-bottom:1px solid var(--gg-border);flex:none}
.gg-head-title{font-weight:600;font-size:12px}
.gg-head-sub{font-size:11px;color:var(--gg-text2);flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gg-mode{display:inline-flex;border:1px solid var(--gg-border);border-radius:6px;overflow:hidden;flex:none}
.gg-mode-btn{padding:3px 8px;font-size:11px;border:0;background:transparent;color:var(--gg-text2);cursor:pointer}
.gg-mode-btn.gg-on{background:var(--gg-bg2);color:var(--gg-text);font-weight:600}
.gg-chip{font-size:10px;padding:1px 6px;border-radius:10px;border:1px solid var(--gg-border);color:var(--gg-text2);white-space:nowrap;flex:none}
.gg-chip.gg-warn{color:var(--gg-warn);border-color:var(--gg-warn)}
.gg-chip.gg-good{color:var(--gg-success);border-color:var(--gg-success)}
.gg-chip.gg-bad{color:var(--gg-danger);border-color:var(--gg-danger)}
.gg-btn{padding:3px 9px;font-size:11px;border:1px solid var(--gg-border);border-radius:6px;background:var(--gg-bg1);color:var(--gg-text);cursor:pointer;flex:none;font-family:inherit}
.gg-btn:hover{background:var(--gg-bg2)}
.gg-btn:disabled{opacity:.5;cursor:default}
.gg-nav{display:flex;align-items:center;gap:6px;padding:6px 10px;border-bottom:1px solid var(--gg-border);flex:none}
.gg-nav-sp{flex:1}
.gg-viewbtn{padding:2px 8px;font-size:11px;border:0;border-radius:6px;background:transparent;color:var(--gg-text2);cursor:pointer;font-family:inherit}
.gg-viewbtn.gg-on{background:var(--gg-bg2);color:var(--gg-text);font-weight:600}
.gg-toggleset{display:inline-flex;border:1px solid var(--gg-border);border-radius:6px;overflow:hidden;flex:none}
.gg-body{flex:1;min-height:0;overflow:auto;padding:6px 6px 16px}
.gg-summary{display:flex;align-items:center;gap:6px;padding:6px 10px;background:var(--gg-bg1);border-bottom:1px solid var(--gg-border);flex:none;flex-wrap:wrap}
.gg-summary-num{font-size:13px;font-weight:600}
.gg-summary-sub{color:var(--gg-text2)}
.gg-stat{font-size:11px}
.gg-stat.gg-add{color:var(--gg-add)}.gg-stat.gg-del{color:var(--gg-del)}
.gg-branchbar{display:flex;align-items:center;gap:6px;padding:5px 10px;border-bottom:1px solid var(--gg-border);flex:none;flex-wrap:wrap}
.gg-branchbar-label{font-size:11px;color:var(--gg-text2);flex:none}
.gg-select{font:11px/1.4 inherit;color:var(--gg-text);background:var(--gg-bg1);border:1px solid var(--gg-border);border-radius:6px;padding:2px 6px;max-width:200px}
.gg-tree-row{display:flex;align-items:center;gap:5px;padding:2px 6px;border-radius:6px;cursor:default;min-width:0}
.gg-tree-row.gg-click{cursor:pointer}
.gg-tree-row.gg-click:hover{background:var(--gg-bg2)}
.gg-tree-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gg-tree-name.gg-dim{color:var(--gg-text3)}
.gg-tree-caret{width:12px;flex:none;font-size:9px;color:var(--gg-text3);text-align:center}
.gg-badge{font-size:10px;padding:0 5px;border-radius:8px;flex:none;white-space:nowrap}
.gg-dots{font-size:10px;color:var(--gg-text2);flex:none;padding:2px 8px;cursor:pointer;width:100%;text-align:left;border:0;background:transparent}
.gg-dots:hover{color:var(--gg-text);text-decoration:underline}
.gg-empty{padding:24px 12px;text-align:center;color:var(--gg-text2)}
.gg-empty h4{margin:0 0 6px;color:var(--gg-text);font-size:13px}
.gg-empty p{margin:0 0 12px;color:var(--gg-text2);font-size:11px}
.gg-err{padding:8px 4px;color:var(--gg-danger);font-size:11px;white-space:pre-wrap}
.gg-loading{padding:24px;text-align:center;color:var(--gg-text2)}
.gg-diff{font-family:var(--gg-mono);font-size:11px}
.gg-diff-head{display:flex;align-items:center;gap:6px;padding:6px 2px 8px;flex-wrap:wrap}
.gg-diff-path{font-weight:600;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--gg-mono)}
.gg-hunk-h{color:var(--gg-accent);background:var(--gg-bg1);padding:1px 6px;border-radius:4px 4px 0 0}
.gg-dl{display:flex;min-height:15px}
.gg-dl-no{width:34px;flex:none;text-align:right;padding-right:6px;color:var(--gg-text3);user-select:none}
.gg-dl-c{flex:1;min-width:0;white-space:pre-wrap;word-break:break-all;padding-right:8px;color:var(--gg-text)}
.gg-dl.gg-add .gg-dl-c{background:var(--gg-add-bg)}
.gg-dl.gg-add .gg-dl-no{color:var(--gg-add)}
.gg-dl.gg-del .gg-dl-c{background:var(--gg-del-bg)}
.gg-dl.gg-del .gg-dl-no{color:var(--gg-del)}
.gg-dl.gg-conflict .gg-dl-c{background:rgba(210,153,34,.18);font-weight:600}
.gg-dl.gg-conflict .gg-dl-no{color:var(--gg-warn)}
.gg-conflict-guide{margin:8px 0;padding:8px 10px;border:1px solid var(--gg-warn);border-radius:8px;background:var(--gg-bg1)}
.gg-note{font-size:11px;color:var(--gg-text2);padding:4px 2px}
.gg-hist{padding:0 4px}
.gg-hist-item{border:1px solid var(--gg-border);border-radius:8px;margin-bottom:8px;overflow:hidden}
.gg-hist-row{display:flex;align-items:center;gap:8px;padding:7px 9px;cursor:pointer}
.gg-hist-row:hover{background:var(--gg-bg2)}
.gg-hist-hash{font-family:var(--gg-mono);font-size:10px;color:var(--gg-accent);background:var(--gg-bg1);border-radius:5px;padding:1px 5px;flex:none}
.gg-hist-subj{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gg-hist-meta{font-size:10px;color:var(--gg-text2);flex:none}
.gg-hist-detail{border-top:1px solid var(--gg-border);padding:6px 9px}
.gg-hist-file{display:flex;gap:6px;font-size:11px;padding:1px 0;font-family:var(--gg-mono)}
.gg-hist-file .gg-dots2{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--gg-text)}
.gg-init{margin:10px 6px}
.gg-banner{display:flex;align-items:center;gap:8px;margin:6px 0 2px;padding:6px 10px;border:1px solid var(--gg-success);border-radius:8px;background:var(--gg-bg1);cursor:pointer;color:var(--dsw-alias-label-primary,#1f2328)}
.gg-banner:hover{background:var(--gg-bg2)}
.gg-banner-main{flex:1;min-width:0}
.gg-banner-title{font-size:12px;color:var(--dsw-alias-label-primary,#1f2328)}
.gg-banner-sub{font-size:11px;color:var(--dsw-alias-label-secondary,#59636e)}
.gg-banner-btn{flex:none;font-size:11px;color:var(--dsw-alias-state-success-primary,#1a7f37);border:1px solid var(--dsw-alias-state-success-primary,#1a7f37);border-radius:6px;padding:2px 8px}
.gg-check{flex:none;margin:0 2px 0 0;accent-color:var(--gg-accent)}
.gg-actions{display:flex;flex-wrap:wrap;gap:5px;padding:7px 8px;border-bottom:1px solid var(--gg-border);flex:none}
.gg-act{font-size:11px;padding:3px 8px}
.gg-act.gg-risk{color:var(--gg-danger);border-color:var(--gg-danger)}
.gg-act-sep{flex:none;width:1px;background:var(--gg-border);margin:2px 3px}
.gg-actioncard{width:100%;border:1px solid var(--gg-border);border-radius:8px;padding:8px 10px;margin-top:4px;background:var(--gg-bg)}
.gg-actioncard.gg-danger{border-color:var(--gg-danger)}
.gg-card-title{font-size:12px;font-weight:600;color:var(--gg-text);margin-bottom:5px}
.gg-card-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:8px}
.gg-param{display:flex;flex-direction:column;gap:3px;font-size:11px;color:var(--gg-text2);margin:6px 0}
.gg-msg-row{display:flex;gap:6px;align-items:center}
.gg-msg-row .gg-input{flex:1;min-width:0}
.gg-input{background:var(--gg-bg1);border:1px solid var(--gg-border);border-radius:6px;color:var(--gg-text);padding:4px 8px;font-size:11px;width:100%;font-family:inherit}
.gg-input:focus{outline:none;border-color:var(--gg-accent)}
.gg-opt{display:flex;align-items:flex-start;gap:6px;font-size:11px;color:var(--gg-text);margin:3px 0;cursor:pointer}
.gg-opt input{margin-top:2px;accent-color:var(--gg-accent)}
.gg-opt-hint{display:block;color:var(--gg-text2);font-size:10px}
.gg-term{background:var(--gg-bg1);border:1px solid var(--gg-border);border-radius:6px;padding:6px 8px;margin:6px 0;font-family:var(--gg-mono);font-size:10px;max-height:200px;overflow:auto}
.gg-term-cmd{color:var(--gg-accent);white-space:pre-wrap;margin:0}
.gg-term-out{color:var(--gg-text2);white-space:pre-wrap;margin:2px 0}
.gg-term-err{color:var(--gg-danger);white-space:pre-wrap;margin:2px 0}
.gg-runresult{width:100%;border:1px solid var(--gg-border);border-radius:8px;padding:8px 10px;margin-top:4px;background:var(--gg-bg1)}
.gg-runresult-head{display:flex;align-items:center;gap:6px}
.gg-ok{color:var(--gg-success)}
.gg-bad{color:var(--gg-danger)}
.gg-btn.gg-go{color:var(--gg-success);border-color:var(--gg-success)}
.gg-btn.gg-go:hover{background:var(--gg-bg2)}
.gg-btn.gg-ghost{color:var(--gg-text2)}
.gg-btn.gg-small{padding:1px 7px;font-size:11px}
.gg-sec-h{font-size:12px;color:var(--gg-text);margin:4px 2px 8px}
.gg-config{border:1px solid var(--gg-warn);border-radius:8px;padding:8px 10px;margin:6px 0;background:var(--gg-bg1)}
.gg-config-title{font-size:12px;font-weight:600;color:var(--gg-text);margin-bottom:4px}
.gg-stash-item{display:flex;align-items:center;gap:8px;padding:7px 9px;border:1px solid var(--gg-border);border-radius:8px;margin-bottom:6px;flex-wrap:wrap}
.gg-stash-ref{font-family:var(--gg-mono);font-size:10px;color:var(--gg-accent);background:var(--gg-bg1);border-radius:5px;padding:1px 5px;flex:none}
.gg-stash-subj{flex:1;min-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gg-stash-meta{font-size:10px;color:var(--gg-text2);flex:none}
`

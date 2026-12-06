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
        'stash.saveFirst': '把当前改动收进草稿箱',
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
        'stash.saveFirst': 'Put current changes into the drafts box',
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
          const full = cleanBase ? cleanBase + '/' + acc : acc
          node = dirIndex.get(full)
          if (!node) {
            node = {
              type: 'dir', dir: true, name: seg, path: full, state: null,
              staged: false, unstaged: false, untracked: false, ignored: false,
              collapsed: false, fileCount: 0, children: [], stats: { adds: 0, dels: 0 },
              summary: { changed: 0, files: 0 },
            }
            parentChildren.push(node)
            dirIndex.set(full, node)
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
        const relDir = segs.length > 1 ? segs.slice(0, -1).join('/') : ''
        const fullDir = relDir ? (cleanBase ? cleanBase + '/' + relDir : relDir) : ''
        if (relDir) ensureDir(relDir)
        const parent = fullDir ? dirIndex.get(fullDir) : null
        const node = {
          type: 'file', dir: false, name: segs[segs.length - 1], path: f.path,
          state: f.state || 'clean', staged: !!f.staged, unstaged: !!f.unstaged,
          untracked: !!f.untracked, ignored: !!f.ignored,
          stats: { adds: (f.stats && f.stats.adds) || f.adds || 0, dels: (f.stats && f.stats.dels) || f.dels || 0 },
        }
        if (f.renameFrom) node.renameFrom = f.renameFrom
        ;(parent ? parent.children : rootChildren).push(node)
        // bubble change counts + stats
        let p = fullDir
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
    function GGStyles() {
      return h('style', null, GG_CSS)
    }

    // ── leaf components ────────────────────────────────────────────────────────
    function StatusBadge({ state, t, gitMode }) {
      if (!state || state === 'clean') return null
      const label = gitMode ? state : fmt(t, 'status.' + state)
      return h('span', {
        className: 'gg-badge',
        style: {
          color: STATE_COLOR[state] || 'var(--gg-text2)',
          border: '1px solid ' + (STATE_COLOR[state] || 'var(--gg-border)'),
        },
      }, label)
    }

    function ModeSwitch({ mode, onMode, t }) {
      return h('div', { className: 'gg-mode', title: fmt(t, mode === 'plain' ? 'mode.plainHint' : 'mode.gitHint') },
        h('button', {
          className: 'gg-mode-btn' + (mode === 'plain' ? ' gg-on' : ''),
          onClick: () => onMode('plain'),
        }, fmt(t, 'mode.plain')),
        h('button', {
          className: 'gg-mode-btn' + (mode === 'git' ? ' gg-on' : ''),
          onClick: () => onMode('git'),
        }, fmt(t, 'mode.git')))
    }

    /** 分支选择器 + 新建 / 合并 / 删除（P2-7 完整闭环）。*/
    function BranchBar({ t, gitMode, snap, onStart }) {
      const branches = (snap && snap.branches) || []
      const current = (snap && snap.branch) || ''
      const others = branches.filter(b => b.name !== current)
      return h('div', { className: 'gg-branchbar' },
        h('span', { className: 'gg-branchbar-label' }, tl(t, gitMode, 'branch.label')),
        h('span', { className: 'gg-chip' }, current || '—'),
        others.length > 0 ? h('select', {
          className: 'gg-select',
          title: tl(t, gitMode, 'branch.select'),
          value: '',
          onChange: e => {
            const name = e.target.value
            e.target.value = ''
            if (name) onStart('switchBranch', { branchName: name })
          },
        },
          h('option', { value: '' }, tl(t, gitMode, 'branch.select')),
          others.map(b => h('option', { key: b.name, value: b.name }, b.name))) : null,
        h('span', { style: { flex: 1 } }),
        h('button', { className: 'gg-btn gg-act', onClick: () => onStart('branch', {}) },
          tl(t, gitMode, 'branch.new')),
        h('button', { className: 'gg-btn gg-act', disabled: others.length === 0, onClick: () => onStart('merge', { branchName: others[0] ? others[0].name : '' }) },
          tl(t, gitMode, 'branch.merge')),
        h('button', { className: 'gg-btn gg-act gg-risk', disabled: others.length === 0, onClick: () => onStart('branchDelete', { branchName: others[0] ? others[0].name : '' }) },
          tl(t, gitMode, 'branch.delete')))
    }

    function TreeRow({ node, depth, expanded, lazy, onToggleDir, onOpenFile, t, gitMode, showChangedOnly, picked, onPick }) {
      const pad = { paddingLeft: (6 + depth * 13) + 'px' }
      const adds = node.stats && node.stats.adds
      const dels = node.stats && node.stats.dels
      if (node.type === 'dir') {
        const isOpen = expanded.has(node.path)
        const lazyState = lazy.get(node.path)
        const caret = node.collapsed ? '·' : isOpen ? '▾' : '▸'
        const rowChildren = [
          h('span', { className: 'gg-tree-caret', key: 'c' }, caret),
          h('span', { className: 'gg-tree-name', key: 'n' }, node.name + (node.collapsed && node.fileCount ? ' (' + node.fileCount + ')' : '')),
        ]
        if (node.state && node.state !== 'clean' && node.state !== 'ignored') {
          rowChildren.push(h(StatusBadge, { key: 'b', state: node.state, t, gitMode }))
        }
        if (node.ignored) rowChildren.push(h(StatusBadge, { key: 'i', state: 'ignored', t, gitMode }))
        if (Number.isFinite(adds) && adds > 0) rowChildren.push(h('span', { className: 'gg-stat gg-add', key: 'a' }, '+' + adds))
        if (Number.isFinite(dels) && dels > 0) rowChildren.push(h('span', { className: 'gg-stat gg-del', key: 'd' }, '-' + dels))
        return h('div', null,
          h('div', {
            className: 'gg-tree-row gg-click',
            style: pad,
            onClick: () => onToggleDir(node),
          }, rowChildren),
          lazyState && lazyState.loading
            ? h('div', { className: 'gg-tree-row gg-dim', style: { paddingLeft: (19 + depth * 13) + 'px' } }, fmt(t, 'tree.loading'))
            : null)
      }
      const rowChildren = [
        h('input', {
          key: 'k',
          type: 'checkbox',
          className: 'gg-check',
          checked: !!(picked && picked.has(node.path)),
          onClick: e => e.stopPropagation(),
          onChange: () => onPick && onPick(node.path),
        }),
        h('span', { className: 'gg-tree-caret', key: 'c' }, ''),
        h('span', {
          key: 'n',
          className: 'gg-tree-name' + (node.state === 'clean' || node.ignored ? ' gg-dim' : ''),
        }, node.name + (node.renameFrom && !showChangedOnly ? ' ← ' + node.renameFrom.split('/').pop() : '')),
      ]
      if (node.state !== 'clean') rowChildren.push(h(StatusBadge, { key: 'b', state: node.state, t, gitMode }))
      if (Number.isFinite(adds) && adds > 0) rowChildren.push(h('span', { className: 'gg-stat gg-add', key: 'a' }, '+' + adds))
      if (Number.isFinite(dels) && dels > 0) rowChildren.push(h('span', { className: 'gg-stat gg-del', key: 'd' }, '-' + dels))
      return h('div', {
        className: 'gg-tree-row gg-click',
        style: pad,
        onClick: () => onOpenFile(node),
      }, rowChildren)
    }

    function renderTreeChildren(node, depth, ctx2) {
      const out = []
      const { expanded, lazy } = ctx2
      const isOpen = expanded.has(node.path)
      // 懒加载结果优先于 buildTree 的折叠 children
      const lazyState = lazy.get(node.path)
      if (isOpen) {
        if (lazyState && lazyState.children) {
          for (const c of lazyState.children) out.push(renderTreeNode(c, depth + 1, ctx2))
        } else if (node.collapsed) {
          out.push(h('button', {
            className: 'gg-dots',
            style: { paddingLeft: (19 + depth * 13) + 'px' },
            onClick: () => ctx2.onToggleDir(node),
          }, fmt(ctx2.t, 'tree.more')))
        } else {
          for (const c of node.children || []) out.push(renderTreeNode(c, depth + 1, ctx2))
        }
      }
      return out
    }

    function renderTreeNode(node, depth, ctx2) {
      return h('div', { key: (node.type === 'dir' ? 'd:' : 'f:') + node.path },
        h(TreeRow, { node, depth, ...ctx2 }),
        node.type === 'dir' ? renderTreeChildren(node, depth, ctx2) : null)
    }

    // ── diff view ──────────────────────────────────────────────────────────────
    function DiffLines({ hunks }) {
      const out = []
      for (const hk of hunks || []) {
        if (hk.header) {
          out.push(h('div', { className: 'gg-hunk-h', key: 'h' + hk.oldStart + '-' + hk.newStart }, hk.header))
        }
        let oldNo = hk.oldStart
        let newNo = hk.newStart
        for (const ln of hk.lines || []) {
          // 冲突标记行（<<<<<<< / ======= / >>>>>>> / |||||||）整行高亮，
          // 行首可能带 unified/combined diff 的前缀，先剥掉再判定。
          const conflictLn = isConflictLine(ln)
          const cls = conflictLn ? 'gg-conflict' : ln.startsWith('+') ? 'gg-add' : ln.startsWith('-') ? 'gg-del' : ''
          const oldCol = ln.startsWith('+') ? '' : String(oldNo)
          const newCol = ln.startsWith('-') ? '' : String(newNo)
          if (!ln.startsWith('+')) oldNo += 1
          if (!ln.startsWith('-')) newNo += 1
          out.push(h('div', { className: 'gg-dl ' + cls, key: out.length },
            h('span', { className: 'gg-dl-no' }, oldCol),
            h('span', { className: 'gg-dl-no' }, newCol),
            h('span', { className: 'gg-dl-c' }, ln)))
        }
      }
      return h('div', { className: 'gg-diff' }, out)
    }

    function DiffView({ diff, path, onBack, t, mode, onDiffMode, canStage }) {
      const head = [
        h('button', { className: 'gg-btn', onClick: onBack, key: 'back' }, '← ' + fmt(t, 'diff.back')),
        h('span', { className: 'gg-diff-path', key: 'path' }, path),
      ]
      if (diff && diff.error === 'ignored') {
        return h('div', { className: 'gg-body' },
          h('div', { className: 'gg-diff-head' }, head),
          h('div', { className: 'gg-note' }, fmt(t, 'diff.ignored')))
      }
      if (canStage) {
        head.push(h('div', { className: 'gg-toggleset', key: 'modes' },
          h('button', {
            className: 'gg-viewbtn' + (mode !== 'staged' ? ' gg-on' : ''),
            onClick: () => onDiffMode('worktree'),
          }, fmt(t, 'diff.worktreeMode')),
          h('button', {
            className: 'gg-viewbtn' + (mode === 'staged' ? ' gg-on' : ''),
            onClick: () => onDiffMode('staged'),
          }, fmt(t, 'diff.stagedMode'))))
      }
      if (!diff) return h('div', { className: 'gg-body' }, h('div', { className: 'gg-diff-head' }, head), h('div', { className: 'gg-loading' }, fmt(t, 'common.loading')))
      const view = normalizeNewFileDiff(diff)
      const notes = []
      if (view.binary) notes.push(h('div', { className: 'gg-note', key: 'bin' }, fmt(t, 'diff.binary')))
      if (view.truncated) notes.push(h('div', { className: 'gg-note', key: 'trunc' }, fmt(t, 'diff.truncated')))
      if (view.mode === 'new' && !view.binary) {
        notes.push(h('div', { className: 'gg-note', key: 'new' }, fmt(t, 'diff.newFile')))
        if (view.lineCount) notes.push(h('div', { className: 'gg-note', key: 'newn' }, fmt(t, 'diff.newFileTitle', { n: view.lineCount })))
      }
      if (view.error && view.plain) notes.push(h('div', { className: 'gg-err', key: 'err' }, view.plain))
      const hunks = view.hunks || []
      if (!view.error && !view.binary && hunks.length === 0) {
        notes.push(h('div', { className: 'gg-note', key: 'empty' }, fmt(t, 'diff.empty')))
      }
      return h('div', { className: 'gg-body' },
        h('div', { className: 'gg-diff-head' }, head),
        notes,
        view.binary || hunks.length === 0 ? null : h(DiffLines, { hunks }))
    }

    // ── history view ───────────────────────────────────────────────────────────
    function HistoryPanel({ api2, t, gitMode, onStart }) {
      const [log, setLog] = useState(null)
      const [open, setOpen] = useState(null) // hash of expanded commit
      const [detail, setDetail] = useState(null) // { hash, files }
      useEffect(() => {
        let alive = true
        api2('log', { limit: 30 }).then(out => { if (alive) setLog(out) })
        return () => { alive = false }
      }, [api2])
      if (!log) return h('div', { className: 'gg-body' }, h('div', { className: 'gg-loading' }, fmt(t, 'common.loading')))
      const commits = (log.log && log.log.commits) || []
      if (commits.length === 0) {
        return h('div', { className: 'gg-empty' },
          h('h4', null, tl(t, gitMode, 'history.title')),
          h('p', null, fmt(t, 'history.empty')))
      }
      return h('div', { className: 'gg-body gg-hist' },
        h('h4', { className: 'gg-sec-h' }, tl(t, gitMode, 'history.title')),
        commits.map(c => {
          const isOpen = open === c.hash
          return h('div', { className: 'gg-hist-item', key: c.hash },
            h('div', {
              className: 'gg-hist-row',
              onClick: async () => {
                if (isOpen) { setOpen(null); return }
                setOpen(c.hash)
                setDetail({ hash: c.hash, files: null })
                const out = await api2('commitDetail', { hash: c.hash })
                setDetail(prev => (prev && prev.hash === c.hash)
                  ? { hash: c.hash, files: (out && out.detail && out.detail.files) || [] }
                  : prev)
              },
            },
              h('span', { className: 'gg-hist-hash' }, c.short),
              h('span', { className: 'gg-hist-subj' }, c.subject || '(no subject)'),
              h('span', { className: 'gg-hist-meta' }, (c.author || '') + ' · ' + shortDate(c.date))),
            isOpen ? h('div', { className: 'gg-hist-detail' },
              (!detail || detail.hash !== c.hash || detail.files === null)
                ? h('div', { className: 'gg-note' }, fmt(t, 'history.loadingDetail'))
                : [
                  ...detail.files.map(f => h('div', { className: 'gg-hist-file', key: f.path },
                    h('span', { className: 'gg-stat gg-add' }, f.binary ? '·bin' : '+' + (f.adds || 0)),
                    h('span', { className: 'gg-stat gg-del' }, f.binary ? '     ' : '-' + (f.dels || 0)),
                    h('span', { className: 'gg-dots2' }, f.path))),
                  h('div', { key: 'btns', style: { display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' } },
                    h('button', {
                      className: 'gg-btn gg-act gg-risk',
                      onClick: () => onStart('rollback', { hash: c.hash }),
                    }, tl(t, gitMode, 'history.rollback')),
                    h('button', {
                      className: 'gg-btn gg-act',
                      onClick: () => onStart('rollbackSave', { hash: c.hash }),
                    }, tl(t, gitMode, 'history.rollbackSave'))),
                ]) : null)
        }))
    }

    // ── Phase 3: action flow (plan → confirm → execute → result) ───────────────
    // 自然语言按钮的白话副标题（与 host 侧 NL_ACTIONS 同步维护）。
    const GIT_NL_HINTS = {
      save: '把当前全部修改记录为一次安全存档',
      revert: '把文件恢复到上一次存档时的样子',
      branch: '复制当前进度到新分支，随便折腾不影响主线',
      sync: '先拉取远程更新，再上传你的存档',
      stash: '把没写完的修改先收起来，稍后可再取出',
      discard: '勾选文件的未存档修改将被删除（会先建安全回退点）',
      restore: '勾选文件回到最近一次存档的样子',
      unstage: '把勾选文件移出待存档清单，修改内容保留',
      stage: '把勾选文件放进待存档清单（git add）',
    }

    // 立刻执行（无需确认）的动作：只读或只动索引/工作区、不丢内容。
    const IMMEDIATE = new Set(['stage', 'unstage', 'pull'])

    /** 内嵌配置小表单：身份 / 远程地址，保存后自动重试原操作。*/
    function ConfigFix({ t, api2, needs, onRetry }) {
      const [name, setName] = useState('')
      const [email, setEmail] = useState('')
      const [url, setUrl] = useState('')
      const [busy, setBusy] = useState(false)
      const [err, setErr] = useState('')
      const isRemote = needs && (needs.kind === 'remote' || (needs.fields || []).includes('remote.url'))
      async function apply() {
        setBusy(true)
        setErr('')
        const out = isRemote
          ? await api2('execute', { actionKey: 'setRemote', input: { name: 'origin', url: url.trim() }, confirmed: true })
          : await api2('execute', { actionKey: 'setIdentity', input: { name: name.trim(), email: email.trim() }, confirmed: true })
        setBusy(false)
        if (out && out.ok && out.result && out.result.ok) {
          onRetry()
        } else {
          setErr((out && out.result && out.result.error) || (out && out.error && out.error.message) || fmt(t, 'result.failed'))
        }
      }
      const canApply = busy ? false : (isRemote ? !!url.trim() : !!name.trim() && !!email.trim())
      return h('div', { className: 'gg-config' },
        h('div', { className: 'gg-config-title' }, fmt(t, isRemote ? 'error.remoteTitle' : 'error.identityTitle')),
        h('div', { className: 'gg-note' }, fmt(t, isRemote ? 'error.remoteBody' : 'error.identityBody')),
        isRemote
          ? h('label', { className: 'gg-param' }, fmt(t, 'config.remoteUrl'),
            h('input', { className: 'gg-input', value: url, placeholder: 'https://github.com/you/repo.git', onChange: e => setUrl(e.target.value) }))
          : [
            h('label', { className: 'gg-param', key: 'n' }, fmt(t, 'params.identityName'),
              h('input', { className: 'gg-input', value: name, onChange: e => setName(e.target.value) })),
            h('label', { className: 'gg-param', key: 'e' }, fmt(t, 'params.identityEmail'),
              h('input', { className: 'gg-input', value: email, placeholder: 'you@example.com', onChange: e => setEmail(e.target.value) })),
          ],
        err ? h('div', { className: 'gg-err' }, err) : null,
        h('div', { className: 'gg-card-actions' },
          h('button', { className: 'gg-btn gg-go', disabled: !canApply, onClick: apply },
            busy ? fmt(t, 'config.saving') : fmt(t, 'config.apply'))))
    }

    /** 把执行结果渲染成新手可读的结果卡 + 终端输出日志 + 内嵌配置表单。*/
    function RunResult({ out, t, api2, onClose, onRetry }) {
      if (!out) return null
      const ok = !!(out.ok && out.result && out.result.ok)
      const r = (out.result || {})
      const logs = out.logs || []
      const notes = []
      const needs = (!ok && (r.needsConfig || out.needsConfig)) || null
      if (ok && r.recoveryId) notes.push(h('div', { className: 'gg-note gg-ok', key: 'rec' }, fmt(t, 'result.recoveryNote')))
      if (ok && r.recoveryFailed) notes.push(h('div', { className: 'gg-err', key: 'recf' }, fmt(t, 'result.recoveryFailed')))
      if (!ok) {
        const why = r.error || (out.error && out.error.message) || fmt(t, 'result.failed')
        notes.push(h('div', { className: 'gg-err', key: 'why' }, fmt(t, 'result.failed') + '：' + why))
        if (r.failedStep) notes.push(h('div', { className: 'gg-note', key: 'step' }, '✗ ' + r.failedStep))
        if (r.hint && !needs) notes.push(h('div', { className: 'gg-note', key: 'hint' }, r.hint))
      }
      return h('div', { className: 'gg-runresult' },
        h('div', { className: 'gg-runresult-head' },
          h('span', { className: ok ? 'gg-ok' : 'gg-bad' }, ok ? '✔ ' + fmt(t, 'result.ok') : '✖ ' + fmt(t, 'result.failed')),
          h('span', { style: { flex: 1 } }),
          !ok && onRetry ? h('button', { className: 'gg-btn gg-small', onClick: onRetry }, fmt(t, 'result.retry')) : null,
          h('button', { className: 'gg-btn gg-small', onClick: onClose }, '×')),
        notes,
        needs ? h(ConfigFix, { t, api2, needs, onRetry }) : null,
        logs.length > 0 ? h('div', { className: 'gg-term' }, logs.map((l, i) => h('div', { key: i },
          h('div', { className: 'gg-term-cmd' }, '$ ' + l.cmd),
          l.stdout ? h('pre', { className: 'gg-term-out' }, l.stdout) : null,
          l.stderr ? h('pre', { className: 'gg-term-err' }, l.stderr) : null))) : null)
    }

    /** 操作确认卡：白话后果 + 参数编辑 + 可折叠命令预览 + 双模式教学。*/
    function ActionCard({ flow, t, gitMode, snap, api2, onInput, onConfirm, onCancel }) {
      const plan = flow.plan || {}
      const danger = flow.danger
      const actionKey = flow.actionKey
      const input = flow.input || {}
      const [showScripts, setShowScripts] = useState(!!gitMode)
      const [suggesting, setSuggesting] = useState(false)
      const isBranch = actionKey === 'branch' || actionKey === 'switchBranch' || actionKey === 'merge' || actionKey === 'branchDelete'
      const isSave = actionKey === 'save' || actionKey === 'rollbackSave'
      const isStash = actionKey === 'stash'
      const paths = input.paths || []
      const branches = ((snap && snap.branches) || []).filter(b => !b.current)
      const hint = flow.hint || null

      const missing = []
      if ((actionKey === 'branch' || actionKey === 'merge' || actionKey === 'branchDelete' || actionKey === 'switchBranch') && !String(input.branchName || '').trim()) missing.push(fmt(t, 'params.branchName'))
      if (actionKey === 'setIdentity') {
        if (!String(input.name || '').trim()) missing.push(fmt(t, 'params.identityName'))
        if (!String(input.email || '').trim()) missing.push(fmt(t, 'params.identityEmail'))
      }
      if (actionKey === 'setRemote' && !String(input.url || '').trim()) missing.push(fmt(t, 'config.remoteUrl'))

      async function suggest() {
        if (!api2 || suggesting) return
        setSuggesting(true)
        const out = await api2('suggestMessage')
        setSuggesting(false)
        if (out && out.ok && out.suggestion && out.suggestion.zh) {
          // 空输入直接采用；已有内容则询问是否覆盖（新手不打架，进阶不丢稿）。
          if (!input.message || confirm(fmt(t, 'confirm.overwriteMsg'))) {
            onInput({ message: out.suggestion.zh })
          }
        }
      }

      const rows = []
      rows.push(h('div', { className: 'gg-card-title', key: 'title' },
        fmt(t, 'confirm.title') + ' · ' + (gitMode && plan.titleGit ? plan.titleGit : (plan.title || actionKey))))

      if (actionKey === 'switchBranch' && hint) {
        rows.push(h('div', { className: 'gg-note', key: 'hint' },
          (hint.dirty ? fmt(t, 'branch.dirtyTitle') + ' ' + fmt(t, 'branch.dirtyBody', { n: hint.changed || 0, name: input.branchName || '' }) : fmt(t, 'branch.cleanTitle', { name: input.branchName || '' }))))
        const modes = [
          { id: 'stash', label: 'branch.mode.stash', hintKey: 'branch.mode.stashHint' },
          { id: 'save', label: 'branch.mode.save', hintKey: 'branch.mode.saveHint' },
          { id: 'carry', label: 'branch.mode.carry', hintKey: 'branch.mode.carryHint' },
        ]
        rows.push(h('div', { key: 'modes' }, modes.map(m => h('label', { className: 'gg-opt', key: m.id },
          h('input', {
            type: 'radio',
            name: 'gg-switch-mode',
            checked: (input.mode || 'carry') === m.id,
            onChange: () => onInput({ mode: m.id }),
          }),
          h('span', null,
            fmt(t, m.label),
            h('span', { className: 'gg-opt-hint' }, fmt(t, m.hintKey)))))))
      }

      if (danger) {
        rows.push(h('div', { className: 'gg-err', key: 'why' }, danger.why))
        rows.push(h('div', { className: 'gg-note', key: 'advice' }, danger.advice))
      }
      if (!danger && plan.confirm) rows.push(h('div', { className: 'gg-note', key: 'confirm' }, plan.confirm))
      if (paths.length > 0) rows.push(h('div', { className: 'gg-note', key: 'pf' }, fmt(t, 'params.files', { n: paths.length })))

      if (isSave || isStash) {
        rows.push(h('label', { className: 'gg-param', key: 'msg' },
          tl(t, gitMode, isStash ? 'params.stashMessage' : 'params.message'),
          h('div', { className: 'gg-msg-row' },
            h('input', {
              className: 'gg-input', value: input.message || '',
              placeholder: tl(t, gitMode, isStash ? 'params.stashMessage' : 'params.message'),
              onChange: e => onInput({ message: e.target.value }),
            }),
            isSave ? h('button', {
              className: 'gg-viewbtn', type: 'button',
              disabled: suggesting,
              onClick: suggest,
              title: fmt(t, 'actions.aiSuggestHint'),
            }, suggesting ? fmt(t, 'common.loading') : fmt(t, 'actions.aiSuggest')) : null)))
      }

      if (actionKey === 'branch') {
        rows.push(h('label', { className: 'gg-param', key: 'bn' },
          tl(t, gitMode, 'params.branchName'),
          h('input', {
            className: 'gg-input', value: input.branchName || '', placeholder: fmt(t, 'params.branchPh'),
            onChange: e => onInput({ branchName: e.target.value }),
          })))
      }

      if ((actionKey === 'merge' || actionKey === 'branchDelete' || actionKey === 'switchBranch') && branches.length > 0) {
        rows.push(h('label', { className: 'gg-param', key: 'pick' }, fmt(t, 'params.pickBranch'),
          h('select', {
            className: 'gg-select',
            style: { width: '100%', maxWidth: '100%' },
            value: input.branchName || '',
            onChange: e => onInput({ branchName: e.target.value }),
          },
            h('option', { value: '' }, fmt(t, 'params.pickBranch')),
            branches.map(b => h('option', { key: b.name, value: b.name }, b.name)))))
      }

      if (actionKey === 'setIdentity') {
        rows.push(h('label', { className: 'gg-param', key: 'in' }, fmt(t, 'params.identityName'),
          h('input', { className: 'gg-input', value: input.name || '', onChange: e => onInput({ name: e.target.value }) })))
        rows.push(h('label', { className: 'gg-param', key: 'ie' }, fmt(t, 'params.identityEmail'),
          h('input', { className: 'gg-input', value: input.email || '', onChange: e => onInput({ email: e.target.value }) })))
      }

      if (actionKey === 'setRemote') {
        rows.push(h('label', { className: 'gg-param', key: 'ru' }, fmt(t, 'config.remoteUrl'),
          h('input', { className: 'gg-input', value: input.url || '', placeholder: 'https://github.com/you/repo.git', onChange: e => onInput({ url: e.target.value }) })))
      }

      if (actionKey === 'sync' || actionKey === 'push') {
        rows.push(h('label', { className: 'gg-param', key: 'force' },
          h('label', { className: 'gg-opt' },
            h('input', {
              type: 'checkbox',
              checked: !!input.force,
              onChange: e => onInput({ force: e.target.checked }),
            }),
            h('span', null, fmt(t, 'params.force')))))
      }

      if (missing.length > 0) {
        rows.push(h('div', { className: 'gg-note', key: 'miss' }, fmt(t, 'confirm.needInfo', { what: missing.join(' / ') })))
      }

      rows.push(h('button', {
        className: 'gg-viewbtn', key: 'scripts',
        onClick: () => setShowScripts(s => !s),
      }, fmt(t, showScripts ? 'confirm.scriptsHide' : 'confirm.scriptsShow')))

      if (showScripts) {
        rows.push(h('div', { className: 'gg-term', key: 'preview' },
          h('div', { className: 'gg-note' }, fmt(t, 'confirm.scriptsTitle')),
          (plan.scripts || []).length > 0
            ? (plan.scripts || []).map((s, i) => h('pre', { className: 'gg-term-cmd', key: i }, '$ ' + s))
            : h('div', { className: 'gg-note' }, fmt(t, 'common.loading')),
          flow.tutor ? h('div', { className: 'gg-note' },
            fmt(t, 'confirm.tutor') + '：' + flow.tutor.cmd + ' — ' + flow.tutor.teach) : null))
      }

      rows.push(h('div', { className: 'gg-card-actions', key: 'acts' },
        h('button', { className: 'gg-btn gg-ghost', onClick: onCancel }, fmt(t, 'confirm.cancel')),
        h('button', {
          className: 'gg-btn gg-go',
          disabled: flow.busy || missing.length > 0,
          onClick: onConfirm,
        }, flow.busy ? fmt(t, 'common.loading') : fmt(t, 'confirm.execute'))))

      return h('div', { className: 'gg-actioncard' + (danger ? ' gg-danger' : '') }, rows)
    }

    /** 自然语言 / Git 命令 双模式等价的操作条。*/
    function ActionsBar({ t, gitMode, snap, selected, busy, onStart, onQuickSave }) {
      const summary = (snap && snap.summary) || {}
      const hasChanges = (summary.changed || 0) > 0 || (summary.staged || 0) > 0
      const btn = (key, cls) => h('button', {
        key,
        className: 'gg-btn gg-act' + (cls || ''),
        disabled: busy,
        onClick: () => onStart(key, {}),
        title: GIT_NL_HINTS[key] || '',
      }, tl(t, gitMode, 'actions.' + key))

      return h('div', { className: 'gg-actions' },
        h('button', {
          key: 'quick',
          className: 'gg-btn gg-act gg-go',
          disabled: busy || !hasChanges,
          onClick: onQuickSave,
          title: GIT_NL_HINTS.save,
        }, tl(t, gitMode, 'actions.quickSave')),
        btn('save'),
        btn('revert'),
        btn('branch'),
        btn('sync'),
        btn('stash'),
        selected.size > 0 ? h('span', { className: 'gg-act-sep', key: 'sep' }) : null,
        selected.size > 0 ? btn('stage') : null,
        selected.size > 0 ? btn('discard', ' gg-risk') : null,
        selected.size > 0 ? btn('restore') : null,
        selected.size > 0 ? btn('unstage') : null)
    }

    // ── drafts (stash) box ─────────────────────────────────────────────────────
    function StashPanel({ t, gitMode, api2, onStart, onMutated }) {
      const [items, setItems] = useState(null)
      const [detail, setDetail] = useState(null)
      const [busy, setBusy] = useState('')
      const load = useCallback(async () => {
        const out = await api2('stashList')
        setItems((out && out.stashes && out.stashes.items) || [])
      }, [api2])
      useEffect(() => { load() }, [load])

      async function preview(ref) {
        setDetail({ ref, loading: true })
        const out = await api2('stashDetail', { ref })
        setDetail({ ref, loading: false, detail: (out && out.detail) || null })
      }

      if (detail) {
        const d = detail.detail || {}
        return h('div', { className: 'gg-body' },
          h('div', { className: 'gg-diff-head' },
            h('button', { className: 'gg-btn', onClick: () => { setDetail(null); load() } }, '← ' + fmt(t, 'stash.back')),
            h('span', { className: 'gg-diff-path' }, detail.ref)),
          !detail.loading && d.files && d.files.length > 0
            ? d.files.map(f => h('div', { className: 'gg-hist-file', key: f.path },
              h('span', { className: 'gg-stat gg-add' }, f.binary ? '·bin' : '+' + (f.adds || 0)),
              h('span', { className: 'gg-stat gg-del' }, f.binary ? '     ' : '-' + (f.dels || 0)),
              h('span', { className: 'gg-dots2' }, f.path)))
            : null,
          detail.loading
            ? h('div', { className: 'gg-loading' }, fmt(t, 'stash.loading'))
            : (d.hunks && d.hunks.length > 0
              ? h(DiffLines, { hunks: d.hunks })
              : h('div', { className: 'gg-note' }, fmt(t, 'diff.empty'))))
      }

      if (!items) return h('div', { className: 'gg-body' }, h('div', { className: 'gg-loading' }, fmt(t, 'common.loading')))

      const run = async (actionKey, input) => {
        setBusy(actionKey)
        await onStart(actionKey, input)
        setBusy('')
        load()
      }

      return h('div', { className: 'gg-body' },
        h('h4', { className: 'gg-sec-h' }, tl(t, gitMode, 'stash.title')),
        items.length === 0
          ? h('div', { className: 'gg-empty' },
            h('p', null, fmt(t, 'stash.empty')),
            h('p', null, fmt(t, 'stash.hint')),
            h('button', { className: 'gg-btn gg-go', onClick: () => onStart('stash', {}) }, fmt(t, 'stash.saveFirst')))
          : items.map(it => h('div', { className: 'gg-stash-item', key: it.ref },
            h('span', { className: 'gg-stash-ref' }, it.ref),
            h('span', { className: 'gg-stash-subj' }, it.subject || fmt(t, 'stash.title')),
            h('span', { className: 'gg-stash-meta' },
              fmt(t, 'stash.files', { n: it.files || 0 }) + ' +' + (it.adds || 0) + ' -' + (it.dels || 0) + ' · ' + shortDate(it.date)),
            h('button', { className: 'gg-btn gg-small', onClick: () => preview(it.ref) }, fmt(t, 'stash.preview')),
            h('button', { className: 'gg-btn gg-small', disabled: busy === 'stashPop', onClick: () => run('stashPop', { ref: it.ref }) }, fmt(t, 'stash.pop')),
            h('button', { className: 'gg-btn gg-small', onClick: () => run('stashApply', { ref: it.ref }) }, fmt(t, 'stash.apply')),
            h('button', { className: 'gg-btn gg-small gg-act gg-risk', onClick: () => run('stashDrop', { ref: it.ref }) }, fmt(t, 'stash.drop')))))
    }

    /** 恢复点面板：列出安全回退点，可看内容、一键找回。*/
    function RecoveryPanel({ api2, t, gitMode, onMutated }) {
      const [list, setList] = useState(null)
      const [busyId, setBusyId] = useState('')
      const [detail, setDetail] = useState(null)
      const load = useCallback(async () => {
        const out = await api2('recoveries')
        setList((out && out.list) || [])
      }, [api2])
      useEffect(() => { load() }, [load])
      if (!list) return h('div', { className: 'gg-body' }, h('div', { className: 'gg-loading' }, fmt(t, 'common.loading')))
      if (list.length === 0) {
        return h('div', { className: 'gg-empty' },
          h('h4', null, tl(t, gitMode, 'recovery.title')),
          h('p', null, fmt(t, 'recovery.empty')))
      }
      const restore = async (id) => {
        setBusyId(id)
        const out = await api2('restoreRecovery', { id })
        setBusyId('')
        if (out && out.ok) { onMutated(); load() } else alertFallback((out && out.applied && (out.applied.reason + (out.applied.hint ? '\n' + out.applied.hint : ''))) || fmt(t, 'result.failed'))
      }
      const showDetail = async (id) => {
        if (detail && detail.id === id) { setDetail(null); return }
        setDetail({ id, loading: true })
        const out = await api2('recoveryDetail', { id })
        setDetail({ id, loading: false, detail: (out && out.detail) || null })
      }
      return h('div', { className: 'gg-body gg-hist' },
        h('h4', { className: 'gg-sec-h' }, tl(t, gitMode, 'recovery.title')),
        list.slice().reverse().map(r => h('div', { className: 'gg-hist-item', key: r.id },
          h('div', { className: 'gg-hist-row' },
            h('span', { className: 'gg-hist-hash' }, '⎇'),
            h('span', { className: 'gg-hist-subj' }, r.label || tl(t, gitMode, 'recovery.title')),
            h('span', { className: 'gg-hist-meta' },
              (r.kind === 'stash' ? fmt(t, 'recovery.legacy') + ' · ' : '') +
              fmt(t, 'recovery.at', { time: shortDate(new Date(r.createdAt).toISOString()) }))),
          h('div', { className: 'gg-hist-detail' },
            h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
              h('button', { className: 'gg-btn gg-go', disabled: busyId === r.id, onClick: () => restore(r.id) },
                busyId === r.id ? fmt(t, 'recovery.restoring') : fmt(t, 'recovery.restore')),
              h('button', { className: 'gg-btn gg-small', onClick: () => showDetail(r.id) }, fmt(t, 'recovery.detail'))),
            detail && detail.id === r.id
              ? (detail.loading
                ? h('div', { className: 'gg-note' }, fmt(t, 'recovery.detailLoading'))
                : (detail.detail && detail.detail.files
                  ? h('div', { style: { marginTop: 6 } },
                    h('div', { className: 'gg-note' }, fmt(t, 'recovery.files', { n: detail.detail.summary ? detail.detail.summary.files : detail.detail.files.length }) + ' +' + ((detail.detail.summary && detail.detail.summary.adds) || 0) + ' -' + ((detail.detail.summary && detail.detail.summary.dels) || 0)),
                    detail.detail.files.map(f => h('div', { className: 'gg-hist-file', key: f.path },
                      h('span', { className: 'gg-stat gg-add' }, '+' + (f.adds || 0)),
                      h('span', { className: 'gg-stat gg-del' }, '-' + (f.dels || 0)),
                      h('span', { className: 'gg-dots2' }, f.path))))
                  : h('div', { className: 'gg-note' }, (detail.detail && detail.detail.plain) || fmt(t, 'recovery.empty'))))
              : null))))
    }

    /** 弹不了原生 alert 时的兜底（面板内提示由调用方处理）。*/
    function alertFallback(msg) {
      try { window.alert(msg) } catch { /* no-op */ }
    }

    // ── not-a-repo guide ───────────────────────────────────────────────────────
    function NotRepoGuide({ t, api2, refresh }) {
      const [busy, setBusy] = useState(false)
      return h('div', { className: 'gg-empty gg-init' },
        h('h4', null, fmt(t, 'common.notRepoTitle')),
        h('p', null, fmt(t, 'common.notRepoBody')),
        h('button', {
          className: 'gg-btn gg-go',
          disabled: busy,
          onClick: async () => {
            setBusy(true)
            const out = await api2('initRepo')
            setBusy(false)
            if (out && out.ok) refresh()
          },
        }, busy ? fmt(t, 'initRepo.busy') : fmt(t, 'common.initRepo')))
    }

    // ── main panel ─────────────────────────────────────────────────────────────
    function GitGuardPanel(props) {
      const t = (props && props.t) || fallbackT
      const sessionId = props && props.ggSessionId
      const st = useGGStore(sessionId)
      const api2 = useMemo(() => makeApi(sessionId), [sessionId])
      const [gitMode, setGitMode] = useState(false)
      const [showChangedOnly, setShowChangedOnly] = useState(true)
      const [view, setView] = useState('files')
      const [diffPath, setDiffPath] = useState(null)
      const [diffMode, setDiffMode] = useState('worktree')
      const [diff, setDiff] = useState(null)
      const [expanded, setExpanded] = useState(() => new Set())
      const [lazy, setLazy] = useState(() => new Map())
      const [selected, setSelected] = useState(() => new Set())
      const [flow, setFlow] = useState(null)
      const [result, setResult] = useState(null)
      const selectedRef = useRef(selected)
      selectedRef.current = selected

      const snap = st.snap
      const rootKey = (snap && snap.root) || ''
      const refresh = useCallback(() => { refreshSnapshot(sessionId, 'manual') }, [sessionId])

      // 仓库换了才清缓存：8 秒轮询的新快照（timestamp 变化）不再打断展开状态。
      const prevRoot = useRef(rootKey)
      useEffect(() => {
        if (prevRoot.current === rootKey) return
        prevRoot.current = rootKey
        setExpanded(new Set())
        setLazy(new Map())
        setSelected(new Set())
        setDiffPath(null)
        setView('files')
      }, [rootKey])

      // 切换 worktree/staged 时重新取 diff：不再永久卡在"加载中…"。
      useEffect(() => {
        if (view !== 'diff' || !diffPath) return undefined
        let alive = true
        setDiff(null)
        api2('fileDiff', { path: diffPath, mode: diffMode }).then(out => {
          if (!alive) return
          if (out && out.ok) setDiff(out.diff)
          else setDiff({ error: 'api', plain: (out && out.error && out.error.message) || 'API error' })
        })
        return () => { alive = false }
      }, [view, diffPath, diffMode, api2])

      const openFile = useCallback((node) => {
        setDiffPath(node.path)
        setView('diff')
      }, [])

      const loadDir = useCallback(async (node) => {
        setLazy(prev => {
          const next = new Map(prev)
          next.set(node.path, { ...(prev.get(node.path) || {}), loading: true })
          return next
        })
        const out = await api2('expandDir', { dir: node.path })
        setLazy(prev => {
          const next = new Map(prev)
          const entry = { ...(prev.get(node.path) || {}), loading: false }
          entry.children = (out && out.ok && out.result && out.result.files)
            ? buildSubTree(out.result.files, node.path)
            : []
          next.set(node.path, entry)
          return next
        })
      }, [api2])

      const toggleDir = useCallback((node) => {
        const isOpen = expanded.has(node.path)
        setExpanded(prev => {
          const next = new Set(prev)
          if (next.has(node.path)) next.delete(node.path)
          else next.add(node.path)
          return next
        })
        if (isOpen) return // 收起不需要拉取
        const cached = lazy.get(node.path)
        if (node.collapsed && !(cached && cached.children)) loadDir(node)
      }, [expanded, lazy, loadDir])

      const pickFile = useCallback((path) => {
        setSelected(prev => {
          const next = new Set(prev)
          if (next.has(path)) next.delete(path)
          else next.add(path)
          return next
        })
      }, [])

      const onMutated = useCallback(() => {
        setSelected(new Set())
        setLazy(new Map())
        refreshSnapshot(sessionId, 'mutation')
      }, [sessionId])

      const executeAction = useCallback(async (actionKey, input) => {
        setFlow(f => (f ? { ...f, busy: true } : f))
        const out = await api2('execute', { actionKey, input, confirmed: true })
        if (out && out.needInput) {
          setFlow(f => ({
            ...(f || {}), actionKey, input,
            plan: out.plan, needInput: true, missing: out.missing || [], busy: false,
          }))
          return
        }
        setFlow(null)
        setResult({ ...(out || {}), _actionKey: actionKey, _input: input })
        if (out && out.ok && out.result && out.result.ok) onMutated()
        else refreshSnapshot(sessionId, 'after-execute')
      }, [api2, sessionId, onMutated])

      const startAction = useCallback(async (actionKey, input0) => {
        setResult(null)
        const input = { ...(input0 || {}) }
        if (!input.paths && ['revert', 'discard', 'restore', 'unstage', 'stage'].includes(actionKey)) {
          input.paths = [...selectedRef.current]
        }
        const out = await api2('plan', { actionKey, input })
        if (!out || !out.ok) {
          setResult({ ok: false, result: {}, logs: [], error: (out && out.error) || { message: 'plan failed' } })
          return
        }
        let hint = null
        if (actionKey === 'switchBranch') {
          const hOut = await api2('branchSwitchHint', { branchName: input.branchName })
          hint = (hOut && hOut.hint) || null
          if (!input.mode) input.mode = hint && hint.dirty ? 'stash' : 'carry'
        }
        if (IMMEDIATE.has(actionKey) && !out.needInput && !out.danger) {
          await executeAction(actionKey, input)
          return
        }
        setFlow({
          actionKey, input, plan: out.plan, danger: out.danger, tutor: out.tutor,
          needInput: out.needInput, missing: out.missing || [], busy: false, hint,
        })
      }, [api2, executeAction])

      const onQuickSave = useCallback(() => { executeAction('save', {}) }, [executeAction])

      const onCardInput = useCallback((patch) => {
        setFlow(f => (f ? { ...f, input: { ...(f.input || {}), ...patch } } : f))
      }, [])

      // switchBranch 的模式/分支变化后重算计划，让命令预览与真正执行保持一致。
      useEffect(() => {
        if (!flow || flow.actionKey !== 'switchBranch' || flow.busy) return undefined
        let alive = true
        const input = flow.input || {}
        if (!input.branchName) return undefined
        api2('plan', { actionKey: 'switchBranch', input }).then(out => {
          if (!alive || !out || !out.ok) return
          setFlow(f => (f && f.actionKey === 'switchBranch' ? { ...f, plan: out.plan, danger: out.danger } : f))
        })
        return () => { alive = false }
      }, [flow && flow.actionKey === 'switchBranch' ? (flow.input.branchName || '') + '|' + (flow.input.mode || '') : '', api2])

      const treeCtx = { expanded, lazy, t, gitMode, showChangedOnly, onToggleDir: toggleDir, onOpenFile: openFile, picked: selected, onPick: pickFile }

      const head = h('div', { className: 'gg-head' },
        h('span', { className: 'gg-head-title' }, fmt(t, 'tab.title')),
        snap && snap.repo && snap.branch
          ? h('span', { className: 'gg-head-sub' }, (gitMode ? 'on ' : fmt(t, 'status.branch') + ' ') + snap.branch)
          : null,
        h('span', { style: { flex: 1 } }),
        h(ModeSwitch, { mode: gitMode ? 'git' : 'plain', onMode: m => setGitMode(m === 'git'), t }),
        h('button', { className: 'gg-btn', onClick: refresh }, fmt(t, 'common.refresh')))

      if (!snap) {
        return h('div', { className: 'gg-root' }, h(GGStyles), head,
          h('div', { className: 'gg-loading' }, fmt(t, 'common.loading')))
      }
      if (!snap.repo) {
        return h('div', { className: 'gg-root' }, h(GGStyles), head, h(NotRepoGuide, { t, api2, refresh }))
      }

      const summary = snap.summary || { changed: 0, staged: 0, untracked: 0, conflicts: 0 }
      const stats = snap.stats || { adds: 0, dels: 0 }

      // 分支领先/落后提示
      const ab = snap.aheadBehind
      const chips = []
      if (summary.conflicts > 0) chips.push(h('span', { className: 'gg-chip gg-bad', key: 'conf' }, fmt(t, 'status.conflict') + ' ×' + summary.conflicts))
      if (ab && ab.ahead > 0) chips.push(h('span', { className: 'gg-chip', key: 'ahead' }, fmt(t, 'status.ahead', { n: ab.ahead })))
      if (ab && ab.behind > 0) chips.push(h('span', { className: 'gg-chip gg-warn', key: 'behind' }, fmt(t, 'status.behind', { n: ab.behind })))

      const nav = h('div', { className: 'gg-nav' },
        h('button', {
          className: 'gg-viewbtn' + (view === 'files' ? ' gg-on' : ''),
          onClick: () => { setView('files'); setDiffPath(null) },
        }, tl(t, gitMode, 'nav.files')),
        h('button', {
          className: 'gg-viewbtn' + (view === 'history' ? ' gg-on' : ''),
          onClick: () => setView('history'),
        }, tl(t, gitMode, 'nav.history')),
        h('button', {
          className: 'gg-viewbtn' + (view === 'stash' ? ' gg-on' : ''),
          onClick: () => setView('stash'),
        }, tl(t, gitMode, 'nav.stash')),
        h('button', {
          className: 'gg-viewbtn' + (view === 'recovery' ? ' gg-on' : ''),
          onClick: () => setView('recovery'),
        }, tl(t, gitMode, 'nav.recovery')),
        h('span', { className: 'gg-nav-sp' }),
        view === 'files' && !diffPath ? h('div', { className: 'gg-toggleset' },
          h('button', {
            className: 'gg-viewbtn' + (showChangedOnly ? ' gg-on' : ''),
            onClick: () => setShowChangedOnly(true),
          }, tl(t, gitMode, 'tree.viewChanged')),
          h('button', {
            className: 'gg-viewbtn' + (!showChangedOnly ? ' gg-on' : ''),
            onClick: () => setShowChangedOnly(false),
          }, tl(t, gitMode, 'tree.viewAll'))) : null)

      const summaryBar = h('div', { className: 'gg-summary' },
        h('span', { className: 'gg-summary-num' }, String(summary.changed || 0)),
        h('span', { className: 'gg-summary-sub' }, fmt(t, 'common.changedFiles') + ' · ' + fmt(t, 'common.files', { n: summary.files || 0 })),
        h('span', { className: 'gg-stat gg-add' }, '+' + (stats.adds || 0)),
        h('span', { className: 'gg-stat gg-del' }, '-' + (stats.dels || 0)),
        chips)

      // 冲突白话引导：有冲突时在操作条上方展开一段新手可懂的说明与两步自救。
      const conflictGuide = (summary.conflicts || 0) > 0 ? h('div', { className: 'gg-conflict-guide' },
        h('div', { className: 'gg-err' }, fmt(t, 'conflict.title', { n: summary.conflicts })),
        h('div', { className: 'gg-note' }, fmt(t, 'conflict.body')),
        h('div', { className: 'gg-note' }, fmt(t, 'conflict.steps'))) : null

      const busy = !!(flow && flow.busy)
      const actionsBar = h(ActionsBar, {
        t, gitMode, snap, selected, busy,
        onStart: startAction,
        onQuickSave,
      })

      let body
      if (view === 'recovery') {
        body = h(RecoveryPanel, { api2, t, gitMode, onMutated })
      } else if (view === 'stash') {
        body = h(StashPanel, { api2, t, gitMode, onStart: startAction, onMutated })
      } else if (view === 'history') {
        body = h(HistoryPanel, { api2, t, gitMode, onStart: startAction })
      } else if (view === 'diff' && diffPath) {
        body = h(DiffView, {
          diff, path: diffPath, t, mode: diffMode, onDiffMode: setDiffMode, canStage: true,
          onBack: () => { setView('files'); setDiffPath(null) },
        })
      } else {
        const root = snap.tree || { children: [] }
        const shown = showChangedOnly ? pruneChanged(root) : root
        const rows = shown && shown.children && shown.children.length > 0
          ? shown.children.map(c => renderTreeNode(c, 0, treeCtx))
          : [h('div', { className: 'gg-empty', key: 'empty' }, h('p', null, fmt(t, summary.changed > 0 ? 'tree.empty' : 'common.noChanges')))]
        body = h('div', { className: 'gg-body' }, rows)
      }

      const card = flow ? h(ActionCard, {
        flow, t, gitMode, snap, api2, onInput: onCardInput,
        onCancel: () => setFlow(null),
        onConfirm: () => executeAction(flow.actionKey, flow.input || {}),
      }) : null

      const resultCard = result ? h(RunResult, {
        out: result, t, api2,
        onClose: () => setResult(null),
        onRetry: result._actionKey
          ? () => { setResult(null); executeAction(result._actionKey, result._input || {}) }
          : null,
      }) : null

      return h('div', { className: 'gg-root' },
        h(GGStyles), head, summaryBar, conflictGuide, actionsBar, card, resultCard,
        h(BranchBar, { t, gitMode, snap, onStart: startAction }), nav, body)
    }

    function GitGuardTitle(props) {
      const t = (props && props.t) || fallbackT
      return h('span', null, fmt(t, 'tab.title'))
    }

    // ── composer dock banner ────────────────────────────────────────────────────
    function PendingBanner(props, ctxRef) {
      // banner 挂在 composer.dock（session 范围）；props 由 inject 工厂供给
      const t = (props && props.t) || fallbackT
      const sessionId = props && props.ggSessionId
      const st = useGGStore(sessionId)
      const snap = st.snap
      if (!snap || !snap.repo) return null
      const changed = (snap.summary && snap.summary.changed) || 0
      if (changed === 0) return null
      const open = () => {
        const ctx = ctxRef.current
        try { ctx && ctx.sidebarRight && ctx.sidebarRight.openTab(TAB_KIND) } catch { /* host version drift */ }
      }
      return h('div', { className: 'gg-banner', onClick: open, role: 'button', tabIndex: 0 },
        h(GGStyles),
        h('span', { className: 'gg-banner-main' },
          h('div', { className: 'gg-banner-title' }, fmt(t, 'banner.pending', { n: changed })),
          h('div', { className: 'gg-banner-sub' }, fmt(t, 'banner.view'))),
        h('span', { className: 'gg-banner-btn' }, fmt(t, 'banner.view')))
    }

    // ── module wiring ──────────────────────────────────────────────────────────
    let fallbackT = key => key
    const ctxRef = { current: null }

    return {
      inject: ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight', 'sessions'],
      apply(ctx) {
        ctxRef.current = ctx
        const T = ctx.locale.bind(NS)
        fallbackT = T // components use props.t when the host provides it

        ctx.effect(() => ctx.locale.register(NS, DICTS), 'git-guard: locale')

        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: TAB_ID,
          kind: TAB_KIND,
          title: () => fmt(T, 'tab.title'),
          guide: [{
            id: 'git-guard',
            order: 50,
            title: () => fmt(T, 'guide.title'),
            description: () => fmt(T, 'guide.description'),
          }],
          keepMounted: true,
        }), 'git-guard: sidebar tab')

        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: TAB_ID,
          locale: NS,
          inject: (sessionId) => ({ ggSessionId: sessionId }),
        }, GitGuardPanel)), 'git-guard: panel body')

        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab.title',
          key: TAB_ID,
          locale: NS,
        }, GitGuardTitle)), 'git-guard: panel title')

        ctx.effect(() => ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'git-guard-banner',
          order: 40,
          label: () => fmt(T, 'tab.title'),
          inject: (sessionId) => ({ ggSessionId: sessionId }),
        }, function BannerP(props) {
          // thin wrapper: docked components receive inject() results as props
          return PendingBanner(props, ctxRef)
        })), 'git-guard: composer banner')
      },

      // 仅供自动化测试（不影响宿主装载）：纯函数 + 字典 + 冲突行组件。
      __test: {
        DICTS, fmt, tl, buildSubTree, pruneChanged, normalizeNewFileDiff,
        CONFLICT_LINE_RE, isConflictLine, DiffLines, GG_CSS, stores, API_PATH,
        api, storeFor, makeApi, refreshSnapshot,
      },
    }
  },
})

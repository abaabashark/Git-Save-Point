import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { createInterface } from "node:readline"
import vm from "node:vm"

const pluginRoot = fileURLToPath(new URL("..", import.meta.url))
const serverPath = join(pluginRoot, "app/server.cjs")
const git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8" })

// ---------- fixture repo ----------
const fixture = await mkdtemp(join(tmpdir(), "gsp-app-"))
const nonRepo = await mkdtemp(join(tmpdir(), "gsp-nonrepo-"))
git(["init", "-b", "main"], fixture)
git(["config", "user.email", "t@t.t"], fixture)
git(["config", "user.name", "T"], fixture)
await writeFile(join(fixture, "a.txt"), "one\n")
git(["add", "-A"], fixture)
git(["commit", "-m", "init"], fixture)

// ---------- protocol client ----------
const child = spawn(process.execPath, [serverPath], { stdio: ["pipe", "pipe", "inherit"] })
const lines = createInterface({ input: child.stdout })
const pending = new Map()
let id = 0
lines.on("line", line => {
  const response = JSON.parse(line)
  const item = pending.get(response.id)
  if (item) { pending.delete(response.id); clearTimeout(item.timer); item.resolve(response) }
})
const call = (method, params = {}) => new Promise((resolve, reject) => {
  const requestId = ++id
  const timer = setTimeout(() => { pending.delete(requestId); reject(new Error(`Timeout: ${method}`)) }, 40000)
  pending.set(requestId, { resolve, reject, timer })
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: requestId, method, params })}\n`)
})
const tool = (name, args = {}, cwd = fixture) =>
  call("tools/call", { name, arguments: args, _meta: { "com.qoder/request-context-v1": { cwd } } })

try {
  // ===== non-app host =====
  const init = await call("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "smoke", version: "1" } })
  assert.equal(init.result.protocolVersion, "2025-11-25")
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
  const plainTools = (await call("tools/list")).result.tools
  assert.equal(plainTools.length, 6)
  assert.ok(plainTools.every(t => !t._meta))
  assert.ok(!plainTools.some(t => t.name === "open_git_panel" || t.name === "git_restore"))

  const resource = (await call("resources/read", { uri: "ui://git-save-point/panel.html" })).result.contents[0]
  assert.equal(resource.mimeType, "text/html;profile=mcp-app")
  assert.deepEqual(resource._meta["qoder/ui"], { availableDisplayModes: ["fullscreen"], preferredDisplayMode: "fullscreen" })
  assert.ok(resource.text.includes("gsp-") && !resource.text.includes("/* APP_SCRIPT */"))
  assert.ok(resource.text.includes("[hidden] { display:none !important; }"))

  const status = await tool("git_status")
  assert.equal(status.result.structuredContent.ok, true)
  assert.equal(status.result.structuredContent.snapshot.branch, "main")
  assert.equal(status.result.structuredContent.cwd, fixture)
  assert.ok(status.result.content[0].text.includes("main"))

  const denied = await tool("git_save", { message: "x" })
  assert.equal(denied.result.isError, true)
  assert.ok(denied.result.content[0].text.includes("面板"))

  // ===== app host =====
  await call("initialize", { protocolVersion: "2025-11-25", capabilities: {
    extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } },
  }, clientInfo: { name: "app-host", version: "1" } })
  const appTools = (await call("tools/list")).result.tools
  assert.equal(appTools.length, 11)
  const entry = appTools.find(t => t.name === "open_git_panel")
  assert.deepEqual(entry._meta["qoder/ui"].entrypoints, [{ type: "thread" }])
  assert.deepEqual(entry._meta.ui.visibility, ["app"])
  assert.equal(entry.title, "Git 面板")
  for (const name of ["git_save", "git_checkpoint", "git_restore", "git_init"]) {
    assert.deepEqual(appTools.find(t => t.name === name)._meta.ui.visibility, ["app"])
  }

  const panel = await tool("open_git_panel")
  assert.equal(panel.result.structuredContent.ok, true)
  assert.equal(panel.result.structuredContent.snapshot.repo, true)
  assert.ok(Array.isArray(panel.result.structuredContent.recoveries))

  // save flow
  await writeFile(join(fixture, "a.txt"), "one\ntwo\n")
  const saved = await tool("git_save", { message: "第二行" })
  assert.equal(saved.result.structuredContent.ok, true)
  const log = await tool("git_log", { limit: 10 })
  assert.ok(log.result.structuredContent.commits.length >= 2)
  assert.ok(log.result.structuredContent.commits.some(c => c.subject === "第二行"))

  // scan gate
  await writeFile(join(fixture, ".env"), "SECRET_KEY=abc123def456\n")
  const blocked = await tool("git_save", {})
  assert.equal(blocked.result.isError, true)
  assert.equal(blocked.result.structuredContent.blocked, true)
  assert.ok(blocked.result.structuredContent.warnings.some(w => w.path === ".env"))
  const forced = await tool("git_save", { force: true, message: "含 env" })
  assert.equal(forced.result.structuredContent.ok, true)

  // checkpoint + restore with confirm gate
  await writeFile(join(fixture, "a.txt"), "one\ntwo\nthree\n")
  const cp = await tool("git_checkpoint", { label: "测试保护点" })
  assert.equal(cp.result.structuredContent.ok, true)
  const recId = cp.result.structuredContent.recovery.id
  const recs = await tool("git_recoveries")
  assert.ok(recs.result.structuredContent.recoveries.some(r => r.id === recId))
  const detail = await tool("git_recovery_detail", { id: recId })
  assert.ok(detail.result.structuredContent.files.some(f => f.path === "a.txt"))

  await writeFile(join(fixture, "a.txt"), "clobbered\n")
  const needConfirm = await tool("git_restore", { id: recId })
  assert.equal(needConfirm.result.structuredContent.needConfirm, true)
  assert.ok(needConfirm.result.structuredContent.confirm.length > 10)
  assert.equal(await readFile(join(fixture, "a.txt"), "utf8"), "clobbered\n")
  const restored = await tool("git_restore", { id: recId, confirm: true })
  assert.equal(restored.result.structuredContent.ok, true)
  assert.equal(await readFile(join(fixture, "a.txt"), "utf8"), "one\ntwo\nthree\n")
  assert.ok(restored.result.structuredContent.protectedId)

  // diff
  await writeFile(join(fixture, "a.txt"), "one\ntwo\nthree\nfour\n")
  const diff = await tool("git_diff", { path: "a.txt" })
  assert.ok(diff.result.structuredContent.diff.text.includes("+four"))

  // validation + errors
  assert.equal((await tool("git_diff", {})).result.structuredContent.error, "invalid-args")
  assert.equal((await tool("git_status", { cwd: "relative/path" })).result.structuredContent.error, "invalid-args")
  assert.equal((await tool("git_status", { bogus: 1 })).result.structuredContent.error, "invalid-args")
  assert.equal((await tool("git_log", { limit: 999 })).result.structuredContent.error, "invalid-args")
  assert.equal((await tool("no_such_tool")).result.isError, true)
  assert.equal((await call("resources/read", { uri: "ui://unknown/x.html" })).error.code, -32602)
  assert.equal((await call("unknown/method")).error.code, -32601)

  // non-repo + init
  const nr = await tool("git_status", {}, nonRepo)
  assert.equal(nr.result.structuredContent.error, "not-a-repo")
  const nrPanel = await tool("open_git_panel", {}, nonRepo)
  assert.equal(nrPanel.result.structuredContent.error, "not-a-repo")
  const inited = await tool("git_init", {}, nonRepo)
  assert.equal(inited.result.structuredContent.ok, true)
  assert.equal((await tool("git_status", {}, nonRepo)).result.structuredContent.snapshot.repo, true)

  console.log("Protocol: 30+ checks passed (host gating, entrypoint, save/scan/force, confirm-gated restore, diff, validation, init).")

  // ===== page simulation =====
  const pageScript = /<script>([\s\S]*?)<\/script>/i.exec(resource.text)[1]
  const registry = new Map()
  class ClassList {
    constructor(node) { this.node = node; this.set = new Set() }
    toggle(name, force) { const on = force === undefined ? !this.set.has(name) : force; on ? this.set.add(name) : this.set.delete(name); this.sync() }
    contains(name) { return this.set.has(name) }
    sync() { this.node._className = [...this.set].join(" ") }
  }
  class FakeElement {
    constructor(tag) {
      this.tagName = String(tag).toLowerCase(); this.children = []; this._text = ""; this.dataset = {}
      this.handlers = new Map(); this.attributes = {}; this.hidden = false; this.disabled = false
      this.value = ""; this.checked = false; this.title = ""; this._className = ""
      this.classList = new ClassList(this)
    }
    get className() { return this._className }
    set className(v) { this._className = v; this.classList.set = new Set(String(v).split(/\s+/).filter(Boolean)) }
    get textContent() { return this._text + this.children.map(c => c.textContent).join("") }
    set textContent(v) { this._text = String(v); this.children = [] }
    append(...nodes) { this.children.push(...nodes) }
    replaceChildren(...nodes) { this.children = [...nodes] }
    addEventListener(name, fn) { this.handlers.set(name, fn) }
    removeEventListener(name) { this.handlers.delete(name) }
    setAttribute(name, value) { this.attributes[name] = value }
    focus() { focused = this }
    querySelector(sel) {
      const tag = sel.toLowerCase()
      const walk = node => { for (const c of node.children) { if (c.tagName === tag) return c; const r = walk(c); if (r) return r } return null }
      return walk(this)
    }
    click() { const fn = this.handlers.get("click"); if (fn) fn({ target: this }) }
  }
  let focused = null
  const node = sel => { if (!registry.has(sel)) registry.set(sel, new FakeElement("div")); return registry.get(sel) }
  const tabs = ["changes", "recoveries", "log"].map(tab => { const n = new FakeElement("button"); n.dataset.tab = tab; return n })
  const modeBtns = ["worktree", "staged"].map(mode => { const n = new FakeElement("button"); n.dataset.mode = mode; return n })
  const documentElement = new FakeElement("html")
  const document = {
    querySelector: node, documentElement,
    createElement: tag => new FakeElement(tag),
    querySelectorAll: sel => sel === ".tab" ? tabs : sel === "#diff-mode button" ? modeBtns : [],
    handlers: new Map(),
    addEventListener(name, fn) { this.handlers.set(name, fn) },
    removeEventListener(name) { this.handlers.delete(name) },
  }
  const sent = []
  const parent = { postMessage(message) { sent.push(message) } }
  const window = { parent, handlers: new Map(), addEventListener(name, fn) { this.handlers.set(name, fn) }, removeEventListener(name) { this.handlers.delete(name) } }
  const timers = new Map(); let timerId = 0
  const env = {
    window, document, console,
    setTimeout(fn) { const key = ++timerId; timers.set(key, fn); return key },
    clearTimeout(key) { timers.delete(key) },
    Date, Math, Number, String, Array, Object, Promise, Set, Map, JSON, Error, Boolean, isNaN,
  }
  vm.runInNewContext(pageScript, env)
  const deliver = data => window.handlers.get("message")({ source: parent, data: { jsonrpc: "2.0", ...data } })
  const flush = () => new Promise(resolve => setImmediate(resolve))
  const lastCall = () => [...sent].reverse().find(m => m.method === "tools/call")
  const replyTo = (msg, result) => deliver({ id: msg.id, result })

  const handshake = sent.find(m => m.method === "ui/initialize")
  assert.ok(handshake)
  assert.deepEqual([...handshake.params.appCapabilities.availableDisplayModes], ["fullscreen"])
  replyTo(handshake, { protocolVersion: "2026-01-26", hostCapabilities: { serverTools: {} }, hostContext: { theme: "light", displayMode: "fullscreen" } })
  await flush()
  assert.ok(sent.some(m => m.method === "ui/notifications/initialized"))
  assert.equal(node("#refresh").disabled, false)
  assert.equal(node("#save").disabled, true) // no repo data yet

  const now = Date.now()
  const snapshotFixture = {
    repo: true, root: fixture, branch: "main", detached: false, emptyRepo: false,
    head: { hash: "abc", subject: "init" }, aheadBehind: null,
    summary: { files: 1, staged: 0, untracked: 0, conflicts: 0 },
    entries: [{ path: "a.txt", state: "modified", dir: false, ignored: false }],
    stats: { byPath: { "a.txt": { adds: 2, dels: 1 } } },
  }
  const agentRec = { id: "ragent1", label: "AI 改码前自动保护点", source: "agent", createdAt: now - 60000 }
  deliver({ method: "ui/notifications/tool-result", params: { structuredContent: {
    ok: true, cwd: fixture, snapshot: snapshotFixture, recoveries: [agentRec], latestAgentRecovery: agentRec,
  } } })
  assert.equal(node("#repo-line").textContent, fixture)
  assert.equal(node("#branch-badge").textContent, "main")
  assert.equal(node("#save").disabled, false)
  assert.equal(node("#file-list").children.length, 1)
  assert.equal(node("#agent-banner").hidden, false)

  // foreign source ignored
  window.handlers.get("message")({ source: {}, data: { jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { structuredContent: { ok: true, cwd: "/evil", snapshot: { ...snapshotFixture, root: "/evil" }, recoveries: [] } } } })
  assert.equal(node("#repo-line").textContent, fixture)

  // file click → diff
  node("#file-list").children[0].click()
  await flush()
  let msg = lastCall()
  assert.equal(msg.params.name, "git_diff")
  assert.equal(msg.params.arguments.path, "a.txt")
  assert.equal(msg.params.arguments.cwd, fixture)
  replyTo(msg, { structuredContent: { ok: true, cwd: fixture, diff: { path: "a.txt", mode: "worktree", empty: false, text: "@@ -1 +1 @@\n-old\n+new" } } })
  await flush()
  assert.equal(node("#view-diff").hidden, false)
  assert.equal(node("#view-changes").hidden, true)
  assert.ok(node("#diff-body").children[0].children.some(l => l.className.includes("add")))
  node("#diff-back").click()
  assert.equal(node("#view-changes").hidden, false)

  // recoveries tab → detail → restore confirm flow
  tabs[1].click()
  assert.equal(node("#view-recoveries").hidden, false)
  node("#recovery-list").children[0].click()
  await flush()
  msg = lastCall()
  assert.equal(msg.params.name, "git_recovery_detail")
  replyTo(msg, { structuredContent: { ok: true, cwd: fixture, id: "ragent1", label: "AI 改码前自动保护点", source: "agent", createdAt: now, files: [{ path: "a.txt", adds: 1, dels: 0, state: "modified" }], summary: { files: 1, adds: 1, dels: 0 } } })
  await flush()
  assert.equal(node("#view-recovery").hidden, false)
  node("#rec-restore").click()
  await flush()
  msg = lastCall()
  assert.equal(msg.params.name, "git_restore")
  assert.equal(msg.params.arguments.confirm, undefined)
  replyTo(msg, { isError: true, structuredContent: { ok: false, needConfirm: true, confirm: "工作区将整体回到恢复点时的样子……", cwd: fixture } })
  await flush()
  assert.equal(node("#overlay").hidden, false)
  assert.equal(node("#dialog-title").textContent, "确认回档")
  const confirmBtn = node("#dialog-actions").children[0]
  assert.equal(focused, confirmBtn)
  confirmBtn.click()
  await flush()
  msg = lastCall()
  assert.equal(msg.params.arguments.confirm, true)
  replyTo(msg, { structuredContent: { ok: true, cwd: fixture, protectedId: "rauto1" } })
  await flush()
  // afterWrite → refresh: status then recoveries
  msg = lastCall()
  assert.equal(msg.params.name, "git_status")
  replyTo(msg, { structuredContent: { ok: true, cwd: fixture, snapshot: snapshotFixture, latestAgentRecovery: null } })
  await flush()
  msg = lastCall()
  assert.equal(msg.params.name, "git_recoveries")
  replyTo(msg, { structuredContent: { ok: true, cwd: fixture, recoveries: [], latestAgentRecovery: null } })
  await flush()
  assert.equal(node("#overlay").hidden, true)
  assert.ok(node("#app-status").textContent.includes("已回档"))

  // save blocked → force flow
  node("#save").click()
  assert.equal(node("#overlay").hidden, false)
  const input = node("#dialog-body").children.find(c => c.tagName === "input")
  input.value = "测试存档"
  node("#dialog-actions").children[0].click()
  await flush()
  msg = lastCall()
  assert.equal(msg.params.name, "git_save")
  assert.equal(msg.params.arguments.message, "测试存档")
  replyTo(msg, { isError: true, structuredContent: { ok: false, blocked: true, warnings: [{ path: ".env", reason: "疑似密钥" }], cwd: fixture } })
  await flush()
  assert.equal(node("#dialog-title").textContent, "存档被安检拦下")
  const check = node("#dialog-body").children.flatMap(c => c.children).find(c => c.tagName === "input" && c.attributes.type === "checkbox")
  const forceBtn = node("#dialog-actions").children[0]
  forceBtn.click() // unchecked → no call
  await flush()
  assert.equal(lastCall().params.name, "git_save")
  assert.ok(node("#app-status").textContent.includes("勾选"))
  check.checked = true
  forceBtn.click()
  await flush()
  msg = lastCall()
  assert.equal(msg.params.arguments.force, true)
  replyTo(msg, { structuredContent: { ok: true, cwd: fixture, forced: true } })
  await flush()
  msg = lastCall()
  assert.equal(msg.params.name, "git_status")
  replyTo(msg, { structuredContent: { ok: true, cwd: fixture, snapshot: snapshotFixture, latestAgentRecovery: null } })
  await flush()
  msg = lastCall()
  replyTo(msg, { structuredContent: { ok: true, cwd: fixture, recoveries: [], latestAgentRecovery: null } })
  await flush()
  assert.ok(node("#app-status").textContent.includes("已强制存档"))

  // theme push without reload
  deliver({ method: "ui/notifications/host-context-changed", params: { theme: "dark" } })
  assert.equal(documentElement.dataset.theme, "dark")

  // log tab lazy load
  tabs[2].click()
  await flush()
  msg = lastCall()
  assert.equal(msg.params.name, "git_log")
  replyTo(msg, { structuredContent: { ok: true, cwd: fixture, commits: [{ hash: "abc1234", short: "abc1234", subject: "init", date: new Date(now).toISOString(), adds: 1, dels: 0, files: 1 }] } })
  await flush()
  assert.equal(node("#log-list").children.length, 1)

  // teardown cleanup
  deliver({ id: "teardown", method: "ui/resource-teardown" })
  await flush()
  assert.ok(sent.some(m => m.id === "teardown" && m.result))
  assert.equal(window.handlers.size, 0)
  assert.equal(document.handlers.size, 0)
  assert.equal(timers.size, 0)
  assert.equal(node("#save").disabled, true)
  assert.equal(node("#app-status").textContent, "面板已关闭")

  console.log("Page: handshake, initial render, source filtering, diff view, confirm-gated restore, scan-blocked force save, theme, lazy log, teardown — all passed.")
} finally {
  for (const item of pending.values()) clearTimeout(item.timer)
  lines.close()
  child.stdin.end()
  child.kill()
  await rm(fixture, { recursive: true, force: true })
  await rm(nonRepo, { recursive: true, force: true })
}
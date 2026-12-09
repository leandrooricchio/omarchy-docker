const assert = require("assert")
const Model = require("../Model.js")

// ---------------------------------------------------------------- stateRules

assert.deepStrictEqual(Model.stateRules("running"), {
  start: false, stopRestart: true, remove: false, active: true, pause: true, unpause: false, kill: true
})
assert.deepStrictEqual(Model.stateRules("paused"), {
  start: false, stopRestart: true, remove: false, active: true, pause: false, unpause: true, kill: false
})
assert.deepStrictEqual(Model.stateRules("restarting"), {
  start: false, stopRestart: true, remove: false, active: true, pause: false, unpause: false, kill: true
})
assert.deepStrictEqual(Model.stateRules("created"), {
  start: true, stopRestart: false, remove: true, active: false, pause: false, unpause: false, kill: false
})
assert.deepStrictEqual(Model.stateRules("exited"), {
  start: true, stopRestart: false, remove: true, active: false, pause: false, unpause: false, kill: false
})
assert.deepStrictEqual(Model.stateRules("dead"), {
  start: false, stopRestart: false, remove: true, active: false, pause: false, unpause: false, kill: false
})
assert.deepStrictEqual(Model.stateRules("removing"), {
  start: false, stopRestart: false, remove: false, active: false, pause: false, unpause: false, kill: false
})
// An unrecognised state offers nothing rather than guessing.
assert.deepStrictEqual(Model.stateRules("something-new"), {
  start: false, stopRestart: false, remove: false, active: false, pause: false, unpause: false, kill: false
})

// ------------------------------------------------------------------ parseList

const listRaw = [
  ["web", "nginx:alpine", "running", "Up 3 minutes", "myapp", "healthy", "0", "8080>80/tcp 8443>443/tcp", ""].join("\x1f"),
  ["db", "postgres:18-alpine", "running", "Up 3 minutes (unhealthy)", "myapp", "", "2", "", ""].join("\x1f"),
  ["worker", "myapp-worker", "restarting", "Restarting (1) 5 seconds ago", "", "", "7", "", ""].join("\x1f"),
  ["old", "alpine:latest", "exited", "Exited (0) 2 hours ago", "", "", "0", "", ""].join("\x1f"),
  // A short row — fewer than FIELDS entries — is a truncated read, dropped.
  ["broken", "image"].join("\x1f"),
  ""
].join("\n")

const rows = Model.parseList(listRaw)
assert.strictEqual(rows.length, 4)

assert.strictEqual(rows[0].name, "web")
assert.strictEqual(rows[0].health, "healthy")
assert.strictEqual(rows[0].active, true)
assert.strictEqual(rows[0].running, true)
assert.deepStrictEqual(rows[0].ports, [
  { host: 8080, container: 80, proto: "tcp" },
  { host: 8443, container: 443, proto: "tcp" }
])

// Health falls back to parsing the status string when the structured field
// (which docker leaves blank on older daemons) is empty.
assert.strictEqual(rows[1].health, "unhealthy")
assert.strictEqual(Model.needsAttention(rows[1]), true)

assert.strictEqual(rows[2].state, "restarting")
assert.strictEqual(rows[2].active, true)
assert.strictEqual(rows[2].running, false)
assert.strictEqual(Model.needsAttention(rows[2]), true)

assert.strictEqual(rows[3].active, false)
assert.strictEqual(Model.needsAttention(rows[3]), false)

assert.strictEqual(Model.findRow(rows, "db").name, "db")
assert.strictEqual(Model.findRow(rows, "nope"), null)

assert.strictEqual(Model.statusText({ status: "Up 3 minutes" }), "Up 3 minutes")
assert.strictEqual(Model.statusText({ status: "", state: "created" }), "Created")

// ------------------------------------------------------------------ parsePorts

assert.deepStrictEqual(Model.parsePorts("8080>80/tcp 5432>5432/udp  9000>9000/tcp"), [
  { host: 8080, container: 80, proto: "tcp" },
  { host: 9000, container: 9000, proto: "tcp" }
])
assert.deepStrictEqual(Model.parsePorts(""), [])
assert.deepStrictEqual(Model.parsePorts(">5432/tcp"), []) // an unresolved dynamic binding is skipped, not half-parsed

// ------------------------------------------------------------------ parseStats

const statsRaw = [
  "#meta\x1f8\x1f16000000",
  "web\x1f12.34%\x1f340MiB / 1.9GiB\x1f17.89%",
  "db\x1f0.50%\x1f81.72MiB / 1.9GiB\x1f4.20%",
  ""
].join("\n")

const stats = Model.parseStats(statsRaw)
assert.strictEqual(stats.nproc, 8)
assert.strictEqual(stats.memTotalBytes, 16000000 * 1024)
assert.strictEqual(Object.keys(stats.byName).length, 2)
assert.strictEqual(stats.byName.web.cpuPercent, 12.34)
assert.strictEqual(Math.round(stats.byName.web.memUsedBytes), Math.round(340 * 1024 * 1024))
assert.strictEqual(stats.byName.web.memPercent, 17.89)

// Missing the #meta line entirely still parses container rows, just with
// the safe defaults (1 core, no known total).
const statsNoMeta = Model.parseStats("web\x1f5.00%\x1f10MiB / 1GiB\x1f1.00%")
assert.strictEqual(statsNoMeta.nproc, 1)
assert.strictEqual(statsNoMeta.memTotalBytes, 0)
assert.strictEqual(Object.keys(statsNoMeta.byName).length, 1)

assert.strictEqual(Model.parseMemString("400KiB"), 400 * 1024)
assert.strictEqual(Model.parseMemString("1.658GiB"), 1.658 * 1024 * 1024 * 1024)
assert.strictEqual(Model.parseMemString("0B"), 0)
assert.strictEqual(Model.parseMemString("garbage"), 0)
assert.strictEqual(Model.parsePercentString("42.73%"), 42.73)
assert.strictEqual(Model.parsePercentString(""), 0)

// ------------------------------------------------------------------ totalStats

const total = Model.totalStats(stats.byName, stats.nproc, stats.memTotalBytes)
assert.strictEqual(total.containerCount, 2)
// 12.34 + 0.50 = 12.84, normalized against 8 cores.
assert.ok(Math.abs(total.cpuPercentOfSystem - 12.84 / 8) < 1e-9)
assert.ok(Math.abs(total.memUsedBytes - (stats.byName.web.memUsedBytes + stats.byName.db.memUsedBytes)) < 1)
assert.ok(total.memPercentOfSystem > 0 && total.memPercentOfSystem < 5)

// Never divides by zero cores or a zero total.
const zeroTotal = Model.totalStats({}, 0, 0)
assert.strictEqual(zeroTotal.cpuPercentOfSystem, 0)
assert.strictEqual(zeroTotal.memPercentOfSystem, 0)

// ------------------------------------------------------------------ formatting

assert.strictEqual(Model.formatPercent(12.6), "13%")
assert.strictEqual(Model.formatPercent(0), "0%")
assert.strictEqual(Model.formatBytes(0), "0 B")
assert.strictEqual(Model.formatBytes(512), "512 B")
assert.strictEqual(Model.formatBytes(1024), "1.00 KiB")
assert.strictEqual(Model.formatBytes(1536), "1.50 KiB")
assert.strictEqual(Model.formatBytes(1024 * 1024 * 340), "340 MiB")
assert.strictEqual(Model.formatBytes(1024 * 1024 * 1024 * 1.5), "1.50 GiB")

// -------------------------------------------------------------------- actions

const runningRow = { state: "running", running: true, ports: [{ host: 8080, container: 80, proto: "tcp" }] }
const runningActions = Model.rowActions(runningRow).map(a => a.id)
assert.deepStrictEqual(runningActions, ["restart", "stop"])

const exitedRow = { state: "exited", running: false, ports: [] }
assert.deepStrictEqual(Model.rowActions(exitedRow).map(a => a.id), ["start", "remove"])

const pausedRow = { state: "paused", running: false, ports: [] }
assert.deepStrictEqual(Model.rowActions(pausedRow).map(a => a.id), ["restart", "stop"])

const deadRow = { state: "dead", running: false, ports: [] }
assert.deepStrictEqual(Model.rowActions(deadRow).map(a => a.id), ["remove"])

const runningMenu = Model.rowMenuActions(runningRow).map(a => a.id)
assert.deepStrictEqual(runningMenu, ["logs", "shell", "pause", "kill", "open"])

const pausedMenu = Model.rowMenuActions(pausedRow).map(a => a.id)
assert.deepStrictEqual(pausedMenu, ["logs", "unpause"])

const exitedMenu = Model.rowMenuActions(exitedRow).map(a => a.id)
assert.deepStrictEqual(exitedMenu, ["logs"])

// A published port is never offered while the container is not running —
// nothing would be listening on it.
assert.deepStrictEqual(
  Model.rowMenuActions({ state: "exited", running: false, ports: [{ host: 8080, container: 80, proto: "tcp" }] }).map(a => a.id),
  ["logs"]
)

assert.strictEqual(Model.clampIndex(5, 3), 2)
assert.strictEqual(Model.clampIndex(-1, 3), 0)
assert.strictEqual(Model.clampIndex(1, 0), 0)

// ------------------------------------------------------------------ row text

// The row's own line is up-time plus live CPU/RAM, nothing else — no
// health, project, restarts, or ports. Those only show once expanded.
assert.strictEqual(Model.rowStatLine(runningRow, undefined), "")
assert.strictEqual(
  Model.rowStatLine(runningRow, { cpuPercent: 12.34, memUsedBytes: 1024 * 1024 * 340 }),
  "cpu 12% · 340 MiB"
)

assert.strictEqual(Model.expandedMeta({ active: false, health: "", project: "", restarts: 0 }), "")
assert.strictEqual(
  Model.expandedMeta({ active: true, health: "unhealthy", project: "myapp", restarts: 2 }),
  "unhealthy · myapp · 2 restarts"
)
// Health only means something while the container is active; a stopped
// container's last (possibly failing) probe isn't news.
assert.strictEqual(
  Model.expandedMeta({ active: false, health: "unhealthy", project: "", restarts: 0 }),
  ""
)
assert.strictEqual(Model.expandedMeta({ active: true, health: "healthy", project: "", restarts: 1 }), "1 restart")

assert.strictEqual(Model.busyLabel("stop"), "Stopping…")
assert.strictEqual(Model.busyLabel("nonsense"), "Working…")

// -------------------------------------------------------------------- summary

assert.strictEqual(Model.summary([]), "No containers")
assert.strictEqual(Model.summary([{ state: "running" }, { state: "running" }, { state: "exited" }]), "2 running · 1 stopped")
assert.strictEqual(Model.summary([{ state: "restarting" }, { state: "paused" }]), "1 restarting · 1 paused")

assert.strictEqual(Model.attentionCount(rows), 2) // db (unhealthy), worker (restarting)

// ----------------------------------------------------------------- errorText

assert.strictEqual(Model.errorText(""), "")
assert.strictEqual(Model.errorText("docker-missing"), "Docker is not installed")
assert.strictEqual(Model.errorText("daemon-unreachable"), "Docker daemon is not running")
assert.strictEqual(Model.errorText("not-removable:running"), "Stop the container before removing it")
assert.strictEqual(Model.errorText("compose-file-missing"), "The project's compose file no longer exists")
assert.strictEqual(Model.errorText("editor-missing"), "No editor launcher found")
assert.strictEqual(Model.errorText("group-edit-failed"), "Could not open the compose file")
assert.strictEqual(Model.errorText("file-manager-missing"), "No file manager found")
assert.strictEqual(Model.errorText("not-removable:paused"), "Unpause the container before removing it")
assert.strictEqual(Model.errorText("not-removable:restarting"), "The container is restarting — stop it first")
assert.strictEqual(Model.errorText("not-removable:weird"), "Docker will not remove a container in state \"weird\"")
// docker's own stderr first line, forwarded verbatim by the helper for
// anything it has no name for.
assert.strictEqual(Model.errorText("port is already allocated"), "port is already allocated")
assert.strictEqual(Model.errorText("no-project"), "No compose project given")
assert.strictEqual(Model.errorText("compose-missing"), "Docker Compose is not installed")
assert.strictEqual(Model.errorText("group-stop-failed"), "Could not stop the project")

// --------------------------------------------------------------------- groups

const groupRows = Model.parseList([
  ["shop-web-1", "nginx", "running", "Up 1 minute", "shop", "", "0", "", ""],
  ["standalone", "alpine", "exited", "Exited (0) 1 hour ago", "", "", "0", "", ""],
  ["shop-db-1", "mysql", "exited", "Exited (0) 1 hour ago", "shop", "", "0", "", ""],
  ["api-app-1", "php", "restarting", "Restarting (1) 2 seconds ago", "api", "", "3", "", ""]
].map(f => f.join("\x1f")).join("\n"))

const itemLabels = items => items.map(i => i.kind + ":" + (i.kind === "group" ? i.key : i.row.name))

// Collapsed: one header per compose project, alphabetical, then every
// container without a project on its own.
const collapsed = Model.buildItems(groupRows, true, {})
assert.deepStrictEqual(itemLabels(collapsed), ["group:api", "group:shop", "container:standalone"])
assert.strictEqual(collapsed[1].expanded, false)
assert.deepStrictEqual(collapsed[1].rows.map(r => r.name), ["shop-db-1", "shop-web-1"])
assert.strictEqual(collapsed[2].depth, 0)
assert.strictEqual(collapsed[2].group, "")

// Expanded: the members follow their header, sorted by name, one level in.
const expandedItems = Model.buildItems(groupRows, true, { shop: true })
assert.deepStrictEqual(itemLabels(expandedItems),
  ["group:api", "group:shop", "container:shop-db-1", "container:shop-web-1", "container:standalone"])
assert.strictEqual(expandedItems[1].expanded, true)
assert.strictEqual(expandedItems[2].depth, 1)
assert.strictEqual(expandedItems[2].group, "shop")

// Grouping off is the plain list, in docker's own order.
const flatItems = Model.buildItems(groupRows, false, { shop: true })
assert.deepStrictEqual(itemLabels(flatItems),
  ["container:shop-web-1", "container:standalone", "container:shop-db-1", "container:api-app-1"])
assert.ok(flatItems.every(i => i.depth === 0 && i.group === ""))

// A project name is a label anyone can set; one that collides with an
// Object.prototype key must still group like any other.
const protoItems = Model.buildItems(Model.parseList(
  ["odd", "alpine", "exited", "", "__proto__", "", "0", "", ""].join("\x1f")), true, {})
assert.deepStrictEqual(itemLabels(protoItems), ["group:__proto__"])

assert.deepStrictEqual(Model.buildItems([], true, { gone: true }), [])
assert.deepStrictEqual(Model.buildItems(null, true, null), [])

assert.strictEqual(Model.groupIndexOf(expandedItems, "shop"), 1)
assert.strictEqual(Model.groupIndexOf(expandedItems, "nope"), -1)

// A group's header buttons are what its members offer in aggregate: Start
// while anything could start, Restart and Stop while anything is up.
const groupIds = rowsIn => Model.groupActions(rowsIn).map(a => a.id)
assert.deepStrictEqual(groupIds([{ state: "running" }, { state: "running" }]), ["restart", "stop"])
assert.deepStrictEqual(groupIds([{ state: "exited" }, { state: "created" }]), ["start"])
assert.deepStrictEqual(groupIds([{ state: "running" }, { state: "exited" }]), ["start", "restart", "stop"])
assert.deepStrictEqual(groupIds([{ state: "paused" }]), ["restart", "stop"])
assert.deepStrictEqual(groupIds([{ state: "dead" }]), [])
assert.deepStrictEqual(groupIds([]), [])

// An open project offers its files, folder, update and down whatever its state.
const menuIds = rowsIn => Model.groupMenuActions(rowsIn).map(a => a.id)
assert.deepStrictEqual(menuIds([{ state: "dead" }]), ["edit", "folder", "update", "down"])
assert.deepStrictEqual(menuIds([]), [])
assert.strictEqual(Model.groupMenuActions([{ state: "running" }])[3].urgent, true)

// A group's CPU/RAM is the sum of its members' — the same single-core
// relative CPU figure each row shows, so the header reads as their total.
const groupStats = {
  "shop-web-1": { cpuPercent: 10.2, memUsedBytes: 1024 * 1024 * 100 },
  "shop-db-1": { cpuPercent: 2.3, memUsedBytes: 1024 * 1024 * 50 },
  "api-app-1": { cpuPercent: 99, memUsedBytes: 1024 * 1024 * 999 }
}
assert.strictEqual(Model.groupStatLine(collapsed[1].rows, groupStats), "cpu 13% · 150 MiB")
assert.strictEqual(Model.groupStatLine(collapsed[1].rows, {}), "")
assert.strictEqual(Model.groupStatLine(collapsed[1].rows, undefined), "")

// a list the helper cut short says where it stopped, and the marker is never a row
const truncatedRaw = "web\x1fnginx\x1frunning\x1fUp 1 hour\x1f\x1f\x1f0\x1f\x1f\n#truncated\x1f200\n"
assert.strictEqual(Model.listTruncatedAt(truncatedRaw), 200)
assert.strictEqual(Model.parseList(truncatedRaw).length, 1)
assert.strictEqual(Model.listTruncatedAt("web\x1fnginx\x1frunning\x1fUp\x1f\x1f\x1f0\x1f\n"), 0)
assert.strictEqual(Model.listTruncatedAt(""), 0)

// search: every word must appear in name, image or project
const sr = { name: "shop-db", image: "postgres:16", project: "shop" }
assert.strictEqual(Model.matchesQuery(sr, ""), true)
assert.strictEqual(Model.matchesQuery(sr, "POSTGRES"), true)
assert.strictEqual(Model.matchesQuery(sr, "shop post"), true)
assert.strictEqual(Model.matchesQuery(sr, "shop redis"), false)
const searchRows = [
  { name: "shop-db", image: "postgres", project: "shop" },
  { name: "shop-web", image: "nginx", project: "shop" },
  { name: "blog-db", image: "mysql", project: "blog" },
  { name: "lone", image: "redis", project: "" }
]
const found = Model.buildItems(searchRows, true, {}, "db")
assert.deepStrictEqual(found.map(i => i.kind === "group" ? "g:" + i.key : i.row.name), ["g:blog", "blog-db", "g:shop", "shop-db"])
assert.strictEqual(found[0].expanded, true)
assert.deepStrictEqual(Model.buildItems(searchRows, false, {}, "redis").map(i => i.row.name), ["lone"])
assert.strictEqual(Model.buildItems(searchRows, true, {}, "nothing-matches").length, 0)
assert.strictEqual(Model.buildItems(searchRows, true, {}, "").filter(i => i.kind === "container").length, 1)

// disk usage
const disk = Model.parseDisk("images\x1f12\x1f3\x1f4.5GB\x1f3.2GB (71%)\nvolumes\x1f4\x1f2\x1f1GB\x1f200MB (20%)\nbogus\x1f1\x1f1\x1f1\x1f1\nbuildcache\x1f0\x1f0\x1f0B\x1f0B\n")
assert.deepStrictEqual(disk.map(d => d.kind), ["images", "volumes", "buildcache"])
assert.strictEqual(disk[0].reclaimable, "3.2GB")
assert.ok(disk[0].reclaimableBytes > 3e9)
assert.strictEqual(disk[1].prunable, false)
assert.strictEqual(disk[2].reclaimableBytes, 0)
assert.ok(Model.pruneMessage("containers", "151MB").includes("151MB"))
assert.ok(!Model.pruneMessage("images", "3.2GB").includes("3.2GB"))
assert.strictEqual(Model.pruneMessage("volumes", "1GB"), "")

// notifications: only what went newly wrong, never what the panel did itself
assert.strictEqual(Model.exitCode("Exited (137) 2 minutes ago"), 137)
assert.strictEqual(Model.exitCode("Up 3 hours"), -1)
const before = [
  { name: "a", state: "running", status: "Up", health: "healthy", project: "" },
  { name: "b", state: "running", status: "Up", health: "", project: "p" },
  { name: "c", state: "running", status: "Up", health: "", project: "" },
  { name: "d", state: "running", status: "Up", health: "", project: "" }
]
const after = [
  { name: "a", state: "running", status: "Up", health: "unhealthy", project: "" },
  { name: "b", state: "exited", status: "Exited (1) 1 second ago", health: "", project: "p" },
  { name: "c", state: "exited", status: "Exited (0) 1 second ago", health: "", project: "" },
  { name: "d", state: "restarting", status: "Restarting (1) 1 second ago", health: "", project: "" }
]
assert.deepStrictEqual(Model.attentionChanges(before, after, {}).map(c => c.name + "=" + c.reason), ["a=unhealthy", "b=exited:1", "d=restarting"])
assert.deepStrictEqual(Model.attentionChanges(before, after, { a: true, "project:p": true }).map(c => c.name), ["d"])
assert.deepStrictEqual(Model.attentionChanges(after, after, {}), [])
assert.strictEqual(Model.notificationText({ reason: "exited:1" }), "Exited with code 1")

// translations: every worded string goes through tr, and every catalog
// ---------------------------------------------------------------- parsePlan

const tok = "a".repeat(64)
const planText = ["dir\x1f/home/u/app", "file\x1f/home/u/app/compose.yaml", "file\x1f/home/u/app/compose.dev.yaml",
  "env\x1f/home/u/app/.env.local", "also\x1f/home/u/app/db.env", "service\x1fdb", "service\x1fweb", "#token\x1f" + tok, ""].join("\n")
assert.deepStrictEqual(Model.parsePlan(planText, "app", "update"), {
  kind: "update", target: "app", project: "app", dir: "/home/u/app",
  files: ["/home/u/app/compose.yaml", "/home/u/app/compose.dev.yaml"],
  envs: ["/home/u/app/.env.local"], also: ["/home/u/app/db.env"], services: ["db", "web"],
  containers: [], networks: [], count: -1, token: tok
})
// update is the default kind
assert.strictEqual(Model.parsePlan(planText, "app").kind, "update")
// Anything missing — token, folder, files — and nothing is offered.
assert.strictEqual(Model.parsePlan(planText.replace(tok, "short"), "app"), null)
assert.strictEqual(Model.parsePlan("dir\x1f/x\n#token\x1f" + tok, "app"), null)
assert.strictEqual(Model.parsePlan("file\x1f/x/c.yaml\n#token\x1f" + tok, "app"), null)
assert.strictEqual(Model.parsePlan(planText, ""), null)
assert.strictEqual(Model.parsePlan(undefined, "app"), null)
// The confirmation names every path it will use.
const msg = Model.updateMessage(Model.parsePlan(planText, "app")).replace(/\u200b/g, "")
for (const p of ["/home/u/app", "/home/u/app/compose.yaml", "/home/u/app/compose.dev.yaml", "/home/u/app/.env.local", "/home/u/app/db.env", "Services: db, web"])
  assert.ok(msg.includes(p), "update message shows " + p)
// No running service, nothing to update: not offered.
assert.strictEqual(Model.parsePlan(planText.replace(/service\x1f\w+\n/g, ""), "app"), null)
// A path too long to show in full is not offered cut short.
assert.strictEqual(Model.parsePlan(planText.replace("/home/u/app/db.env", "/" + "x".repeat(Model.MAX_FIELD + 1)), "app"), null)
assert.ok(msg.startsWith("Update app?"))

// Down: the containers it removes, all named up to a cap.
const downText = ["container\x1fapp-db-1", "container\x1fapp-web-1", "#token\x1f" + tok].join("\n")
const down = Model.parsePlan(downText, "app", "down")
assert.deepStrictEqual(down.containers, ["app-db-1", "app-web-1"])
assert.ok(Model.downMessage(down).includes("app-db-1\napp-web-1"))
assert.strictEqual(Model.parsePlan("#token\x1f" + tok, "app", "down"), null)
const many = Array.from({ length: 15 }, (_, i) => "container\x1fc" + i).concat("#token\x1f" + tok).join("\n")
const manyMsg = Model.downMessage(Model.parsePlan(many, "app", "down"))
assert.ok(manyMsg.includes("c11") && !manyMsg.includes("c12") && manyMsg.endsWith("…and 3 more"))
// ...and the networks it removes with them.
const downNet = Model.parsePlan(downText + "\nnetwork\x1fapp_default\nnetwork\x1fapp_back", "app", "down")
assert.deepStrictEqual(downNet.networks, ["app_default", "app_back"])
assert.ok(Model.downMessage(downNet).endsWith("app-web-1\nNetworks: app_default, app_back"))
assert.ok(!Model.downMessage(down).includes("Networks"))
assert.ok(Model.downMessage(down).startsWith("Take app down? These containers and networks are removed"))

// Clean up: a count, which the message states.
const prune = Model.parsePlan("count\x1f3\n#token\x1f" + tok, "images", "prune")
assert.strictEqual(prune.count, 3)
assert.ok(Model.pruneMessage("images", "", null, 3).includes("3 items, as counted just now"))
assert.ok(Model.pruneMessage("images", "", null, 1).includes("1 item, as counted just now"))
assert.strictEqual(Model.pruneMessage("images", "", null).indexOf("counted"), -1)
assert.strictEqual(Model.parsePlan("#token\x1f" + tok, "images", "prune"), null)

// The list carries each container's full id for Remove; anything else is
// not taken for one.
const idRow = Model.parseList(["x", "alpine", "exited", "", "", "", "0", "", "b".repeat(64)].join("\x1f"))[0]
assert.strictEqual(idRow.id, "b".repeat(64))
assert.strictEqual(Model.parseList(["x", "alpine", "exited", "", "", "", "0", "", "--force"].join("\x1f"))[0].id, "")

// carries every key the code asks for
const fs = require("fs")
const path = require("path")
const fakeTr = {
  t: (key, english) => "[" + key + "]",
  tn: (key, count, english) => "[" + key + ":" + count + "]",
  formatNumber: (value, decimals) => "n" + Number(value).toFixed(decimals)
}
assert.strictEqual(Model.summary([], fakeTr), "[summary.none]")
assert.strictEqual(Model.summary([{ state: "running" }, { state: "exited" }], fakeTr), "[summary.running:1] · [summary.stopped:1]")
assert.strictEqual(Model.errorText("docker-missing", fakeTr), "[error.docker-missing]")
assert.strictEqual(Model.errorText("not-removable:paused", fakeTr), "[error.notRemovable.paused]")
assert.strictEqual(Model.rowActions({ state: "exited" }, fakeTr)[0].tooltip, "[action.start]")
assert.strictEqual(Model.formatBytes(1536, fakeTr), "n1.50 KiB")
assert.strictEqual(Model.fill("%1 of %2", "a", "b"), "a of b")

const i18nDir = path.join(__dirname, "..", "i18n")
const en = JSON.parse(fs.readFileSync(path.join(i18nDir, "en.json"), "utf8"))
const sources = ["Model.js", "Panel.qml", "BarWidget.qml"].map(f => fs.readFileSync(path.join(__dirname, "..", f), "utf8")).join("\n")
const usedKeys = new Set()
for (const m of sources.matchAll(/\bT\(tr, "([^"]+)"/g)) usedKeys.add(m[1])
for (const m of sources.matchAll(/\bTN\(tr, "([^"]+)"/g)) usedKeys.add(m[1])
for (const m of sources.matchAll(/strings\.tn?\("([^"]+)"/g)) usedKeys.add(m[1])
for (const code of Object.keys(Model.ERRORS)) usedKeys.add("error." + code)
for (const key of usedKeys) if (!key.endsWith(".")) assert.ok(key in en, "en.json is missing " + key)
for (const file of fs.readdirSync(i18nDir)) {
  const catalog = JSON.parse(fs.readFileSync(path.join(i18nDir, file), "utf8"))
  for (const key of Object.keys(en)) assert.ok(key in catalog, file + " is missing " + key)
  for (const [key, value] of Object.entries(catalog)) {
    const english = en[key]
    const holes = v => (JSON.stringify(v).match(/%\d/g) || []).sort().join()
    if (typeof english === "string" && typeof value === "string")
      assert.strictEqual(holes(value), holes(english), file + " " + key + " keeps the same %N placeholders")
  }
}

console.log("All Model.js tests passed")

// Pure parsing, state rules, and formatting for the Docker panel. Deliberately
// free of Qt so the same file backs the QML plugin and the Node tests in
// tests/. Nothing here shells out to anything — that is bin/omarchy-docker-ctl's
// job alone.

// bin/omarchy-docker-ctl already bounds every read it produces; these bound
// what this file is willing to parse even if it were ever handed something
// else — a replaced helper, a stray file, a partial read.
var MAX_INPUT = 262144   // characters accepted from one helper run
var MAX_ROWS = 200       // rows kept
var MAX_FIELD = 512      // characters kept per field

var FIELDS = 9 // name, image, state, status, project, health, restarts, ports, id

var GLYPH = {
  docker: "󰡨",
  alert: "󰀦",
  start: "󰐊",
  stop: "󰓛",
  restart: "󰑓",
  remove: "󰩺",
  logs: "󰦪",
  shell: "󰆍",
  pause: "󰏤",
  play: "󰐊",
  kill: "󰚌",
  web: "󰖟",
  edit: "󰏫",
  folder: "󰉋",
  update: "󰚰",
  down: "󰅙",
  search: "󰍉",
  disk: "󰋊",
  prune: "󰃢",
  collapsed: "󰅂",
  expanded: "󰅀"
}

function clean(value) {
  return String(value === undefined || value === null ? "" : value).trim()
}

function clip(value) {
  return String(value === undefined || value === null ? "" : value).slice(0, MAX_FIELD)
}

function toInt(value, fallback) {
  var parsed = parseInt(value, 10)
  return isFinite(parsed) ? parsed : fallback
}

function toFloat(value, fallback) {
  var parsed = parseFloat(value)
  return isFinite(parsed) ? parsed : fallback
}

// Wording goes through `tr` when the panel passes one: an object with t(key,
// english), tn(key, count, english) and formatNumber(value, decimals), backed
// by the plugin's i18n catalogs. Without it (the Node tests) it is English.
function T(tr, key, english) {
  return tr && typeof tr.t === "function" ? tr.t(key, english) : english
}

function TN(tr, key, count, one, other) {
  var english = count === 1 ? one : other
  return tr && typeof tr.tn === "function" ? tr.tn(key, count, english) : english
}

// "%1 of %2" with its arguments filled in, in order.
function fill(text) {
  var args = arguments
  return String(text).replace(/%(\d)/g, function(match, n) {
    var value = args[Number(n)]
    return value === undefined ? match : String(value)
  })
}

function num(tr, value, decimals) {
  if (tr && typeof tr.formatNumber === "function") return tr.formatNumber(value, decimals || 0)
  return decimals ? Number(value).toFixed(decimals) : String(Math.round(Number(value)))
}

// -------------------------------------------------------------------- states

// What docker's container states actually permit. A single running/stopped
// guess produces wrong offers: a paused container cannot be started (only
// unpaused) and docker refuses to remove it, and a container mid restart
// loop is very much not "stopped" — which is also why `active` (occupies
// resources right now), not a running flag, is what the bar counts.
var STATES = {
  running:    { start: false, stopRestart: true,  remove: false, active: true,  pause: true,  unpause: false, kill: true },
  paused:     { start: false, stopRestart: true,  remove: false, active: true,  pause: false, unpause: true,  kill: false },
  restarting: { start: false, stopRestart: true,  remove: false, active: true,  pause: false, unpause: false, kill: true },
  created:    { start: true,  stopRestart: false, remove: true,  active: false, pause: false, unpause: false, kill: false },
  exited:     { start: true,  stopRestart: false, remove: true,  active: false, pause: false, unpause: false, kill: false },
  dead:       { start: false, stopRestart: false, remove: true,  active: false, pause: false, unpause: false, kill: false },
  removing:   { start: false, stopRestart: false, remove: false, active: false, pause: false, unpause: false, kill: false }
}

// An unknown state offers nothing rather than guessing — a future docker
// state should make the panel quiet, not make it propose actions docker
// would refuse.
var UNKNOWN_STATE = { start: false, stopRestart: false, remove: false, active: false, pause: false, unpause: false, kill: false }

function stateRules(state) {
  return STATES[String(state || "")] || UNKNOWN_STATE
}

// docker reports health twice: structurally (State.Health.Status, which the
// helper puts in field 5) and inside the status string ("Up 3m (unhealthy)").
// The structured field is authoritative; this is the fallback for a helper
// run against an older docker that left it blank.
function healthOf(status) {
  var text = String(status || "")
  if (text.indexOf("(unhealthy)") !== -1) return "unhealthy"
  if (text.indexOf("(health: starting)") !== -1) return "starting"
  if (text.indexOf("(healthy)") !== -1) return "healthy"
  return ""
}

// A row worth looking at: failing its healthcheck, stuck restarting, or
// dead. Drives both the row colour and the bar's urgent state. Health only
// means something while the container is up — docker keeps reporting the
// last verdict after a stop, and painting a deliberately stopped container
// red because its final probe failed would be noise, not news.
function needsAttention(row) {
  if (!row) return false
  if (row.state === "restarting" || row.state === "dead") return true
  return !!row.active && row.health === "unhealthy"
}

// --------------------------------------------------------------------- list

// "8080>80/tcp 5432>5432/tcp" -> [{host, container, proto}], read from
// HostConfig.PortBindings, which — unlike NetworkSettings.Ports — survives a
// stopped container. udp duplicates of a tcp port are dropped so they do not
// show as a second identical-looking entry.
function parsePorts(raw) {
  var out = []
  var seen = {}
  var parts = String(raw || "").trim().split(/\s+/)
  for (var i = 0; i < parts.length && out.length < 16; i++) {
    var m = /^(\d{1,5})>(\d{1,5})\/(tcp|udp)$/.exec(parts[i])
    if (!m) continue
    if (m[3] !== "tcp") continue
    if (seen[m[1]]) continue
    seen[m[1]] = true
    out.push({ host: parseInt(m[1], 10), container: parseInt(m[2], 10), proto: m[3] })
  }
  return out
}

// One line per container, \x1f separated:
//   name \x1f image \x1f state \x1f status \x1f project \x1f health \x1f restarts \x1f ports
// A short row is a truncated read, not a container: it is dropped rather
// than half-parsed.
function parseList(raw) {
  var rows = []
  var lines = String(raw || "").slice(0, MAX_INPUT).split("\n")
  for (var i = 0; i < lines.length && rows.length < MAX_ROWS; i++) {
    if (!lines[i]) continue
    var f = lines[i].split("\x1f")
    if (f.length < FIELDS) continue

    var state = clip(f[2])
    var status = clip(f[3])
    rows.push({
      name: clip(f[0]),
      image: clip(f[1]),
      state: state,
      status: status,
      project: clip(f[4]),
      health: clip(f[5]) || healthOf(status),
      restarts: Math.max(0, toInt(f[6], 0)),
      ports: parsePorts(f[7]),
      // the full id Remove is bound to; empty if it does not look like one
      id: /^[0-9a-f]{64}$/.test(f[8]) ? f[8] : "",
      running: state === "running",
      active: stateRules(state).active
    })
  }
  return rows
}

// The helper ends a list it had to cut short with "#truncated\x1f<cap>";
// this returns the cap, or 0 when every container was listed.
function listTruncatedAt(raw) {
  var m = /(?:^|\n)#truncated\x1f(\d+)/.exec(String(raw || "").slice(0, MAX_INPUT))
  return m ? parseInt(m[1], 10) : 0
}

function findRow(rows, name) {
  var list = Array.isArray(rows) ? rows : []
  for (var i = 0; i < list.length; i++) if (list[i].name === name) return list[i]
  return null
}

// docker's own status string is already the best description of a running
// container ("Up 13 minutes"); only the created case, which docker leaves
// blank, needs help.
function statusText(row, tr) {
  if (!row) return ""
  if (row.status) return row.status
  return row.state === "created" ? T(tr, "status.created", "Created") : row.state
}

// -------------------------------------------------------------------- stats

// "12.8MiB" / "1.658GiB" / "400KiB" -> bytes. bash cannot do this math
// cleanly, so the helper leaves the strings alone and it happens here.
var MEM_UNITS = {
  b: 1,
  kib: 1024, mib: 1024 * 1024, gib: 1024 * 1024 * 1024, tib: 1024 * 1024 * 1024 * 1024,
  kb: 1000, mb: 1e6, gb: 1e9, tb: 1e12
}

function parseMemString(raw) {
  var text = clean(raw)
  var m = /^([0-9.]+)\s*([A-Za-z]+)$/.exec(text)
  if (!m) return 0
  var value = toFloat(m[1], 0)
  var mult = MEM_UNITS[m[2].toLowerCase()]
  return mult ? value * mult : 0
}

function parsePercentString(raw) {
  return toFloat(String(raw || "").replace("%", ""), 0)
}

// The `stats` output's first line is metadata, not a container:
//   #meta \x1f <nproc> \x1f <memTotalKB>
// Everything after is `name \x1f cpuPerc \x1f memUsage \x1f memPerc`, where
// memUsage is docker's own "<used> / <limit>" string. Only running
// containers appear here — docker stats says nothing about the others.
function parseStats(raw) {
  var lines = String(raw || "").slice(0, MAX_INPUT).split("\n")
  var nproc = 1
  var memTotalBytes = 0
  var start = 0

  if (lines.length > 0 && lines[0]) {
    var meta = lines[0].split("\x1f")
    if (clean(meta[0]) === "#meta") {
      nproc = Math.max(1, toInt(meta[1], 1))
      memTotalBytes = Math.max(0, toInt(meta[2], 0)) * 1024
      start = 1
    }
  }

  var byName = {}
  var kept = 0
  for (var i = start; i < lines.length && kept < MAX_ROWS; i++) {
    if (!lines[i]) continue
    var f = lines[i].split("\x1f")
    if (f.length < 4) continue
    var name = clip(f[0])
    if (name === "") continue

    var usage = String(f[2] || "").split("/")
    byName[name] = {
      cpuPercent: parsePercentString(f[1]),
      memUsedBytes: parseMemString(usage[0]),
      memLimitBytes: usage.length > 1 ? parseMemString(usage[1]) : 0,
      memPercent: parsePercentString(f[3])
    }
    kept++
  }

  return { nproc: nproc, memTotalBytes: memTotalBytes, byName: byName }
}

// Docker's CPU% is relative to a single core, so a machine fully loaded by
// containers reads far past 100% before this normalizes it against the
// number of cores — the number this returns is "percent of the whole
// machine", which is what the popup's totals line claims to say.
function totalStats(byName, nproc, memTotalBytes) {
  var cpuSum = 0
  var memSum = 0
  var count = 0
  var rows = byName || {}
  for (var name in rows) {
    cpuSum += rows[name].cpuPercent || 0
    memSum += rows[name].memUsedBytes || 0
    count++
  }
  var cores = Math.max(1, Number(nproc) || 1)
  var memTotal = Math.max(0, Number(memTotalBytes) || 0)
  return {
    containerCount: count,
    cpuPercentOfSystem: cpuSum / cores,
    memUsedBytes: memSum,
    memTotalBytes: memTotal,
    memPercentOfSystem: memTotal > 0 ? (memSum / memTotal) * 100 : 0
  }
}

function formatPercent(value, tr) {
  return fill(T(tr, "format.percent", "%1%"), num(tr, Math.round(Number(value) || 0)))
}

function formatBytes(value, tr) {
  var bytes = Math.max(0, Number(value) || 0)
  var units = ["B", "KiB", "MiB", "GiB", "TiB"]
  var unit = 0
  while (bytes >= 1024 && unit < units.length - 1) {
    bytes /= 1024
    unit++
  }
  var precision = bytes >= 100 || unit === 0 ? 0 : (bytes >= 10 ? 1 : 2)
  return num(tr, bytes, precision) + " " + units[unit]
}

// ------------------------------------------------------------------- actions

// The row's own buttons, in the order they are drawn — Stop and Restart (or
// Start) work straight from the list, which is what answers "stop and reset
// it" without opening the row first. Remove is offered only where docker
// will actually allow it, so no click here can ask to destroy a container
// that is still doing something.
function rowActions(row, tr) {
  if (!row) return []
  var rules = stateRules(row.state)
  var actions = []
  if (rules.stopRestart) {
    actions.push({ id: "restart", icon: GLYPH.restart, tooltip: T(tr, "action.restart", "Restart"), urgent: false })
    actions.push({ id: "stop", icon: GLYPH.stop, tooltip: T(tr, "action.stop", "Stop"), urgent: true })
  }
  if (rules.start) actions.push({ id: "start", icon: GLYPH.start, tooltip: T(tr, "action.start", "Start"), urgent: false })
  if (rules.remove) actions.push({ id: "remove", icon: GLYPH.remove, tooltip: T(tr, "action.remove", "Remove container…"), urgent: true })
  return actions
}

// Everything that does not earn a permanent row button — shown once a row
// is expanded. Built from the container's state, so it never offers
// something docker would refuse.
function rowMenuActions(row, tr) {
  if (!row) return []
  var rules = stateRules(row.state)
  var items = []

  items.push({ id: "logs", icon: GLYPH.logs, label: T(tr, "action.logs", "View logs") })
  if (row.running) items.push({ id: "shell", icon: GLYPH.shell, label: T(tr, "action.shell", "Open a shell") })
  if (rules.pause) items.push({ id: "pause", icon: GLYPH.pause, label: T(tr, "action.pause", "Pause") })
  if (rules.unpause) items.push({ id: "unpause", icon: GLYPH.play, label: T(tr, "action.unpause", "Resume") })
  if (rules.kill) items.push({ id: "kill", icon: GLYPH.kill, label: T(tr, "action.kill", "Kill now"), urgent: true })

  // A published port survives a stop, but nothing is listening on it, so
  // the entry is offered only while the container is actually running.
  var ports = Array.isArray(row.ports) ? row.ports : []
  for (var i = 0; row.running && i < ports.length && i < 8; i++) {
    items.push({ id: "open", icon: GLYPH.web, label: fill(T(tr, "action.openPort", "Open port %1"), ports[i].host), arg: String(ports[i].host) })
  }

  return items
}

// The second line under a container's name: docker's own status (uptime,
// or "Exited …") plus live CPU/RAM when known — nothing else. Health,
// compose project, restart count, and ports are only interesting once you
// have already decided to look closer, so they live in expandedMeta/the
// expanded row instead of crowding the list.
function rowStatLine(row, stat, tr) {
  if (!stat) return ""
  return fill(T(tr, "row.stats", "cpu %1 · %2"), formatPercent(stat.cpuPercent, tr), formatBytes(stat.memUsedBytes, tr))
}

// The extra context shown only once a row is expanded: health (while it
// means something — active and not a plain "healthy"), compose project,
// restart count. Ports get their own line next to this, since there can be
// several.
function expandedMeta(row, tr) {
  if (!row) return ""
  var parts = []
  if (row.active && row.health && row.health !== "healthy") parts.push(row.health)
  if (row.project) parts.push(row.project)
  if (row.restarts > 0) parts.push(fill(TN(tr, "row.restarts", row.restarts, "%1 restart", "%1 restarts"), row.restarts))
  return parts.join(" · ")
}

// --------------------------------------------------------------------- groups

// Containers are grouped by compose project — the com.docker.compose.project
// label compose stamps on everything it creates — rather than by guessing at
// a shared name prefix: the label is exact, and it is also what lets a whole
// group be started or stopped with `docker compose -p` without its compose
// file. A container without one is standalone and listed after the groups.
function byName(a, b) {
  return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0)
}

// The panel's single cursor walks this flat list: a collapsed group adds
// only its header, an expanded one its header plus one item per member.
// `grouped` off is the plain list, in docker's own order.
//   { kind: "group", key, rows, expanded, depth: 0 }
//   { kind: "container", row, group, depth }   — group is "" when standalone
// Whether a container answers a search: its name, image, or compose project
// contains every word of the query, case-insensitively.
function matchesQuery(row, query) {
  var words = String(query || "").toLowerCase().trim().split(/\s+/).filter(function(w) { return w !== "" })
  if (words.length === 0) return true
  if (!row) return false
  var hay = (row.name + " " + row.image + " " + (row.project || "")).toLowerCase()
  for (var i = 0; i < words.length; i++) if (hay.indexOf(words[i]) === -1) return false
  return true
}

function buildItems(rows, grouped, expandedGroups, query) {
  var all = Array.isArray(rows) ? rows : []
  var searching = String(query || "").trim() !== ""
  var list = searching ? all.filter(function(r) { return matchesQuery(r, query) }) : all
  var items = []
  var i

  if (!grouped) {
    for (i = 0; i < list.length; i++) items.push({ kind: "container", row: list[i], group: "", depth: 0 })
    return items
  }

  // Keyed by a label anyone can set, so no prototype for a project named
  // "__proto__" or "constructor" to land on.
  var members = Object.create(null)
  var keys = []
  var standalone = []
  for (i = 0; i < list.length; i++) {
    var key = list[i].project
    if (!key) { standalone.push(list[i]); continue }
    if (!members[key]) { members[key] = []; keys.push(key) }
    members[key].push(list[i])
  }
  keys.sort()

  var expanded = expandedGroups || {}
  for (i = 0; i < keys.length; i++) {
    var groupRows = members[keys[i]].slice().sort(byName)
    // A search opens every project it found something in, or the matches
    // would hide behind closed headers.
    var open = searching || (Object.prototype.hasOwnProperty.call(expanded, keys[i]) && expanded[keys[i]] === true)
    items.push({ kind: "group", key: keys[i], rows: groupRows, expanded: open, depth: 0 })
    if (!open) continue
    for (var m = 0; m < groupRows.length; m++)
      items.push({ kind: "container", row: groupRows[m], group: keys[i], depth: 1 })
  }

  for (i = 0; i < standalone.length; i++) items.push({ kind: "container", row: standalone[i], group: "", depth: 0 })
  return items
}

function groupIndexOf(items, key) {
  var list = Array.isArray(items) ? items : []
  for (var i = 0; i < list.length; i++) if (list[i].kind === "group" && list[i].key === key) return i
  return -1
}

// A group's own buttons are what its members would offer in aggregate:
// Start while anything in it could start, Restart and Stop while anything in
// it is up. `compose start` only touches what is stopped and `compose stop`
// only what is up, so a half-up project offers all three. Edit and Folder
// open the project's compose files and the folder they are in, whatever
// state it is in, and come first so the lifecycle buttons keep their places
// at the end of the row.
function groupActions(rows, tr) {
  var list = Array.isArray(rows) ? rows : []
  var canStart = false
  var anyUp = false
  for (var i = 0; i < list.length; i++) {
    var rules = stateRules(list[i].state)
    if (rules.start) canStart = true
    if (rules.stopRestart) anyUp = true
  }
  var actions = []
  if (canStart) actions.push({ id: "start", icon: GLYPH.start, tooltip: T(tr, "group.startAll", "Start all"), urgent: false })
  if (anyUp) {
    actions.push({ id: "restart", icon: GLYPH.restart, tooltip: T(tr, "group.restartAll", "Restart all"), urgent: false })
    actions.push({ id: "stop", icon: GLYPH.stop, tooltip: T(tr, "group.stopAll", "Stop all"), urgent: true })
  }
  return actions
}

// The sum of the members' own CPU/RAM — the same single-core relative CPU
// figure each row shows, so the header reads as their total.
// What an open project offers under its header: its compose files, their
// folder, pulling new images and recreating what changed, and taking the
// whole project down. None of it depends on the project's state.
function groupMenuActions(rows, tr) {
  var list = Array.isArray(rows) ? rows : []
  if (list.length === 0) return []
  return [
    { id: "edit", icon: GLYPH.edit, label: T(tr, "group.edit", "Edit compose file"), urgent: false },
    { id: "folder", icon: GLYPH.folder, label: T(tr, "group.folder", "Open project folder"), urgent: false },
    { id: "update", icon: GLYPH.update, label: T(tr, "group.update", "Pull images and recreate"), urgent: false },
    { id: "down", icon: GLYPH.down, label: T(tr, "group.down", "Take the project down…"), urgent: true }
  ]
}

function groupStatLine(rows, statsByName, tr) {
  var list = Array.isArray(rows) ? rows : []
  var stats = statsByName || {}
  var cpu = 0
  var mem = 0
  var seen = 0
  for (var i = 0; i < list.length; i++) {
    if (!Object.prototype.hasOwnProperty.call(stats, list[i].name)) continue
    var stat = stats[list[i].name]
    cpu += stat.cpuPercent || 0
    mem += stat.memUsedBytes || 0
    seen++
  }
  if (seen === 0) return ""
  return rowStatLine(null, { cpuPercent: cpu, memUsedBytes: mem }, tr)
}

function clampIndex(index, length) {
  if (length <= 0) return 0
  return Math.max(0, Math.min(length - 1, index))
}

function busyLabel(action, tr) {
  switch (action) {
    case "start": return T(tr, "busy.start", "Starting…")
    case "stop": return T(tr, "busy.stop", "Stopping…")
    case "restart": return T(tr, "busy.restart", "Restarting…")
    case "pause": return T(tr, "busy.pause", "Pausing…")
    case "unpause": return T(tr, "busy.unpause", "Resuming…")
    case "kill": return T(tr, "busy.kill", "Killing…")
    case "remove": return T(tr, "busy.remove", "Removing…")
    case "update": return T(tr, "busy.update", "Pulling and recreating…")
    case "up": return T(tr, "busy.up", "Bringing up…")
    case "pull": return T(tr, "busy.pull", "Pulling images…")
    case "down": return T(tr, "busy.down", "Taking down…")
    case "prune": return T(tr, "busy.prune", "Cleaning up…")
    default: return T(tr, "busy.other", "Working…")
  }
}

// -------------------------------------------------------------------- summary

function summary(rows, tr) {
  var list = Array.isArray(rows) ? rows : []
  if (list.length === 0) return T(tr, "summary.none", "No containers")

  var running = 0, restarting = 0, paused = 0
  for (var i = 0; i < list.length; i++) {
    if (list[i].state === "running") running++
    else if (list[i].state === "restarting") restarting++
    else if (list[i].state === "paused") paused++
  }
  var stopped = list.length - running - restarting - paused

  var parts = []
  if (running > 0) parts.push(fill(TN(tr, "summary.running", running, "%1 running", "%1 running"), num(tr, running)))
  if (restarting > 0) parts.push(fill(TN(tr, "summary.restarting", restarting, "%1 restarting", "%1 restarting"), num(tr, restarting)))
  if (paused > 0) parts.push(fill(TN(tr, "summary.paused", paused, "%1 paused", "%1 paused"), num(tr, paused)))
  if (stopped > 0) parts.push(fill(TN(tr, "summary.stopped", stopped, "%1 stopped", "%1 stopped"), num(tr, stopped)))
  return parts.join(" · ")
}

function attentionCount(rows) {
  var list = Array.isArray(rows) ? rows : []
  var n = 0
  for (var i = 0; i < list.length; i++) if (needsAttention(list[i])) n++
  return n
}

// ----------------------------------------------------------------- disk usage

// `df` lines: kind \x1f total \x1f active \x1f size \x1f reclaimable, with
// kind one of images, containers, volumes, buildcache. Sizes stay docker's
// own strings ("1.2GB", "340MB (27%)"); only the bytes are parsed out, so a
// row can tell whether there is anything to reclaim.
var DISK_KINDS = ["images", "containers", "volumes", "buildcache"]

function parseDisk(raw) {
  var out = []
  var lines = String(raw || "").slice(0, MAX_INPUT).split("\n")
  for (var i = 0; i < lines.length; i++) {
    var f = lines[i].split("\x1f")
    if (f.length < 5 || DISK_KINDS.indexOf(f[0]) === -1) continue
    var reclaimable = clip(f[4]).replace(/\s*\(.*\)\s*$/, "")
    out.push({
      kind: f[0],
      total: Math.max(0, toInt(f[1], 0)),
      active: Math.max(0, toInt(f[2], 0)),
      size: clip(f[3]),
      reclaimable: reclaimable,
      reclaimableBytes: parseMemString(reclaimable),
      // volumes hold data nobody can pull again: shown, never pruned here
      prunable: f[0] !== "volumes"
    })
  }
  return out
}

function diskLabel(kind, tr) {
  switch (kind) {
    case "images": return T(tr, "disk.images", "Images")
    case "containers": return T(tr, "disk.containers", "Containers")
    case "volumes": return T(tr, "disk.volumes", "Volumes")
    case "buildcache": return T(tr, "disk.buildcache", "Build cache")
    default: return kind
  }
}

// What a prune of each kind removes, said before it happens.
// `count` is how many items the helper counted for the confirmation; the
// clean-up runs only while there are still exactly those.
function pruneMessage(kind, reclaimable, tr, count) {
  var free = reclaimable ? " " + fill(T(tr, "prune.frees", "Frees about %1."), reclaimable) : ""
  var counted = count === undefined ? "" : " " + fill(TN(tr, "prune.count", count,
    "1 item, as counted just now; if that changes before it runs, it asks again.",
    "%1 items, as counted just now; if that changes before it runs, it asks again."), num(tr, count))
  switch (kind) {
    case "images": return T(tr, "prune.images", "Remove dangling images, the untagged layers nothing refers to? Images you pulled or built are kept.") + counted
    case "containers": return T(tr, "prune.containers", "Remove every stopped container? Their images and volumes are kept.") + free + counted
    case "buildcache": return T(tr, "prune.buildcache", "Remove dangling build cache? Cache a build can still reuse is kept.") + counted
    default: return ""
  }
}

// -------------------------------------------------------------- notifications

// The exit code in docker's status ("Exited (137) 2 minutes ago"), or -1.
function exitCode(status) {
  var m = /^Exited \((-?\d+)\)/.exec(String(status || ""))
  return m ? parseInt(m[1], 10) : -1
}

// Codes that mean someone stopped it on purpose: clean exit, Ctrl-C, and
// the SIGTERM/SIGKILL pair `docker stop` sends.
var QUIET_EXIT_CODES = [0, 130, 137, 143]

// What went newly wrong between two list polls, one entry per container:
// it turned unhealthy, died, started a restart loop, or exited with a code
// nobody asked for. Containers in `skip` (names the panel just acted on, or
// whose project it acted on) are left out, so a Stop click never notifies.
function attentionChanges(prevRows, rows, skip) {
  var prev = Object.create(null)
  var before = Array.isArray(prevRows) ? prevRows : []
  for (var i = 0; i < before.length; i++) prev[before[i].name] = before[i]
  var skipped = skip || {}
  var list = Array.isArray(rows) ? rows : []
  var out = []
  for (var j = 0; j < list.length; j++) {
    var r = list[j]
    if (skipped[r.name] || (r.project && skipped["project:" + r.project])) continue
    var p = prev[r.name] || null
    var reason = ""
    if (r.health === "unhealthy" && (!p || p.health !== "unhealthy")) reason = "unhealthy"
    else if (r.state === "dead" && (!p || p.state !== "dead")) reason = "dead"
    else if (r.state === "restarting" && (!p || p.state !== "restarting")) reason = "restarting"
    else if (r.state === "exited" && (!p || p.state !== "exited")) {
      var code = exitCode(r.status)
      if (code !== -1 && QUIET_EXIT_CODES.indexOf(code) === -1) reason = "exited:" + code
    }
    if (reason) out.push({ name: r.name, project: r.project || "", reason: reason })
  }
  return out
}

function notificationText(change, tr) {
  if (!change) return ""
  if (change.reason === "unhealthy") return T(tr, "notify.unhealthy", "Health check is failing")
  if (change.reason === "dead") return T(tr, "notify.dead", "The container is dead")
  if (change.reason === "restarting") return T(tr, "notify.restarting", "Restarting in a loop")
  if (change.reason.indexOf("exited:") === 0) return fill(T(tr, "notify.exited", "Exited with code %1"), change.reason.slice(7))
  return ""
}

// The helper speaks in short codes so the panel owns the wording.
var ERRORS = {
  "docker-missing": "Docker is not installed",
  "daemon-unreachable": "Docker daemon is not running",
  "docker-permission": "No permission on Docker's socket",
  "no-container": "No container given",
  "no-such-container": "Container no longer exists",
  "container-not-running": "Start the container first",
  "terminal-missing": "No terminal launcher found",
  "browser-missing": "No browser launcher found",
  "start-failed": "Could not start the container",
  "stop-failed": "Could not stop the container",
  "restart-failed": "Could not restart the container",
  "pause-failed": "Could not pause the container",
  "unpause-failed": "Could not resume the container",
  "kill-failed": "Could not kill the container",
  "remove-failed": "Could not remove the container",
  "no-project": "No compose project given",
  "compose-missing": "Docker Compose is not installed",
  "group-start-failed": "Could not start the project",
  "group-stop-failed": "Could not stop the project",
  "group-restart-failed": "Could not restart the project",
  "group-update-failed": "Could not update the project",
  "group-down-failed": "Could not take the project down",
  "no-working-dir": "The project's folder no longer exists",
  "working-dir-untrusted": "The project's folder is not yours alone, so Update will not run from it",
  "compose-file-untrusted": "A compose file of this project is not yours alone, so it is not used",
  "env-file-untrusted": "An env file of this project is not yours alone, so Update will not use it",
  "plan-unapproved": "Update runs only after you confirm its files",
  "plan-changed": "The project's files changed since you confirmed; try Update again",
  "plan-changed-during": "The project's files changed while Update ran; check the project",
  "too-many": "Too many items to list for a confirmation; use the docker CLI",
  "nothing-to-prune": "Nothing to clean up right now",
  "project-ambiguous": "This project's containers were brought up from different folders or files; bring it up again from one",
  "plan-indirect": "This project uses include or extends, whose files Update cannot show; update it from its folder",
  "input-file-untrusted": "A file this project reads is not yours alone, so Update will not use it",
  "env-file-missing": "An env file the project was brought up with no longer exists",
  "nothing-running": "Nothing in this project is running, so there is nothing to update",
  "timed-out": "Docker did not answer in time; the action was stopped",
  "plan-unverifiable": "Compose could not resolve the project from these files, so Update will not run",
  "group-plan-failed": "Could not read the project's compose files",
  "no-prune-kind": "Nothing to clean up",
  "prune-failed": "Could not clean up",
  "df-failed": "Could not read Docker's disk usage",
  "compose-file-missing": "The project's compose file no longer exists",
  "editor-missing": "No editor launcher found",
  "file-manager-missing": "No file manager found",
  "group-folder-failed": "Could not open the project folder",
  "group-edit-failed": "Could not open the compose file",
  "unknown-command": "Internal error: unknown command",
  "unknown-action": "Internal error: unknown action"
}

function errorText(code, tr) {
  var text = clean(code)
  if (text === "") return ""
  if (Object.prototype.hasOwnProperty.call(ERRORS, text)) return T(tr, "error." + text, ERRORS[text])
  // The helper forwards docker's own first line for anything it cannot
  // name, plus `not-removable:<state>` for a state docker will not let go.
  if (text.indexOf("not-removable:") === 0) {
    var state = text.slice("not-removable:".length)
    if (state === "paused") return T(tr, "error.notRemovable.paused", "Unpause the container before removing it")
    if (state === "restarting") return T(tr, "error.notRemovable.restarting", "The container is restarting — stop it first")
    if (state === "running") return T(tr, "error.notRemovable.running", "Stop the container before removing it")
    return fill(T(tr, "error.notRemovable.other", "Docker will not remove a container in state \"%1\""), state)
  }
  return text
}

// ------------------------------------------------------------------- plans

// What the helper says a confirmed action will act on, and the token that
// binds the action to exactly that: `group plan` (Update: a folder, compose
// files, env files), `group downplan` (Down: its containers) or `prune
// <kind> plan` (Clean up: a count). Null when anything is missing, so a
// half-read plan is never offered.
function parsePlan(text, target, kind) {
  kind = kind || "update"
  var lines = String(text === undefined || text === null ? "" : text).slice(0, MAX_INPUT).split("\n")
  var plan = { kind: kind, target: String(target || ""), project: String(target || ""),
    dir: "", files: [], envs: [], also: [], services: [], containers: [], networks: [], count: -1, token: "" }
  for (var i = 0; i < lines.length && i < MAX_ROWS + 8; i++) {
    var cut = lines[i].indexOf("\x1f")
    if (cut < 0) continue
    var key = lines[i].slice(0, cut)
    var raw = lines[i].slice(cut + 1)
    // The token binds the whole path; one too long to show in full is not
    // offered rather than shown cut short.
    if (raw.length > MAX_FIELD) return null
    var value = clip(raw)
    if (key === "dir") plan.dir = value
    else if (key === "file" && value !== "") plan.files.push(value)
    else if ((key === "env" || key === "dotenv") && value !== "") plan.envs.push(value)
    else if (key === "also" && value !== "") plan.also.push(value)
    else if (key === "service" && value !== "") plan.services.push(value)
    else if (key === "container" && value !== "") plan.containers.push(value)
    else if (key === "network" && value !== "") plan.networks.push(value)
    else if (key === "count" && /^\d+$/.test(value)) plan.count = parseInt(value, 10)
    else if (key === "#token") plan.token = value
  }
  if (plan.target === "" || !/^[0-9a-f]{64}$/.test(plan.token)) return null
  if (kind === "update" && (plan.dir.charAt(0) !== "/" || plan.files.length === 0 || plan.services.length === 0)) return null
  if (kind === "down" && plan.containers.length === 0) return null
  if (kind === "prune" && plan.count < 0) return null
  return plan
}

// The most containers a Down confirmation names one by one.
var DOWN_LIST_MAX = 12

// The confirmation for Down, naming the containers and networks it removes.
function downMessage(plan, tr) {
  var lines = [fill(T(tr, "confirm.down", "Take %1 down? These containers and networks are removed; volumes and images are kept:"), plan.project), ""]
  var shown = Math.min(plan.containers.length, DOWN_LIST_MAX)
  for (var i = 0; i < shown; i++) lines.push(plan.containers[i])
  if (plan.containers.length > shown)
    lines.push(fill(T(tr, "confirm.down.more", "…and %1 more"), num(tr, plan.containers.length - shown)))
  var networks = plan.networks || []
  if (networks.length > 0) {
    var nets = networks.slice(0, DOWN_LIST_MAX).join(", ")
    if (networks.length > DOWN_LIST_MAX)
      nets += " " + fill(T(tr, "confirm.down.more", "…and %1 more"), num(tr, networks.length - DOWN_LIST_MAX))
    lines.push(fill(T(tr, "confirm.down.networks", "Networks: %1"), nets))
  }
  return lines.join("\n")
}

// A path the dialog may wrap after any slash: it wraps on word boundaries
// only, and a path has none.
function breakablePath(path) {
  return String(path).replace(/\//g, "/\u200b")
}

// The confirmation for Update: the services it acts on and every path it
// will use.
function updateMessage(plan, tr) {
  var lines = [fill(T(tr, "confirm.update", "Update %1? Its running services pull new images, and those whose image or definition changed are recreated; stopped services stay stopped. Exactly these are used:"), plan.project), ""]
  lines.push(fill(T(tr, "confirm.update.services", "Services: %1"), plan.services.join(", ")))
  lines.push(fill(T(tr, "confirm.update.folder", "Folder: %1"), breakablePath(plan.dir)))
  for (var i = 0; i < plan.files.length; i++) lines.push(fill(T(tr, "confirm.update.file", "Compose: %1"), breakablePath(plan.files[i])))
  for (var j = 0; j < plan.envs.length; j++) lines.push(fill(T(tr, "confirm.update.env", "Env: %1"), breakablePath(plan.envs[j])))
  for (var k = 0; k < plan.also.length; k++) lines.push(fill(T(tr, "confirm.update.also", "Also reads: %1"), breakablePath(plan.also[k])))
  return lines.join("\n")
}

if (typeof module !== "undefined") {
  module.exports = {
    MAX_INPUT: MAX_INPUT,
    MAX_ROWS: MAX_ROWS,
    MAX_FIELD: MAX_FIELD,
    FIELDS: FIELDS,
    GLYPH: GLYPH,
    clean: clean,
    fill: fill,
    clip: clip,
    stateRules: stateRules,
    healthOf: healthOf,
    needsAttention: needsAttention,
    parsePorts: parsePorts,
    parseList: parseList,
    matchesQuery: matchesQuery,
    groupMenuActions: groupMenuActions,
    parsePlan: parsePlan,
    updateMessage: updateMessage,
    downMessage: downMessage,
    parseDisk: parseDisk,
    diskLabel: diskLabel,
    pruneMessage: pruneMessage,
    exitCode: exitCode,
    attentionChanges: attentionChanges,
    notificationText: notificationText,
    listTruncatedAt: listTruncatedAt,
    findRow: findRow,
    statusText: statusText,
    parseMemString: parseMemString,
    parsePercentString: parsePercentString,
    parseStats: parseStats,
    totalStats: totalStats,
    formatPercent: formatPercent,
    formatBytes: formatBytes,
    rowActions: rowActions,
    rowMenuActions: rowMenuActions,
    rowStatLine: rowStatLine,
    expandedMeta: expandedMeta,
    buildItems: buildItems,
    groupIndexOf: groupIndexOf,
    groupActions: groupActions,
    groupStatLine: groupStatLine,
    clampIndex: clampIndex,
    busyLabel: busyLabel,
    summary: summary,
    attentionCount: attentionCount,
    ERRORS: ERRORS,
    errorText: errorText
  }
}

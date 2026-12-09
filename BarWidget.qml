import QtQuick
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

// Owns every read and write to docker: the container list, the CPU/RAM
// sample, every lifecycle action, and the failure notifications, each
// through bin/omarchy-docker-ctl. The list keeps polling (slower) while the
// popup is closed, which is all the notifications need, so this plugin has
// no Service.qml. Panel.qml is a passive mirror, populated by injectPanel()
// below the way the built-in clock's BarWidget does it.
BarWidget {
  id: root
  moduleName: "io.github.leandrooricchio.docker"

  // The plugin's own catalogs (i18n/<language>.json), following Setup >
  // Language live. Model.js takes `tr` wherever it words something.
  Commons.Translations { id: strings; directory: Qt.resolvedUrl("i18n") }
  readonly property var tr: ({
    t: function(key, english) { return strings.t(key, english) },
    tn: function(key, count, english) { return strings.tn(key, count, english) },
    formatNumber: function(value, decimals) { return Commons.I18n.formatNumber(value, decimals) }
  })

  readonly property string ctlPath: String(Qt.resolvedUrl("bin/omarchy-docker-ctl")).replace(/^file:\/\//, "")

  property var rows: []
  property var stats: ({})
  property int statsNproc: 1
  property double statsMemTotalBytes: 0
  property string listError: ""
  property int listTruncatedAt: 0
  property string actionError: ""
  property string busyAction: ""
  property string busyName: ""
  // The compose project a group action is running against; busyName stays
  // empty for those, so a container and a project can never be confused.
  property string busyGroup: ""
  // Set by the `remove` IPC call so a keybinding cannot skip the
  // confirmation a click on the row's Remove button already goes through —
  // the panel watches this and puts the dialog on screen itself.
  property string pendingRemove: ""
  // The same for `downGroup`: taking a project down asks first, always.
  property string pendingDown: ""
  // And for `updateGroup`, which also has to show the files it will run.
  property string pendingUpdate: ""
  // What the helper said a confirmed action (Update, Down, Clean up) will
  // act on (Model.parsePlan), handed to the panel to show in its
  // confirmation; null otherwise.
  property var confirmPlan: null

  // Docker's disk use, read only while the panel's Disk section is open.
  property var disk: []
  property bool diskLoading: false
  property string diskError: ""

  // The rows of the previous list poll, for spotting what went newly wrong;
  // null until the first poll, so starting the shell never notifies about
  // whatever was already broken.
  property var lastRows: null
  // Containers (by name) and projects ("project:<name>") the panel acted on
  // recently, with when to stop ignoring them: a Stop click must not come
  // back as a notification.
  property var actedOn: ({})

  readonly property bool opened: panelLoader.item ? panelLoader.item.opened === true : false
  readonly property int attentionCount: Model.attentionCount(root.rows)

  readonly property int listRefreshSec: Math.max(2, Number(root.setting("listRefreshSec", 5)) || 5)
  readonly property int statsRefreshSec: Math.max(5, Number(root.setting("statsRefreshSec", 10)) || 10)
  readonly property int stopTimeoutSec: Math.max(1, Number(root.setting("stopTimeoutSec", 10)) || 10)
  readonly property bool groupByProject: root.setting("groupByProject", true) !== false
  readonly property bool notificationsEnabled: root.setting("notifications", true) !== false

  readonly property string tooltip: root.listError !== ""
    ? Model.errorText(root.listError, root.tr)
    : Model.summary(root.rows, root.tr)

  // State the panel mirrors, by the name it carries on both sides. The panel
  // is a separately loaded component, so each name is checked rather than
  // assumed present.
  readonly property var mirroredProperties: ["bar", "settings", "rows", "stats",
    "statsNproc", "statsMemTotalBytes", "listError", "listTruncatedAt", "actionError",
    "busyAction", "busyName", "busyGroup", "groupByProject", "pendingRemove", "pendingDown", "pendingUpdate", "confirmPlan",
    "disk", "diskLoading", "diskError"]

  function injectPanel() {
    var target = panelLoader.item
    if (!target) return
    if ("anchorItem" in target) target.anchorItem = button
    if ("hostWidget" in target) target.hostWidget = root
    for (var i = 0; i < root.mirroredProperties.length; i++) {
      var name = root.mirroredProperties[i]
      if (name in target) target[name] = root[name]
    }
  }

  // -------------------------------------------------------------- refresh

  function refreshList() {
    if (listProc.running) return
    listProc.command = [root.ctlPath, "list"]
    listProc.running = true
  }

  function refreshStats() {
    if (!root.opened || statsProc.running) return
    statsProc.command = [root.ctlPath, "stats"]
    statsProc.running = true
  }

  function applyList(text, code) {
    if (code !== 0) {
      root.listError = Model.clean(text) || "daemon-unreachable"
      root.listTruncatedAt = 0
      root.rows = []
    } else {
      root.listError = ""
      var rows = Model.parseList(text)
      root.notifyChanges(rows)
      root.rows = rows
      root.listTruncatedAt = Model.listTruncatedAt(text)
    }
    root.injectPanel()
  }

  // ---------------------------------------------------------- notifications

  function markActedOn(key) {
    var next = {}
    var now = Date.now()
    for (var k in root.actedOn) if (root.actedOn[k] > now) next[k] = root.actedOn[k]
    // long enough for a slow stop and the next closed-popup poll after it
    next[key] = now + 120000
    root.actedOn = next
  }

  function activeSkips() {
    var skip = {}
    var now = Date.now()
    for (var k in root.actedOn) if (root.actedOn[k] > now) skip[k] = true
    return skip
  }

  function notifyChanges(rows) {
    var previous = root.lastRows
    root.lastRows = rows
    if (previous === null || !root.notificationsEnabled) return
    var changes = Model.attentionChanges(previous, rows, root.activeSkips())
    for (var i = 0; i < changes.length; i++) {
      var title = changes[i].project ? changes[i].name + " (" + changes[i].project + ")" : changes[i].name
      // through the helper, which lets one bar per change through: every
      // monitor has its own bar polling docker and seeing the same change
      Quickshell.execDetached([root.ctlPath, "notify", changes[i].name + "|" + changes[i].reason,
        title, Model.notificationText(changes[i], root.tr), changes[i].name, changes[i].project])
    }
  }

  // --------------------------------------------------------------- disk use

  function refreshDisk() {
    if (diskProc.running) return
    root.diskLoading = true
    root.injectPanel()
    diskProc.command = [root.ctlPath, "df"]
    diskProc.running = true
  }

  function applyDisk(text, code) {
    root.diskLoading = false
    if (code !== 0) {
      root.diskError = Model.clean(text) || "df-failed"
    } else {
      root.diskError = ""
      root.disk = Model.parseDisk(text)
    }
    root.injectPanel()
  }

  // The same single slot as every other action; the list and the disk
  // figures are read again once it is done.
  // Runs only with the token of the count its confirmation showed.
  function prune(kind, token) {
    if (root.busyAction !== "") return "busy"
    root.busyAction = "prune"
    root.injectPanel()
    actionProc.command = [root.ctlPath, "prune", kind, token || ""]
    actionProc.running = true
    return "ok"
  }

  function applyStats(text, code) {
    if (code !== 0) return
    var parsed = Model.parseStats(text)
    root.stats = parsed.byName
    root.statsNproc = parsed.nproc
    root.statsMemTotalBytes = parsed.memTotalBytes
    root.injectPanel()
  }

  // -------------------------------------------------------------- actions

  // Refused rather than queued: a second click while one action is still in
  // flight would otherwise race it against a `list` refresh that has not
  // caught up yet.
  function runAction(action, name, extraArg) {
    if (root.busyAction !== "") return "busy"
    root.busyAction = action
    root.busyName = name
    root.markActedOn(name)
    root.injectPanel()
    var args = [root.ctlPath, action, name]
    if (extraArg !== undefined) args.push(String(extraArg))
    actionProc.command = args
    actionProc.running = true
    return "ok"
  }

  // The same single in-flight slot as runAction: a group action and a
  // container action never race each other either.
  function runGroupAction(action, project, extraArg) {
    if (root.busyAction !== "") return "busy"
    root.busyAction = action
    root.busyGroup = project
    root.markActedOn("project:" + project)
    root.injectPanel()
    var args = [root.ctlPath, "group", action, project]
    if (action === "stop" || action === "restart" || action === "down") args.push(String(root.stopTimeoutSec))
    if (extraArg !== undefined) args.push(String(extraArg))
    actionProc.command = args
    actionProc.running = true
    return "ok"
  }

  // Opening an editor or a file manager changes nothing in docker, so it
  // takes no part in the busy slot — but unlike logs/shell it is not
  // fire-and-forget: a compose file or folder that has since gone should say
  // so in the panel, not fail silently.
  function launch(args, fallback) {
    if (launchProc.running) return "busy"
    launchProc.fallback = fallback
    launchProc.command = [root.ctlPath].concat(args)
    launchProc.running = true
    return "ok"
  }

  function editGroup(project) { return root.launch(["group", "edit", project], "group-edit-failed") }
  function openGroupFolder(project) { return root.launch(["group", "folder", project], "group-folder-failed") }

  function startGroup(project) { return root.runGroupAction("start", project) }
  function stopGroup(project) { return root.runGroupAction("stop", project) }
  function restartGroup(project) { return root.runGroupAction("restart", project) }
  // Runs only with the token of a plan the person was shown and accepted;
  // the helper refuses if the files changed since.
  function updateGroup(project, token) { return root.runGroupAction("update", project, token || "") }

  // Step one of Update, Down and Clean up: ask the helper what exactly the
  // action would act on. The panel shows that and asks before step two,
  // which gets the plan's token and refuses if anything changed.
  //   update/down: target is a project; prune: target is a disk kind
  function requestPlan(kind, target) {
    if (planProc.running) return "busy"
    var args = kind === "update" ? ["group", "plan", target]
      : kind === "down" ? ["group", "downplan", target]
      : kind === "prune" ? ["prune", target, "plan"]
      : null
    if (!args) return "unknown"
    root.confirmPlan = null
    planProc.kind = kind
    planProc.target = target
    planProc.command = [root.ctlPath].concat(args)
    planProc.running = true
    return "ok"
  }

  function applyPlan(text, code, kind, target) {
    var plan = code === 0 ? Model.parsePlan(text, target, kind) : null
    var failed = kind === "update" ? "group-plan-failed" : (kind === "down" ? "group-down-failed" : "prune-failed")
    if (plan && kind === "prune" && plan.count === 0) {
      plan = null
      failed = "nothing-to-prune"
      code = 1
      text = ""
    }
    root.actionError = plan ? "" : (code === 0 ? failed : (Model.clean(text) || failed))
    root.confirmPlan = plan
    root.injectPanel()
  }

  function clearConfirmPlan() {
    root.confirmPlan = null
    root.injectPanel()
  }

  function clearPendingUpdate() {
    root.pendingUpdate = ""
    root.injectPanel()
  }

  function requestUpdate(project) {
    root.pendingUpdate = project
    root.injectPanel()
    root.open()
  }
  // Runs only with the token of the container list its confirmation showed.
  function downGroup(project, token) { return root.runGroupAction("down", project, token || "") }

  function clearPendingDown() {
    root.pendingDown = ""
    root.injectPanel()
  }

  function requestDown(project) {
    root.pendingDown = project
    root.injectPanel()
    root.open()
  }

  function start(name) { return root.runAction("start", name) }
  function stop(name) { return root.runAction("stop", name, root.stopTimeoutSec) }
  function restart(name) { return root.runAction("restart", name, root.stopTimeoutSec) }
  function pauseContainer(name) { return root.runAction("pause", name) }
  function unpauseContainer(name) { return root.runAction("unpause", name) }
  function killContainer(name) { return root.runAction("kill", name) }
  // Bound to the container's full id, the one its confirmation was about.
  function removeContainer(name, id) { return root.runAction("remove", name, id || "") }

  function openLogs(name) { Quickshell.execDetached([root.ctlPath, "logs", name]) }
  function openShell(name) { Quickshell.execDetached([root.ctlPath, "shell", name]) }
  function openPort(name, port) { Quickshell.execDetached([root.ctlPath, "open", name, String(port)]) }

  // The panel calls this once it has put the confirmation dialog on screen
  // for a pending IPC-triggered remove, so the same request cannot re-open
  // the dialog on every mirror tick.
  function clearPendingRemove() {
    root.pendingRemove = ""
    root.injectPanel()
  }

  function requestRemove(name) {
    root.pendingRemove = name
    root.injectPanel()
    root.open()
  }

  // -------------------------------------------------------------- lifecycle

  function open() {
    if (panelLoader.item) panelLoader.item.open()
    root.refreshList()
    root.refreshStats()
  }

  // Forwarded so this widget can stand in for the panel as the bar's popout
  // identity, as the built-in clock does: Bar.requestPopout prefers
  // closeForPopoutSwitch over close, and KeyboardPanel reads
  // popoutSwitchClosing back off its owner.
  readonly property bool popoutSwitchClosing: panelLoader.item ? panelLoader.item.popoutSwitchClosing === true : false

  function closeForPopoutSwitch() {
    if (panelLoader.item) panelLoader.item.closeForPopoutSwitch()
  }

  function close() {
    if (panelLoader.item) panelLoader.item.close()
  }

  function toggle() {
    if (root.opened) root.close()
    else root.open()
  }

  Component.onCompleted: root.refreshList()
  onBarChanged: root.injectPanel()
  onSettingsChanged: root.injectPanel()
  onOpenedChanged: if (root.opened) { root.refreshList(); root.refreshStats() }

  Timer {
    // Fast while the popup is open, backed off while it is closed — the bar
    // badge and urgent colour stay reasonably fresh either way without
    // paying the open cadence when nobody is looking.
    interval: (root.opened ? root.listRefreshSec : 30) * 1000
    repeat: true
    running: true
    onTriggered: root.refreshList()
  }

  Timer {
    // `docker stats` waits about two seconds for a sample no matter how many
    // containers exist, against tens of milliseconds for `list` — its own,
    // slower timer, and only while the popup is actually open to read it.
    interval: root.statsRefreshSec * 1000
    repeat: true
    running: root.opened
    onTriggered: root.refreshStats()
  }

  Process {
    id: listProc
    property string outText: ""
    property string errText: ""
    stdout: StdioCollector { waitForEnd: true; onStreamFinished: listProc.outText = text }
    stderr: StdioCollector { waitForEnd: true; onStreamFinished: listProc.errText = text }
    onExited: function(code) {
      root.applyList(code === 0 ? listProc.outText : listProc.errText, code)
      listProc.outText = ""
      listProc.errText = ""
    }
  }

  Process {
    id: diskProc
    property string outText: ""
    property string errText: ""
    stdout: StdioCollector { waitForEnd: true; onStreamFinished: diskProc.outText = text }
    stderr: StdioCollector { waitForEnd: true; onStreamFinished: diskProc.errText = text }
    onExited: function(code) {
      root.applyDisk(code === 0 ? diskProc.outText : diskProc.errText, code)
      diskProc.outText = ""
      diskProc.errText = ""
    }
  }

  Process {
    id: statsProc
    property string outText: ""
    stdout: StdioCollector { waitForEnd: true; onStreamFinished: statsProc.outText = text }
    onExited: function(code) {
      root.applyStats(code === 0 ? statsProc.outText : "", code)
      statsProc.outText = ""
    }
  }

  Process {
    id: actionProc
    property string stderrText: ""
    stdout: StdioCollector { waitForEnd: true }
    stderr: StdioCollector { waitForEnd: true; onStreamFinished: actionProc.stderrText = text }
    onExited: function(code) {
      var fallback = (root.busyGroup !== "" ? "group-" : "") + root.busyAction + "-failed"
      var pruned = root.busyAction === "prune"
      root.actionError = code === 0 ? "" : (Model.clean(actionProc.stderrText) || fallback)
      root.busyAction = ""
      root.busyName = ""
      root.busyGroup = ""
      actionProc.stderrText = ""
      root.injectPanel()
      root.refreshList()
      if (pruned) root.refreshDisk()
    }
  }

  Process {
    id: planProc
    property string kind: ""
    property string target: ""
    property string outText: ""
    property string errText: ""
    stdout: StdioCollector { waitForEnd: true; onStreamFinished: planProc.outText = text }
    stderr: StdioCollector { waitForEnd: true; onStreamFinished: planProc.errText = text }
    onExited: function(code) {
      root.applyPlan(code === 0 ? planProc.outText : planProc.errText, code, planProc.kind, planProc.target)
      planProc.outText = ""
      planProc.errText = ""
    }
  }

  Process {
    id: launchProc
    property string fallback: ""
    property string stderrText: ""
    stdout: StdioCollector { waitForEnd: true }
    stderr: StdioCollector { waitForEnd: true; onStreamFinished: launchProc.stderrText = text }
    onExited: function(code) {
      root.actionError = code === 0 ? "" : (Model.clean(launchProc.stderrText) || launchProc.fallback)
      launchProc.stderrText = ""
      root.injectPanel()
    }
  }

  Loader {
    id: panelLoader
    active: true
    source: Qt.resolvedUrl("Panel.qml")
    visible: false
    onLoaded: {
      root.injectPanel()
      // `bar` and `settings` are injected into this widget by the host and
      // can land after onLoaded.
      Qt.callLater(root.injectPanel)
    }
  }

  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  IpcHandler {
    target: "io.github.leandrooricchio.docker"
    function list(): string { return root.tooltip }
    function refresh(): void { root.refreshList() }
    function open(): void { root.open() }
    function close(): void { root.close() }
    function show(): void { root.open() }
    function hide(): void { root.close() }
    function toggle(): void { root.toggle() }
    function start(name: string): string { return root.start(name) }
    function stop(name: string): string { return root.stop(name) }
    function restart(name: string): string { return root.restart(name) }
    function pause(name: string): string { return root.pauseContainer(name) }
    function unpause(name: string): string { return root.unpauseContainer(name) }
    function kill(name: string): string { return root.killContainer(name) }
    // A whole compose project, by its com.docker.compose.project name.
    function startGroup(project: string): string { return root.startGroup(project) }
    function stopGroup(project: string): string { return root.stopGroup(project) }
    function restartGroup(project: string): string { return root.restartGroup(project) }
    // Pull new images and recreate what changed (compose pull + up -d).
    // Like downGroup: opens the popup and asks first, listing the folder and
    // files it will run with.
    function updateGroup(project: string): void { root.requestUpdate(project) }
    // Like remove: puts the confirmation on screen, never acts outright.
    function downGroup(project: string): void { root.requestDown(project) }
    // Opens the project's compose files in the default editor.
    function editGroup(project: string): string { return root.editGroup(project) }
    // Opens the folder the project's compose file is in, in the file manager.
    function openGroupFolder(project: string): string { return root.openGroupFolder(project) }
    // Never removes outright — puts the confirmation dialog on screen, same
    // as a click on the row's own Remove button.
    function remove(name: string): void { root.requestRemove(name) }
    function logs(name: string): void { root.openLogs(name) }
    function shell(name: string): void { root.openShell(name) }
  }

  WidgetButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    text: Model.GLYPH.docker
    fontSize: Style.font.icon
    active: root.attentionCount > 0 || root.listError !== ""
    dimmed: root.rows.length === 0 && root.listError === ""
    tooltipText: root.tooltip
    onPressed: function(mouseButton) {
      if (mouseButton === Qt.RightButton) {
        root.refreshList()
        return
      }
      root.toggle()
    }
  }
}

import QtQuick
import QtQuick.Controls
import Quickshell
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

Panel {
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

  property var anchorItem: null
  property var hostWidget: null
  readonly property var barIdentity: hostWidget || root

  // Mirrored from BarWidget, which owns every docker read and write.
  property var rows: []
  property var stats: ({})
  property int statsNproc: 1
  property double statsMemTotalBytes: 0
  property string listError: ""
  property int listTruncatedAt: 0
  property string actionError: ""
  property string busyAction: ""
  property string busyName: ""
  property string busyGroup: ""
  property bool groupByProject: true
  property string pendingRemove: ""
  property string pendingDown: ""
  property string pendingUpdate: ""
  property var confirmPlan: null
  // The disk entry a clean-up was asked for, for its confirmation's wording.
  property string pruneReclaimable: ""
  property var disk: []
  property bool diskLoading: false
  property string diskError: ""

  readonly property var totals: Model.totalStats(root.stats, root.statsNproc, root.statsMemTotalBytes)
  readonly property bool haveStats: root.totals.containerCount > 0

  readonly property color foreground: bar ? bar.foreground : Commons.Color.foreground
  readonly property color dim: Qt.darker(foreground, 1.45)
  readonly property color faint: Qt.darker(foreground, 1.7)
  readonly property string fontFamily: bar ? bar.fontFamily : Style.font.family

  // Row content starts one dot column in from the row padding; the detail
  // block hangs under the same offset so it lines up under the name.
  readonly property real dotColumn: Style.space(18)
  readonly property real detailIndent: Style.spacing.rowPaddingX + dotColumn
  // A group's members sit one dot column in from its header, so their dots
  // line up under the project name.
  readonly property real groupIndent: dotColumn

  // Which compose projects are open. Kept across the popup closing — the
  // stack you were looking at is usually the one you come back for — but
  // never written anywhere, like the rest of the panel's state.
  property var expandedGroups: ({})

  // What the cursor walks: group headers, and the containers of every open
  // group (or every container, with grouping off).
  readonly property var items: Model.buildItems(root.rows, root.groupByProject, root.expandedGroups, root.filterText)

  // The search line: `/` opens it, Esc clears it and then closes it. While
  // it has text, the list shows only what matches, with every project that
  // matched open.
  property string filterText: ""
  property bool filtering: false

  // The Disk section reads `docker system df` only while it is open; the
  // walk over every layer is too slow to run on every refresh.
  property bool diskOpen: false

  // Stands in for a container on a delegate that is drawing a group header,
  // so the container block's bindings never read through null.
  readonly property var noRow: ({ name: "", image: "", state: "", status: "", project: "",
    health: "", restarts: 0, ports: [], running: false, active: false })
  readonly property var noItem: ({ kind: "container", row: root.noRow, group: "", depth: 0 })

  // A row is expanded or it isn't; opening one never fights the confirm
  // dialog for the keyboard, since the dialog blocks the row cursor outright
  // while it is up.
  property string expandedName: ""
  property bool confirmOpened: false
  // What the dialog is asking about: "remove" (a container), "down" or
  // "update" (a project) or "prune" (a disk kind), the name it acts on, and
  // the token that binds the action to what the dialog showed (the
  // container's id for remove, the helper's plan token for the rest).
  property string confirmKind: ""
  property string confirmTarget: ""
  property string confirmToken: ""
  property string confirmMessage: ""
  property string confirmButton: ""

  property int selectedIndex: 0
  property bool cursorActive: false

  function colorForRow(row) {
    if (Model.needsAttention(row)) return Commons.Color.urgent
    if (row.running) return Commons.Color.accent
    return root.faint
  }

  function colorForGroup(rows) {
    if (Model.attentionCount(rows) > 0) return Commons.Color.urgent
    for (var i = 0; i < rows.length; i++) if (rows[i].running) return Commons.Color.accent
    return root.faint
  }

  function open() {
    root.controller.show()
    Qt.callLater(function() { if (root.opened) keyCatcher.forceActiveFocus() })
  }

  function close() {
    root.controller.hide()
    root.cursorActive = false
    root.cancelConfirm()
    root.expandedName = ""
    root.stopFiltering(true)
  }

  function toggle() {
    if (root.opened) root.close()
    else root.open()
  }

  // Arrives from an IPC `remove` call — puts the confirmation on screen
  // exactly the way a click on the row's own button would, then tells the
  // host to forget it so it cannot re-fire on the next mirror tick.
  onPendingRemoveChanged: {
    if (root.pendingRemove === "") return
    // its answer is dropped unless the popup is open, so open it first
    if (!root.opened) root.open()
    root.askRemove(root.pendingRemove)
    if (root.hostWidget) root.hostWidget.clearPendingRemove()
  }

  onPendingUpdateChanged: {
    if (root.pendingUpdate === "") return
    // its answer is dropped unless the popup is open, so open it first
    if (!root.opened) root.open()
    root.askUpdate(root.pendingUpdate)
    if (root.hostWidget) root.hostWidget.clearPendingUpdate()
  }

  // The helper's answer to askUpdate, askDown or askPrune: what the action
  // will act on goes on screen, and the token that binds it to exactly that
  // is kept for the dialog's own button alone. A plan that arrives after the
  // panel closed, or while another question is up, is dropped.
  onConfirmPlanChanged: {
    var plan = root.confirmPlan
    if (!plan || !plan.target) return
    if (root.hostWidget) root.hostWidget.clearConfirmPlan()
    if (!root.opened || root.confirmOpened) return
    if (plan.kind === "update")
      root.askConfirm("update", plan.target, Model.updateMessage(plan, root.tr), strings.t("confirm.updateButton", "Update"))
    else if (plan.kind === "down")
      root.askConfirm("down", plan.target, Model.downMessage(plan, root.tr), strings.t("confirm.downButton", "Down"))
    else if (plan.kind === "prune")
      root.askConfirm("prune", plan.target, Model.pruneMessage(plan.target, root.pruneReclaimable, root.tr, plan.count), strings.t("confirm.pruneButton", "Clean up"))
    else return
    root.confirmToken = plan.token
  }

  onPendingDownChanged: {
    if (root.pendingDown === "") return
    // its answer is dropped unless the popup is open, so open it first
    if (!root.opened) root.open()
    root.askDown(root.pendingDown)
    if (root.hostWidget) root.hostWidget.clearPendingDown()
  }

  function askConfirm(kind, target, message, button) {
    root.confirmKind = kind
    root.confirmTarget = target
    root.confirmMessage = message
    root.confirmButton = button
    root.confirmToken = ""
    root.confirmOpened = true
    // `selectedIndex: 0` in the dialog's declaration only sets the initial
    // value once; without resetting it here, a later confirm would keep
    // wherever a previous confirm/cancel left the cursor.
    confirmDialog.selectedIndex = 0
  }

  // The row's full id goes with the question, so Remove acts on the
  // container the dialog named and not on whatever holds that name later.
  function askRemove(name) {
    var row = Model.findRow(root.rows, name)
    if (!row || row.id === "") return
    root.askConfirm("remove", name,
      Model.fill(strings.t("confirm.remove", "Remove %1? This cannot be undone; its image and volumes are kept."), name),
      strings.t("confirm.removeButton", "Remove"))
    root.confirmToken = row.id
  }

  // None of these asks on a name alone: the helper first says what exactly
  // the action would act on, and onConfirmPlanChanged shows that.
  function askDown(project) {
    if (root.hostWidget) root.hostWidget.requestPlan("down", project)
  }

  function askUpdate(project) {
    if (root.hostWidget) root.hostWidget.requestPlan("update", project)
  }

  function askPrune(entry) {
    if (!entry || !entry.prunable || !root.hostWidget) return
    root.pruneReclaimable = entry.reclaimable || ""
    root.hostWidget.requestPlan("prune", entry.kind)
  }

  function confirmAccepted() {
    var kind = root.confirmKind
    var target = root.confirmTarget
    var token = root.confirmToken
    root.cancelConfirm()
    if (target === "" || !root.hostWidget) return
    if (token === "") return
    if (kind === "remove") root.hostWidget.removeContainer(target, token)
    else if (kind === "down") root.hostWidget.downGroup(target, token)
    else if (kind === "update") root.hostWidget.updateGroup(target, token)
    else if (kind === "prune") root.hostWidget.prune(target, token)
  }

  function cancelConfirm() {
    root.confirmOpened = false
    root.confirmKind = ""
    root.confirmTarget = ""
    root.confirmToken = ""
  }

  // ------------------------------------------------------------------ search

  function startFiltering() {
    root.filtering = true
    scrollArea.contentY = 0
    Qt.callLater(function() { if (root.filtering) filterInput.forceActiveFocus() })
  }

  // Leaves the search line, keeping what it found on screen unless asked
  // to clear it too.
  function stopFiltering(clear) {
    if (clear) root.filterText = ""
    root.filtering = false
    if (root.opened) Qt.callLater(function() { keyCatcher.forceActiveFocus() })
  }

  // Esc peels one layer at a time: the search text, then the panel.
  function escapePressed() {
    if (root.filterText !== "") { root.stopFiltering(true); return }
    root.close()
  }

  function toggleDisk() {
    root.diskOpen = !root.diskOpen
    if (root.diskOpen && root.hostWidget) root.hostWidget.refreshDisk()
  }

  // While a row is being edited it owns the panel; expanding another row
  // would leave nothing to look at where the first one was.
  function toggleExpanded(name) {
    root.expandedName = root.expandedName === name ? "" : name
  }

  function setGroupExpanded(key, open) {
    // project names are labels anyone can set — no prototype to collide with
    var next = Object.create(null)
    for (var k in root.expandedGroups) if (k !== key) next[k] = root.expandedGroups[k]
    if (open) next[key] = true
    root.expandedGroups = next
  }

  function toggleGroup(key) {
    root.setGroupExpanded(key, root.expandedGroups[key] !== true)
  }

  function refresh() {
    if (root.hostWidget) root.hostWidget.refreshList()
  }

  function primaryAction(id, name) {
    if (!root.hostWidget) return
    if (id === "remove") { root.askRemove(name); return }
    if (id === "start") { root.hostWidget.start(name); return }
    if (id === "stop") { root.hostWidget.stop(name); return }
    if (id === "restart") { root.hostWidget.restart(name); return }
  }

  // Only what Model.groupActions/groupMenuActions offered for the group's
  // current state, so a key press can never ask compose for something the
  // buttons would not.
  function groupAction(id, key, rows) {
    if (!root.hostWidget) return
    var offered = Model.groupActions(rows).concat(Model.groupMenuActions(rows))
    for (var i = 0; i < offered.length; i++) {
      if (offered[i].id !== id) continue
      if (id === "edit") root.hostWidget.editGroup(key)
      else if (id === "folder") root.hostWidget.openGroupFolder(key)
      else if (id === "start") root.hostWidget.startGroup(key)
      else if (id === "stop") root.hostWidget.stopGroup(key)
      else if (id === "restart") root.hostWidget.restartGroup(key)
      else if (id === "update") root.askUpdate(key)
      else if (id === "down") root.askDown(key)
      return
    }
  }

  function groupRowsOf(key) {
    return root.rows.filter(function(r) { return r.project === key })
  }

  function menuAction(item, name) {
    if (!root.hostWidget) return
    if (item.id === "logs") { root.hostWidget.openLogs(name); return }
    if (item.id === "shell") { root.hostWidget.openShell(name); return }
    if (item.id === "pause") { root.hostWidget.pauseContainer(name); return }
    if (item.id === "unpause") { root.hostWidget.unpauseContainer(name); return }
    if (item.id === "kill") { root.hostWidget.killContainer(name); return }
    if (item.id === "open") { root.hostWidget.openPort(name, item.arg); return }
  }

  // A container is busy for its own action, or for one on its whole project.
  function isBusy(row) {
    if (root.busyAction === "") return false
    if (root.busyName !== "" && root.busyName === row.name) return true
    return root.busyGroup !== "" && row.project === root.busyGroup
  }

  function isGroupBusy(key) {
    return root.busyAction !== "" && root.busyGroup === key
  }

  // A row can vanish from under an open block — containers come and go, and
  // the panel would otherwise keep an expandedName nothing renders.
  onRowsChanged: {
    if (root.expandedName !== "" && !Model.findRow(root.rows, root.expandedName)) root.expandedName = ""
  }

  onItemsChanged: root.selectedIndex = Model.clampIndex(root.selectedIndex, root.items.length)

  // ----------------------------------------------------------------- cursor

  function hasCursorAt(index) { return root.cursorActive && root.selectedIndex === index }
  function takeCursor(index) { root.cursorActive = true; root.selectedIndex = index }

  // Only a keyboard move may scroll the list to the cursor. Hover moves the
  // cursor too, and if that scrolled, every wheel tick would slide a new row
  // under the pointer, select it, and yank the list back — scrolling would
  // fight itself and the panel would flicker in place.
  property int scrollRequest: 0
  function keyCursor(index) { root.takeCursor(index); root.scrollRequest++ }

  function moveCursor(delta) {
    var count = root.items.length
    if (count === 0) return
    var at = root.cursorActive ? root.selectedIndex : (delta > 0 ? -1 : 0)
    var next = ((at + delta) % count + count) % count
    root.keyCursor(next)
  }

  // Left and right walk the tree the way a file tree does: right opens a
  // closed group, left closes an open one or climbs from a container to its
  // group's header. Anywhere else they move the cursor, as they always did.
  function moveHorizontal(delta) {
    var item = root.selectedItem()
    if (item && item.kind === "group") {
      if (delta > 0 && !item.expanded) { root.setGroupExpanded(item.key, true); return }
      if (delta < 0 && item.expanded) { root.setGroupExpanded(item.key, false); return }
    } else if (item && delta < 0 && item.group !== "") {
      var header = Model.groupIndexOf(root.items, item.group)
      if (header >= 0) { root.keyCursor(header); return }
    }
    root.moveCursor(delta)
  }

  function selectedItem() {
    if (!root.cursorActive) return null
    return root.items[root.selectedIndex] || null
  }

  function selectedRow() {
    var item = root.selectedItem()
    return item && item.kind === "container" ? item.row : null
  }

  function activateCursor() {
    var item = root.selectedItem()
    if (!item) return
    if (item.kind === "group") root.toggleGroup(item.key)
    else root.toggleExpanded(item.row.name)
  }

  // u / d: up and down for whatever the cursor is on — the whole project on
  // a group header, the one container anywhere else.
  function upDownSelected(up) {
    var item = root.selectedItem()
    if (!item || !root.hostWidget) return
    if (item.kind === "group") {
      root.groupAction(up ? "start" : "stop", item.key, item.rows)
      return
    }
    var rules = Model.stateRules(item.row.state)
    if (up && rules.start) root.hostWidget.start(item.row.name)
    else if (!up && rules.stopRestart) root.hostWidget.stop(item.row.name)
  }

  // e / f: the compose files, or their folder, of whatever project the
  // cursor is in — its header, or any container that belongs to one (with
  // grouping off too, since the row still knows its project).
  function selectedProject() {
    var item = root.selectedItem()
    if (!item) return ""
    return item.kind === "group" ? item.key : item.row.project
  }

  // e / f / U / D: the open project's menu, by key, for the project the
  // cursor is in.
  function projectActionSelected(id) {
    var key = root.selectedProject()
    if (key !== "") root.groupAction(id, key, root.groupRowsOf(key))
  }

  function removeSelected() {
    var row = root.selectedRow()
    if (row && Model.stateRules(row.state).remove) root.askRemove(row.name)
  }

  function switchPanel(direction) {
    if (root.bar && typeof root.bar.switchPanelFrom === "function")
      return root.bar.switchPanelFrom(root.barIdentity, direction)
    return false
  }

  // One row of the panel's single cursor model. Visuals come from `hasCursor`
  // only — never from containsMouse — so mouse and keyboard can never light
  // up two rows at once.
  component PanelRow: CursorSurface {
    id: rowSurface

    required property int rowIndex
    property bool activeRow: false

    readonly property bool selected: root.hasCursorAt(rowIndex)

    signal activated()

    width: parent ? parent.width : 0
    hasCursor: selected
    current: activeRow
    foreground: root.foreground
    accent: Commons.Color.accent

    Connections {
      target: root
      function onScrollRequestChanged() { if (rowSurface.selected) scrollArea.ensureVisible(rowSurface) }
    }

    MouseArea {
      anchors.fill: parent
      hoverEnabled: true
      cursorShape: Qt.PointingHandCursor
      onContainsMouseChanged: if (containsMouse) root.takeCursor(rowSurface.rowIndex)
      onClicked: rowSurface.activated()
    }
  }

  // The one loud thing in the panel: no containers to talk about at all, or
  // docker itself out of reach.
  component StateBanner: BorderSurface {
    id: banner

    property color tone: root.foreground
    property string glyph: ""
    property string title: ""
    property string detail: ""

    width: parent ? parent.width : 0
    implicitHeight: bannerRow.implicitHeight + Style.spacing.xxl
    radius: Style.cornerRadius
    color: Style.hoverFillFor(banner.tone, banner.tone)
    borderSpec: Border.controlSpec("selected", banner.tone, banner.tone)

    Row {
      id: bannerRow
      anchors.centerIn: parent
      width: parent.width - Style.spacing.huge * 2
      spacing: Style.spacing.controlGap

      Text {
        textFormat: Text.PlainText
        text: banner.glyph
        color: banner.tone
        font.family: root.fontFamily
        font.pixelSize: Style.font.icon
        anchors.verticalCenter: parent.verticalCenter
      }

      Column {
        width: parent.width - Style.space(28)
        spacing: Style.spacing.xxs
        anchors.verticalCenter: parent.verticalCenter

        Text {
          textFormat: Text.PlainText
          width: parent.width
          text: banner.title
          color: banner.tone
          font.family: root.fontFamily
          font.pixelSize: Style.font.body
          font.bold: true
          elide: Text.ElideRight
        }

        Text {
          textFormat: Text.PlainText
          width: parent.width
          visible: text !== ""
          text: banner.detail
          color: banner.tone
          font.family: root.fontFamily
          font.pixelSize: Style.font.caption
          elide: Text.ElideRight
        }
      }
    }
  }

  // A compact CPU/RAM readout — used for the panel's total; a full card per
  // row would be more chrome than a container list needs, so each row gets
  // Model.rowStatLine's plain text instead.
  component TotalStat: Column {
    property string label: ""
    property string value: ""
    spacing: Style.spacing.xxs

    Text {
      textFormat: Text.PlainText
      text: parent.label
      color: root.dim
      font.family: root.fontFamily
      font.pixelSize: Style.font.caption
      font.bold: true
      font.letterSpacing: 1.0
    }
    Text {
      textFormat: Text.PlainText
      text: parent.value
      color: root.foreground
      font.family: root.fontFamily
      font.pixelSize: Style.font.subtitle
      font.bold: true
    }
  }

  KeyboardPanel {
    id: panel
    anchorItem: root.anchorItem
    owner: root.barIdentity
    bar: root.bar
    open: root.opened
    // The panel hands focus to this once it is on screen. A confirmation
    // raised over IPC while the popup was closed is already up by then, so
    // it must be the one that gets it, not the list's key catcher.
    focusTarget: root.confirmOpened ? confirmKeys : keyCatcher
    contentWidth: panel.fittedContentWidth(Style.space(420))
    contentHeight: panel.fittedContentHeight(contentColumn.implicitHeight, Style.space(680))

    PanelKeyCatcher {
      id: keyCatcher
      anchors.fill: parent
      blocked: root.confirmOpened || root.filtering
      // A confirmation raised over IPC while the popup was closed can end up
      // without the keyboard (the panel hands it here when it maps); this
      // passes keys on to the dialog then, so it still answers to them.
      Keys.onPressed: function(event) {
        if (root.confirmOpened && confirmDialog.handleKey(event)) event.accepted = true
      }
      onMoveRequested: function(dx, dy) { if (dx !== 0) root.moveHorizontal(dx); else root.moveCursor(dy) }
      onActivateRequested: root.activateCursor()
      onDeleteRequested: root.removeSelected()
      onCloseRequested: root.escapePressed()
      onTabRequested: function(direction) { root.switchPanel(direction) }
      onTextKey: function(text) {
        if (text === "/") { root.startFiltering(); return }
        if (text === "r" || text === "R") { root.refresh(); return }
        if (text === "u") { root.upDownSelected(true); return }
        if (text === "d") { root.upDownSelected(false); return }
        if (text === "U") { root.projectActionSelected("update"); return }
        if (text === "D") { root.projectActionSelected("down"); return }
        if (text === "e" || text === "E") { root.projectActionSelected("edit"); return }
        if (text === "f" || text === "F") { root.projectActionSelected("folder"); return }
        if (text === "g" || text === "G") { root.toggleDisk(); return }
        var row = root.selectedRow()
        if (!row || !root.hostWidget) return
        if (text === "L") {
          root.hostWidget.openLogs(row.name)
        } else if (text === "p" || text === "P") {
          var rules = Model.stateRules(row.state)
          if (rules.pause) root.hostWidget.pauseContainer(row.name)
          else if (rules.unpause) root.hostWidget.unpauseContainer(row.name)
        } else if (text === "K") {
          if (Model.stateRules(row.state).kill) root.hostWidget.killContainer(row.name)
        } else if (text === "o" || text === "O") {
          if (row.running && row.ports.length > 0) root.hostWidget.openPort(row.name, row.ports[0].host)
        }
      }

      Flickable {
        id: scrollArea
        anchors.fill: parent
        contentWidth: width
        contentHeight: contentColumn.implicitHeight
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        interactive: contentHeight > height

        function ensureVisible(item) {
          if (!item || contentHeight <= height) return
          var top = item.mapToItem(contentColumn, 0, 0).y
          var margin = Style.spacing.lg
          if (top - margin < contentY) contentY = Math.max(0, top - margin)
          else if (top + item.height + margin > contentY + height)
            contentY = Math.min(contentHeight - height, top + item.height + margin - height)
        }

        ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }

        Column {
          id: contentColumn
          width: scrollArea.width
          spacing: Style.spacing.panelGap

          PanelHero {
            title: "Docker"
            meta: Model.summary(root.rows, root.tr) + (root.listTruncatedAt > 0
              ? " · " + Model.fill(strings.t("panel.truncated", "first %1 shown"), Commons.I18n.formatNumber(root.listTruncatedAt, 0))
              : "")
            foreground: root.foreground
            fontFamily: root.fontFamily

            iconComponent: Component {
              Text {
                textFormat: Text.PlainText
                text: Model.GLYPH.docker
                color: root.listError !== ""
                  ? Commons.Color.urgent
                  : (Model.attentionCount(root.rows) > 0 ? Commons.Color.urgent : root.foreground)
                font.family: root.fontFamily
                font.pixelSize: Style.font.display
              }
            }

            trailingControl: Component {
              PanelActionButton {
                iconText: "󰑐"
                tooltipText: strings.t("panel.refresh", "Refresh now")
                foreground: root.foreground
                hoverColor: Commons.Color.accent
                fontFamily: root.fontFamily
                onClicked: root.refresh()
              }
            }
          }

          // The always-on totals line — CPU normalized against every core,
          // so a fully loaded machine reads close to 100% rather than
          // hundreds of percent, and RAM against the machine's own total.
          Row {
            visible: root.haveStats
            width: parent.width
            spacing: Style.spacing.huge

            TotalStat {
              label: strings.t("panel.cpu", "DOCKER CPU")
              value: Model.fill(strings.t("panel.cpuOfSystem", "%1 of system"), Model.formatPercent(root.totals.cpuPercentOfSystem, root.tr))
            }
            TotalStat {
              label: strings.t("panel.ram", "DOCKER RAM")
              value: Model.formatBytes(root.totals.memUsedBytes, root.tr) +
                (root.totals.memTotalBytes > 0 ? " " + Model.fill(strings.t("panel.ramOfSystem", "(%1 of %2)"), Model.formatPercent(root.totals.memPercentOfSystem, root.tr), Model.formatBytes(root.totals.memTotalBytes, root.tr)) : "")
            }
          }

          Text {
            textFormat: Text.PlainText
            visible: text !== ""
            width: parent.width
            text: Model.errorText(root.actionError, root.tr)
            color: Commons.Color.urgent
            font.family: root.fontFamily
            font.pixelSize: Style.font.caption
            wrapMode: Text.WordWrap
          }

          // ------------------------------------------------------- search
          Item {
            visible: root.filtering || root.filterText !== ""
            width: parent.width
            implicitHeight: filterInput.implicitHeight + Style.spacing.md

            Text {
              id: searchGlyph
              textFormat: Text.PlainText
              text: Model.GLYPH.search
              color: root.filtering ? Commons.Color.accent : root.dim
              font.family: root.fontFamily
              font.pixelSize: Style.font.body
              anchors.left: parent.left
              anchors.verticalCenter: parent.verticalCenter
              width: root.dotColumn
            }

            FilterInput {
              id: filterInput
              anchors.left: searchGlyph.right
              anchors.right: parent.right
              anchors.verticalCenter: parent.verticalCenter
              keyHandler: filterKeys
              text: root.filterText
              color: root.foreground
              font.family: root.fontFamily
              font.pixelSize: Style.font.body
              onTextChanged: if (text !== root.filterText) root.filterText = text
            }

            Text {
              textFormat: Text.PlainText
              anchors.fill: filterInput
              verticalAlignment: Text.AlignVCenter
              visible: filterInput.text === "" && !filterInput.preeditText
              text: strings.t("panel.searchHint", "Search by name, image or project…")
              color: root.faint
              font.family: root.fontFamily
              font.pixelSize: Style.font.body
              elide: Text.ElideRight
            }

            // Sees every key before the search line does: the few that
            // steer the panel are taken, everything else is typed.
            Item {
              id: filterKeys
              Keys.onPressed: function(event) {
                if (event.key === Qt.Key_Escape) {
                  root.stopFiltering(true)
                  event.accepted = true
                } else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) {
                  root.stopFiltering(false)
                  if (root.items.length > 0 && !root.cursorActive) root.keyCursor(0)
                  event.accepted = true
                } else if (event.key === Qt.Key_Down || event.key === Qt.Key_Up || event.key === Qt.Key_Tab) {
                  root.stopFiltering(false)
                  root.moveCursor(event.key === Qt.Key_Up ? -1 : 1)
                  event.accepted = true
                }
              }
            }
          }

          PanelSeparator { foreground: root.foreground }

          PanelSectionHeader {
            text: strings.t("panel.containers", "CONTAINERS")
            foreground: root.foreground
            fontFamily: root.fontFamily
          }

          StateBanner {
            visible: root.listError !== ""
            tone: Commons.Color.urgent
            glyph: "󰀦"
            title: Model.errorText(root.listError, root.tr)
            detail: ""
          }

          Text {
            textFormat: Text.PlainText
            visible: root.listError === "" && root.rows.length > 0 && root.items.length === 0 && root.filterText !== ""
            text: Model.fill(strings.t("panel.noMatch", "Nothing matches \u201c%1\u201d"), root.filterText)
            color: root.dim
            font.family: root.fontFamily
            font.pixelSize: Style.font.caption
          }

          Text {
            textFormat: Text.PlainText
            visible: root.rows.length === 0 && root.listError === ""
            text: strings.t("panel.empty", "No containers found")
            color: root.dim
            font.family: root.fontFamily
            font.pixelSize: Style.font.caption
          }

          Column {
            visible: root.listError === ""
            width: parent.width
            spacing: Style.spacing.sm

            Repeater {
              // A count, not root.items: items is rebuilt on every list poll,
              // and a fresh array makes the Repeater tear down and recreate
              // every delegate — the panel blinks and the Flickable snaps back
              // to the top. The delegates already read their entry out of
              // root.items by index, so they just rebind.
              model: root.items.length

              // One delegate draws either a group header or a container row;
              // the other half stays hidden, and a hidden item takes no room
              // in a Column.
              delegate: Column {
                id: rowEntry
                required property int index

                // Read back out of root.items rather than off modelData:
                // the Repeater hands modelData over as a QVariant copy, whose
                // nested arrays come back as sequence wrappers that
                // Array.isArray — and so every Model.js helper — reads as
                // empty.
                readonly property var entry: root.items[index] || root.noItem
                readonly property bool isGroup: entry.kind === "group"
                readonly property var row: isGroup ? root.noRow : entry.row
                readonly property string groupKey: isGroup ? entry.key : ""
                readonly property var groupRows: isGroup ? entry.rows : []
                readonly property real indent: entry.depth * root.groupIndent

                readonly property bool expanded: !isGroup && root.expandedName === row.name
                readonly property bool busy: isGroup ? root.isGroupBusy(groupKey) : root.isBusy(row)
                readonly property var stat: isGroup ? undefined : root.stats[row.name]

                width: parent.width
                spacing: Style.spacing.sm

                onExpandedChanged: if (expanded) Qt.callLater(function() { scrollArea.ensureVisible(rowEntry) })

                // ---------------------------------------------- group header
                PanelRow {
                  id: groupRow
                  visible: rowEntry.isGroup
                  rowIndex: rowEntry.index
                  implicitHeight: groupContent.implicitHeight + Style.spacing.xl
                  onActivated: root.toggleGroup(rowEntry.groupKey)

                  Item {
                    id: groupContent
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.leftMargin: Style.spacing.rowPaddingX
                    anchors.rightMargin: Style.spacing.rowPaddingX
                    anchors.verticalCenter: parent.verticalCenter
                    implicitHeight: groupLabels.implicitHeight

                    Text {
                      textFormat: Text.PlainText
                      id: chevron
                      text: rowEntry.isGroup && rowEntry.entry.expanded ? Model.GLYPH.expanded : Model.GLYPH.collapsed
                      color: root.colorForGroup(rowEntry.groupRows)
                      font.family: root.fontFamily
                      font.pixelSize: Style.font.caption
                      anchors.left: parent.left
                      anchors.top: groupLabels.top
                      anchors.topMargin: Math.max(0, Math.round((groupTitle.implicitHeight - implicitHeight) / 2))
                      width: root.dotColumn
                    }

                    Column {
                      id: groupLabels
                      anchors.left: chevron.right
                      anchors.right: groupActionRow.left
                      anchors.rightMargin: Style.spacing.lg
                      anchors.verticalCenter: parent.verticalCenter
                      spacing: Style.spacing.xxs

                      Text {
                        textFormat: Text.PlainText
                        id: groupTitle
                        width: parent.width
                        text: rowEntry.groupKey
                        color: root.foreground
                        font.family: root.fontFamily
                        font.pixelSize: Style.font.body
                        font.bold: true
                        elide: Text.ElideRight
                      }

                      Text {
                        textFormat: Text.PlainText
                        width: parent.width
                        readonly property string statLine: Model.groupStatLine(rowEntry.groupRows, root.stats, root.tr)
                        text: rowEntry.busy
                          ? Model.busyLabel(root.busyAction, root.tr)
                          : Model.summary(rowEntry.groupRows, root.tr) + (statLine !== "" ? " · " + statLine : "")
                        color: Model.attentionCount(rowEntry.groupRows) > 0 ? Commons.Color.urgent : root.faint
                        font.family: root.fontFamily
                        font.pixelSize: Style.font.caption
                        elide: Text.ElideRight
                      }
                    }

                    Row {
                      id: groupActionRow
                      anchors.right: parent.right
                      anchors.verticalCenter: parent.verticalCenter
                      spacing: Style.spacing.xs
                      visible: !rowEntry.busy

                      Repeater {
                        model: Model.groupActions(rowEntry.groupRows, root.tr)

                        delegate: PanelActionButton {
                          required property var modelData
                          iconText: modelData.icon
                          tooltipText: modelData.tooltip
                          foreground: root.foreground
                          hoverColor: modelData.urgent ? Commons.Color.urgent : Commons.Color.accent
                          fontFamily: root.fontFamily
                          onClicked: root.groupAction(modelData.id, rowEntry.groupKey, rowEntry.groupRows)
                        }
                      }
                    }
                  }
                }

                // An open project's own menu, under its header.
                Row {
                  visible: rowEntry.isGroup && rowEntry.entry.expanded && !rowEntry.busy
                  x: root.detailIndent
                  spacing: Style.spacing.xs

                  Repeater {
                    model: rowEntry.isGroup ? Model.groupMenuActions(rowEntry.groupRows, root.tr) : []

                    delegate: PanelActionButton {
                      required property var modelData
                      iconText: modelData.icon
                      tooltipText: modelData.label
                      foreground: root.foreground
                      hoverColor: modelData.urgent ? Commons.Color.urgent : Commons.Color.accent
                      fontFamily: root.fontFamily
                      onClicked: root.groupAction(modelData.id, rowEntry.groupKey, rowEntry.groupRows)
                    }
                  }
                }

                // -------------------------------------------- container row
                PanelRow {
                  id: containerRow
                  visible: !rowEntry.isGroup
                  x: rowEntry.indent
                  width: rowEntry.width - rowEntry.indent
                  rowIndex: rowEntry.index
                  activeRow: rowEntry.expanded
                  implicitHeight: rowContent.implicitHeight + Style.spacing.xl
                  onActivated: root.toggleExpanded(rowEntry.row.name)

                  Item {
                    id: rowContent
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.leftMargin: Style.spacing.rowPaddingX
                    anchors.rightMargin: Style.spacing.rowPaddingX
                    anchors.verticalCenter: parent.verticalCenter
                    implicitHeight: labels.implicitHeight

                    Text {
                      textFormat: Text.PlainText
                      id: dot
                      text: rowEntry.expanded ? "󰅀" : "●"
                      color: root.colorForRow(rowEntry.row)
                      font.family: root.fontFamily
                      font.pixelSize: rowEntry.expanded ? Style.font.caption : Style.font.bodySmall
                      anchors.left: parent.left
                      anchors.top: labels.top
                      anchors.topMargin: Math.max(0, Math.round((titleText.implicitHeight - implicitHeight) / 2))
                      width: root.dotColumn
                    }

                    Column {
                      id: labels
                      anchors.left: dot.right
                      anchors.right: actions.left
                      anchors.rightMargin: Style.spacing.lg
                      anchors.verticalCenter: parent.verticalCenter
                      spacing: Style.spacing.xxs

                      Text {
                        textFormat: Text.PlainText
                        id: titleText
                        width: parent.width
                        text: rowEntry.row.name
                        color: root.foreground
                        font.family: root.fontFamily
                        font.pixelSize: Style.font.body
                        font.bold: true
                        elide: Text.ElideRight
                      }

                      Text {
                        textFormat: Text.PlainText
                        width: parent.width
                        // Up-time and live CPU/RAM only — health, project,
                        // restarts, and ports are for the expanded row.
                        text: rowEntry.busy
                          ? Model.busyLabel(root.busyAction, root.tr)
                          : (Model.statusText(rowEntry.row, root.tr) + (Model.rowStatLine(rowEntry.row, rowEntry.stat, root.tr) !== "" ? " · " + Model.rowStatLine(rowEntry.row, rowEntry.stat, root.tr) : ""))
                        color: Model.needsAttention(rowEntry.row) ? Commons.Color.urgent : root.faint
                        font.family: root.fontFamily
                        font.pixelSize: Style.font.caption
                        elide: Text.ElideRight
                      }
                    }

                    Row {
                      id: actions
                      anchors.right: parent.right
                      anchors.verticalCenter: parent.verticalCenter
                      spacing: Style.spacing.xs
                      visible: !rowEntry.busy

                      Repeater {
                        model: Model.rowActions(rowEntry.row, root.tr)

                        delegate: PanelActionButton {
                          required property var modelData
                          iconText: modelData.icon
                          tooltipText: modelData.tooltip
                          foreground: root.foreground
                          hoverColor: modelData.urgent ? Commons.Color.urgent : Commons.Color.accent
                          fontFamily: root.fontFamily
                          onClicked: root.primaryAction(modelData.id, rowEntry.row.name)
                        }
                      }
                    }
                  }
                }

                // ------------------------------------------------ details
                Column {
                  visible: rowEntry.expanded
                  width: parent.width - root.detailIndent - Style.spacing.rowPaddingX - rowEntry.indent
                  x: root.detailIndent + rowEntry.indent
                  spacing: Style.spacing.sm

                  Text {
                    textFormat: Text.PlainText
                    width: parent.width
                    text: rowEntry.row.image
                    color: root.dim
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.caption
                    elide: Text.ElideMiddle
                  }

                  Text {
                    textFormat: Text.PlainText
                    width: parent.width
                    visible: text !== ""
                    text: Model.expandedMeta(rowEntry.row, root.tr)
                    color: Model.needsAttention(rowEntry.row) ? Commons.Color.urgent : root.dim
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.caption
                    wrapMode: Text.WordWrap
                  }

                  Text {
                    textFormat: Text.PlainText
                    width: parent.width
                    visible: text !== ""
                    text: rowEntry.row.ports.length > 0
                      ? Model.fill(strings.t("panel.ports", "Ports: %1"), rowEntry.row.ports.map(function(p) { return p.host + "→" + p.container }).join(", "))
                      : ""
                    color: root.dim
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.caption
                    wrapMode: Text.WordWrap
                  }

                  Row {
                    width: parent.width
                    spacing: Style.spacing.xs

                    Repeater {
                      model: Model.rowMenuActions(rowEntry.row, root.tr)

                      delegate: PanelActionButton {
                        required property var modelData
                        iconText: modelData.icon
                        tooltipText: modelData.label
                        foreground: root.foreground
                        hoverColor: modelData.urgent ? Commons.Color.urgent : Commons.Color.accent
                        fontFamily: root.fontFamily
                        onClicked: root.menuAction(modelData, rowEntry.row.name)
                      }
                    }
                  }
                }
              }
            }
          }

          // --------------------------------------------------------- disk
          PanelSeparator { foreground: root.foreground }

          CursorSurface {
            width: parent.width
            implicitHeight: diskHeader.implicitHeight + Style.spacing.md
            hasCursor: diskMouse.containsMouse
            foreground: root.foreground
            accent: Commons.Color.accent

            Row {
              id: diskHeader
              anchors.left: parent.left
              anchors.leftMargin: Style.spacing.rowPaddingX
              anchors.verticalCenter: parent.verticalCenter
              spacing: 0

              Text {
                textFormat: Text.PlainText
                text: root.diskOpen ? Model.GLYPH.expanded : Model.GLYPH.collapsed
                color: root.dim
                font.family: root.fontFamily
                font.pixelSize: Style.font.caption
                width: root.dotColumn
                anchors.verticalCenter: parent.verticalCenter
              }
              Text {
                textFormat: Text.PlainText
                text: strings.t("panel.disk", "DISK") + (root.diskLoading ? " · " + strings.t("panel.diskReading", "reading…") : "")
                color: root.dim
                font.family: root.fontFamily
                font.pixelSize: Style.font.caption
                font.bold: true
                font.letterSpacing: 1.0
                anchors.verticalCenter: parent.verticalCenter
              }
            }

            MouseArea {
              id: diskMouse
              anchors.fill: parent
              hoverEnabled: true
              cursorShape: Qt.PointingHandCursor
              onClicked: root.toggleDisk()
            }
          }

          Text {
            textFormat: Text.PlainText
            visible: root.diskOpen && root.diskError !== ""
            width: parent.width
            text: Model.errorText(root.diskError, root.tr)
            color: Commons.Color.urgent
            font.family: root.fontFamily
            font.pixelSize: Style.font.caption
            wrapMode: Text.WordWrap
          }

          Column {
            visible: root.diskOpen && root.diskError === ""
            width: parent.width
            spacing: Style.spacing.xs

            Repeater {
              model: root.disk.length

              delegate: Item {
                id: diskEntry
                required property int index
                readonly property var entry: root.disk[index] || ({ kind: "", total: 0, active: 0, size: "", reclaimable: "", reclaimableBytes: 0, prunable: false })
                width: parent.width
                implicitHeight: diskLabels.implicitHeight + Style.spacing.sm

                Column {
                  id: diskLabels
                  anchors.left: parent.left
                  anchors.leftMargin: root.detailIndent
                  anchors.right: diskPrune.left
                  anchors.rightMargin: Style.spacing.lg
                  anchors.verticalCenter: parent.verticalCenter
                  spacing: Style.spacing.xxs

                  Text {
                    textFormat: Text.PlainText
                    width: parent.width
                    text: Model.diskLabel(diskEntry.entry.kind, root.tr) + " · " + diskEntry.entry.size
                    color: root.foreground
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.body
                    elide: Text.ElideRight
                  }
                  Text {
                    textFormat: Text.PlainText
                    width: parent.width
                    text: Model.fill(strings.t("panel.diskCounts", "%1 total · %2 in use"),
                        Commons.I18n.formatNumber(diskEntry.entry.total, 0), Commons.I18n.formatNumber(diskEntry.entry.active, 0)) +
                      (diskEntry.entry.reclaimableBytes > 0 ? " · " + Model.fill(strings.t("panel.diskUnused", "%1 not in use"), diskEntry.entry.reclaimable) : "") +
                      (diskEntry.entry.prunable ? "" : " · " + strings.t("panel.diskKept", "kept, never cleaned here"))
                    color: root.faint
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.caption
                    elide: Text.ElideRight
                  }
                }

                PanelActionButton {
                  id: diskPrune
                  anchors.right: parent.right
                  anchors.rightMargin: Style.spacing.rowPaddingX
                  anchors.verticalCenter: parent.verticalCenter
                  visible: diskEntry.entry.prunable && diskEntry.entry.total > 0 && root.busyAction === ""
                  iconText: Model.GLYPH.prune
                  tooltipText: Model.fill(strings.t("panel.diskClean", "Clean up: %1…"), Model.diskLabel(diskEntry.entry.kind, root.tr))
                  foreground: root.foreground
                  hoverColor: Commons.Color.urgent
                  fontFamily: root.fontFamily
                  onClicked: root.askPrune(diskEntry.entry)
                }
              }
            }
          }

          Text {
            textFormat: Text.PlainText
            text: root.groupByProject
              ? strings.t("panel.hintGrouped", "/ search · Enter/→ open · ← close · u start · d stop · U update project · D down project · e edit compose · f folder · x remove · L logs · p pause/resume · K kill · o open port · g disk · r refresh · Esc close")
              : strings.t("panel.hintFlat", "/ search · Enter details · u start · d stop · U update project · D down project · e edit compose · f folder · x remove · L logs · p pause/resume · K kill · o open port · g disk · r refresh · Esc close")
            color: root.faint
            font.family: root.fontFamily
            font.pixelSize: Style.font.caption
            width: parent.width
            wrapMode: Text.WordWrap
          }
        }
      }
    }

    ConfirmDialog {
      id: confirmDialog
      anchors.fill: parent
      opened: root.confirmOpened
      // Starts on Cancel, not the component's own default — a stray Enter
      // must never be the thing that deletes anything.
      selectedIndex: 0
      message: root.confirmMessage
      cancelText: strings.t("confirm.cancel", "Cancel")
      confirmText: root.confirmButton
      foreground: root.foreground
      fontFamily: root.fontFamily
      onCanceled: root.cancelConfirm()
      onConfirmed: root.confirmAccepted()
    }

    Item {
      id: confirmKeys
      anchors.fill: parent
      visible: root.confirmOpened
      focus: root.confirmOpened
      Keys.onPressed: function(event) { if (confirmDialog.handleKey(event)) event.accepted = true }
    }
  }

  onConfirmOpenedChanged: {
    if (root.confirmOpened) Qt.callLater(function() { if (root.confirmOpened) confirmKeys.forceActiveFocus() })
    else Qt.callLater(function() { if (root.opened) keyCatcher.forceActiveFocus() })
  }
}

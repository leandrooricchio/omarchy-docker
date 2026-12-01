# Changelog

## 2.0.0 - 2026-12-01

- Now its own plugin: the id is `io.github.leandrooricchio.docker` (was
  `io.github.majkelll.omarchy-docker`), so the IPC target and the plugin
  folder name change with it. Remove the old plugin before adding this one.
- The panel no longer blinks and jumps to the top on every refresh, and
  scrolling with the mouse no longer fights the row under the pointer: only
  keyboard moves scroll the list to the cursor.
- More than 200 containers no longer reads as an unreachable daemon; the
  list shows the first 200 and says so in the header.
- Open port uses the address docker bound the port to, so a port published
  on one LAN address or on `::1` opens there rather than on 127.0.0.1.
- Every text in the panel is plain text: a docker error or label that looks
  like HTML is shown as written, never rendered.
- CI runs with a read-only token.

## 1.3.0 - 2026-10-01

- Folder button on every compose project header, next to Edit: opens the
  directory the project's compose file is in — the first file in the
  `com.docker.compose.project.config_files` label, so the base file rather
  than an overlay — in Files (Nautilus, else `xdg-open`). A project whose
  compose file is gone says so in the panel.
- Keyboard: `f` opens the folder of the selected project, or of the selected
  container's project.
- IPC: `openGroupFolder <project>`. Helper: `group folder <project>`.

## 1.2.0 - 2026-10-01

- Edit button on every compose project header: opens the project's compose
  files — every file compose recorded in the
  `com.docker.compose.project.config_files` label, base file and overlays
  together — in Omarchy's default editor. Files that no longer exist are
  skipped; a project with none left says so in the panel.
- Keyboard: `e` edits the selected project, or the selected container's.
- IPC: `editGroup <project>`. Helper: `group files <project>` prints the
  files Edit would open.

## 1.1.0 - 2026-10-01

- Group containers by compose project (the `com.docker.compose.project`
  label). Each project is a collapsible header with its state summary,
  combined CPU/RAM, and Start/Restart/Stop for the whole project through
  `docker compose -p <project> start|stop|restart` — no compose file needed,
  nothing recreated or removed. Expand a project for the per-container rows.
  `groupByProject` setting (default on) turns it off.
- Keyboard: `→`/`←` expand and collapse projects, `←` from a container
  jumps to its project, `u`/`d` start/stop the selected project or
  container.
- IPC: `startGroup`, `stopGroup`, `restartGroup <project>`.
- Logs and kill are `L` and `K`: the shared key handler always took
  lowercase `l` and `k` for cursor movement, so the documented lowercase
  shortcuts never fired.

## 1.0.1 - 2026-09-07

- README: spell out the fix for "No permission on Docker's socket" —
  `sudo usermod -aG docker $USER` plus a full re-login, not just a
  `newgrp`. No code changes.

## 1.0.0 - 2026-08-31

- First release: manage Docker containers from the Omarchy bar. The icon
  turns urgent when a container needs attention; the popup lists every
  container with its state, and always shows live CPU/RAM per container
  plus a total normalized against the whole machine.
- Start, stop, restart, pause/resume and kill straight from the row; stop and
  restart never need the row expanded first.
- Removing a container is behind a confirmation dialog that starts on
  Cancel, and is only offered where docker will actually allow it — nothing
  running, paused, or restarting can be removed. Plain `docker rm`, never
  `-f` or `-v`, so the image and every volume survive.
- Click a row to expand it: image, published ports, and the actions that
  don't earn a permanent button — view logs, open a shell, pause/kill, and
  one "open" button per published port while the container is running.
  Logs and the shell open in a terminal window rather than inside the popup.
- CPU/RAM is sampled on its own slower timer, separate from the container
  list, since `docker stats` waits about two seconds for a sample no matter
  how many containers exist — and only while the popup is actually open.
- Follows docker's own state machine rather than a running/stopped guess: a
  paused container is never offered Start (which cannot resume it), and one
  stuck in a restart loop counts as active rather than being read as
  "stopped".
- No `Service.qml` and nothing persisted to disk — every read is a live
  docker call, capped in size before it is parsed either way.
- Never elevates privileges: every docker call is the plain `docker` CLI run
  as the user. If the daemon is unreachable or the socket refuses the user,
  the popup says which in as many words rather than failing silently.
- Tests run in GitHub Actions: the parsing/state-rule/formatting logic under
  Node, a syntax and executable-bit check on the helper script, and the
  helper itself against a real docker daemon — list, stats, restart, stop,
  and both a refused and an accepted remove.

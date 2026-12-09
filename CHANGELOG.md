# Changelog

## 2.2.2 - 2026-12-08

- Image clean-up passes `--no-prune` to `docker rmi`: on the classic image
  store, removing a counted image also removed its untagged parents, which
  were never counted.
- Down removes exactly what its confirmation named, by id: it stops and
  removes the listed containers and removes the listed networks itself,
  instead of `docker compose down`, which looked the project up again by
  label. The confirmation now names the networks too, and the token covers
  them. A network that a container from outside the project joined since is
  refused by docker and stays.
- A failed command no longer reports docker's trailing "exit status 1" in
  place of the error before it.

## 2.2.1 - 2026-12-08

- Clean-up of images and build cache removes exactly the items it counted,
  by id (`docker rmi`, and `docker builder prune --filter id=` once per
  record), instead of docker's prune of the whole kind, which picked again
  and could take an item that became eligible after the confirmation.
  Nothing is forced, so an item put to use meanwhile stays.
- The count is what a plain prune would pick: dangling images no container
  uses, and build-cache records that are not in use, not shared and not
  BuildKit's own. Before, the build-cache count included records a prune
  never removes.

## 2.2.0 - 2026-12-08

Every confirmed action now acts on exactly what its confirmation showed.

- Remove acts on the container's full id (the list now carries it), and
  only while it still has the name the dialog showed: a container replaced
  under the same name is left alone.
- Down names every container it removes; `group down` takes the token of
  that list (`group downplan`) and refuses if a container joined or left.
- Clean-up counts what would go and says how many (`prune <kind> plan`);
  `prune <kind> <token>` refuses if that set changed. Stopped containers
  are removed by id, exactly those counted, instead of `container prune`.
- Update acts on the running services only (`pull` and `up -d --no-build
  --no-deps` limited to them): a stopped service stays stopped. The
  confirmation lists the services and also every `env_file` and secret or
  config file compose reads, each held to the same ownership rule; projects
  using `include` or `extends` are refused, as are projects whose
  containers disagree on folder, files or env files, projects missing a
  recorded file, and projects with nothing running. The token is checked
  once more after `up`.
- Every helper call has a deadline (`timeout`), so a stalled registry or
  daemon can no longer leave the panel busy.
- Logs are shown with escape sequences and control characters removed.
- A failed command reports its last line, where compose puts the error.
- The widget forwards `popoutSwitchClosing` and `closeForPopoutSwitch()`
  like the built-in clock, so switching between bar popouts animates
  correctly.
- A plan that arrives after the popup closed is dropped; a path too long to
  show in full is never offered cut short.
- The project folder's implicit `.env` is still listed, checked and part of
  the token, but no longer passed as `--env-file`: compose recorded it on
  the containers it recreated, and the project then looked ambiguous next
  to the ones it left alone.
- Confirmations raised over IPC (`remove`, `downGroup`, `updateGroup`) open
  the popup and answer to the keyboard; before, a `remove` sent while the
  popup was closed showed a dialog no key reached.

## 2.1.0 - 2026-12-08

Update no longer trusts paths read from container labels.

- The Update confirmation lists the project folder and every compose and
  env file it will run with, read first by the new helper call `group
  plan`. Accepting runs exactly that set: `group update` takes the plan's
  token and refuses with "files changed" if anything differs. The token
  hashes the paths, the files' contents and the project as `docker compose
  config` resolves it, so files pulled in by `include` or `extends`,
  services' `env_file`s and interpolated variables are bound too; it is
  checked before the pull and again before `up`. A project compose cannot
  resolve is refused.
- The project folder's implicit `.env` is listed in the confirmation,
  checked like any other file, and passed as `--env-file`.
- Update no longer builds: `up -d --no-build`, since a build context is not
  part of what was confirmed.
- Compose files, env files and the project folder from labels are used only
  when they, and the folder holding each file, are owned by you or root and
  writable by no one else. Anything else (a file in `/tmp`, say) is refused,
  for Edit and Folder too, instead of being opened or run.
- IPC `updateGroup` now opens the popup and asks first, like `downGroup`.
  `upGroup` and `pullGroup`, which ran compose without asking, are gone, as
  are the helper's `group up` and `group pull`.
- Notification markers live only in your own runtime directory, checked to
  be yours; there is no fallback to the shared `/tmp`.
- README: the docker-group setup links Docker's post-install guide.

## 2.0.0 - 2026-12-01

Now its own plugin, `io.github.leandrooricchio.docker` (was
`io.github.majkelll.omarchy-docker`): the IPC target and plugin folder
change with it. Remove the old plugin before adding this one.

- Search: `/` filters by name, image or compose project; matching projects
  open, `Esc` clears and then closes.
- An open project gets Edit, Folder, Update and Down. Update runs `compose
  pull` and `up -d` with the recorded compose files, project folder and env
  files, after a confirmation; Down runs `compose down` without `-v`, behind
  a confirmation. Keys
  `U` and `D`; IPC `updateGroup`, `upGroup`, `pullGroup`, `downGroup` (which
  asks first). Helper: `group up|pull|update|down`.
- Disk section (`g`): `docker system df` per kind, with clean-up for
  dangling images, stopped containers and dangling build cache behind a
  confirmation. Volumes are shown, never pruned. Helper: `df`, `prune`.
- Notifications when a container turns unhealthy, dies, starts a restart
  loop or exits with an error code, never for what the panel just did, once
  per change however many bars there are. Setting `notifications`.
- Translations through `Commons.Translations`: English and Brazilian
  Portuguese, following Setup > Language live.
- Theme colours through `Commons.Color`, as Qt 6.12 requires.
- The panel no longer blinks and jumps to the top on every refresh, and
  scrolling with the mouse no longer fights the row under the pointer.
- More than 200 containers no longer reads as an unreachable daemon; the
  list shows the first 200 and says so.
- Open port uses the address docker bound the port to.
- Container restart honours `stopTimeoutSec`; IPC `list` reports docker's
  error instead of "No containers".
- Every text in the panel is plain text: a docker error or label that looks
  like HTML is shown as written, never rendered.
- CI runs with a read-only token and covers update, down, `df` and the
  volume-prune refusal.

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
  membership in the `docker` group plus a full re-login, not just a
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

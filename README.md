# Docker

**The last Docker widget you'll install.** Everything you actually do to a
container is one click away in the bar — and nothing you don't.

An [Omarchy](https://omarchy.org/) bar plugin for Docker. It does the
everyday things: start, stop, restart, pause and remove containers, drive a
compose project as one, find a container among hundreds, read logs, open a
shell, watch live CPU and RAM, free disk space, and hear about a container
that fails while you weren't looking. No VM support, no RDP sessions, no
daemon it tries to fix for you, no privileges it asks you for: one whale
icon, one popup, the docker commands you'd otherwise be typing by hand.

## What it gives you

- **A list you can act on without a second click.** Stop and Restart (or
  Start) sit right on the row. Removing is behind a confirmation that starts
  on Cancel, and only ever appears where docker will actually allow it —
  nothing running, paused, or restarting can be removed.
- **Grouped by compose project.** Containers collapse under the project that
  created them. The header shows the project's state and combined CPU/RAM
  and starts, restarts or stops the whole project; open it for its
  containers and for Edit, Folder, Update and Down.
- **Search.** Press `/` and type: the list narrows to containers whose name,
  image or project match, with every matching project opened.
- **Live CPU and RAM, always on.** Every active row shows its own usage; the
  panel's top line shows Docker's total normalized against the whole
  machine, so the number means "how much of this machine Docker is using".
- **Disk use, and a careful way to get some back.** A Disk section shows
  what images, containers, volumes and build cache take, and removes
  dangling images, stopped containers and dangling build cache behind a
  confirmation that states how many items go — and only those go. Volumes
  are shown, never pruned.
- **Told when something breaks.** A desktop notification when a container
  turns unhealthy, dies, starts a restart loop, or exits with an error code
  — even while the popup is closed, never for something you just stopped.
- **Follows docker's own state machine, not a running/stopped guess.** A
  paused container is never offered Start (which cannot resume it) — only
  Unpause. A container stuck in a restart loop is coloured as active, not
  read as stopped.
- **Keyboard everything.** The popup never needs the mouse.
- **In your language.** Follows Setup > Language live; ships English and
  Brazilian Portuguese, and falls back to English for the rest.

![The Docker popup, grouped by compose project, with one project open](preview.png)

## Install

```bash
omarchy plugin add https://github.com/leandrooricchio/omarchy-docker.git --enable
```

Click the whale icon in the bar. There is nothing to configure by hand
first — it reads straight from the docker daemon your user already has
access to.

Coming from the original `io.github.majkelll.omarchy-docker`? Remove it
first (`omarchy plugin remove io.github.majkelll.omarchy-docker`) and point
any keybindings at `io.github.leandrooricchio.docker`.

### Removing it

```bash
omarchy plugin remove io.github.leandrooricchio.docker
```

That unloads the widget and deletes the plugin. Your containers, images,
and volumes are never touched by removing it, and the plugin leaves nothing
behind on disk.

## The container list

Click the whale icon in the bar to open the popup. Its top line is the
total CPU/RAM; below it come the compose projects, then one row per
standalone container. The icon in the bar turns urgent when a container is
unhealthy, restarting or dead, or when docker can't be reached; right-click
it to refresh without opening the popup.

A container row offers:

| | |
|---|---|
| **↻ button** | Restart |
| **■ button** | Stop |
| **▶ button** | Start — shown instead of Restart/Stop for a created or exited container |
| **🗑 button** | Remove — only where docker will allow it (`created`, `exited`, `dead`), behind a confirmation |
| **Click the row** | expand it |

Past 200 containers the list shows the first 200 and says so in its top
line.

### Expanded row

The image, health (when it isn't plain healthy), compose project, restart
count, published ports, and the actions that don't earn a permanent button:

| Action | Shown when |
|---|---|
| View logs | always — `docker logs -f --tail 200`, opened in a terminal that waits for a key before closing, so a stopped container's logs stay readable instead of flashing past |
| Open a shell | the container is running — `docker exec -it`, bash if it's there, `sh` otherwise |
| Pause / Resume | running / paused |
| Kill now | running or restarting |
| Open port *port* | one entry per published TCP port (up to eight) while the container is running, opened in your browser on the address docker bound it to — `127.0.0.1` for a port published on every address |

## Compose projects

Containers are grouped by their `com.docker.compose.project` label — the
one `docker compose` stamps on everything it creates — rather than by a
guessed name prefix. Projects are listed alphabetically and start closed;
containers without a project come after them. Turn `groupByProject` off for
a flat list.

A project header shows its containers' states ("4 restarting · 6 stopped")
and their combined CPU/RAM — summed like docker's own per-row figures, not
normalized — and offers:

| | |
|---|---|
| **▶ button** | Start all — `docker compose -p <project> start`, while anything in it can start |
| **↻ button** | Restart all — `docker compose -p <project> restart`, while anything is up |
| **■ button** | Stop all — `docker compose -p <project> stop`, while anything is up |
| **Click the header** | open or close the project |

These find the project's containers by label, so they need neither the
compose file nor the environment it was brought up with, and nothing is
recreated. Compose still applies its own dependency order. The helper runs
compose from `/` with `COMPOSE_FILE` cleared, so a compose file lying
around in the shell's working directory can never stand in for the project.

An open project adds a row of its own:

| | |
|---|---|
| **✎ Edit** | open the compose files compose recorded for the project — the `com.docker.compose.project.config_files` label, base file and overlays together — in Omarchy's editor (`omarchy-launch-editor`; `xdg-open` opens the base file alone) |
| **📁 Folder** | open the folder of the base compose file in Files (Nautilus, else `xdg-open`) — the project's folder on this machine, opened as you |
| **Update** | for the services that are running: pull new images and recreate those whose image or definition changed — `docker compose pull` then `up -d --no-build --no-deps`, both limited to those services — with the recorded files, from the recorded project folder (`com.docker.compose.project.working_dir`), so its `.env` and relative paths resolve as they did, plus the `--env-file`s it was brought up with. A service you stopped stays stopped and one never brought up is not created. The confirmation lists the services, the folder, and every file compose will read: the compose files, the env files (the folder's own `.env` included, which compose reads from there as it always does), each service's `env_file`, and the files of its secrets and configs. Only what you confirmed runs: if a path, a file, the running services, or anything compose resolves from them changed after you confirmed, Update refuses and asks again. Nothing is built: a service whose image has to be built from source is left to your own `docker compose up --build`. |
| **Down** | What `docker compose down` does — stop and remove the project's containers, then remove its networks; volumes and images stay, never `-v` — behind a confirmation that names every container and network it removes, and on exactly those, by id: `docker stop` and `docker rm` of the containers, `docker network rm` of the networks. Compose's own `down` would look the project up again and take a container started after you confirmed. If a container or network joined or left the project since, it refuses and asks again; nothing is forced, so a network a container from outside the project has joined since is refused by docker and stays. |

Update runs with the panel's environment, not the shell you ran `up` from:
variables you exported by hand, or `--profile` flags, aren't there, so a
project that depends on them is better updated from its own terminal.

Edit, Folder and Update only use absolute paths to files that are plainly
yours: the file, the folder it is in, and the project folder must be owned
by you or root and writable by nobody else (group write only for your own
primary group). That holds for every file Update reads, not only the
compose files. A project that fails it, such as one with an overlay or an
`env_file` in `/tmp`, is refused rather than run with the file left out.
Update also refuses:

- a project whose containers disagree on the folder, compose files or env
  files they were brought up with (two checkouts under the same project
  name, or a leftover container from an `up` with other files) — there is
  no telling which is the project now; Edit and Folder refuse it too;
- a project whose compose files use `include` or `extends`, since compose
  never names the files those pull in, so they could be neither shown nor
  checked — update it from its folder with `docker compose`;
- a project with a recorded compose or env file that no longer exists;
- a project with nothing running.

A project brought up by something other than `docker compose` (the
Supabase CLI, say) records no files, so Update says the compose file is
missing; Down still works, since it only needs the label.

## Search

`/` opens a search line under the totals. Type and the list keeps only
containers whose name, image or compose project contain every word you
typed, ignoring case, with every project that matched opened. `Enter` or
an arrow key goes back to the list with the search still applied, so the
usual keys work on what's left; `Esc` clears the search, and a second
`Esc` closes the popup.

## Disk

Click **Disk** at the bottom of the popup, or press `g`. It runs `docker
system df` — slow on a big host, so only while the section is open — and
shows, for images, containers, volumes and build cache, how much they take,
how many are in use, and how much of it nothing is using right now. The
clean-up button first counts exactly what would go, says how many items
that is, and asks; the clean-up then runs only while it is still exactly
those items — if one was added since (a container stopped, an image left
dangling by a pull, a build), it refuses and asks again. It removes those
items by id, never by running docker's prune of the whole kind, which
would pick again and take whatever became eligible after you confirmed.
Nothing is forced, so an item something started using meanwhile is
refused by docker and stays. Each kind is the safe half of its prune:

| Kind | Command |
|---|---|
| Images | `docker rmi --no-prune` of exactly the dangling images counted, by id (`--no-prune`, so an untagged parent that was not counted stays) — untagged images no container uses, what `docker image prune` would pick; an image you pulled or built stays even if no container uses it |
| Containers | `docker rm` of exactly the stopped containers counted, by id — never one that stopped afterwards; images and volumes are kept |
| Build cache | `docker builder prune -f --filter id=…`, once for each record counted — the records a plain `docker builder prune` would pick: not in use, not shared with an image, not BuildKit's own |
| Volumes | nothing: volumes hold data nothing can bring back, so they are shown and never pruned here |

The "not in use" figure is docker's own and counts every unused image; the
button frees less than that on purpose. `docker image prune -a` from a
terminal is the way to clear the rest.

## Notifications

While the shell runs, each list refresh (every 30 seconds with the popup
closed) is compared with the last, and a container that newly

- turned **unhealthy**,
- **died** (`dead`),
- started **restarting** in a loop, or
- **exited with an error code** — anything but 0, 130, 137 and 143, which
  are a clean exit, Ctrl-C and the pair `docker stop` sends

gets one desktop notification through `notify-send`. Containers and
projects you acted on from the panel in the last two minutes are left out,
so a Stop click never comes back as a notification; nothing is sent for
what was already broken when the shell started. With a bar on several
monitors, each change is still notified once. Turn it off with the
`notifications` setting.

## CPU and RAM

The container list and the CPU/RAM sample are two separate docker calls on
two separate timers. `docker stats` waits about two seconds for a sample
regardless of how many containers exist, against roughly sixty
milliseconds for the list — sharing one timer between them would make the
list feel like it hangs. The stats timer only runs while the popup is
open.

The top line's total isn't a raw sum of docker's own per-container
percentages: docker's `CPUPerc` is relative to a single core, so a handful
of busy containers on an eight-core machine could otherwise read several
hundred percent. It's normalized against every core instead, so it reads
as "how much of this machine", the same way a task manager's overall CPU
number would.

## Removing a container

Only offered where docker itself would allow it — a running, paused, or
restarting container never shows the button. The confirmation dialog names
the container, starts on **Cancel**, and runs a plain `docker rm` —
never `-f`, never `-v` — so the image and every volume survive. Recreating
the container over the same volume gets it back. It acts on the container's
id, not its name: if the container you were asked about was replaced by
another under the same name in the meantime, the new one is left alone.

## Keyboard

| Key | Does |
|---|---|
| `↑` `↓` / `j` `k` | move between projects and containers (wrapping around) |
| `→` / `l` | open the selected project; elsewhere, move down |
| `←` / `h` | close the selected project, or jump from a container to its project; elsewhere, move up |
| `Enter` / `Space` | open or close the selected project or container |
| `/` | search |
| `u` | start the selected project or container, when it can start |
| `d` | stop the selected project or container, when it's up |
| `U` | update the selected project (or the selected container's): pull and recreate |
| `D` | take the selected project down, after a confirmation |
| `e` | edit the compose files of the selected project, or of the selected container's project |
| `f` | open the folder of the selected project, or of the selected container's project |
| `x` / `Delete` | ask to remove the selected container |
| `L` | view its logs |
| `p` | pause or resume it |
| `K` | kill it |
| `o` | open its first published port |
| `g` | open or close the Disk section |
| `r` | refresh the list now |
| `Tab` / `Shift+Tab` | switch to the neighbouring bar panel |
| `Esc` | clear the search, then close the popup; cancels a confirmation |

`h`, `j`, `k` and `l` move the cursor, which is why logs and kill are the
capitals `L` and `K`. While a confirmation is up it owns the keys:
left/right or `Tab` switch the answer, `Enter` takes it, `Esc` cancels.

## Commands

Every action is scriptable, which is what makes it bindable to a key:

```bash
omarchy-shell io.github.leandrooricchio.docker toggle             # open or close the popup (also open|close|show|hide)
omarchy-shell io.github.leandrooricchio.docker list               # a one-line summary, e.g. "3 running · 1 stopped", or docker's error
omarchy-shell io.github.leandrooricchio.docker refresh            # refresh the list now
omarchy-shell io.github.leandrooricchio.docker start|stop|restart <name>
omarchy-shell io.github.leandrooricchio.docker pause|unpause|kill <name>
omarchy-shell io.github.leandrooricchio.docker startGroup|stopGroup|restartGroup <project>
omarchy-shell io.github.leandrooricchio.docker updateGroup <project> # opens the popup, shows its files and asks first
omarchy-shell io.github.leandrooricchio.docker downGroup <project>   # opens the popup and asks first
omarchy-shell io.github.leandrooricchio.docker editGroup <project>   # opens its compose files in your editor
omarchy-shell io.github.leandrooricchio.docker openGroupFolder <project>  # opens their folder in Files
omarchy-shell io.github.leandrooricchio.docker remove <name>      # opens the popup and asks first
omarchy-shell io.github.leandrooricchio.docker logs <name>        # opens a terminal with the container's logs
omarchy-shell io.github.leandrooricchio.docker shell <name>       # opens a terminal shell in the container
```

Actions answer `ok`, or `busy` while another action is still running —
one runs at a time. `remove`, `downGroup` and `updateGroup` never skip the
confirmation dialog: they put the popup on screen and ask, exactly like a
click, so a keybinding can't delete or rebuild anything without a second
step either.

In `~/.config/hypr/bindings.conf`:

```
bindd = SUPER SHIFT, D, Docker, exec, omarchy-shell io.github.leandrooricchio.docker toggle
```

## Settings

Set these on the widget's entry in `~/.config/omarchy/shell.json`.

| Key | Default | Meaning |
|---|---|---|
| `listRefreshSec` | `5` | List refresh cadence while the popup is open (2–60). Closed, it backs off to 30s. |
| `statsRefreshSec` | `10` | CPU/RAM sample cadence while the popup is open (5–60). Not sampled at all while closed. |
| `stopTimeoutSec` | `10` | Seconds docker may spend on a clean shutdown before it kills a container (1–300). Used for stop and restart, of a container or a whole project, and for Down. |
| `groupByProject` | `true` | Group containers under their compose project. Off lists every container on its own. |
| `notifications` | `true` | Desktop notifications when a container fails. |

## Requirements

- [Omarchy](https://omarchy.org/) with `omarchy-shell` (the Quickshell bar).
- `docker` with the compose plugin (`docker compose`) for project actions,
  with your user already able to run it without elevated rights. That
  usually means membership in the `docker` group, set up as Docker's own
  [Linux post-installation steps](https://docs.docker.com/engine/install/linux-postinstall/#manage-docker-as-a-non-root-user)
  describe, then a full log out and back in (a plain `newgrp` in one
  terminal isn't enough — `omarchy-shell` keeps the group membership it had
  when it started). The plugin never does this step for you.
- From a base Omarchy install: `omarchy-launch-terminal` for logs and
  shells, `omarchy-launch-editor` for Edit, Nautilus (or `xdg-open`) for
  Folder, `omarchy-launch-browser` (or `xdg-open`) for ports, and
  `notify-send` for notifications.

## Privileges and security

- **No sudo, no pkexec, no polkit.** Every docker call is the plain
  `docker` CLI run as your user. If it can't reach the daemon or the socket
  refuses your user, the popup says which and does nothing else.
- Membership in the `docker` group is effectively root on the host — that's
  a property of docker itself, not of this plugin, but it's the privilege
  boundary this widget sits on. This plugin never tries to grant it or
  start the daemon for you.
- **Nothing a container controls is run or rendered.** Names and labels
  reach docker and compose as separate arguments, never through a shell;
  project names must match compose's own naming rule. Every text in the
  popup is plain text, so a container name, label or docker error that
  looks like HTML is shown as written. Logs open in a terminal with escape
  sequences and control characters taken out first, so a log line cannot
  retitle the terminal or write to the clipboard. (Shell is an interactive
  shell inside the container, and shows what it prints, as any terminal
  would.)
- **Every call ends.** Each helper call runs under `timeout`: a minute for
  reads, two for most actions, longer for stops (up to the stop timeout
  per container) and half an hour for Update's pull. A stalled registry or
  an unresponsive daemon is stopped and reported, and never leaves the
  panel stuck on one action.
- **Every docker read is bounded while it is read**, so a host with a
  pathological number of containers, or one with a pathological name,
  cannot grow the long-running shell process: each call is capped in bytes
  and rows before it's parsed, in the helper script and again in `Model.js`.
- **Destructive actions are narrow, confirmed, and bound to what the
  confirmation showed.** Remove is a plain `docker rm` for `created`,
  `exited` or `dead` containers only, by the id of the container named;
  Down never removes volumes, and names every container and network it
  removes, removing exactly those by id;
  clean-up removes only dangling images and cache and stopped containers,
  never volumes, and only the items it counted. Each asks first in the
  panel, in a dialog that starts on Cancel, and `remove`, `downGroup` and
  `updateGroup` ask over IPC too. Down, Update and clean-up carry a token
  of exactly what was shown; if that changed by the time they run, they
  refuse and ask again.
- **Edit, Folder and Update only use what compose recorded, and only when
  it is yours.** Those labels are free-form text anything that can create a
  container can set, so a readable path proves nothing. Only absolute paths
  to existing files and folders owned by you or root and writable by no one
  else are used — resolved, as arguments, never through a shell.
- **Update runs only what you approved.** Before it asks, the helper works
  out the running services, the project folder, and every file compose
  will read — compose files, env files (the folder's implicit `.env`
  included), each service's `env_file`, secrets' and configs' files — and
  the confirmation shows every one of them (`group plan`). Projects using
  `include` or `extends` are refused, since compose never names the files
  those read. Accepting hands back a token: a hash of the services, those
  paths, the files' contents, and the project exactly as compose resolves
  it (`docker compose config`, so every interpolated variable counts too).
  The helper computes it again before pulling, again before `up`, and once
  more after, and refuses — or, after, says so — if anything differs, or if
  compose cannot resolve the project at all. Nothing is built, since a
  build context is not part of what you saw.
- **Nothing written to disk.** The panel keeps its state in memory. The one
  thing it writes is small marker files under `$XDG_RUNTIME_DIR` (memory,
  owner-only, cleared at logout; never a shared folder like `/tmp`): one per notification sent and one per container or
  project the panel acted on, so every monitor's bar notifies once and none
  of them about your own Stop. Markers expire within ten minutes.
- **Nothing fetched by the plugin itself.** No telemetry. Every action is a
  local `docker` call, or a terminal, editor, file manager, browser or
  notification launch. Update makes docker pull images from their
  registries, which is what it's for.

## Layout

```
manifest.json            plugin manifest (bar-widget, entry point, settings schema)
BarWidget.qml            bar icon; owns every docker read/write and the notifications
Panel.qml                the popup
Model.js                 parsing, per-state action rules, search, formatting — no QML types
i18n/                    translations, one JSON catalog per language
bin/omarchy-docker-ctl   every docker call, in one place
tests/model.test.js      Node tests for Model.js and the catalogs
```

`bin/omarchy-docker-ctl` is a plain script and the place to look when
something misbehaves — run it directly:

```bash
~/.config/omarchy/plugins/io.github.leandrooricchio.docker/bin/omarchy-docker-ctl list
~/.config/omarchy/plugins/io.github.leandrooricchio.docker/bin/omarchy-docker-ctl stats
~/.config/omarchy/plugins/io.github.leandrooricchio.docker/bin/omarchy-docker-ctl df
~/.config/omarchy/plugins/io.github.leandrooricchio.docker/bin/omarchy-docker-ctl group files <project>
```

`list` prints one line per container (name, image, state, status, compose
project, health, restart count, published ports, full id), ending with a
`#truncated` line when it stopped at 200; `stats` prints a leading metadata
line (core count, total system RAM) followed by one line per running
container; `df` prints one line per kind (total, in use, size,
reclaimable); `group files` prints the compose files Edit would open, one
per line.

Every action the panel takes is a subcommand too:
`start|stop|restart|pause|unpause|kill|logs|shell <name>`,
`remove <name> <id>`, `open <name> <port>`,
`group start|stop|restart|edit|folder|files|plan|downplan <project>`,
`group down <project> <timeout> <token>`, `group update <project> <token>`,
`prune images|containers|buildcache plan`, then
`prune images|containers|buildcache <token>`, and
`notify <key> <title> <body> [name] [project]`. The confirmed ones refuse to
run without the token their `plan` (or, for `remove`, the container's full
id) gave.

## Translations

Strings live in `i18n/<language>.json`, one flat catalog per Omarchy
language code (`en.json`, `pt-BR.json`, …); counted strings are objects of
plural forms (`{"one": "%1 restart", "other": "%1 restarts"}`). A missing
string falls back to the base language, then English. To add a language,
copy `en.json` to the new code and translate the values, keeping every
`%1`; `node tests/model.test.js` checks the new file has every key and the
same placeholders.

## Development

```bash
ln -s "$PWD" ~/.config/omarchy/plugins/io.github.leandrooricchio.docker
omarchy-shell shell rescanPlugins
omarchy plugin enable io.github.leandrooricchio.docker right
```

Saving a file under `~/.config/omarchy/plugins/` usually reloads the plugin
automatically. If an edit doesn't show up — Quickshell's QML engine can keep
serving an already-compiled version of a file from memory — run
`omarchy restart shell`.

The parsing, state rules, search and formatting live in `Model.js`, free of
Qt, so they run under Node:

```bash
node tests/model.test.js
```

`.github/workflows/tests.yml` runs those on every push to `main` and every
pull request, checks the manifest and the helper script, and runs the
helper against a real docker daemon: list, stats, restart, stop and remove
a container; stop, start, restart, update and take down a compose project;
find its compose files; read disk use and refuse to prune volumes.

## Contributing

Found a bug or have an idea? [Open an issue](https://github.com/leandrooricchio/omarchy-docker/issues/new/choose). To
send a change, read [CONTRIBUTING.md](CONTRIBUTING.md) first: every change
goes through a pull request. Report security problems
[privately](https://github.com/leandrooricchio/omarchy-docker/security/advisories/new).

## License

MIT. See [LICENSE](LICENSE).

## Credits

This plugin started as
[Majkelll/omarchy-docker](https://github.com/Majkelll/omarchy-docker), CI
included, with compose project groups and the Edit and Folder buttons from
[Depodra's fork](https://github.com/Depodra/omarchy-docker). Both are MIT
licensed.

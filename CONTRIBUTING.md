# Contributing to Docker

Bug reports, ideas and pull requests are welcome, in English or Portuguese.
Please be kind and assume good faith.

## Reporting a bug or suggesting something

[Open an issue](https://github.com/leandrooricchio/omarchy-docker/issues/new/choose) and pick a form. Look through the
[existing issues](https://github.com/leandrooricchio/omarchy-docker/issues?q=is%3Aissue) first.

Do not report a security problem in an issue. Follow the
[security policy](.github/SECURITY.md) instead.

## Setting up

You need [Omarchy](https://omarchy.org/) and, for the fork command below,
the GitHub CLI.

Link your clone as the installed plugin, then enable it:

```bash
gh repo fork leandrooricchio/omarchy-docker --clone
cd omarchy-docker
ln -s "$PWD" ~/.config/omarchy/plugins/io.github.leandrooricchio.docker
omarchy-shell shell rescanPlugins
omarchy plugin enable io.github.leandrooricchio.docker right
```

If the plugin is already installed, remove it first with
`omarchy plugin remove io.github.leandrooricchio.docker`.

This repository is itself a fork of
[Majkelll/omarchy-docker](https://github.com/Majkelll/omarchy-docker), so
GitHub may suggest that one as the base of your pull request. Choose
`leandrooricchio/omarchy-docker` and `main`.

If an edit does not show up, run `omarchy restart shell`. QML errors land in
the journal:

```bash
journalctl --user --since -5min | grep -i io.github.leandrooricchio.docker
```

## Sending a pull request

Nobody commits to `main` directly, the maintainer included: every change goes
through a pull request, and its checks have to pass.

1. For anything bigger than a small fix, open an issue first, so you don't
   spend time on something that won't fit.
2. Create a branch from `main` and keep to one subject per pull request.
3. Run the checks:

   ```bash
   node tests/model.test.js
   bash -n bin/omarchy-docker-ctl
   omarchy plugin validate .
   ```
   CI also runs the helper against a real Docker daemon.

4. Open the pull request against `main` and fill in the template. For a
   visible change, add a screenshot.

Leave the `version` in `manifest.json` alone; the maintainer sets it
when releasing.

### Rules for the code

- Every user-visible string goes through `strings.t("key", "English")`, with
  the key in both `i18n/en.json` and `i18n/pt-BR.json`.
- Parsing and state rules belong in `Model.js`, with a test. Every docker
  call belongs in `bin/omarchy-docker-ctl`.
- A destructive action is confirmed, and acts only on what the confirmation
  showed. Volumes are never removed.
- Text from outside the plugin, such as a process or device name, uses
  `textFormat: Text.PlainText`.
- Colors come from `Commons.Color` and animation lengths from
  `Style.duration()`, so the plugin follows the user's theme.

## For the maintainer: merging and the plugin store

The [Omarchy plugin store](https://plugins.omarchy.org) verifies one exact
commit. Any newer commit on `main`, even one that only changes a document,
makes the listing show **Update unverified** at the store's next refresh,
until that commit is verified too. So:

1. Let documentation and other small pull requests wait for the next release.
2. After merging, run `git rev-parse origin/main` on a fresh fetch.
3. Open the store's
   [Plugin verification form](https://github.com/omacom/omarchy-plugin-marketplace/issues/new?template=verify-plugin.yml)
   right away, with **Verify and publish a newer upstream commit**, the plugin
   id `io.github.leandrooricchio.docker` and that full commit.
4. Merge nothing else until the store has published it.

## License

Contributions are released under the [MIT license](LICENSE) of this project.

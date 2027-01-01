# Foundry Module Archiver

A Tampermonkey userscript for [Foundry VTT](https://foundryvtt.com/) that saves the code of a world's active modules as one zip, sorted by module. It works entirely from your browser: no access to the server's files and no GM role needed.

Useful for reading how a module works, comparing versions, or keeping a snapshot of the module code a world was running.

To save compendium content as well, see the companion script [Foundry Pack Exporter](https://github.com/DerJJ/foundry-pack-exporter).

> **AI disclaimer:** This project is vibe coded with [Claude](https://claude.ai/). Review the source yourself before relying on it for anything you care about.

## Installation

1. Install [Tampermonkey](https://www.tampermonkey.net/) for your browser.
2. **Chrome/Edge/other Chromium browsers:** open the browser's extensions page, open Tampermonkey's details, and turn on **Allow User Scripts** (or Developer Mode on older versions). Without it, no userscript runs. Firefox doesn't need this.
3. Open [`foundry-module-archiver.user.js`](https://raw.githubusercontent.com/DerJJ/foundry-module-archiver/main/foundry-module-archiver.user.js) and confirm the installation. If Tampermonkey doesn't offer to install it, create a new script in its dashboard and paste in the contents of the file.
4. Reload Foundry.

### Which pages it runs on

The script matches `*://*/game`, the normal address of a running Foundry world. If your server uses a route prefix (for example `https://example.com/foundry/game`), add a matching line to the script header:

```
// @match        https://example.com/foundry/game
```

## Usage

1. Open your world and wait until it has finished loading. An **Archive modules** button appears in the bottom left corner.
2. Click it. The button shows the progress while files are fetched and compressed.
3. When it reads **Save zip (…)**, click it again to download `foundry-modules-<world>.zip`. The second click is needed because browsers block downloads that start long after the last click.

The script asks before a reference pass (see below) that would fetch more than 300 additional files.

## What ends up in the zip

```
_report.json
modules/
  <module-id>/
    module.json
    scripts/…
    styles/…
    templates/…
```

Files are collected in three ways:

1. **Loaded files:** everything the page has requested from a module folder, recorded from the moment the page starts loading. This can include images and sounds that were actually loaded.
2. **Declared files:** the manifest, scripts, styles and language files of every active module.
3. **Referenced files:** templates, imports, stylesheets and fonts mentioned in the files fetched so far, followed for up to six passes.

`_report.json` lists each module with its version and file count, along with every file that couldn't be fetched:

- `failures`: files that were loaded or declared but couldn't be downloaded.
- `referencedButMissing`: paths that only appear in code. Many of these are false positives, such as paths in comments or examples.

## Limitations

- **Not a full backup.** Only files the browser can discover are included. A file whose path is built at runtime and that wasn't loaded will be missing.
- **Images, audio, video and maps are not followed** through references, because asset modules can contain many gigabytes. To include more types, extend `REF_EXT` near the top of the script.
- **Compendium packs are not included.** They can't be fetched as files; use [Foundry Pack Exporter](https://github.com/DerJJ/foundry-pack-exporter).
- **Forge VTT:** modules served from the Forge's asset CDN are supported. The Forge's own platform modules are skipped.
- The zip is built in memory, so a very large world needs a matching amount of RAM.

## Privacy and licensing

Everything happens in your browser. Files are fetched only from your Foundry server (or the Forge's CDN), and nothing is uploaded. The script loads [JSZip](https://stuk.github.io/jszip/) from cdnjs.

Modules remain under their authors' licenses. Being able to archive a module doesn't give you the right to redistribute it, especially premium content.

## License

[MIT](LICENSE)

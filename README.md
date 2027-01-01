# Foundry Module Archiver

A Tampermonkey userscript for [Foundry VTT](https://foundryvtt.com/) that saves a world's active modules to your computer: their code as one zip, and their compendium packs as JSON in another. It works entirely from your browser: no access to the server's files and no GM role needed.

Useful for reading how a module works, comparing versions, or keeping a snapshot of the module code a world was running.

To save your party's character sheets, see the companion script [Foundry Party Exporter](https://github.com/DerJJ/foundry-party-exporter).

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

Open your world and wait until it has finished loading. Two buttons appear directly above Foundry's list of connected players, and move with it when it grows or is expanded. With [Foundry Party Exporter](https://github.com/DerJJ/foundry-party-exporter) installed too, all buttons share one column.

- **Archive modules** saves the module code as `foundry-modules-<world>-<date>.zip`.
- **Export packs** saves the compendium packs of all active modules as `foundry-packs-<world>-<date>.zip`. Large packs can take a while, because every document in them is loaded.

Click a button and it shows its progress. When it reads **Save … zip**, click it again to download. The second click is needed because browsers block downloads that start long after the last click.

The archiver asks before a reference pass (see below) that would fetch more than 300 additional files.

## What ends up in the module zip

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

## What ends up in the pack zip

```
_packs-report.json
modules/
  <module-id>/
    packs/
      <pack-name>.json
```

Packs are read through Foundry's own API. Each file holds the pack's `metadata`, its `folders` and all its `documents`. `_packs-report.json` lists every pack with its document count, or the error if it couldn't be read. If `documents` is lower than `indexSize`, some entries weren't readable.

The folder layout matches the module zip, so you can extract both into the same folder.

## Limitations

- **Not a full backup.** Only files the browser can discover are included. A file whose path is built at runtime and that wasn't loaded will be missing.
- **Images, audio, video and maps are not followed** through references, because asset modules can contain many gigabytes. To include more types, extend `REF_EXT` near the top of the script.
- **Packs: only what your user may see.** Foundry's permissions apply, so a player may get less than a GM. Packs of the world, the game system and inactive modules are skipped.
- **Pack export is one-way.** The JSON isn't Foundry's own pack database format, and the script has no import.
- **Forge VTT:** modules served from the Forge's asset CDN are supported. The Forge's own platform modules are skipped.
- The zips are built in memory, so a very large world needs a matching amount of RAM.

## Privacy and licensing

Everything happens in your browser. Files are fetched only from your Foundry server (or the Forge's CDN), and nothing is uploaded. The script loads [JSZip](https://stuk.github.io/jszip/) from cdnjs.

Modules remain under their authors' licenses. Being able to archive a module doesn't give you the right to redistribute it, especially premium content.

## License

[MIT](LICENSE)

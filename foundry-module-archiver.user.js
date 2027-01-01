// ==UserScript==
// @name         Foundry Module Archiver
// @namespace    local.foundry.archiver
// @version      0.13
// @author       DerJJ/Umek
// @description  Zip up the module files your Foundry client has loaded (plus files they reference), grouped by module, and export compendium packs as JSON
// @match        *://*/game
// @run-at       document-start
// @grant        none
// @require      https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js
// @downloadURL  https://raw.githubusercontent.com/DerJJ/foundry-module-archiver/main/foundry-module-archiver.user.js
// @updateURL    https://raw.githubusercontent.com/DerJJ/foundry-module-archiver/main/foundry-module-archiver.user.js
// @supportURL   https://github.com/DerJJ/foundry-module-archiver/issues
// ==/UserScript==

(() => {
  'use strict';

  // Forge VTT platform modules: injected by the host, no real files to fetch.
  const SKIP_MODULES = new Set(['forge-vtt', 'forge-vtt-optional']);
  const TEXT_EXT = /\.(js|mjs|css|hbs|html|json)$/i;
  const MAX_PASSES = 6;
  // The reference pass only follows these file types. Audio, video, images and maps are deliberately
  // excluded: modules list thousands of them (sound/token/map libraries) and they can be many GB.
  // Widen this (e.g. add png|webp|svg) if you really need those.
  const REF_EXT = /\.(hbs|html|js|mjs|css|json|woff2?|ttf|otf)$/i;
  // Ask before a reference pass that wants to fetch more than this many files.
  const REF_CONFIRM = 300;

  // --- 1. Record every resource the page loads (start early, large buffer) ---
  const seen = new Set();
  try { performance.setResourceTimingBufferSize(200000); } catch {}
  const record = e => seen.add(e.name);
  performance.getEntriesByType('resource').forEach(record);
  try {
    new PerformanceObserver(l => l.getEntries().forEach(record))
      .observe({ type: 'resource', buffered: true });
  } catch {}

  // --- 2. Match URLs to modules: .../modules/<id>/<path> ---
  // Handles both plain Foundry (/modules/<id>/<path>, same origin) and
  // Forge VTT's CDN (https://assets.forge-vtt.com/bazaar/modules/<id>/<version>/<path>, cross-origin).
  const dec = s => { try { return decodeURIComponent(s); } catch { return s; } };
  function parse(href) {
    let u;
    try { u = new URL(href, location.href); } catch { return null; }
    let m = u.pathname.match(/^(.*?\/bazaar\/modules\/)([^/]+)\/([^/]+)\/(.+)$/);
    if (m) return { id: dec(m[2]), path: dec(m[4]), url: u.origin + u.pathname,
                    base: u.origin + m[1] + m[2] + '/' + m[3] + '/' };
    if (u.origin !== location.origin) return null;
    m = u.pathname.match(/^(.*?\/modules\/)([^/]+)\/(.+)$/);
    return m ? { id: dec(m[2]), path: dec(m[3]), url: u.origin + u.pathname,
                 base: u.origin + m[1] + m[2] + '/' } : null;
  }

  // Manifest entries can be strings or objects ({src}/{path}), relative or absolute URLs.
  const entryStr = p => typeof p === 'string' ? p : (p?.src ?? p?.path ?? p?.href ?? null);
  const route = p => (globalThis.foundry?.utils?.getRoute?.(p) ?? '/' + p);
  const urlFor = (id, rel, bases) => {
    const base = bases.get(id);
    return base ? base + rel : new URL(route(`modules/${id}/${rel}`), location.origin).href;
  };

  // Files declared in the manifest (covers code that was loaded but may have been evicted from the buffer)
  function manifestUrls(mod, bases) {
    const raw = new Set(['module.json']);
    for (const k of ['esmodules', 'scripts', 'styles'])
      for (const p of Array.from(mod[k] ?? [])) raw.add(entryStr(p));
    for (const l of Array.from(mod.languages ?? [])) raw.add(entryStr(l));
    raw.delete(null);
    // Learn the module's base URL from absolute entries first, so relative ones resolve against it
    for (const p of raw) {
      if (!/^https?:\/\//.test(p)) continue;
      const q = parse(p);
      if (q?.base && !bases.has(mod.id)) bases.set(mod.id, q.base);
    }
    const out = [];
    for (const p of raw) {
      if (/^https?:\/\//.test(p)) {
        const q = parse(p);
        if (q) out.push({ key: `${q.id}/${q.path}`, url: q.url });
        continue;
      }
      const rel = p.replace(new RegExp(`^/?modules/${mod.id}/`), '').replace(/^\.?\//, '');
      out.push({ key: `${mod.id}/${rel}`, url: urlFor(mod.id, rel, bases) });
    }
    return out;
  }

  // --- 3. Second pass: find files referenced from fetched code (templates, imports, CSS urls) ---
  // key = "<id>/<path>"; returns Set of keys referenced by this file's text.
  function findRefs(key, text, activeIds) {
    const refs = new Set();
    const id = key.split('/')[0];
    const add = k => { if (activeIds.has(k.split('/')[0]) && REF_EXT.test(k)) refs.add(k); };
    const resolve = rel => {   // relative to this file, must stay inside the module
      const clean = rel.split(/[?#]/)[0];
      if (!clean || /^(data:|https?:|\/\/|#)/.test(clean)) return null;
      const p = new URL(clean, 'http://x/' + key).pathname.slice(1);
      return dec(p).startsWith(id + '/') ? dec(p) : null;
    };
    // Absolute-ish references: "modules/<id>/<path>.ext"
    // The module id part may be a template-literal placeholder such as `modules/${ID}/templates/home.hbs`
    // (very common in ApplicationV2 PARTS). A placeholder is taken to mean the module this file belongs to.
    for (const m of text.matchAll(/modules\/(\$\{[^}]+\}|[\w.\-]+)\/([\w@.\/\-%]+\.[A-Za-z0-9]{2,5})/g))
      add(`${m[1].startsWith('${') ? id : m[1]}/${m[2]}`);
    if (/\.m?js$/i.test(key)) {
      for (const m of text.matchAll(/(?:from|import\s*\(?)\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
        const r = resolve(m[1]); if (r) add(r);
      }
    } else if (/\.css$/i.test(key)) {
      for (const m of text.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
        const r = resolve(m[1]); if (r) add(r);
      }
      for (const m of text.matchAll(/@import\s+['"]([^'"]+)['"]/g)) {
        const r = resolve(m[1]); if (r) add(r);
      }
    }
    return refs;
  }

  // --- 4. Fetch + zip ---
  async function run(btn) {
    const files = new Map();   // "id/path" -> url   (everything we intend to fetch)
    const bases = new Map();   // module id -> base URL (ends with "/")
    for (const href of seen) {
      const p = parse(href);
      if (!p || SKIP_MODULES.has(p.id)) continue;
      files.set(`${p.id}/${p.path}`, p.url);
      if (!bases.has(p.id)) bases.set(p.id, p.base);
    }
    const mods = {};
    for (const mod of game.modules.values()) {
      if (!mod.active || SKIP_MODULES.has(mod.id)) continue;
      mods[mod.id] = { title: mod.title, version: mod.version, files: 0, failed: [] };
      for (const { key, url } of manifestUrls(mod, bases))
        if (!files.has(key)) files.set(key, url);
    }
    const activeIds = new Set(Object.keys(mods));

    const zip = new JSZip();
    const failures = [];       // declared / actually-loaded files that failed
    const refMisses = [];      // files only *referenced* from code that could not be fetched (may be false positives)
    const texts = new Map();   // key -> decoded text, for the reference scan
    const attempted = new Set();
    let done = 0, total = 0, fetchedOk = 0;

    async function fetchBatch(entries, isRef) {
      const queue = [...entries];
      total += queue.length;
      async function worker() {
        while (queue.length) {
          const [key, url] = queue.shift();
          attempted.add(key);
          const id = key.split('/')[0];
          try {
            const r = await fetch(url, { credentials: 'same-origin', cache: 'no-cache' });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            const buf = await r.arrayBuffer();
            zip.file(`modules/${key}`, buf);
            fetchedOk++;
            if (mods[id]) mods[id].files++;
            if (TEXT_EXT.test(key) && buf.byteLength < 8 * 1048576)
              texts.set(key, new TextDecoder().decode(buf));
          } catch (e) {
            (isRef ? refMisses : failures).push({ key, url, error: String(e) });
            if (!isRef && mods[id]) mods[id].failed.push(key);
          }
          btn.textContent = `Fetching ${++done}/${total}…`;
        }
      }
      await Promise.all(Array.from({ length: 6 }, worker));
    }

    await fetchBatch(files.entries(), false);

    // Repeat: scan newly fetched text for references to files we don't have yet
    const scanned = new Set();
    for (let pass = 1; pass <= MAX_PASSES; pass++) {
      const next = new Map();
      for (const [key, text] of texts) {
        if (scanned.has(key)) continue;
        scanned.add(key);
        for (const ref of findRefs(key, text, activeIds)) {
          let [id, ...rest] = ref.split('/');
          // Forge CDN base already ends in "<version>/"; drop a duplicated version segment from the path
          const b = bases.get(id);
          if (b?.includes('/bazaar/modules/') && rest[0] === b.split('/').slice(-2, -1)[0]) rest = rest.slice(1);
          const nkey = [id, ...rest].join('/');
          if (attempted.has(nkey) || next.has(nkey)) continue;
          next.set(nkey, urlFor(id, rest.map(encodeURIComponent).join('/'), bases));
        }
      }
      if (!next.size) break;
      const perModule = {};
      for (const k of next.keys()) perModule[k.split('/')[0]] = (perModule[k.split('/')[0]] ?? 0) + 1;
      const top = Object.entries(perModule).sort((a, b) => b[1] - a[1]).slice(0, 8);
      console.log(`[Archiver] reference pass ${pass}: ${next.size} new files`, perModule);
      if (next.size > REF_CONFIRM &&
          !confirm(`Reference pass ${pass} wants to fetch ${next.size} more files.\nBiggest: ` +
                   top.map(([m, n]) => `${m} (${n})`).join(', ') + `\n\nContinue?`)) break;
      await fetchBatch(next.entries(), true);
    }

    const summarize = list => {
      const byErr = {};
      for (const f of list) (byErr[f.error] ??= []).push(f.url);
      return Object.fromEntries(Object.entries(byErr).map(([e, k]) => [e, { count: k.length, sample: k.slice(0, 5) }]));
    };
    console.log('[Archiver] failures (declared/loaded):', summarize(failures));
    console.log('[Archiver] unresolved references:', summarize(refMisses));

    zip.file('_report.json', JSON.stringify({
      world: game.world?.id, system: game.system?.id, systemVersion: game.system?.version,
      foundry: game.version, created: new Date().toISOString(), activeModulesOnly: true,
      modules: mods, failures, referencedButMissing: refMisses,
    }, null, 2));

    btn.textContent = 'Compressing…';
    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' },
      m => { btn.textContent = `Compressing ${m.percent.toFixed(0)}%`; });

    // Don't auto-click: the user-activation window has long expired and browsers block it.
    // Instead the button becomes a "Save zip" button, so the user's own click starts the download.
    const url = URL.createObjectURL(blob);
    const name = `foundry-modules-${game.world?.id ?? 'world'}-${new Date().toISOString().slice(0, 10)}.zip`;
    const mb = (blob.size / 1048576).toFixed(1);
    btn.disabled = false;
    btn.textContent = `Save zip (${mb} MB, ${fetchedOk}/${total} files, ${failures.length} failed, ${refMisses.length} unresolved refs)`;
    btn.onclick = () => {
      const a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.append(a); a.click(); a.remove();
      btn.textContent = 'Saved – click again to re-save';
    };
  }

  // --- 5. Compendium packs: export through the game API (not fetchable as files) ---
  // Writes modules/<id>/packs/<name>.json into a SEPARATE zip. Extract it into the same folder as the
  // main archive and the paths merge. Only returns what this user is permitted to see.
  async function exportPacks(btn) {
    const zip = new JSZip();
    const report = { world: game.world?.id, foundry: game.version, created: new Date().toISOString(), packs: [] };
    const packs = [...game.packs].filter(p => {
      const md = p.metadata ?? {};
      if (md.packageType !== 'module') return false;
      const mod = game.modules.get(md.packageName);
      return mod?.active && !SKIP_MODULES.has(md.packageName);
    });
    let i = 0;
    for (const pack of packs) {
      const md = pack.metadata;
      btn.textContent = `Packs ${++i}/${packs.length}: ${pack.collection}`;
      const entry = { pack: pack.collection, label: md.label, type: md.type };
      try {
        const docs = await pack.getDocuments();
        const data = {
          metadata: JSON.parse(JSON.stringify(md)),
          folders: [...(pack.folders ?? [])].map(f => f.toObject()),
          documents: docs.map(d => d.toObject()),
        };
        zip.file(`modules/${md.packageName}/packs/${md.name}.json`, JSON.stringify(data, null, 2));
        entry.documents = docs.length;
        entry.indexSize = pack.index?.size;   // compare with documents: a gap means some entries weren't readable
      } catch (e) {
        entry.error = String(e);
        console.error('[Archiver] pack failed', pack.collection, e);
      }
      report.packs.push(entry);
    }
    zip.file('_packs-report.json', JSON.stringify(report, null, 2));
    console.log('[Archiver] packs:', report.packs);

    btn.textContent = 'Compressing packs…';
    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    const url = URL.createObjectURL(blob);
    const name = `foundry-packs-${game.world?.id ?? 'world'}-${new Date().toISOString().slice(0, 10)}.zip`;
    const ok = report.packs.filter(p => !p.error).length;
    btn.disabled = false;
    btn.textContent = `Save packs zip (${(blob.size / 1048576).toFixed(1)} MB, ${ok}/${packs.length} packs)`;
    btn.onclick = () => {
      const a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.append(a); a.click(); a.remove();
      btn.textContent = 'Saved – click again to re-save';
    };
  }

  // --- 6. Buttons above Foundry's player list, once the game is ready ---
  // The dock is shared: Foundry Module Archiver and Foundry Party Exporter both look for the same element, so
  // their buttons line up in one column whichever loads first. Keep this function identical in both scripts.
  function buttonDock() {
    const ID = 'derjj-foundry-dock', GAP = 8, MIN_WIDTH = 180;
    let dock = document.getElementById(ID);
    if (dock) return dock;
    dock = document.createElement('div');
    dock.id = ID;
    Object.assign(dock.style, {
      position: 'fixed', zIndex: 99999, display: 'flex', flexDirection: 'column', gap: '4px',
    });
    document.body.append(dock);
    let watched = null;
    const place = () => {
      // Looked up every time: Foundry may replace the element when it renders the list again.
      const players = document.getElementById('players');
      if (players !== watched) {
        observer.disconnect();
        if (players) observer.observe(players);
        watched = players;
      }
      const r = players?.getBoundingClientRect();
      const visible = r && r.width > 0 && r.height > 0;   // otherwise: bottom left corner
      dock.style.left = `${visible ? r.left : GAP}px`;
      dock.style.bottom = `${visible ? window.innerHeight - r.top + GAP : GAP}px`;
      dock.style.width = `${Math.max(visible ? r.width : 0, MIN_WIDTH)}px`;
    };
    const observer = new ResizeObserver(place);   // the list grows, shrinks or is expanded
    window.addEventListener('resize', place);
    setInterval(place, 500);                      // it moved without changing size, or was replaced
    place();
    return dock;
  }

  function addButton(label, order, handler) {
    const b = document.createElement('button');
    b.textContent = label;
    Object.assign(b.style, {
      order, width: '100%', height: 'auto', margin: 0, padding: '6px 10px',
      whiteSpace: 'normal', overflowWrap: 'anywhere', cursor: 'pointer',
    });
    b.onclick = async () => {
      b.disabled = true;
      try { await handler(b); } catch (e) { console.error(e); b.textContent = 'Failed (see console)'; b.disabled = false; }
    };
    buttonDock().append(b);
  }

  const timer = setInterval(() => {
    if (!globalThis.game?.ready || !document.body) return;
    clearInterval(timer);
    addButton('Export packs', 2, exportPacks);
    addButton('Archive modules', 3, run);
  }, 1000);
})();

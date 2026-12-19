/* Airochat product animations: handoff tool.
   Reads manifest.json, previews each Lottie over its background and builds every download in the browser. */
(function () {
  'use strict';

  const FIGMA_FILE = 'https://www.figma.com/design/Bms6dqLzH5njeOnetTFjPr/Airochat-Brand-Kit?node-id=';
  const $ = id => document.getElementById(id);
  const el = (tag, props, ...kids) => {
    const n = document.createElement(tag);
    if (props) for (const k in props) {
      if (k === 'class') n.className = props[k];
      else if (k === 'text') n.textContent = props[k];
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), props[k]);
      else if (props[k] !== false && props[k] != null) n.setAttribute(k, props[k]);
    }
    for (const kid of kids) if (kid != null) n.append(kid);
    return n;
  };
  const figmaUrl = id => (FIGMA_FILE && id ? FIGMA_FILE + String(id).replace(':', '-') : '');
  const kb = n => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  const secs = (frames, fps) => (frames / fps).toFixed(frames / fps >= 10 ? 1 : 2) + ' s';
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
  };

  const S = {
    pages: [], entries: [], entry: null, variant: null, variants: [],
    anim: null, data: null, playing: true, showBg: true, busy: false, token: 0, page: null, swap: 0,
  };

  /* ---------- files ---------- */
  const textCache = new Map();
  const bytesCache = new Map();
  const loadText = file => {
    if (!textCache.has(file)) textCache.set(file, fetch(file).then(r => { if (!r.ok) throw new Error('Could not load ' + file); return r.text(); }));
    return textCache.get(file);
  };
  const loadBytes = file => {
    if (!bytesCache.has(file)) bytesCache.set(file, fetch(file).then(r => { if (!r.ok) throw new Error('Could not load ' + file); return r.arrayBuffer(); }).then(b => new Uint8Array(b)));
    return bytesCache.get(file);
  };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const loadImage = file => new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('Could not load ' + file));
    img.src = file;
  });

  /* The Lottie JSON for one variant, as text. "Play once" is the loop file cut at the end of the build. */
  async function variantJson(v) {
    const text = await loadText(v.file.file);
    if (!v.trim) return text;
    const data = JSON.parse(text);
    data.op = v.trim;
    data.markers = (data.markers || []).filter(m => m.tm < v.trim);
    data.nm = (data.nm || S.entry.id) + ' (play once)';
    return JSON.stringify(data);
  }

  function variantsFor(e) {
    if (e.kind === 'single') {
      const f = e.files[0];
      const vs = [
        { key: 'once', label: 'Play once', hint: e.diagram ? 'Appears in the order the flow runs and stays' : 'Plays the story and stays on the final design', file: f, trim: f.once_op, loop: false, frames: f.once_op, name: e.id + '.once' },
        { key: 'loop', label: 'Loop', hint: e.diagram ? 'Appears, the signal travels, clears and repeats' : 'Plays the story, holds, resets and repeats', file: f, loop: true, frames: f.frames, name: e.id + '.loop' },
      ];
      const amb = e.files.find(x => x.role === 'ambient');
      if (amb) vs.push({ key: 'signal', label: 'Signal only', hint: 'The diagram stays in place and only the signal travels. Loops without a seam', file: amb, loop: true, frames: amb.frames, name: e.id + '.signal' });
      return vs;
    }
    const out = [];
    for (const f of e.files) {
      if (f.role === 'flow') out.push({ key: 'flow', label: 'All states', hint: 'Every state in order, looping', file: f, loop: true, frames: f.frames, name: e.id + '.flow' });
      else out.push({ key: 's' + (f.state + 1), n: f.state + 1, label: f.label, hint: 'This state on its own, plays once', file: f, loop: false, frames: f.frames, name: e.id + '.state-' + (f.state + 1), figma: e.figmaStates && e.figmaStates[f.state] });
    }
    return out;
  }

  /* ---------- pages and list ---------- */
  function renderPages() {
    const nav = $('pages');
    nav.textContent = '';
    for (const p of S.pages) {
      const first = S.entries.find(e => e.page === p.id);
      if (!first) continue;
      nav.append(el('button', { type: 'button', 'aria-current': String(p.id === S.page), text: p.title, onclick: () => { if (p.id !== S.page) location.hash = first.id; } }));
    }
  }
  function renderList() {
    const list = $('list');
    list.textContent = '';
    S.entries.filter(e => e.page === S.page).forEach((e, i) => {
      const meta = e.kind === 'states' ? e.labels.length + ' states' : (e.diagram ? 'Diagram · ' : '') + secs(e.files[0].once_op, e.files[0].fps);
      list.append(el('button', { class: 'row', type: 'button', 'data-id': e.id, style: 'animation-delay:' + (i * 35) + 'ms', onclick: () => { location.hash = e.id; } },
        el('span', { class: 't', text: e.title }), el('span', { class: 'm', text: meta })));
    });
  }

  /* ---------- stage ---------- */
  function fit() {
    const e = S.entry; if (!e) return;
    const vp = $('viewport'), well = $('well');
    const W = e.bg.file ? e.bg.w : e.w, H = e.bg.file ? e.bg.h : e.h;
    const pad = 40;
    const k = Math.min((vp.clientWidth - pad) / W, (vp.clientHeight - pad) / H, 1);
    well.style.transform = 'translate(-50%, -50%) scale(' + Math.max(0.05, k).toFixed(4) + ')';
  }

  function paintBg() {
    const e = S.entry, well = $('well'), img = $('bgImg');
    const has = !!e.bg.file;
    img.hidden = !(has && S.showBg);
    well.classList.toggle('checker', !S.showBg);
    well.style.background = S.showBg && !has ? (e.bg.flat || '#F5F3EF') : '';
    $('bgToggle').setAttribute('aria-pressed', String(S.showBg));
  }

  /* Switching sections: the stage dips out, everything is swapped while it is hidden, and it comes back once the new background and animation are ready. */
  async function selectEntry(id) {
    const e = S.entries.find(x => x.id === id) || S.entries[0];
    if (!e) return;
    const first = !S.entry;
    if (S.entry === e) return;
    S.entry = e;
    S.variants = variantsFor(e);
    if (S.page !== e.page) { S.page = e.page; renderPages(); renderList(); }
    document.querySelectorAll('.row').forEach(r => r.setAttribute('aria-current', String(r.dataset.id === e.id)));
    closeMenu();
    const swap = ++S.swap;
    document.body.classList.add('swapping');
    if (!first) await wait(170);
    if (swap !== S.swap) return;
    if (e.bg.file) { try { await loadImage(e.bg.file); } catch (err) {} }
    if (swap !== S.swap) return;

    $('title').textContent = e.title;
    $('story').textContent = e.story || '';
    { const ft = $('figmaTop'); if (ft) { const u = figmaUrl(e.figma); ft.hidden = !u; if (u) ft.href = u; } }
    const note = $('note');
    note.hidden = !e.note; note.textContent = e.note || '';

    const well = $('well'), img = $('bgImg'), box = $('lottie');
    const W = e.bg.file ? e.bg.w : e.w, H = e.bg.file ? e.bg.h : e.h;
    const off = e.bg.file ? e.bg.off : [0, 0];
    well.style.width = W + 'px'; well.style.height = H + 'px';
    well.style.borderRadius = (e.radius || 0) + 'px';
    box.style.left = off[0] + 'px'; box.style.top = off[1] + 'px';
    box.style.width = e.w + 'px'; box.style.height = e.h + 'px';
    if (e.bg.file) { img.src = e.bg.file; img.width = W; img.height = H; } else img.removeAttribute('src');
    paintBg();
    fit();

    const vars = $('variants');
    vars.textContent = '';
    for (const v of S.variants) {
      vars.append(el('button', { class: 'chip', type: 'button', role: 'tab', title: v.hint, 'data-k': v.key, onclick: () => selectVariant(v.key) },
        v.n ? el('span', { class: 'n', text: String(v.n) }) : null, v.label));
    }
    renderFigma();
    renderFramer();
    await selectVariant(S.variants[0].key, true);
    if (swap !== S.swap) return;
    document.body.classList.remove('swapping');
  }

  /* Switching versions of one section: only the animation layer cross-dips, the background stays. */
  async function selectVariant(key, quiet) {
    const v = S.variants.find(x => x.key === key) || S.variants[0];
    if (!quiet && S.variant === v) { restart(); return; }
    S.variant = v;
    const token = ++S.token;
    $('variants').querySelectorAll('.chip').forEach(c => c.setAttribute('aria-selected', String(c.dataset.k === v.key)));
    renderSpec();
    renderDownloads();
    const box = $('lottie');
    let json;
    try { [json] = await Promise.all([variantJson(v), quiet ? null : (box.classList.add('out'), wait(140))]); } catch (err) { say(err.message); box.classList.remove('out'); return; }
    if (token !== S.token) return;
    if (S.anim) { S.anim.destroy(); S.anim = null; }
    S.data = JSON.parse(json);
    const anim = lottie.loadAnimation({ container: box, renderer: 'svg', loop: v.loop, autoplay: false, animationData: JSON.parse(json), rendererSettings: { preserveAspectRatio: 'xMidYMid meet' } });
    S.anim = anim;
    const scrub = $('scrub');
    scrub.max = String(Math.max(1, v.frames - 1)); scrub.value = '0';
    const marks = $('marks');
    marks.textContent = '';
    for (const m of v.file.markers) {
      if (m.at <= 0 || m.at >= v.frames) continue;
      marks.append(el('i', { style: 'left:' + (m.at / (v.frames - 1) * 100).toFixed(3) + '%' }));
    }
    anim.addEventListener('enterFrame', () => { if (!scrubbing) scrub.value = String(Math.round(anim.currentFrame)); tick(); });
    anim.addEventListener('complete', () => { S.playing = false; paintPlay(); });
    S.playing = true; paintPlay(); tick();
    anim.goToAndStop(0, true);
    box.classList.remove('out');
    // let the stage settle before the story starts
    setTimeout(() => { if (token === S.token && S.playing) anim.goToAndPlay(0, true); }, quiet ? 260 : 120);
  }

  function markerAt(frame) {
    let cur = null;
    for (const m of S.variant.file.markers) if (m.at <= frame && (!S.variant.trim || m.at < S.variant.trim)) cur = m;
    return cur;
  }
  function tick() {
    const v = S.variant, a = S.anim; if (!v || !a) return;
    const f = Math.min(v.frames, Math.max(0, a.currentFrame));
    const fps = v.file.fps;
    let label = (f / fps).toFixed(2) + ' / ' + (v.frames / fps).toFixed(2) + ' s';
    if (v.key === 'flow') {
      const m = markerAt(f);
      const i = m ? v.file.markers.indexOf(m) : -1;
      if (i >= 0 && S.entry.labels && S.entry.labels[i]) label = S.entry.labels[i] + ' · ' + label;
    }
    $('time').textContent = label;
  }
  function paintPlay() {
    $('playIcon').setAttribute('d', S.playing ? 'M4 2.5h3v11H4zM9 2.5h3v11H9z' : 'M4 2.5v11l9-5.5z');
    $('playBtn').setAttribute('aria-label', S.playing ? 'Pause' : 'Play');
  }
  function togglePlay() {
    const a = S.anim; if (!a) return;
    if (S.playing) { a.pause(); S.playing = false; }
    else {
      if (!S.variant.loop && a.currentFrame >= S.variant.frames - 1.5) a.goToAndPlay(0, true); else a.play();
      S.playing = true;
    }
    paintPlay();
  }
  function restart() { if (!S.anim) return; S.anim.goToAndPlay(0, true); S.playing = true; paintPlay(); }
  function seek(frame) {
    if (!S.anim) return;
    S.anim.goToAndStop(Math.max(0, Math.min(S.variant.frames - 1, frame)), true);
    S.playing = false; paintPlay(); tick();
  }

  /* ---------- side panels ---------- */
  function renderFigma() {
    const e = S.entry, box = $('figmaLinks');
    if (!box || !FIGMA_FILE) return;
    box.textContent = '';
    const link = (label, id, tail) => el('a', { href: figmaUrl(id), target: '_blank', rel: 'noopener' }, el('span', { text: label }), el('span', { text: tail || 'Open' }));
    if (e.kind === 'states' && e.figmaStates && e.figmaStates.length) {
      box.append(link('Section on the page', e.figma));
      e.figmaStates.forEach((id, i) => box.append(link((i + 1) + '  ' + e.labels[i], id, 'State frame')));
    } else box.append(link('Section on the page', e.figma));
  }

  function renderSpec() {
    const e = S.entry, v = S.variant, f = v.file, dl = $('spec');
    dl.textContent = '';
    $('summary').textContent = [e.w + ' × ' + e.h + ' px', secs(v.frames, f.fps), 'Lottie ' + kb(f.gz) + ' gzipped', e.bg.file ? 'background ' + kb(e.bg.bytes) : 'flat background ' + (e.bg.flat || '#F5F3EF')].join('  ·  ');
    const row = (k, val) => dl.append(el('dt', { text: k }), el('dd', { text: val }));
    row('Animation size', e.w + ' × ' + e.h + ' px');
    row('Length', secs(v.frames, f.fps) + ' at ' + f.fps + ' fps');
    row('Lottie file', kb(f.bytes) + ', ' + kb(f.gz) + ' gzipped');
    if (e.bg.file) {
      row('Background', e.bg.px[0] + ' × ' + e.bg.px[1] + ' px, ' + kb(e.bg.bytes));
      if (e.bg.off[0] || e.bg.off[1] || e.bg.w !== e.w || e.bg.h !== e.h)
        row('Placement', 'x ' + e.bg.off[0] + ', y ' + e.bg.off[1] + ' in ' + e.bg.w + ' × ' + e.bg.h);
    } else row('Background', 'Flat ' + (e.bg.flat || '#F5F3EF'));
    if (e.radius) row('Corner radius', e.radius + ' px');
    const ms = f.markers.filter(m => !v.trim || m.at < v.trim);
    if (ms.length > 1) row('Markers', ms.map(m => m.name + ' ' + (m.at / f.fps).toFixed(1) + ' s').join(', '));
  }

  let saver = null, saverReady = null;
  function initSaver() {
    if (!(window.claude && typeof window.claude.use === 'function')) return;
    saverReady = window.claude.use('downloads').then(ns => { saver = ns; return ns; }, () => null);
  }
  async function save(filename, data) {
    if (saverReady && !saver) { say('Getting the download ready.'); await Promise.race([saverReady, new Promise(r => setTimeout(r, 8000))]); }
    const blob = data instanceof Blob ? data : new Blob([data]);
    if (saver) {
      try { await saver.save({ filename, data: blob }); say('Saved ' + filename + ' (' + kb(blob.size) + ').'); }
      catch (err) {
        const code = err && err.code;
        if (code === 'declined') say('Download cancelled.');
        else if (code === 'rate_limited') say('Another download is still waiting for an answer. Finish that one, then try again.');
        else say('Could not save ' + filename + '. ' + ((err && err.message) || ''));
      }
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: filename });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    say('Saved ' + filename + ' (' + kb(blob.size) + ').');
  }
  let toastTimer = 0;
  function say(msg) {
    const t = $('status');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { if (!S.busy) t.classList.remove('show'); else say(t.textContent); }, 3600);
  }

  async function guard(label, fn) {
    if (S.busy) return;
    S.busy = true;
    document.querySelectorAll('.dl button, #allBtn, #lottieBtn, #bgBtn').forEach(b => { b.disabled = true; });
    say(label);
    try { await fn(); }
    catch (err) { say((err && err.message) || 'Something went wrong.'); }
    finally {
      S.busy = false;
      document.querySelectorAll('.dl button, #allBtn, #lottieBtn, #bgBtn').forEach(b => { b.disabled = false; });
    }
  }

  async function exportBg(e, withBg) {
    if (withBg && e.bg.file) return { img: await loadImage(e.bg.file), w: e.bg.w, h: e.bg.h, off: e.bg.off };
    if (withBg) return { flat: e.bg.flat || '#F5F3EF' };
    return null;
  }

  function renderDownloads() {
    const e = S.entry, v = S.variant, box = $('dl');
    box.textContent = '';
    const base = 'airochat-' + v.name;
    const btn = (k, val, fn, primary) => box.append(el('button', { type: 'button', class: primary ? 'primary' : null, onclick: fn }, el('span', { class: 'k', text: k }), el('span', { class: 'v', text: val })));
    const sep = () => box.append(el('div', { class: 'sep' }));

    const getLottie = () => guard('Preparing the Lottie file.', async () => save(base + '.json', await variantJson(v)));
    const getBg = () => guard('Preparing the background.', async () => save('airochat-' + e.id + '.background@2x.webp', new Blob([await loadBytes(e.bg.file)])));
    $('lottieBtn').onclick = getLottie;
    $('bgBtn').hidden = !e.bg.file; $('bgBtn').onclick = e.bg.file ? getBg : null;
    btn('Lottie JSON', kb(v.file.bytes), getLottie, true);
    btn('dotLottie', 'zipped, ' + kb(v.file.gz), () => guard('Packing the dotLottie file.', async () => {
      const lot = await AiroZip.makeDotLottie(v.name, await variantJson(v), v.loop);
      await save(base + '.lottie.zip', await AiroZip.makeZip([{ name: base + '.lottie', data: lot, store: true }]));
    }));
    const vid = kind => () => guard('Rendering ' + kind.toUpperCase() + '.', async () => {
      const data = JSON.parse(await variantJson(v));
      const withBg = $('optBg').checked;
      const blob = await AiroExport.video(data, kind, { scale: +$('optScale').value, fps: +$('optFps').value, bg: await exportBg(e, withBg) || { flat: '#F5F3EF' } },
        p => say('Rendering ' + kind.toUpperCase() + ' ' + Math.round(p * 100) + '%'));
      await save(base + '.' + kind, blob);
    });
    btn('MP4 video', 'H.264', vid('mp4'));
    btn('WebM video', 'VP9', vid('webm'));
    btn('PNG of this frame', '2x', () => guard('Rendering the still.', async () => {
      const data = JSON.parse(await variantJson(v));
      const frame = S.anim ? Math.round(S.anim.currentFrame) : v.frames - 1;
      const blob = await AiroExport.still(data, { scale: 2, bg: await exportBg(e, $('optBg').checked), frame });
      await save(base + '.frame-' + frame + '.png', blob);
    }));
    if (e.bg.file) {
      sep();
      btn('Background 2x', 'WebP, ' + kb(e.bg.bytes), getBg);
      if (e.bg.file1x) btn('Background 1x', 'WebP, ' + kb(e.bg.bytes1x), () => guard('Preparing the background.', async () => save('airochat-' + e.id + '.background@1x.webp', new Blob([await loadBytes(e.bg.file1x)]))));
    }
    sep();
    btn('Everything for this section', 'zip', () => guard('Packing this section.', async () => {
      const files = await bundle(e, '');
      await save('airochat-' + e.id + '.zip', await AiroZip.makeZip(files));
    }));
  }

  /* ---------- bundles ---------- */
  function readme(e) {
    const vs = variantsFor(e);
    const L = [];
    L.push(e.title, '='.repeat(e.title.length), '');
    if (e.story) L.push(e.story, '');
    if (FIGMA_FILE) L.push('Figma section: ' + figmaUrl(e.figma));
    if (FIGMA_FILE && e.kind === 'states' && e.figmaStates) e.figmaStates.forEach((id, i) => L.push('  State ' + (i + 1) + ', ' + e.labels[i] + ': ' + figmaUrl(id)));
    L.push('', 'Animation size: ' + e.w + ' x ' + e.h + ' px, 60 fps');
    if (e.bg.file) {
      L.push('Background: ' + e.bg.w + ' x ' + e.bg.h + ' px (2x file is ' + e.bg.px[0] + ' x ' + e.bg.px[1] + ')');
      if (e.bg.off[0] || e.bg.off[1] || e.bg.w !== e.w || e.bg.h !== e.h) L.push('Place the animation at x ' + e.bg.off[0] + ', y ' + e.bg.off[1] + ' inside the background.');
      else L.push('The animation covers the background exactly. Stack it on top.');
    } else L.push('Background: flat ' + (e.bg.flat || '#F5F3EF') + ', no image needed.');
    if (e.radius) L.push('Corner radius of the well: ' + e.radius + ' px (set it on the Framer frame, the files are square).');
    L.push('', 'Files', '-----');
    for (const v of vs) {
      const ms = v.file.markers.filter(m => !v.trim || m.at < v.trim);
      L.push('lottie/' + v.name + '.json   ' + v.label + '. ' + v.hint + '. ' + secs(v.frames, v.file.fps) + '.' + (ms.length > 1 ? ' Markers: ' + ms.map(m => m.name + ' at frame ' + m.at).join(', ') + '.' : ''));
    }
    L.push('dotlottie/*.lottie   The same animations as dotLottie, about a fifth of the size.');
    if (e.bg.file) L.push('background/*.webp   The well background on its own, at 2x and 1x.');
    if (e.note) L.push('', 'Note: ' + e.note);
    L.push('', 'In Framer', '---------', ...framerSteps(e).map((s, i) => (i + 1) + '. ' + s.replace(/<\/?b>/g, '')));
    return L.join('\n') + '\n';
  }

  async function bundle(e, prefix) {
    const files = [{ name: prefix + 'README.txt', data: readme(e) }];
    for (const v of variantsFor(e)) {
      const json = await variantJson(v);
      files.push({ name: prefix + 'lottie/' + v.name + '.json', data: json });
      files.push({ name: prefix + 'dotlottie/' + v.name + '.lottie', data: await AiroZip.makeDotLottie(v.name, json, v.loop), store: true });
    }
    if (e.bg.file) {
      files.push({ name: prefix + 'background/' + e.id + '.background@2x.webp', data: await loadBytes(e.bg.file), store: true });
      if (e.bg.file1x) files.push({ name: prefix + 'background/' + e.id + '.background@1x.webp', data: await loadBytes(e.bg.file1x), store: true });
    }
    return files;
  }

  async function downloadAll() {
    const files = [];
    const index = ['Airochat product animations', '===========================', '', 'One folder per section. Each has its own README with the Figma link, sizes and Framer notes.', ''];
    let n = 0;
    for (const p of S.pages) {
      const rows = S.entries.filter(e => e.page === p.id);
      if (!rows.length) continue;
      index.push(p.title);
      for (const e of rows) {
        say('Packing ' + e.title + ' (' + (++n) + ' of ' + S.entries.length + ').');
        files.push(...await bundle(e, p.id + '/' + e.id + '/'));
        index.push('  ' + p.id + '/' + e.id + '/   ' + e.title + (FIGMA_FILE ? '   ' + figmaUrl(e.figma) : ''));
      }
      index.push('');
    }
    files.unshift({ name: 'README.txt', data: index.join('\n') + '\n' });
    await save('airochat-product-animations.zip', await AiroZip.makeZip(files));
  }

  /* ---------- Framer notes ---------- */
  function framerSteps(e) {
    const steps = [];
    if (e.bg.file) steps.push('Add a frame at <b>' + e.bg.w + ' × ' + e.bg.h + '</b>' + (e.radius ? ' with radius <b>' + e.radius + '</b> and clipped content' : '') + ', and set the background WebP as its image fill.');
    else steps.push('Add a frame at <b>' + e.w + ' × ' + e.h + '</b>' + (e.radius ? ' with radius <b>' + e.radius + '</b>' : '') + ' and fill <b>' + (e.bg.flat || '#F5F3EF') + '</b>.');
    const at = e.bg.file && (e.bg.off[0] || e.bg.off[1]) ? ' at x <b>' + e.bg.off[0] + '</b>, y <b>' + e.bg.off[1] + '</b>' : '';
    steps.push('Inside it, Insert, Media, <b>Lottie</b> (or Dot Lottie), upload the file, and size it <b>' + e.w + ' × ' + e.h + '</b>' + at + '.');
    if (e.kind === 'single') steps.push(e.diagram ? 'Use <b>Play once</b> with Loop off for an appear on scroll, then swap to <b>Signal only</b> with Loop on if the diagram should stay alive. <b>Loop</b> does both in one file.' : 'Use <b>Play once</b> with Loop off so it ends on the Figma design, or <b>Loop</b> with Loop on for a section that keeps replaying. The window is there from the first frame, so nothing jumps when it starts.');
    else steps.push('Use <b>All states</b> with Loop on for a section that cycles by itself. If the stepper is clickable, give each step its own state file with Loop off.');
    steps.push('Keep headings and captions as live Framer text. They are not inside the animation.');
    return steps;
  }
  function renderFramer() {
    const ol = $('framer');
    ol.textContent = '';
    for (const s of framerSteps(S.entry)) {
      const li = el('li');
      s.split(/(<b>.*?<\/b>)/).forEach(part => {
        if (part.startsWith('<b>')) li.append(el('b', { text: part.slice(3, -4) })); else if (part) li.append(part);
      });
      ol.append(li);
    }
  }

  /* ---------- wiring ---------- */
  let scrubbing = false;
  function route() {
    selectEntry(decodeURIComponent(location.hash.replace(/^#/, '')));
  }

  function closeMenu() { $('menu').classList.remove('open'); $('moreBtn').setAttribute('aria-expanded', 'false'); }

  async function init() {
    initSaver();

    let manifest;
    try { manifest = JSON.parse(await loadText('manifest.json')); }
    catch (err) { $('title').textContent = 'The animation list did not load'; $('story').textContent = 'Reload the page to try again.'; return; }
    S.pages = manifest.pages; S.entries = manifest.entries;
    $('bgToggle').addEventListener('click', () => { S.showBg = !S.showBg; paintBg(); });
    $('moreBtn').addEventListener('click', ev => { ev.stopPropagation(); const open = !$('menu').classList.contains('open'); $('menu').classList.toggle('open', open); $('moreBtn').setAttribute('aria-expanded', String(open)); });
    $('menu').addEventListener('click', ev => ev.stopPropagation());
    document.addEventListener('click', closeMenu);

    $('playBtn').addEventListener('click', togglePlay);
    const scrub = $('scrub');
    scrub.addEventListener('pointerdown', () => { scrubbing = true; });
    window.addEventListener('pointerup', () => { scrubbing = false; });
    scrub.addEventListener('input', () => seek(+scrub.value));
    $('allBtn').addEventListener('click', () => guard('Packing everything.', downloadAll));
    window.addEventListener('keydown', ev => {
      const t = ev.target;
      if (t && (t.tagName === 'SELECT' || t.tagName === 'BUTTON' || t.tagName === 'A' || (t.tagName === 'INPUT' && t.type !== 'range'))) return;
      if (ev.key === 'Escape') closeMenu();
      else if (ev.key === ' ') { ev.preventDefault(); togglePlay(); }
      else if (ev.key === 'ArrowLeft' && t.tagName !== 'INPUT') seek(Math.round(S.anim ? S.anim.currentFrame : 0) - (ev.shiftKey ? 10 : 1));
      else if (ev.key === 'ArrowRight' && t.tagName !== 'INPUT') seek(Math.round(S.anim ? S.anim.currentFrame : 0) + (ev.shiftKey ? 10 : 1));
    });
    window.addEventListener('resize', fit);
    if ('ResizeObserver' in window) new ResizeObserver(fit).observe($('viewport'));
    window.addEventListener('hashchange', route);
    route();
  }

  init();
})();

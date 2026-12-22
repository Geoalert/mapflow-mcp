// The session widget (PLAN.md 26.9, T3): the MCP Apps view claude.ai and ChatGPT show inline on start-session,
// run and finish. Plain JavaScript, no build step; agent/widget.py inlines it with Leaflet into the ui:// resource.
//
// It speaks JSON-RPC 2.0 with the host over postMessage (MCP Apps 2026-01-26): the host hands it the tool's
// arguments and result, which say the session and the run to show. The rest comes from the demo itself, as on
// the live page (agent.js): the session's state every 2 s while a run runs (10 s otherwise, and not at all while
// the card is out of sight), the run's outlines and the map's tiles. A click on an outline or on the image makes a
// mark for the agent: stored with the session (the agent's next tool call on it gets the marks) and handed to the
// model as context; "Send to the agent" also writes them into the chat.
//
// Hosts mount a new card for every such call, so a card folds into its head line once its session has a newer one
// (the result's _meta numbers the cards, the state counts them): the chat keeps one map open, the latest.
//
// On add-image the card is the upload link's file picker instead (claude.ai's connectors never see chat attachments):
// the file goes straight to the demo, and the card then tells the chat. On list-images it shows the images'
// thumbnails, which come in the result's _meta; on the platform the user's MyImagery, each mosaic with its images'
// previews, a click opening a mosaic's map to pick a session's area on, as select-area's card is (PLAN.md 28.21,
// 28.22), and on list-sessions the user's sessions.
(() => {
  'use strict';

  const CONFIG = JSON.parse(document.getElementById('mapflow-interactive-config').textContent);
  const BASE = CONFIG.base;
  const BRAND = CONFIG.brand || 'Mapflow Interactive', PLATFORM = !!CONFIG.platform; // it names no model (PLAN.md 28.21)
  const PROTOCOL = '2026-01-26';
  const FAST_MS = 2000, SLOW_MS = 10000, FETCH_MS = 20000;
  const CALL_MS = 60000; // a tool the card calls through the host: an area's check reads the images' headers
  const TOUCH_MS = 15000; // a card the user worked in this recently doesn't fold yet
  const GREEN = '#46eb64', BLUE = '#2563eb', RED = '#dc2626', YELLOW = '#ffdc00', ORANGE = '#f97316', CYAN = '#4cc9f0', PURPLE = '#a855f7';
  const MAX_MARKS_SHOWN = 40;
  const enc = encodeURIComponent;
  // Leaflet puts a string tooltip in as HTML: every one is escaped (the security audit, PLAN.md 28.30 item 3).
  const escapeHTML = (s) => String(s).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const $ = (sel) => document.querySelector(sel);

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    }
    for (const c of children.flat()) if (c !== null && c !== undefined) node.append(c);
    return node;
  }

  const fmt = (v, digits = 2) => (v === null || v === undefined ? '–' : (+v).toFixed(digits));
  const scaleText = (s) => (s === 1 ? 'native' : s < 1 ? `÷${1 / s}` : `×${s}`);
  const px = (p) => `(${Math.round(p[0])}, ${Math.round(p[1])})`;
  const gsdText = (g) => (g >= 1 ? `${fmt(g, 1)} m/px` : `${Math.round(g * 100)} cm/px`);
  const plural = (n, word) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
  const when = (iso) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso
      : d.toLocaleString([], {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
  };

  // A tool's answer to a call the card made through the host: its JSON, or {error}.
  function callData(r) {
    const text = ((r && r.content) || []).find((c) => c.type === 'text');
    if (r && r.isError) return {error: text ? text.text : 'the tool failed'};
    if (r && r.structuredContent) return r.structuredContent;
    try { return JSON.parse(text.text); } catch (_) { return {error: 'an answer the card can’t read'}; }
  }

  // --- A mosaic's thumbnail: its map layer, as Mapflow renders it -------------------------
  //
  // The layer's tiles at the zoom where the mosaic's bounds fit a square of 256 px, placed around its centre, with its
  // outline over them; positions are in percent of the square, so the picture fills whatever square holds it.

  const THUMB = 256;
  function worldPx(lon, lat, z) {
    const k = 256 * 2 ** z, sin = Math.sin(Math.max(-85.05, Math.min(85.05, lat)) * Math.PI / 180);
    return [(lon + 180) / 360 * k, (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * k];
  }
  function footprintRings(g) {
    if (!g) return null;
    if (g.type === 'Polygon') return [g.coordinates[0]];
    if (g.type === 'MultiPolygon') return g.coordinates.map((p) => p[0]);
    return null;
  }
  function mosaicThumb(m) {
    const box = el('div', {class: 'm-thumb'});
    const b = m.bounds;
    if (!b) return box;
    let z = 22;
    for (; z > 0; z--) {
      const [x0, y0] = worldPx(b[0], b[3], z), [x1, y1] = worldPx(b[2], b[1], z);
      if (x1 - x0 <= THUMB * 0.9 && y1 - y0 <= THUMB * 0.9) break;
    }
    // The square shows `view` world px (the zoom's steps would leave the mosaic as small as half of it).
    const [x0, y0] = worldPx(b[0], b[3], z), [x1, y1] = worldPx(b[2], b[1], z);
    const view = Math.min(THUMB, Math.max(THUMB / 2, Math.max(x1 - x0, y1 - y0) / 0.9));
    const left = (x0 + x1 - view) / 2, top = (y0 + y1 - view) / 2, n = 2 ** z;
    const pct = (v) => `${(100 * v / view).toFixed(3)}%`;
    if (m.tile_url) {
      for (let ty = Math.floor(top / 256); ty * 256 < top + view; ty++) {
        for (let tx = Math.floor(left / 256); tx * 256 < left + view; tx++) {
          if (ty < 0 || ty >= n) continue;
          const src = m.tile_url.replace('{z}', z).replace('{x}', ((tx % n) + n) % n).replace('{y}', ty)
            .replace('{s}', 'a');
          box.append(el('img', {src, alt: '', loading: 'lazy', onerror: (e) => e.target.remove(),
                                style: `left:${pct(tx * 256 - left)};top:${pct(ty * 256 - top)};width:${pct(256)};`
                                  + `height:${pct(256)}`}));
        }
      }
    }
    const rings = footprintRings(m.footprint) || [[[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]]];
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${view.toFixed(1)} ${view.toFixed(1)}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', rings.map((ring) => `M${ring.map(([lon, lat]) => {
      const [x, y] = worldPx(lon, lat, z);
      return `${(x - left).toFixed(1)},${(y - top).toFixed(1)}`;
    }).join('L')}Z`).join(''));
    svg.append(path);
    box.append(svg);
    return box;
  }

  // On the platform the session's data opens for the card's key, which the result's _meta brings (PLAN.md 28.30
  // item 3; 24 hours): every request to it carries the key. Off the platform there is none.
  function authed(url) {
    const key = W.shown && W.shown.key;
    return key && W.sid && url.startsWith(`${BASE}/agent/${enc(W.sid)}/`)
      ? `${url}${url.includes('?') ? '&' : '?'}k=${enc(key)}` : url;
  }

  async function fetchJSON(url, options = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_MS);
    url = authed(url);
    try {
      const r = await fetch(url, {cache: 'no-store', ...options, signal: ctrl.signal});
      let body = null;
      try { body = await r.json(); } catch (_) { /* not JSON */ }
      if (!r.ok) throw new Error((body && body.detail) || `HTTP ${r.status}`);
      return body;
    } catch (e) {
      throw new Error(e.name === 'AbortError' ? 'no answer from the server' : e.message);
    } finally {
      clearTimeout(timer);
    }
  }

  // --- The host: JSON-RPC 2.0 over postMessage ---------------------------------------

  const host = (() => {
    let nextId = 1;
    const pending = new Map();
    const handlers = {};
    const post = (message) => window.parent.postMessage({jsonrpc: '2.0', ...message}, '*');

    function request(method, params, timeoutMs = 15000) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method}: no answer`)); }, timeoutMs);
        pending.set(id, {resolve, reject, timer});
        post({id, method, params});
      });
    }

    window.addEventListener('message', (event) => {
      if (event.source !== window.parent) return;
      const m = event.data;
      if (!m || m.jsonrpc !== '2.0') return;
      if (m.method === undefined) { // an answer to one of ours
        const p = pending.get(m.id);
        if (!p) return;
        pending.delete(m.id);
        clearTimeout(p.timer);
        if (m.error) p.reject(new Error(m.error.message || 'error')); else p.resolve(m.result || {});
        return;
      }
      const fn = handlers[m.method];
      let result = {};
      try { if (fn) result = fn(m.params || {}) || {}; } catch (e) { console.error(e); }
      if (m.id === undefined) return; // a notification
      if (fn || m.method === 'ping') post({id: m.id, result});
      else post({id: m.id, error: {code: -32601, message: `Method not found: ${m.method}`}});
    });

    return {
      request,
      notify: (method, params) => post({method, params}),
      on: (method, fn) => { handlers[method] = fn; },
    };
  })();

  // --- What the card shows ------------------------------------------------------------

  const W = {
    context: {},       // the host's context: theme, display mode, sizes, the tool
    capabilities: {},  // what the host can do
    hostInfo: {},      // its name and version
    args: null,        // the tool's arguments
    data: null,        // the tool's JSON
    shown: null,       // {tool, sid, run, card} from the result's _meta
    tool: null, sid: null, run: null, card: null,
    state: null, picked: null, sent: new Set(),
    folded: false,     // folded into its head line: the session has a newer card
    opened: false,     // the user opened it again
  };
  let lastTouch = 0;

  function toolName() {
    if (W.shown && W.shown.tool) return W.shown.tool;
    const info = W.context.toolInfo && W.context.toolInfo.tool;
    if (info && info.name) return info.name;
    const d = W.data || {}, a = W.args || {};
    if ('sessions' in d && 'models' in d) return 'list-sessions';
    if (('images' in d && 'models' in d) || 'mosaics' in d) return 'list-images';
    if ('whole' in d && 'area' in d) return 'select-area';
    if ('upload' in d && 'mosaic' in d) return 'upload-image';
    if ('upload' in d && 'upload_url' in d && 'limits' in d && !('mosaic' in d)) return 'import-layer';
    if ('upload_url' in d || 'folder' in d || 'job' in d) return 'add-image';
    if ('scales' in d || ('image' in a && !('sid' in a))) return 'start-session';
    if ('summary' in d || 'summary' in a) return 'finish';
    return 'run';
  }

  // The session ID the pages take: the result's _meta has it; the JSON and the arguments name the session by its
  // handle (s4), so without _meta it comes from the live page's link.
  const FULL_SID = /^[A-Za-z0-9_-]{22}$/;
  function sidOf() {
    if (W.shown && W.shown.sid) return W.shown.sid;
    const link = W.data && typeof W.data.live_url === 'string' && W.data.live_url.match(/\/agent\/([A-Za-z0-9_-]{22})$/);
    if (link) return link[1];
    for (const v of [W.data && W.data.sid, W.args && W.args.sid]) if (typeof v === 'string' && FULL_SID.test(v)) return v;
    return null;
  }

  function bind() {
    // Answers from before PLAN.md 28.30 item 8 name their tool in snake_case (start_session).
    W.tool = String(toolName()).replace(/_/g, '-');
    if (W.tool === 'add-image' || W.tool === 'upload-image') { intake.show(); return; }
    if (W.tool === 'import-layer' && ((W.shown && W.shown.upload) || (W.data && W.data.upload))) { layerIntake.show(); return; }
    if (W.tool === 'list-images' || W.tool === 'list-sessions' || W.tool === 'list-mosaics') { gallery.show(); return; }
    if (W.tool === 'select-area') { picker.fromResult(); return; }
    W.sid = sidOf();
    W.run = (W.shown && W.shown.run) || (W.tool !== 'start-session' && W.data && W.data.run) || null;
    W.card = (W.shown && W.shown.card) || null; // results from before cards were numbered never fold
    if (cards && W.sid && W.card) cards.postMessage({sid: W.sid, card: W.card});
    if (W.sid) poll.start();
    else if (W.data) message(W.data.error ? `The tool failed: ${W.data.error}` : 'No session to show.');
  }

  function parseResult(result) {
    W.shown = (result._meta && result._meta['mapflow-interactive/widget']) || null;
    if (result.structuredContent) return result.structuredContent;
    const text = (result.content || []).find((c) => c.type === 'text');
    if (!text) return {};
    try { return JSON.parse(text.text); } catch (_) { return result.isError ? {error: text.text} : {}; }
  }

  // The run the map shows: the one clicked, else the card's own (following pending edits based on it;
  // start-session follows the latest run, finish the finished one).
  function shownRun() {
    const runs = (W.state && W.state.runs) || [];
    if (!runs.length) return null;
    const find = (id) => runs.find((r) => r.run === id);
    const pendingRun = W.state && W.state.pending ? find(W.state.pending.run) : null;
    if (W.picked && find(W.picked)) return find(W.picked);
    if (W.tool === 'finish') {
      const f = W.state.finished;
      return find(W.run) || (f && find(f.run)) || runs[runs.length - 1];
    }
    if ((W.tool === 'run' || W.tool === 'run-mapflow-model' || W.tool === 'import-layer') && W.run) {
      if (pendingRun && W.state.pending.base === W.run) return pendingRun;
      return find(W.run) || runs[runs.length - 1];
    }
    return runs[runs.length - 1];
  }

  // --- Polling the demo ---------------------------------------------------------------

  const poll = (() => {
    let timer = null, busy = false, started = false, stopped = false, visible = true;

    async function tick() {
      timer = null;
      if (stopped || !visible) return;
      busy = true;
      try {
        W.state = await fetchJSON(`${BASE}/agent/${enc(W.sid)}/state`);
        message(null);
        render();
      } catch (e) {
        message(`Could not reach the server: ${e.message}. Retrying…`);
      }
      busy = false;
      schedule();
    }

    // A folded card has nothing more to show once its run is done, unless it still owes the model a context update.
    function schedule() {
      if (stopped || timer || busy || !visible) return;
      const running = W.state && W.state.runs.some((r) => r.status === 'running');
      if (W.folded && !running && !(contextOwner && pending().length)) return;
      timer = setTimeout(tick, !W.state || running ? FAST_MS : SLOW_MS);
    }

    // Out of sight (scrolled away in the chat, or the tab hidden), the card stops asking.
    function setVisible(v) {
      visible = v && document.visibilityState !== 'hidden';
      if (!visible && timer) { clearTimeout(timer); timer = null; }
      if (visible && started && !timer && !busy) tick();
    }
    document.addEventListener('visibilitychange', () => setVisible(true));
    if ('IntersectionObserver' in window) {
      new IntersectionObserver((entries) => setVisible(entries.some((e) => e.isIntersecting))).observe($('#app'));
    }

    return {
      start() { if (!started) { started = true; tick(); } },
      now() { if (timer) { clearTimeout(timer); timer = null; } if (!busy) tick(); },
      stop() { stopped = true; if (timer) clearTimeout(timer); },
    };
  })();

  // --- The map & Visual QA toolbar ----------------------------------------------------

  const CLASS_PALETTE = ['#46eb64', '#4cc9f0', '#f59e0b', '#a855f7', '#ec4899', '#14b8a6', '#f97316', '#84cc16',
                         '#38bdf8', '#e879f9'];
  let map = null, Z = 0, layers = null, runKey = '', outlines = new Map(), outlineMeta = new Map(), runDetections = [], imageBounds = null, imageWidth = 0;
  let regionMode = false, suppressClickUntil = 0;
  const qa = {
    colorBy: 'status',
    showRemoved: true,
    outlinesVisible: true,
    runData: null,
    classColors: new Map(),
    classCounts: [],
    areaStats: null,
    scoreCount: 0,
    diffCounts: {added: 0, removed: 0, unchanged: 0},
    runsSig: '',
  };

  function zoomMax(w, h) { let z = 0; while ((256 << z) < Math.max(w, h)) z++; return z; }
  const unproject = (x, y) => map.unproject([x, y], Z);
  const project = (latlng) => { const p = map.project(latlng, Z); return [p.x, p.y]; };
  const boxBounds = (b) => L.latLngBounds(unproject(b[0], b[3]), unproject(b[2], b[1]));
  const rings = (outline) => outline.map((polygon) => polygon.map((ring) => ring.map(([x, y]) => unproject(x, y))));
  const fullscreen = () => W.context.displayMode === 'fullscreen';

  function areaValue(d) {
    if (d.area_m2 !== null && d.area_m2 !== undefined) return Number(d.area_m2);
    if (d.area_px !== null && d.area_px !== undefined) return Number(d.area_px);
    if (Array.isArray(d.box) && d.box.length === 4) {
      return Math.max(0, (d.box[2] - d.box[0]) * (d.box[3] - d.box[1]));
    }
    return 0;
  }

  function formatArea(d) {
    if (d.area_m2 !== null && d.area_m2 !== undefined) {
      const v = Number(d.area_m2);
      return `${v >= 100 ? Math.round(v).toLocaleString('en-US') : fmt(v, 1)} m²`;
    }
    const v = areaValue(d);
    return `${Math.round(v).toLocaleString('en-US')} px`;
  }

  function formatAreaStat(v, unit) {
    if (unit === 'm²') return `${v >= 100 ? Math.round(v).toLocaleString('en-US') : fmt(v, 1)} m²`;
    return `${Math.round(v).toLocaleString('en-US')} px`;
  }

  function confidenceColor(score) {
    const t = Math.max(0, Math.min(1, Number(score)));
    const [r0, g0, b0, r1, g1, b1, u] = t <= 0.5
      ? [239, 68, 68, 245, 158, 11, t * 2]
      : [245, 158, 11, 34, 197, 94, (t - 0.5) * 2];
    const r = Math.round(r0 + (r1 - r0) * u);
    const g = Math.round(g0 + (g1 - g0) * u);
    const b = Math.round(b0 + (b1 - b0) * u);
    return `rgb(${r}, ${g}, ${b})`;
  }

  function computeRunMeta(data) {
    const dets = (data && data.detections) || [];
    const removed = (data && data.removed) || [];
    let added = 0, unchanged = 0, scoreCount = 0;
    const labelMap = new Map();
    const areas = [];
    let hasM2 = false;
    for (const d of dets) {
      if (d.made) added++;
      else unchanged++;
      if (d.score !== null && d.score !== undefined && Number.isFinite(Number(d.score))) scoreCount++;
      const lbl = d.label || 'object';
      labelMap.set(lbl, (labelMap.get(lbl) || 0) + 1);
      if (d.area_m2 !== null && d.area_m2 !== undefined) hasM2 = true;
      areas.push(areaValue(d));
    }
    qa.diffCounts = {added, removed: removed.length, unchanged};
    qa.scoreCount = scoreCount;
    qa.classCounts = [...labelMap.entries()].sort((a, b) => b[1] - a[1]);
    qa.classColors = new Map();
    qa.classCounts.forEach(([lbl], idx) => qa.classColors.set(lbl, CLASS_PALETTE[idx % CLASS_PALETTE.length]));
    if (areas.length) {
      areas.sort((a, b) => a - b);
      const mid = areas[Math.floor(areas.length / 2)];
      const largeThr = mid * 2;
      const hugeThr = mid * 3.5;
      let oversized = 0;
      if (mid > 0) for (const a of areas) if (a > hugeThr) oversized++;
      qa.areaStats = {unit: hasM2 ? 'm²' : 'px', median: mid, largeThr, hugeThr, oversized};
    } else {
      qa.areaStats = null;
    }
  }

  function styleForDetection(d) {
    if (qa.colorBy === 'class') {
      const c = qa.classColors.get(d.label || 'object') || GREEN;
      return {color: c, weight: 2, dashArray: null, fillColor: c, fillOpacity: 0.12};
    }
    if (qa.colorBy === 'confidence') {
      if (d.score !== null && d.score !== undefined && Number.isFinite(Number(d.score))) {
        const c = confidenceColor(d.score);
        return {color: c, weight: 2, dashArray: null, fillColor: c, fillOpacity: 0.16};
      }
      return {color: '#94a3b8', weight: 1.5, dashArray: '3 3', fillColor: '#94a3b8', fillOpacity: 0.08};
    }
    if (qa.colorBy === 'area') {
      const a = areaValue(d);
      if (qa.areaStats && qa.areaStats.median > 0) {
        if (a > qa.areaStats.hugeThr) return {color: '#f43f5e', weight: 3, dashArray: null, fillColor: '#f43f5e', fillOpacity: 0.26};
        if (a > qa.areaStats.largeThr) return {color: '#f59e0b', weight: 2.3, dashArray: null, fillColor: '#f59e0b', fillOpacity: 0.16};
      }
      return {color: '#38bdf8', weight: 1.8, dashArray: null, fillColor: '#38bdf8', fillOpacity: 0.08};
    }
    if (d.made) return {color: CYAN, weight: 2.4, dashArray: null, fillColor: CYAN, fillOpacity: 0.14};
    return {color: GREEN, weight: 2, dashArray: null, fillColor: GREEN, fillOpacity: 0.08};
  }

  function showTooltip(d, isRemoved, evt) {
    const tip = $('#w-tooltip'), wrap = $('.w-map-wrap');
    if (!tip || !wrap || !qa.outlinesVisible) return;
    const tag = isRemoved ? ' (removed)' : d.made ? ` (${d.made})` : '';
    const parts = [
      `<b>#${escapeHTML(d.id)}${escapeHTML(tag)}</b>`,
      escapeHTML(d.label || 'object'),
      escapeHTML(formatArea(d)),
    ];
    if (d.score !== null && d.score !== undefined && Number.isFinite(Number(d.score))) {
      parts.push(`score ${escapeHTML(fmt(d.score, 2))}`);
    }
    tip.innerHTML = parts.join(' · ');
    tip.hidden = false;
    const oe = evt && evt.originalEvent;
    if (oe) {
      const rect = wrap.getBoundingClientRect();
      const x = oe.clientX - rect.left + 12;
      const y = oe.clientY - rect.top - 28;
      const maxX = Math.max(8, rect.width - tip.offsetWidth - 8);
      const maxY = Math.max(8, rect.height - tip.offsetHeight - 8);
      tip.style.left = `${Math.max(8, Math.min(x, maxX))}px`;
      tip.style.top = `${Math.max(8, Math.min(y < 8 ? oe.clientY - rect.top + 14 : y, maxY))}px`;
    }
  }

  function hideTooltip() {
    const tip = $('#w-tooltip');
    if (tip) tip.hidden = true;
  }

  function syncLayerVisibility() {
    if (!map || !layers) return;
    if (qa.outlinesVisible) {
      if (!map.hasLayer(layers.runs)) layers.runs.addTo(map);
      if (qa.showRemoved && !map.hasLayer(layers.removed)) layers.removed.addTo(map);
      else if (!qa.showRemoved && map.hasLayer(layers.removed)) map.removeLayer(layers.removed);
    } else {
      if (map.hasLayer(layers.runs)) map.removeLayer(layers.runs);
      if (map.hasLayer(layers.removed)) map.removeLayer(layers.removed);
      hideTooltip();
    }
  }

  function setOutlinesVisible(visible) {
    qa.outlinesVisible = !!visible;
    syncLayerVisibility();
    updateQaButtons();
    updateLegend();
  }

  function swatch(color, dashed = false) {
    return el('span', {class: `w-swatch${dashed ? ' dashed' : ''}`, style: `color:${color};background:${color}33`});
  }

  function updateLegend() {
    const legend = $('#w-legend');
    if (!legend) return;
    const data = qa.runData;
    if (!data) { legend.hidden = true; return; }
    legend.hidden = false;
    if (!qa.outlinesVisible) {
      legend.replaceChildren(el('span', {text: `${data.run}: outlines hidden · press or release Space to restore`}));
      return;
    }
    const n = data.detections.length;
    if (qa.colorBy === 'status') {
      const {added, removed, unchanged} = qa.diffCounts;
      if (added || removed) {
        legend.replaceChildren(
          el('span', {text: `${data.run}: ${n} outlines`}),
          el('span', {}, swatch(CYAN), `+${added} added`),
          el('span', {}, swatch(RED, true), `-${removed} removed`),
          el('span', {}, swatch(GREEN), `${unchanged} unchanged`),
        );
      } else {
        legend.replaceChildren(
          el('span', {}, swatch(GREEN), `${data.run}: ${n} outlines · click to select · Space to peek`),
        );
      }
      return;
    }
    if (qa.colorBy === 'class') {
      const items = qa.classCounts.slice(0, 6).map(([lbl, cnt]) => el('span', {},
        swatch(qa.classColors.get(lbl) || GREEN), `${lbl} (${cnt})`));
      if (qa.classCounts.length > 6) items.push(el('span', {text: `+${qa.classCounts.length - 6} more`}));
      legend.replaceChildren(el('span', {text: `${data.run} · Class:`}), ...items);
      return;
    }
    if (qa.colorBy === 'confidence') {
      if (qa.scoreCount > 0) {
        legend.replaceChildren(
          el('span', {text: `${data.run} · Confidence:`}),
          el('span', {text: '0.0'}),
          el('span', {class: 'w-grad'}),
          el('span', {text: `1.0 (${qa.scoreCount}/${n} scored)`}),
        );
      } else {
        legend.replaceChildren(el('span', {text: `${data.run} · Confidence: no scores in this run`}));
      }
      return;
    }
    if (qa.colorBy === 'area') {
      const st = qa.areaStats;
      if (st && st.median > 0) {
        legend.replaceChildren(
          el('span', {text: `${data.run} · Area (med ${formatAreaStat(st.median, st.unit)}):`}),
          el('span', {}, swatch('#38bdf8'), 'normal'),
          el('span', {}, swatch('#f59e0b'), `>${formatAreaStat(st.largeThr, st.unit)}`),
          el('span', {}, swatch('#f43f5e'), `${st.oversized} oversized (>${formatAreaStat(st.hugeThr, st.unit)})`),
        );
      } else {
        legend.replaceChildren(el('span', {text: `${data.run} · Area: ${n} outlines`}));
      }
    }
  }

  function updateQaButtons() {
    const remBtn = $('#w-toggle-removed');
    if (remBtn) {
      const nRem = qa.diffCounts.removed;
      remBtn.hidden = !nRem;
      remBtn.classList.toggle('active', qa.showRemoved);
      remBtn.setAttribute('aria-pressed', String(qa.showRemoved));
      remBtn.textContent = qa.showRemoved ? `Hide removed (-${nRem})` : `Show removed (-${nRem})`;
    }
    const outBtn = $('#w-toggle-outlines');
    if (outBtn) {
      outBtn.classList.toggle('active', qa.outlinesVisible);
      outBtn.setAttribute('aria-pressed', String(qa.outlinesVisible));
      outBtn.replaceChildren(
        qa.outlinesVisible ? 'Outlines' : 'Outlines: off',
        el('span', {class: 'w-kbd', text: 'Space'}),
      );
    }
    const colorSel = $('#w-color-by');
    if (colorSel && colorSel.value !== qa.colorBy) colorSel.value = qa.colorBy;
  }

  function renderQaBar(run) {
    const bar = $('#w-qa');
    if (!bar) return;
    const runs = (W.state && W.state.runs) || [];
    bar.hidden = !runs.length;
    if (bar.hidden) return;
    const sel = $('#w-run-select');
    const sig = runs.map((r) => `${r.run}:${r.count}:${r.kind || ''}:${r.status}`).join('|');
    if (sel && sig !== qa.runsSig) {
      qa.runsSig = sig;
      sel.replaceChildren(...runs.map((r) => {
        const tag = r.kind === 'edit' ? ', edit' : r.kind === 'import' ? ', import' : '';
        return el('option', {value: r.run, text: `${r.run} (${r.count}${tag})`});
      }));
    }
    if (sel && run && sel.value !== run.run) sel.value = run.run;
    updateQaButtons();
  }

  function setRegionMode(on) {
    regionMode = !!on;
    const btn = $('#w-region-btn');
    if (btn) {
      btn.classList.toggle('active', regionMode);
      btn.setAttribute('aria-pressed', regionMode ? 'true' : 'false');
      btn.textContent = regionMode ? 'Cancel region' : '▢ Region box';
    }
    if (map) {
      map.getContainer().classList.toggle('drawing', regionMode);
      if (regionMode) map.dragging.disable();
      else if (!map._rsTouch || fullscreen()) map.dragging.enable();
    }
  }
  function ensureMap(info) {
    if (map || !info || !info.width) return;
    Z = zoomMax(info.width, info.height);
    imageWidth = info.width;
    const touch = 'ontouchstart' in window;
    // zoomSnap 0: the fitted view fills the map's width exactly; the buttons still zoom in half steps.
    // boxZoom: false so Shift-drag performs outline multi-select instead of zooming.
    map = L.map('w-map', {crs: L.CRS.Simple, minZoom: -2, maxZoom: Z + 3, zoomSnap: 0, zoomDelta: 0.5,
                          preferCanvas: true, attributionControl: false, boxZoom: false,
                          scrollWheelZoom: fullscreen(), dragging: !touch || fullscreen()});
    map._rsTouch = touch;
    const bounds = imageBounds = L.latLngBounds(unproject(0, info.height), unproject(info.width, 0));
    L.tileLayer(authed(`${BASE}/agent/${enc(W.sid)}/view/{z}/{x}/{y}.jpg?v=${info.version}`), {
      tileSize: 256, minZoom: -2, maxZoom: Z + 3, minNativeZoom: 0, maxNativeZoom: Z, bounds, noWrap: true,
    }).addTo(map);
    modeShown = fullscreen();
    fit();
    map.setMaxBounds(bounds.pad(0.5));
    map.on('resize', refit);
    const container = map.getContainer();
    for (const type of ['pointerdown', 'wheel', 'keydown']) {
      container.addEventListener(type, () => { autoFit = false; }, {passive: true});
    }
    container.addEventListener('mouseleave', hideTooltip);
    layers = {aoi: L.layerGroup().addTo(map), removed: L.layerGroup().addTo(map), runs: L.layerGroup().addTo(map),
              examples: L.layerGroup().addTo(map), marks: L.layerGroup().addTo(map), wand: L.layerGroup().addTo(map)};

    // Shift-drag box multi-select & Region box drag-to-draw on the Leaflet map
    let dragKind = null, dragStart = null, dragLast = null, dragRect = null;
    container.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const kind = regionMode ? 'region' : (e.shiftKey ? 'select' : null);
      if (!kind) return;
      e.preventDefault();
      e.stopPropagation();
      dragKind = kind;
      if (container.setPointerCapture) {
        try { container.setPointerCapture(e.pointerId); } catch (_) { /* synthetic events */ }
      }
      map.dragging.disable();
      dragStart = dragLast = map.mouseEventToLatLng(e);
      const color = kind === 'region' ? PURPLE : CYAN;
      dragRect = L.rectangle(L.latLngBounds(dragStart, dragLast), {
        color, weight: 2, dashArray: '5 4', fillColor: color, fillOpacity: 0.16, interactive: false,
      }).addTo(map);
    }, {capture: true});

    container.addEventListener('pointermove', (e) => {
      if (!dragStart || !dragRect) return;
      dragLast = map.mouseEventToLatLng(e);
      dragRect.setBounds(L.latLngBounds(dragStart, dragLast));
    });

    const finishDrag = (e) => {
      if (!dragStart) return;
      if (e && e.type === 'pointerup') dragLast = map.mouseEventToLatLng(e);
      const kind = dragKind;
      const a = map.latLngToContainerPoint(dragStart);
      const b = map.latLngToContainerPoint(dragLast);
      const llBounds = L.latLngBounds(dragStart, dragLast);
      dragKind = null;
      dragStart = null;
      dragLast = null;
      if (dragRect) { dragRect.remove(); dragRect = null; }
      if (!regionMode && (!map._rsTouch || fullscreen())) map.dragging.enable();
      if (Math.abs(a.x - b.x) < 4 || Math.abs(a.y - b.y) < 4) return;
      suppressClickUntil = Date.now() + 250;
      const p1 = project(llBounds.getNorthWest()), p2 = project(llBounds.getSouthEast());
      const bx0 = Math.min(p1[0], p2[0]), bx1 = Math.max(p1[0], p2[0]);
      const by0 = Math.min(p1[1], p2[1]), by1 = Math.max(p1[1], p2[1]);
      if (kind === 'select') {
        let added = 0;
        for (const [id, meta] of outlineMeta) {
          const [cx, cy] = meta.center;
          if (cx >= bx0 && cx <= bx1 && cy >= by0 && cy <= by1) {
            if (!draft.dets.includes(id)) { draft.dets.push(id); added++; }
          }
        }
        if (added > 0) {
          styleMarked();
          renderDraft();
          renderMarks();
          micro.updateBar();
        }
      } else if (kind === 'region') {
        const cx0 = Math.round(Math.max(0, Math.min(info.width, bx0)) * 10) / 10;
        const cy0 = Math.round(Math.max(0, Math.min(info.height, by0)) * 10) / 10;
        const cx1 = Math.round(Math.max(0, Math.min(info.width, bx1)) * 10) / 10;
        const cy1 = Math.round(Math.max(0, Math.min(info.height, by1)) * 10) / 10;
        setRegionMode(false);
        if (cx1 - cx0 >= 1 && cy1 - cy0 >= 1) {
          draft.region = [cx0, cy0, cx1, cy1];
          styleMarked();
          renderDraft();
          renderMarks();
          const inp = $('#w-feedback-text');
          if (inp) inp.focus();
        }
      }
    };
    container.addEventListener('pointerup', finishDrag);
    container.addEventListener('pointercancel', finishDrag);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && regionMode) setRegionMode(false); });
    map.on('click', (e) => {
      if (regionMode || Date.now() < suppressClickUntil) return;
      const [x, y] = project(e.latlng);
      if (x < 0 || y < 0 || x > info.width || y > info.height) return;
      if (micro.wandMode) { micro.previewWand(Math.round(x), Math.round(y)); return; }
      toggleDraftPoint(Math.round(x), Math.round(y));
    });
  }

  // Inline, the map shows the image's centre with the image's width filling the card (an aerial image is rarely as
  // wide as the card, so the whole of it would be small); full screen shows the whole image. The map keeps that fit
  // at whatever size the host gives the frame (claude.ai resizes its full-screen panel in steps after answering),
  // until the user zooms or drags; a new display mode fits again.
  let modeShown = null, fitTimer = null, autoFit = true;
  function fit() {
    const width = map.getSize().x;
    if (fullscreen() || !width) map.fitBounds(imageBounds, {animate: false});
    else map.setView(imageBounds.getCenter(), Z + Math.log2(width / imageWidth), {animate: false});
  }
  const refit = () => { if (autoFit) fit(); };
  function applyDisplayMode() {
    document.documentElement.classList.toggle('fullscreen', fullscreen());
    const button = $('#w-full');
    if (button) button.textContent = fullscreen() ? 'Exit full screen' : 'Full screen';
    picker.displayMode();
    if (!map) return;
    if (fullscreen()) { map.scrollWheelZoom.enable(); map.dragging.enable(); } else {
      map.scrollWheelZoom.disable();
      if (map._rsTouch) map.dragging.disable();
    }
    if (modeShown !== null && modeShown !== fullscreen()) autoFit = true;
    modeShown = fullscreen();
    clearTimeout(fitTimer);
    fitTimer = setTimeout(() => {
      map.invalidateSize();
      refit();
    }, 100);
  }

  function drawExamples() {
    layers.examples.clearLayers();
    layers.aoi.clearLayers();
    const aoi = W.state.intent.aoi_px;
    if (aoi) {
      L.polygon(aoi.map(([x, y]) => unproject(x, y)), {color: YELLOW, weight: 2, dashArray: '6 6', fill: false,
                                                       interactive: false}).addTo(layers.aoi);
    }
    for (const e of W.state.examples) {
      const style = {color: e.sign > 0 ? BLUE : RED, weight: 3, fill: false, interactive: false};
      if (e.point_px) L.circleMarker(unproject(...e.point_px), {...style, radius: 5}).addTo(layers.examples);
      else if (e.polygon_px) L.polygon(e.polygon_px.map(([x, y]) => unproject(x, y)), style).addTo(layers.examples);
      else if (e.box) L.rectangle(boxBounds(e.box), style).addTo(layers.examples);
    }
  }

  async function drawRun(run) {
    if (!run) {
      layers.runs.clearLayers();
      layers.removed.clearLayers();
      outlines = new Map();
      outlineMeta = new Map();
      runDetections = [];
      qa.runData = null;
      qa.diffCounts = {added: 0, removed: 0, unchanged: 0};
      runKey = '';
      micro.onDetectionsLoaded(null, []);
      updateQaButtons();
      updateLegend();
      return;
    }
    const pendingEdits = W.state && W.state.pending ? W.state.pending.edits : 0;
    const key = `${run.run}|${run.status}|${run.count}|${run.tiles_done}|${pendingEdits}`;
    if (key === runKey) return;
    runKey = key;
    let data;
    try {
      data = await fetchJSON(`${BASE}/agent/${enc(W.sid)}/runs/${enc(run.run)}.json`);
    } catch (_) { runKey = ''; return; }
    if (shownRun() && shownRun().run !== run.run) return; // another run was picked meanwhile
    qa.runData = data;
    computeRunMeta(data);
    layers.runs.clearLayers();
    layers.removed.clearLayers();
    outlines = new Map();
    outlineMeta = new Map();
    runDetections = data.detections || [];
    draft.dets = [];
    hideTooltip();
    for (const d of (data.removed || [])) {
      const options = {color: RED, weight: 2, dashArray: '5 4', fillColor: RED, fillOpacity: 0.14,
                       bubblingMouseEvents: false};
      const layer = d.outline ? L.polygon(rings(d.outline), options) : L.rectangle(boxBounds(d.box), options);
      layer.on('mouseover', (e) => showTooltip(d, true, e));
      layer.on('mousemove', (e) => showTooltip(d, true, e));
      layer.on('mouseout', hideTooltip);
      layer.addTo(layers.removed);
    }
    for (const d of runDetections) {
      addOutlineLayer(d);
    }
    micro.onDetectionsLoaded(run, runDetections);
    syncLayerVisibility();
    styleMarked();
    renderDraft();
    renderMarks();
    updateQaButtons();
    updateLegend();
  }

  function addOutlineLayer(d) {
    const options = {...styleForDetection(d), opacity: 1, bubblingMouseEvents: false};
    const layer = d.outline ? L.polygon(rings(d.outline), options) : L.rectangle(boxBounds(d.box), options);
    layer.on('click', () => {
      if (micro.wandMode || regionMode || Date.now() < suppressClickUntil) return;
      toggleDraftDet(d.id);
    });
    layer.on('mouseover', (e) => showTooltip(d, false, e));
    layer.on('mousemove', (e) => showTooltip(d, false, e));
    layer.on('mouseout', hideTooltip);
    layer.addTo(layers.runs);
    outlines.set(d.id, {layer, det: d});
    if (Array.isArray(d.box) && d.box.length === 4) {
      outlineMeta.set(d.id, {box: d.box, center: [(d.box[0] + d.box[2]) / 2, (d.box[1] + d.box[3]) / 2]});
    }
    return layer;
  }

  // --- Marks: click points + multi-select objects with free-form feedback -------------

  const marks = () => (W.state && W.state.marks) || [];
  const pending = () => marks().filter((m) => !m.seen);
  const draft = {dets: [], points: [], region: null, scope: 'local'};
  const markOf = (detId) => marks().find((m) => (m.kind === 'wrong' && m.det === detId)
    || (m.kind === 'objects' && Array.isArray(m.dets) && m.dets.includes(detId)));

  function setDraftScope(scope) {
    draft.scope = scope === 'pattern' ? 'pattern' : 'local';
    renderDraft();
  }

  function toggleDraftDet(detId) {
    const i = draft.dets.indexOf(detId);
    if (i >= 0) draft.dets.splice(i, 1);
    else draft.dets.push(detId);
    styleMarked();
    renderDraft();
    renderMarks();
    micro.updateBar();
  }

  function toggleDraftPoint(x, y) {
    draft.points.push([x, y]);
    styleMarked();
    renderDraft();
    renderMarks();
  }

  function removeDraftPoint(index) {
    if (index >= 0 && index < draft.points.length) draft.points.splice(index, 1);
    styleMarked();
    renderDraft();
    renderMarks();
  }

  function clearDraft() {
    draft.dets = [];
    draft.points = [];
    draft.region = null;
    draft.scope = 'local';
    const inp = $('#w-feedback-text');
    if (inp) inp.value = '';
    styleMarked();
    renderDraft();
    renderMarks();
    micro.updateBar();
  }

  function styleMarked() {
    const selectedSet = new Set(draft.dets);
    const droppedSet = micro.filterDroppedSet();
    const activeSuspect = micro.activeSuspectId();
    for (const [id, entry] of outlines) {
      const {layer, det} = entry;
      if (selectedSet.has(id)) {
        layer.setStyle({color: CYAN, weight: 3.5, dashArray: null, fillColor: CYAN, fillOpacity: 0.34, opacity: 1});
      } else if (activeSuspect && activeSuspect === id) {
        layer.setStyle({color: ORANGE, weight: 4, dashArray: null, fillColor: ORANGE, fillOpacity: 0.30, opacity: 1});
      } else if (droppedSet.has(id)) {
        layer.setStyle({color: RED, weight: 1.5, dashArray: '4 4', fillColor: RED, fillOpacity: 0.10, opacity: 0.45});
      } else {
        const m = markOf(id);
        if (m && m.kind === 'wrong') {
          layer.setStyle({color: RED, weight: 3, dashArray: '5 4', fillColor: RED, fillOpacity: 0.25, opacity: 1});
        } else if (m && m.kind === 'objects') {
          layer.setStyle({color: YELLOW, weight: 3, dashArray: '5 4', fillColor: YELLOW, fillOpacity: 0.22, opacity: 1});
        } else {
          layer.setStyle({...styleForDetection(det), opacity: 1});
        }
      }
    }
    layers.marks.clearLayers();
    // Saved marks from session state
    for (const m of marks()) {
      if (m.kind === 'missed' || m.kind === 'point') {
        const pts = m.points_px || (m.point_px ? [m.point_px] : []);
        const label = m.comment ? `${m.id}: ${m.comment}` : `${m.id}: point`;
        for (const pt of pts) {
          const marker = L.circleMarker(unproject(...pt), {radius: 8, color: '#fff', weight: 2, fillColor: ORANGE,
                                                           fillOpacity: 0.9, bubblingMouseEvents: false});
          marker.bindTooltip(escapeHTML(`${label}${m.seen ? ' (the agent has it)' : ''}`));
          marker.on('click', (e) => markPopup(e.latlng, m));
          marker.addTo(layers.marks);
        }
      } else if (m.kind === 'objects') {
        const anyMissing = (m.dets || []).some((id) => !outlines.has(id));
        if (anyMissing && Array.isArray(m.boxes)) {
          for (const b of m.boxes) {
            L.rectangle(boxBounds(b), {color: YELLOW, weight: 2, dashArray: '5 4', fill: false, interactive: false})
              .addTo(layers.marks);
          }
        }
      } else if (m.kind === 'region' && Array.isArray(m.box_px) && m.box_px.length === 4) {
        const sc = m.scope || 'local';
        const rect = L.rectangle(boxBounds(m.box_px), {
          color: PURPLE, weight: 2.5, dashArray: '6 4', fillColor: PURPLE, fillOpacity: 0.14,
          bubblingMouseEvents: false,
        });
        rect.bindTooltip(escapeHTML(`${m.id} [${sc}]: ${m.comment || 'region'}${m.seen ? ' (the agent has it)' : ''}`));
        rect.on('click', (e) => markPopup(e.latlng, m));
        rect.addTo(layers.marks);
      } else if (!outlines.has(m.det) && m.box) { // legacy wrong detection of another run
        L.rectangle(boxBounds(m.box), {color: RED, weight: 2, dashArray: '5 4', fill: false, interactive: false})
          .addTo(layers.marks);
      }
    }
    // Unsaved draft region (dashed purple box)
    if (draft.region) {
      const rect = L.rectangle(boxBounds(draft.region), {
        color: PURPLE, weight: 2.5, dashArray: '4 3', fillColor: PURPLE, fillOpacity: 0.2,
        bubblingMouseEvents: false,
      });
      rect.bindTooltip(escapeHTML(`Draft region [${draft.region.map(Math.round).join(', ')}] · click Clear to remove`));
      rect.addTo(layers.marks);
    }
    // Unsaved draft points (dashed cyan/orange ring; click to remove)
    draft.points.forEach((pt, idx) => {
      const marker = L.circleMarker(unproject(...pt), {radius: 9, color: CYAN, weight: 2.5, dashArray: '4 3',
                                                       fillColor: ORANGE, fillOpacity: 0.75, bubblingMouseEvents: false});
      marker.bindTooltip(escapeHTML(`Draft point ${px(pt)} · click to remove`));
      marker.on('click', () => removeDraftPoint(idx));
      marker.addTo(layers.marks);
    });
  }

  function popup(latlng, ...children) {
    L.popup({closeButton: true, autoPan: true}).setLatLng(latlng).setContent(el('div', {class: 'w-pop'}, ...children))
      .openOn(map);
  }

  function markPopup(latlng, m, head = null) {
    const pts = m.points_px || (m.point_px ? [m.point_px] : []);
    const sc = m.scope ? ` [${m.scope}]` : '';
    const what = m.kind === 'wrong' ? `${m.det} marked wrong${sc} (${m.id})`
      : m.kind === 'objects' ? `${(m.dets || []).join(', ')}${sc}: ${m.comment || 'feedback'} (${m.id})`
      : m.kind === 'region' ? `Region [${(m.box_px || []).map(Math.round).join(', ')}]${sc}: ${m.comment || 'check this region'} (${m.id})`
      : `${m.id}${sc}: ${m.comment || 'point'} at ${pts.map(px).join(', ')}`;
    popup(latlng, head, el('div', {text: what}),
      m.seen ? el('div', {class: 'w-hint', text: 'The agent has it; follow up in the chat.'})
        : el('button', {class: 'w-button', text: 'Take back', onclick: () => { map.closePopup(); removeMark(m.id); }}));
  }

  async function addMark(body) {
    status('Saving…');
    try {
      const m = await fetchJSON(`${BASE}/agent/${enc(W.sid)}/marks`, {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
      if (!marks().some((x) => x.id === m.id)) W.state.marks.push(m);
      contextOwner = true;
      status('');
      renderMarks();
      styleMarked();
      updateContext();
      return m;
    } catch (e) {
      status(`Could not save the feedback: ${e.message}`, true);
      return null;
    }
  }

  async function submitDraft(overrideText = null) {
    const inp = $('#w-feedback-text');
    const note = (overrideText !== null ? String(overrideText) : (inp ? inp.value : '')).trim();
    const run = (shownRun() || {}).run;
    const scope = draft.scope;
    const saved = [];
    if (draft.dets.length) {
      const m = await addMark({kind: 'objects', dets: [...draft.dets], comment: note || 'check these objects', run, scope});
      if (!m) return false;
      saved.push(m);
    }
    if (draft.points.length) {
      const body = {kind: 'point', points: draft.points.map(([x, y]) => [x, y]), run, scope};
      if (note) body.comment = note;
      const m = await addMark(body);
      if (!m) return false;
      saved.push(m);
    }
    if (draft.region) {
      const m = await addMark({kind: 'region', box_px: [...draft.region], comment: note || 'check this region', run, scope});
      if (!m) return false;
      saved.push(m);
    }
    if (saved.length) {
      draft.dets = [];
      draft.points = [];
      draft.region = null;
      draft.scope = 'local';
      if (inp) inp.value = '';
      styleMarked();
      renderDraft();
      renderMarks();
    }
    return saved.length > 0;
  }

  function renderDraft() {
    const box = $('#w-draft');
    if (!box) return;
    const nObj = draft.dets.length, nPts = draft.points.length, hasReg = !!draft.region;
    box.hidden = !nObj && !nPts && !hasReg;
    if (box.hidden) return;
    const summaryParts = [];
    if (nObj) {
      const shown = draft.dets.slice(0, 4).join(', ') + (nObj > 4 ? ` +${nObj - 4}` : '');
      summaryParts.push(`${plural(nObj, 'object')} (${shown})`);
    }
    if (nPts) summaryParts.push(plural(nPts, 'point'));
    if (hasReg) summaryParts.push(`region [${draft.region.map(Math.round).join(', ')}]`);
    $('#w-draft-summary').textContent = `Selected: ${summaryParts.join(' · ')}`;
    const scopeEl = $('#w-draft-scope');
    if (scopeEl) {
      scopeEl.replaceChildren(
        el('button', {
          type: 'button',
          class: `w-scope-btn${draft.scope === 'local' ? ' active' : ''}`,
          'data-scope': 'local',
          'aria-pressed': draft.scope === 'local' ? 'true' : 'false',
          text: 'Fix only here',
          onclick: () => setDraftScope('local'),
        }),
        el('button', {
          type: 'button',
          class: `w-scope-btn${draft.scope === 'pattern' ? ' active pattern' : ''}`,
          'data-scope': 'pattern',
          'aria-pressed': draft.scope === 'pattern' ? 'true' : 'false',
          text: 'Pattern across image',
          onclick: () => setDraftScope('pattern'),
        }),
      );
    }
    const chipsEl = $('#w-draft-chips');
    const chips = hasReg && !nObj && !nPts
      ? ['Check recall here', 'Delete all inside', 'Re-run zoomed here']
      : nObj
        ? ['False positives', 'Make larger', 'Simplify', 'Split / merged']
        : ['Missed object'];
    chipsEl.replaceChildren(...chips.map((label) => el('button', {
      type: 'button', class: 'w-chip', text: label,
      onclick: () => submitDraft(label),
    })));
    const inp = $('#w-feedback-text');
    if (inp) {
      inp.placeholder = hasReg && !nObj && !nPts
        ? 'Note for this region (e.g. "check recall here", "delete all inside")…'
        : nObj
          ? 'Feedback on selected objects (e.g. "these are false positives", "make those larger", "simplify")…'
          : 'Optional note for clicked point(s) (leave blank for missed object)…';
    }
  }

  async function removeMark(id) {
    try {
      await fetchJSON(`${BASE}/agent/${enc(W.sid)}/marks/${enc(id)}`, {method: 'DELETE'});
      W.state.marks = marks().filter((m) => m.id !== id);
      contextOwner = true;
      status('');
      renderMarks();
      styleMarked();
      updateContext();
    } catch (e) {
      status(`Could not take it back: ${e.message}`, true);
      poll.now();
    }
  }

  // The marks the agent hasn't got, in words for the model.
  function marksText(list) {
    const parts = [];
    const wrong = list.filter((m) => m.kind === 'wrong').map((m) => m.det);
    if (wrong.length) parts.push(`wrong detections: ${wrong.join(', ')}`);
    for (const m of list) {
      const sc = m.scope || 'local';
      if (m.kind === 'objects') {
        const ids = (m.dets || []).join(', ');
        parts.push(`[${sc}] objects [${ids}]: "${m.comment || 'check these objects'}"`);
      } else if (m.kind === 'region') {
        const box = (m.box_px || []).map((v) => Math.round(v)).join(', ');
        parts.push(`[${sc}] region box_px [${box}]: "${m.comment || 'check this region'}"`);
      } else if (m.kind === 'point') {
        const pts = (m.points_px || (m.point_px ? [m.point_px] : [])).map(px).join(', ');
        parts.push(`[${sc}] point(s) at image px ${pts}${m.comment ? `: "${m.comment}"` : ''}`);
      } else if (m.kind === 'missed') {
        const tag = sc === 'pattern' ? '[pattern] ' : '';
        parts.push(`${tag}point at image px ${px(m.point_px)}${m.comment ? `: "${m.comment}"` : ''}`);
      }
    }
    return parts.join('; ');
  }

  // Each call replaces the model's context from this card, so it always carries every mark the agent hasn't got.
  // Only the card the user marked on sends it (ChatGPT shows each card's context as an attachment), and it clears
  // it once the agent has them.
  let contextKey = '', contextOwner = false;
  function updateContext() {
    if (!contextOwner) return;
    const list = pending();
    const key = list.map((m) => m.id).join(',');
    if (key === contextKey) return;
    contextKey = key;
    const handle = (W.state && W.state.handle) || 'this session';
    const text = list.length ? `On the card of session ${handle} the user gave map feedback: ${marksText(list)}. `
      + 'Act on it before going on, following each mark\'s scope strictly: '
      + '[local] -> fix ONLY the marked objects/points/region via edit(delete=..., add=..., merge=..., split=..., label=...) '
      + 'or transform(op=..., ids=...) (do NOT re-run the whole image); '
      + '[pattern] -> systemic issue across the image, adjust the model/exemplars/filter/combine globally '
      + '(run(add=["-r3.17"]), wand + run(add=[...]), Fewshot, or threshold/post-processing); '
      + 'region box_px [x0, y0, x1, y1] -> act within that region (select(region=..., preview="image"), '
      + 'view(box=..., preview="image"), or zoomed re-run + combine(mode="replace", region=..., preview="image")).' : '';
    host.request('ui/update-model-context', {content: text ? [{type: 'text', text}] : []}).catch(() => {});
  }

  async function sendToAgent() {
    if (draft.dets.length || draft.points.length || draft.region) {
      const ok = await submitDraft();
      if (!ok) return;
    }
    const list = pending().filter((m) => !W.sent.has(m.id));
    if (!list.length) return;
    const run = shownRun();
    const text = `Map feedback${run ? ` on ${run.run}` : ''}: ${marksText(list)}.`;
    try {
      const r = await host.request('ui/message', {role: 'user', content: [{type: 'text', text}]});
      if (r.isError) throw new Error('refused');
      for (const m of list) W.sent.add(m.id);
      // claude.ai puts the message into the chat box for the user to send; ChatGPT sends it.
      status(/claude/i.test((W.hostInfo || {}).name || '') ? 'It is in the chat box: press Send.' : 'Sent to the chat.');
    } catch (e) {
      status(`The chat didn't take it (${e.message}); tell the agent yourself, it also gets the feedback with its next `
        + 'tool call.', true);
    }
    renderMarks();
  }

  // --- Direct Zero-LLM-Latency Micro-Edits (delete, undo, wand, Keep sliders, Suspects) ---
  //
  // Calls `/agent/<sid>/micro-edit/*` directly (gated by card key `k` on platform; falls back to
  // MCP `tools/call` `card-*` app-only RPCs if needed). Shares the exact `session.data["pending"]`
  // state with the agent with 0 LLM tokens spent.

  const micro = (() => {
    let busy = false;
    let wandMode = false;
    let wandPreview = null; // {preview_id, box, outline, area_px, area_m2, point_px}
    let keepOpen = false;
    let suspectsOpen = false;
    let minScore = 0;
    let minArea = 0;
    let areaUnit = 'px²';
    let areaMax = 100;
    let hasScores = false;
    let suspects = []; // [{id, reason, det}]
    let suspectIdx = 0;
    const dismissedSuspects = new Set();
    let pendingState = null; // {run, base, edits, user_edits, count}

    function detArea(d) {
      if (d.area_m2 !== null && d.area_m2 !== undefined) return d.area_m2;
      if (d.area_px !== null && d.area_px !== undefined) return d.area_px;
      if (d.box && d.box.length === 4) return Math.max(0, (d.box[2] - d.box[0]) * (d.box[3] - d.box[1]));
      return 0;
    }

    async function rpc(action, payload) {
      const directUrl = `${BASE}/agent/${enc(W.sid)}/micro-edit/${action}`;
      try {
        return await fetchJSON(directUrl, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify(payload),
        });
      } catch (err) {
        // Fallback to MCP Apps visibility:["app"] tools/call when direct card-key route isn't available.
        if (W.capabilities && host) {
          try {
            const r = await host.request('tools/call', {name: `card-${action}`, arguments: {sid: W.sid, ...payload}}, CALL_MS);
            const data = callData(r);
            if (!data.error) return data;
          } catch (_) { /* keep original error */ }
        }
        throw err;
      }
    }

    function notifyPendingContext(summaryText) {
      if (!W.state) return;
      const handle = W.state.handle || 'this session';
      const p = pendingState;
      const text = p && p.edits > 0
        ? `On the card of session ${handle}, the user directly staged ${p.edits} pending edit(s) (${p.count} objects now; ${summaryText}). `
          + 'These edits are already in session pending edits — inspect with get-session / get-pending-edits and build on them without redoing them.'
        : `On the card of session ${handle}, ${summaryText}.`;
      host.request('ui/update-model-context', {content: [{type: 'text', text}]}).catch(() => {});
    }

    function computeSuspects() {
      if (!runDetections.length) { suspects = []; suspectIdx = 0; return; }
      const areas = runDetections.map(detArea).filter((a) => a > 0).sort((a, b) => a - b);
      const med = areas.length ? areas[Math.floor(areas.length / 2)] : 0;
      const found = [];
      for (const d of runDetections) {
        if (dismissedSuspects.has(d.id)) continue;
        const a = detArea(d);
        const reasons = [];
        let rank = 0;
        if (d.anomaly_tag && d.anomaly_score !== null && d.anomaly_score !== undefined) {
          reasons.push(`[${d.anomaly_tag}]`);
          rank += 4 + Number(d.anomaly_score);
        }
        if (d.score !== null && d.score !== undefined && d.score < 0.5) {
          reasons.push(`low score (${fmt(d.score, 2)})`);
          rank += 3 + (0.5 - d.score) * 4;
        }
        if (med > 0 && a > 2.2 * med) {
          reasons.push(`oversized (${(a / med).toFixed(1)}× median)`);
          rank += 2 + Math.min(3, a / med - 2.2);
        } else if (med > 0 && a < 0.25 * med) {
          reasons.push(`tiny (${(a / med).toFixed(2)}× median)`);
          rank += 1.5;
        }
        if (reasons.length) found.push({id: d.id, reason: reasons.join(', '), det: d, rank});
      }
      found.sort((a, b) => b.rank - a.rank);
      suspects = found;
      if (suspectIdx >= suspects.length) suspectIdx = Math.max(0, suspects.length - 1);
    }

    function filterDroppedIds() {
      if (!keepOpen || (minScore <= 0 && minArea <= 0)) return [];
      const out = [];
      for (const d of runDetections) {
        const failScore = hasScores && minScore > 0 && d.score !== null && d.score !== undefined && d.score < minScore;
        const failArea = minArea > 0 && detArea(d) < minArea;
        if (failScore || failArea) out.push(d.id);
      }
      return out;
    }

    function filterDroppedSet() {
      return new Set(filterDroppedIds());
    }

    function activeSuspectId() {
      if (!suspectsOpen || !suspects.length) return null;
      return suspects[suspectIdx] ? suspects[suspectIdx].id : null;
    }

    function focusActiveSuspect() {
      const id = activeSuspectId();
      if (!id || !map) return;
      const entry = outlines.get(id);
      const layer = entry && (entry.layer || entry);
      if (layer && layer.getBounds) {
        autoFit = false;
        map.fitBounds(layer.getBounds().pad(1.5), {maxZoom: Z + 1, animate: false});
      }
    }

    function clearWandPreview() {
      wandPreview = null;
      if (layers && layers.wand) layers.wand.clearLayers();
      renderWandBar();
    }

    function setWandMode(on) {
      wandMode = !!on;
      if (!wandMode) clearWandPreview();
      if (map) map.getContainer().classList.toggle('wand-mode', wandMode);
      const btn = $('#w-me-wand');
      if (btn) btn.classList.toggle('active', wandMode);
      updateLegend(shownRun());
      renderWandBar();
    }

    function renderWandBar() {
      const panel = $('#w-wand-panel');
      if (!panel) return;
      panel.hidden = !wandMode && !wandPreview;
      if (panel.hidden) return;
      const sum = $('#w-wand-summary');
      const acc = $('#w-wand-accept');
      const can = $('#w-wand-cancel');
      if (wandPreview) {
        const areaStr = wandPreview.area_m2 !== undefined ? `${fmt(wandPreview.area_m2, 1)} m²`
          : `${Math.round(wandPreview.area_px || 0)} px²`;
        sum.replaceChildren('Wand preview ', el('b', {text: wandPreview.preview_id}), ` · ${areaStr} at ${px(wandPreview.point_px)}`);
        acc.disabled = busy;
        acc.hidden = false;
        can.textContent = 'Discard';
      } else {
        sum.textContent = 'Wand mode active: click any missed object on the map to preview its outline.';
        acc.hidden = true;
        can.textContent = 'Exit wand';
      }
    }

    function renderKeepPanel() {
      const panel = $('#w-keep-panel');
      if (!panel) return;
      panel.hidden = !keepOpen;
      const btn = $('#w-me-filter-toggle');
      if (btn) btn.classList.toggle('active', keepOpen);
      if (!keepOpen) return;
      const scoreWrap = $('#w-keep-score-wrap');
      if (scoreWrap) scoreWrap.hidden = !hasScores;
      const scoreInp = $('#w-keep-score');
      const areaInp = $('#w-keep-area');
      if (scoreInp) scoreInp.value = String(minScore);
      if (areaInp) {
        areaInp.max = String(areaMax);
        areaInp.step = String(areaMax > 50 ? 1 : 0.1);
        areaInp.value = String(minArea);
      }
      const scoreVal = $('#w-keep-score-val');
      if (scoreVal) scoreVal.textContent = fmt(minScore, 2);
      const areaVal = $('#w-keep-area-val');
      if (areaVal) areaVal.textContent = `${minArea > 0 ? (areaMax > 50 ? Math.round(minArea) : fmt(minArea, 1)) : 0} ${areaUnit}`;
      const dropped = filterDroppedIds();
      const kept = runDetections.length - dropped.length;
      const sum = $('#w-keep-summary');
      if (sum) sum.replaceChildren('Keeping ', el('b', {text: `${kept} / ${runDetections.length}`}), ` (drop ${dropped.length})`);
      const applyBtn = $('#w-keep-apply');
      if (applyBtn) {
        applyBtn.disabled = busy || dropped.length === 0;
        applyBtn.textContent = dropped.length ? `Apply filter (−${dropped.length})` : 'Apply filter';
      }
    }

    function renderSuspectsPanel() {
      const panel = $('#w-suspects-panel');
      const toggle = $('#w-me-suspects-toggle');
      if (toggle) {
        toggle.classList.toggle('active', suspectsOpen);
        toggle.textContent = suspects.length ? `Suspects (${suspects.length})` : 'Suspects (0)';
        toggle.disabled = runDetections.length === 0;
      }
      if (!panel) return;
      panel.hidden = !suspectsOpen;
      if (!suspectsOpen) return;
      const sum = $('#w-sus-summary');
      const okBtn = $('#w-sus-ok'), delBtn = $('#w-sus-delete'), prevBtn = $('#w-sus-prev'), nextBtn = $('#w-sus-next');
      if (!suspects.length) {
        sum.textContent = 'No oversized, tiny, or low-score suspects remaining.';
        okBtn.disabled = delBtn.disabled = prevBtn.disabled = nextBtn.disabled = true;
        return;
      }
      const cur = suspects[suspectIdx];
      sum.replaceChildren(el('b', {text: `${suspectIdx + 1} / ${suspects.length}`}), ` · ${cur.id} · ${cur.reason}`);
      okBtn.disabled = delBtn.disabled = busy;
      prevBtn.disabled = nextBtn.disabled = suspects.length <= 1;
    }

    function updateBar() {
      const bar = $('#w-microbar');
      if (!bar) return;
      const hasRun = !!shownRun();
      bar.hidden = !hasRun;
      if (!hasRun) return;
      const delBtn = $('#w-me-delete');
      if (delBtn) {
        delBtn.disabled = busy || draft.dets.length === 0;
        delBtn.textContent = draft.dets.length ? `Delete (${draft.dets.length})` : 'Delete';
      }
      const undoBtn = $('#w-me-undo');
      const edits = pendingState ? (pendingState.edits || 0) : 0;
      if (undoBtn) {
        undoBtn.disabled = busy || edits === 0;
        undoBtn.textContent = edits ? `Undo (${edits})` : 'Undo';
      }
      const badge = $('#w-me-badge');
      if (badge) {
        badge.hidden = edits === 0;
        badge.textContent = `${plural(edits, 'pending edit')} · 0 tokens`;
      }
      renderSuspectsPanel();
      renderKeepPanel();
      renderWandBar();
    }

    async function doDelete(ids, note = '') {
      if (busy || !ids || !ids.length) return;
      busy = true;
      updateBar();
      const t0 = performance.now();
      try {
        const run = shownRun();
        const res = await rpc('delete', {ids, run: run ? run.run : undefined, note});
        const ms = Math.round(performance.now() - t0);
        const gone = new Set(res.deleted || ids);
        for (const id of gone) {
          const entry = outlines.get(id);
          const layer = entry && (entry.layer || entry);
          if (layer) { layers.runs.removeLayer(layer); outlines.delete(id); outlineMeta.delete(id); }
        }
        runDetections = runDetections.filter((d) => !gone.has(d.id));
        draft.dets = draft.dets.filter((id) => !gone.has(id));
        pendingState = {run: res.pending, base: res.on, edits: res.edits, user_edits: res.user_edits, count: res.count};
        if (res.pending) W.picked = res.pending;
        if (W.state) {
          W.state.pending = pendingState;
          if (run) {
            run.count = res.count;
            if (res.pending) run.run = res.pending;
          }
          runKey = `${res.pending || (run && run.run)}|pending|${res.count}|${(run && run.tiles_done) || 0}|${res.edits}`;
        }
        computeSuspects();
        styleMarked();
        renderDraft();
        renderMarks();
        updateLegend(shownRun());
        if (W.state) renderRun(shownRun());
        if (suspectsOpen) focusActiveSuspect();
        status(`Deleted ${gone.size} in ${ms} ms (0 LLM tokens).`);
        notifyPendingContext(`deleted ${gone.size} object(s)`);
      } catch (e) {
        status(`Delete failed: ${e.message}`, true);
      } finally {
        busy = false;
        updateBar();
      }
    }

    async function doUndo() {
      if (busy) return;
      busy = true;
      updateBar();
      const t0 = performance.now();
      try {
        const res = await rpc('undo', {n: 1});
        const ms = Math.round(performance.now() - t0);
        pendingState = {run: res.pending, base: res.on, edits: res.edits, user_edits: res.user_edits, count: res.count};
        if (W.state) W.state.pending = pendingState;
        runKey = '';
        W.state = await fetchJSON(`${BASE}/agent/${enc(W.sid)}/state`);
        render();
        status(`Undid last edit in ${ms} ms (0 LLM tokens).`);
        notifyPendingContext(`undid last edit (${res.count} objects now)`);
      } catch (e) {
        status(`Undo failed: ${e.message}`, true);
      } finally {
        busy = false;
        updateBar();
      }
    }

    async function previewWand(x, y) {
      if (busy) return;
      busy = true;
      renderWandBar();
      status('Running wand preview…');
      const t0 = performance.now();
      try {
        const res = await rpc('wand-preview', {x, y});
        const ms = Math.round(performance.now() - t0);
        wandPreview = res;
        layers.wand.clearLayers();
        const opts = {color: CYAN, weight: 3, dashArray: '6 4', fillColor: CYAN, fillOpacity: 0.25, interactive: false};
        if (res.outline) L.polygon(rings(res.outline), opts).addTo(layers.wand);
        else if (res.box) L.rectangle(boxBounds(res.box), opts).addTo(layers.wand);
        status(`Wand preview ready in ${ms} ms (0 LLM tokens).`);
      } catch (e) {
        status(`Wand preview failed: ${e.message}`, true);
      } finally {
        busy = false;
        renderWandBar();
      }
    }

    async function acceptWand() {
      if (busy || !wandPreview) return;
      busy = true;
      renderWandBar();
      const t0 = performance.now();
      try {
        const run = shownRun();
        const res = await rpc('wand-accept', {previewId: wandPreview.preview_id, run: run ? run.run : undefined});
        const ms = Math.round(performance.now() - t0);
        const det = res.added;
        if (det) {
          runDetections.push(det);
          addOutlineLayer(det);
        }
        pendingState = {run: res.pending, base: res.on, edits: res.edits, user_edits: res.user_edits, count: res.count};
        if (res.pending) W.picked = res.pending;
        if (W.state) {
          W.state.pending = pendingState;
          if (run) {
            run.count = res.count;
            if (res.pending) run.run = res.pending;
          }
          runKey = `${res.pending || (run && run.run)}|pending|${res.count}|${(run && run.tiles_done) || 0}|${res.edits}`;
        }
        clearWandPreview();
        computeSuspects();
        styleMarked();
        updateLegend(shownRun());
        if (W.state) renderRun(shownRun());
        status(`Added ${det ? det.id : 'object'} via wand in ${ms} ms (0 LLM tokens).`);
        notifyPendingContext(`added ${det ? det.id : '1 object'} via wand`);
      } catch (e) {
        status(`Wand accept failed: ${e.message}`, true);
      } finally {
        busy = false;
        updateBar();
      }
    }

    function onDetectionsLoaded(run, dets) {
      hasScores = dets.some((d) => d.score !== null && d.score !== undefined);
      const hasM2 = dets.some((d) => d.area_m2 !== null && d.area_m2 !== undefined);
      areaUnit = hasM2 ? 'm²' : 'px²';
      const areas = dets.map(detArea).filter((a) => a > 0).sort((a, b) => a - b);
      areaMax = areas.length ? Math.max(1, Math.ceil(areas[Math.min(areas.length - 1, Math.floor(areas.length * 0.95))])) : 100;
      if (minArea > areaMax) minArea = 0;
      computeSuspects();
      updateBar();
    }

    function syncState(state) {
      pendingState = (state && state.pending) || null;
      updateBar();
    }

    return {
      get wandMode() { return wandMode; },
      filterDroppedSet,
      activeSuspectId,
      onDetectionsLoaded,
      syncState,
      updateBar,
      setWandMode,
      previewWand,
      acceptWand,
      cancelWand() { if (wandPreview) clearWandPreview(); else setWandMode(false); },
      deleteSelected() { doDelete([...draft.dets], 'card delete'); },
      undo: doUndo,
      toggleKeep() {
        keepOpen = !keepOpen;
        if (!keepOpen) { minScore = 0; minArea = 0; }
        styleMarked();
        renderKeepPanel();
      },
      setMinScore(v) { minScore = Number(v) || 0; styleMarked(); renderKeepPanel(); },
      setMinArea(v) { minArea = Number(v) || 0; styleMarked(); renderKeepPanel(); },
      resetKeep() { minScore = 0; minArea = 0; styleMarked(); renderKeepPanel(); },
      async applyKeep() {
        const ids = filterDroppedIds();
        if (!ids.length) return;
        const note = `keep filter${minScore > 0 ? ` score>=${fmt(minScore, 2)}` : ''}${minArea > 0 ? ` area>=${minArea}${areaUnit}` : ''}`;
        await doDelete(ids, note);
        minScore = 0;
        minArea = 0;
        styleMarked();
        renderKeepPanel();
      },
      toggleSuspects() {
        suspectsOpen = !suspectsOpen;
        computeSuspects();
        styleMarked();
        renderSuspectsPanel();
        if (suspectsOpen) focusActiveSuspect();
      },
      suspectOk() {
        const id = activeSuspectId();
        if (!id) return;
        dismissedSuspects.add(id);
        computeSuspects();
        styleMarked();
        renderSuspectsPanel();
        if (suspectsOpen) focusActiveSuspect();
      },
      async suspectDelete() {
        const id = activeSuspectId();
        if (!id) return;
        await doDelete([id], 'suspect delete');
      },
      suspectStep(delta) {
        if (!suspects.length) return;
        suspectIdx = (suspectIdx + delta + suspects.length) % suspects.length;
        styleMarked();
        renderSuspectsPanel();
        focusActiveSuspect();
      },
    };
  })();
  //
  // Without a source, add-image answers an upload link: the card PUTs the file the user picks or drops to it (CORS lets
  // the sandbox, as on the link's own page), shows the progress, and then hands the chat a message saying what came in
  // (claude.ai puts it into the chat box for the user to send; ChatGPT sends it). The link's page stays the fallback.
  // With a source, the card just says what came in.
  //
  // On Mapflow, upload-image's card (PLAN.md 28.21) takes a GeoTIFF into the user's MyImagery the same way: it checks
  // the file is the one the agent named, has the host renew the link's sign-in (upload-refresh, a tool only the card
  // calls) just before sending, tells the chat once the file is in, and follows MyImagery's checks until it is ready.
  // For a ChatGPT attachment it only follows the upload.

  const intake = (() => {
    const ACCEPT = '.tif,.tiff,.png,.jpg,.jpeg,.webp,image/tiff,image/png,image/jpeg,image/webp';
    const GEOTIFF = '.tif,.tiff,image/tiff';
    const FOLLOW_MS = 3000, FOLLOW_FOR_MS = 15 * 60000;
    let built = false, token = null, maxBytes = 0, busy = false, finished = false, checked = false;
    let expect = {}, confirmed = null, following = false, told = false;
    const myImagery = () => W.tool === 'upload-image';
    const fmtBytes = (n) => (n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(1)} GB` : n >= 1 << 20
      ? `${Math.round(n / (1 << 20))} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

    function say(text, kind = '') {
      const line = $('#u-status');
      line.textContent = text;
      line.className = `w-status ${kind}`;
    }

    function build() {
      if (built) return;
      built = true;
      const drop = el('label', {class: 'u-drop', id: 'u-drop', hidden: true},
        el('input', {type: 'file', id: 'u-file', accept: myImagery() ? GEOTIFF : ACCEPT,
                     onchange: (e) => send(e.target.files[0])}),
        el('span', {text: myImagery() ? 'Drop the GeoTIFF here, or' : 'Drop the image here, or'}),
        el('span', {class: 'w-button primary', text: 'Choose a file'}));
      for (const type of ['dragenter', 'dragover']) {
        drop.addEventListener(type, (e) => { e.preventDefault(); drop.classList.add('over'); });
      }
      drop.addEventListener('dragleave', () => drop.classList.remove('over'));
      // A file dropped anywhere on the card goes up too, rather than opening in the frame.
      document.addEventListener('dragover', (e) => e.preventDefault());
      document.addEventListener('drop', (e) => {
        e.preventDefault();
        drop.classList.remove('over');
        if (token && e.dataTransfer && e.dataTransfer.files.length) send(e.dataTransfer.files[0]);
      });
      $('#app').replaceChildren(el('div', {class: 'w'},
        el('div', {class: 'w-head'},
          el('span', {class: 'w-title', text: myImagery() ? 'A GeoTIFF for your MyImagery' : 'An image for the agent'}),
          el('span', {class: 'w-sub', id: 'u-sub'})),
        drop,
        el('div', {class: 'w-progress', id: 'u-progress', hidden: true},
          el('div', {class: 'w-bar'}, el('div', {class: 'w-fill', id: 'u-fill'})), el('span', {id: 'u-pct'})),
        el('div', {class: 'w-status', id: 'u-status', text: 'Waiting for the agent…'}),
        el('div', {class: 'u-alt', id: 'u-alt', hidden: true}, 'If choosing a file does nothing here, ',
          el('button', {text: 'open the upload page', onclick: () => token && openLink(`${BASE}/agent/upload/${enc(token)}`)}),
          '.')));
    }

    async function show() {
      build();
      const d = W.data, s = W.shown || {};
      if (!d) return;
      if (d.error) { say(`The tool failed: ${d.error}`, 'error'); return; }
      if (myImagery()) { await showMyImagery(d, s); return; }
      token = s.upload || d.upload || null;
      if (!token) { // another source: what came in
        say(d.image ? `${d.image} is in the demo${d.state && d.state !== 'ready' ? ` (${d.state})` : ''}.`
          : d.job ? `A satellite area: job ${d.job}, being fetched.` : 'Done.', 'ok');
        return;
      }
      maxBytes = s.max_bytes || 0;
      $('#u-sub').textContent = `PNG, JPEG, WebP or TIFF${maxBytes ? `, up to ${fmtBytes(maxBytes)}` : ''}`;
      if (checked) return;
      checked = true;
      let link = d;
      try { link = await fetchJSON(`${BASE}/agent/upload/${enc(token)}/status`); } catch (_) { /* as answered */ }
      if (link.state === 'done' && link.image) { done(link.image, null); return; }
      if (link.state === 'expired') { say('This upload link has expired; ask the agent for a new one.', 'error'); return; }
      $('#u-drop').hidden = false;
      $('#u-alt').hidden = false;
      say(link.state === 'receiving' ? 'An upload through this link is in progress.' : '');
    }

    // --- upload-image on Mapflow: into the user's MyImagery ---

    async function showMyImagery(d, s) {
      token = s.upload || d.upload || null;
      if (!token) { say('No upload to show.', 'error'); return; }
      expect = s.expect || d.file || {};
      maxBytes = s.max_bytes || (d.limits && d.limits.max_file_bytes) || 2 * (1 << 30);
      $('#u-sub').textContent = `GeoTIFF, up to ${fmtBytes(maxBytes)}`;
      if (checked) return;
      checked = true;
      let status = d;
      try { status = await fetchJSON(`${BASE}/agent/upload/${enc(token)}/status`); } catch (_) { /* as answered */ }
      if (status.state === 'expired') { say('This upload link has expired; ask the agent for a new one.', 'error'); return; }
      if (status.source === 'attachment' || ['receiving', 'processing', 'ready'].includes(status.state)) {
        follow(status);
        return;
      }
      $('#u-drop').hidden = false;
      $('#u-alt').hidden = false;
      say(status.state === 'failed' ? `${status.error} Drop it again, or another file.`
        : expect.name ? `The agent expects ${expect.name}${expect.size ? ` (${fmtBytes(expect.size)})` : ''}.` : '');
    }

    // Where the upload is: MyImagery checks the file after it came, then it is ready (or failed).
    function follow(status, until = Date.now() + FOLLOW_FOR_MS) {
      const mosaic = status.mosaic && status.mosaic.name ? `the mosaic “${status.mosaic.name}”` : 'a new mosaic';
      $('#u-drop').hidden = true;
      if (!told) $('#u-alt').hidden = true; // what the chat was told stays
      $('#u-progress').hidden = true;
      if (status.state === 'ready') {
        finished = true;
        say(`In your MyImagery${status.existing ? ' already' : ''}, as ${mosaic}.`, 'ok');
        return;
      }
      if (status.state === 'failed') {
        say(status.error || 'The upload failed.', 'error');
        if (status.source === 'link' && status.expires_in_s) { busy = false; $('#u-drop').hidden = false; }
        return;
      }
      say(status.state === 'processing' ? `In MyImagery as ${mosaic}; Mapflow is checking it (a minute or more for a `
        + 'large file).' : status.source === 'attachment' ? 'Uploading the attachment to MyImagery…'
        : 'An upload through this link is in progress.');
      if (following || Date.now() > until) return;
      following = true;
      setTimeout(async () => {
        following = false;
        try { follow(await fetchJSON(`${BASE}/agent/upload/${enc(token)}/status`), until); } catch (_) { follow(status, until); }
      }, FOLLOW_MS);
    }

    // `fileName` is null on a card mounted again after the upload: the chat was told then.
    async function uploaded(status, fileName) {
      follow(status);
      if (!fileName) return;
      const mosaic = status.mosaic || {};
      const text = `I uploaded ${fileName} to my MyImagery: the mosaic “${mosaic.name}” (${mosaic.id}; upload ${token}).`;
      told = true;
      try {
        const r = await host.request('ui/message', {role: 'user', content: [{type: 'text', text}]});
        if (r.isError) throw new Error('refused');
        $('#u-alt').hidden = false;
        $('#u-alt').replaceChildren(/claude/i.test((W.hostInfo || {}).name || '')
          ? 'The message is in the chat box: press Send.' : 'The agent has been told.');
      } catch (_) {
        $('#u-alt').hidden = false;
        $('#u-alt').replaceChildren('Tell the agent in the chat that the file is in.');
      }
    }

    // A file that isn't the one the agent named goes up on the second try only.
    function wrongFile(file) {
      if (!/\.tiff?$/i.test(file.name)) {
        say(`${file.name} is not a GeoTIFF (.tif): MyImagery takes GeoTIFFs only.`, 'error');
        return true;
      }
      if (expect.name && file.name !== expect.name && confirmed !== file.name) {
        confirmed = file.name;
        say(`This is ${file.name}, and the agent expects ${expect.name}. Drop it again to upload it anyway.`, 'error');
        return true;
      }
      return false;
    }

    async function send(file) {
      if (busy || finished || !file || !token) return;
      if (maxBytes && file.size > maxBytes) {
        say(`${file.name} is ${fmtBytes(file.size)}; the limit is ${fmtBytes(maxBytes)}.`, 'error');
        return;
      }
      if (myImagery() && wrongFile(file)) return;
      busy = true;
      if (myImagery()) { // the host signs this call in, so the link holds a fresh sign-in for the file
        say('Getting ready…');
        try { await host.request('tools/call', {name: 'upload-refresh', arguments: {upload: token}}, 20000); } catch (_) {
          /* the link may still hold a valid one; if not, the upload says so */
        }
      }
      $('#u-drop').hidden = true;
      $('#u-progress').hidden = false;
      say(`Uploading ${file.name} (${fmtBytes(file.size)})…`);
      const xhr = new XMLHttpRequest(); // fetch can't report an upload's progress
      xhr.open('PUT', `${BASE}/agent/upload/${enc(token)}?name=${enc(file.name)}`);
      xhr.upload.onprogress = (e) => {
        if (!e.lengthComputable) return;
        const pct = Math.round(100 * e.loaded / e.total);
        $('#u-fill').style.width = `${pct}%`;
        $('#u-pct').textContent = e.loaded === e.total ? 'checking…' : `${pct}%`;
      };
      const failed = (text) => {
        busy = false;
        $('#u-progress').hidden = true;
        $('#u-drop').hidden = false;
        say(text, 'error');
      };
      xhr.onload = () => {
        let body = {};
        try { body = JSON.parse(xhr.responseText); } catch (_) { /* not JSON */ }
        if (xhr.status === 201) { if (myImagery()) uploaded(body, file.name); else done(body, file.name); return; }
        failed(body.detail || `The upload failed (HTTP ${xhr.status}).`);
      };
      xhr.onerror = () => failed('The upload failed: no answer from the server.');
      xhr.send(file);
    }

    // `fileName` is null on a card mounted again after the upload: the chat was told then.
    async function done(image, fileName) {
      finished = true;
      $('#u-drop').hidden = true;
      $('#u-alt').hidden = true;
      $('#u-progress').hidden = true;
      const got = `Received as ${image.image}${image.existing ? ' (it was already there)' : ''}.`;
      if (!fileName) { say(got, 'ok'); return; }
      const text = `I uploaded ${fileName}; it is in the demo as ${image.image}.`;
      try {
        const r = await host.request('ui/message', {role: 'user', content: [{type: 'text', text}]});
        if (r.isError) throw new Error('refused');
        say(`${got} ${/claude/i.test((W.hostInfo || {}).name || '') ? 'It is in the chat box: press Send.'
          : 'The agent has been told.'}`, 'ok');
      } catch (_) {
        say(`${got} Tell the agent in the chat.`, 'ok');
      }
    }

    return {show};
  })();

  // --- import-layer: inline drag-and-drop vector layer uploader (.geojson / .gpkg / zipped .shp) ---

  const layerIntake = (() => {
    const LAYER_ACCEPT = '.geojson,.json,.gpkg,.zip,application/geo+json,application/json,application/geopackage+sqlite3,application/zip';
    const LAYER_EXT = /\.(?:geojson|json|gpkg|zip)$/i;
    let built = false, sid = null, handle = null, token = null, uploadUrl = null, maxBytes = 64 * (1 << 20);
    let busy = false, finished = false, checked = false;
    const fmtBytes = (n) => (n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(1)} GB` : n >= 1 << 20
      ? `${Math.round(n / (1 << 20))} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

    function say(text, kind = '') {
      const line = $('#u-status');
      if (!line) return;
      line.textContent = text;
      line.className = `w-status ${kind}`;
    }

    function build() {
      if (built) return;
      built = true;
      const drop = el('label', {class: 'u-drop', id: 'u-drop', hidden: true},
        el('input', {type: 'file', id: 'u-file', accept: LAYER_ACCEPT,
                     onchange: (e) => send(e.target.files[0])}),
        el('span', {text: 'Drop a .geojson, .gpkg, or zipped .shp here, or'}),
        el('span', {class: 'w-button primary', text: 'Choose a file'}));
      for (const type of ['dragenter', 'dragover']) {
        drop.addEventListener(type, (e) => { e.preventDefault(); drop.classList.add('over'); });
      }
      drop.addEventListener('dragleave', () => drop.classList.remove('over'));
      document.addEventListener('dragover', (e) => e.preventDefault());
      document.addEventListener('drop', (e) => {
        e.preventDefault();
        drop.classList.remove('over');
        if (token && e.dataTransfer && e.dataTransfer.files.length) send(e.dataTransfer.files[0]);
      });
      $('#app').replaceChildren(el('div', {class: 'w'},
        el('div', {class: 'w-head'},
          el('span', {class: 'w-title', text: 'Import a vector layer'}),
          el('span', {class: 'w-pill', id: 'l-session', hidden: true}),
          el('span', {class: 'w-sub', id: 'u-sub'})),
        drop,
        el('div', {class: 'w-progress', id: 'u-progress', hidden: true},
          el('div', {class: 'w-bar'}, el('div', {class: 'w-fill', id: 'u-fill'})), el('span', {id: 'u-pct'})),
        el('div', {class: 'l-summary', id: 'l-summary', hidden: true}),
        el('div', {class: 'w-status', id: 'u-status', text: 'Waiting for the agent…'})));
    }

    function renderSummary(info) {
      const box = $('#l-summary');
      if (!box) return;
      const imp = info.imported || {};
      const run = info.run || 'r1';
      const count = info.count ?? imp.kept ?? 0;
      const repaired = info.repaired ?? imp.repaired ?? 0;
      const classes = info.classes || imp.classes || null;
      const metaParts = [
        imp.name || null,
        imp.format ? String(imp.format).toUpperCase() : null,
        imp.crs || null,
      ].filter(Boolean);
      const badges = [
        el('span', {class: 'w-pill done', text: run}),
        el('span', {class: 'w-pill', text: plural(count, 'object')}),
      ];
      if (repaired > 0) {
        badges.push(el('span', {class: 'w-pill partial', text: `${repaired} repaired`}));
      }
      if (imp.outside > 0) {
        badges.push(el('span', {class: 'w-pill', text: `${imp.outside} outside image`}));
      }
      const rows = [
        el('div', {class: 'l-row'}, ...badges),
        metaParts.length ? el('div', {class: 'w-sub', text: metaParts.join(' · ')}) : null,
      ];
      if (classes && typeof classes === 'object' && Object.keys(classes).length) {
        const classText = Object.entries(classes).map(([k, v]) => `${k} (${v})`).join(', ');
        rows.push(el('div', {class: 'l-classes', text: `Classes: ${classText}`}));
      }
      box.replaceChildren(...rows.filter(Boolean));
      box.hidden = false;
    }

    function readyMessage(info, fileName) {
      const imp = info.imported || {};
      const run = info.run || 'r1';
      const count = info.count ?? imp.kept ?? 0;
      const repaired = info.repaired ?? imp.repaired ?? 0;
      const classes = info.classes || imp.classes || null;
      const parts = [`I imported ${fileName || imp.name || 'the layer'} into session ${handle || sid || ''} as ${run} (${plural(count, 'object')}`];
      if (imp.format) parts[0] += `, ${imp.format}`;
      if (repaired > 0) parts[0] += `, ${repaired} repaired`;
      parts[0] += ').';
      if (classes && typeof classes === 'object' && Object.keys(classes).length) {
        parts.push(`Classes: ${Object.entries(classes).map(([k, v]) => `${k}: ${v}`).join(', ')}.`);
      }
      parts.push(`Ready to polish ${run}.`);
      return parts.join(' ');
    }

    async function finishImport(info, fileName) {
      finished = true;
      $('#u-drop').hidden = true;
      $('#u-progress').hidden = true;
      renderSummary(info);
      const run = info.run || 'r1';
      const count = info.count ?? 0;
      const got = `Imported as ${run} (${plural(count, 'object')}).`;
      if (!fileName) { say(got, 'ok'); return; }
      const text = readyMessage(info, fileName);
      try {
        await host.request('ui/update-model-context', {content: [{type: 'text', text}]});
      } catch (_) { /* host may not support model context updates */ }
      try {
        const r = await host.request('ui/message', {role: 'user', content: [{type: 'text', text}]});
        if (r && r.isError) throw new Error('refused');
        say(`${got} ${/claude/i.test((W.hostInfo || {}).name || '') ? 'The message is in the chat box: press Send.'
          : 'The agent has been told.'}`, 'ok');
      } catch (_) {
        say(`${got} Tell the agent in the chat that ${run} is ready.`, 'ok');
      }
    }

    async function show() {
      build();
      const d = W.data, s = W.shown || {};
      if (!d) return;
      if (d.error) { say(`The tool failed: ${d.error}`, 'error'); return; }
      sid = s.sid || sidOf() || null;
      handle = s.handle || d.sid || null;
      if (handle) {
        const pill = $('#l-session');
        pill.textContent = handle;
        pill.hidden = false;
      }
      token = s.upload || d.upload || null;
      if (!token) {
        // Immediate import (processing/url/file/content)
        if (d.run) {
          renderSummary(d);
          say(`Imported as ${d.run} (${plural(d.count ?? 0, 'object')}).`, 'ok');
        } else {
          say('Layer import ready.', 'ok');
        }
        return;
      }
      uploadUrl = s.upload_url || d.upload_url || (sid ? `${BASE}/agent/${enc(sid)}/layers/upload/${enc(token)}` : null);
      maxBytes = s.max_bytes || (d.limits && d.limits.max_file_bytes) || 64 * (1 << 20);
      $('#u-sub').textContent = `GeoJSON, GeoPackage, or zipped Shapefile · up to ${fmtBytes(maxBytes)}`;
      if (checked) return;
      checked = true;
      let status = d;
      if (uploadUrl) {
        try { status = await fetchJSON(`${uploadUrl}/status`); } catch (_) { /* use initial result */ }
      }
      if (status.state === 'ready' && status.run) { finishImport(status, null); return; }
      if (status.state === 'expired') { say('This upload link has expired; ask the agent for a new one.', 'error'); return; }
      $('#u-drop').hidden = false;
      const hints = [];
      if (s.classes && s.classes.length) hints.push(`keeping classes: ${s.classes.join(', ')}`);
      if (s.label) hints.push(`default label: ${s.label}`);
      say(status.state === 'failed' ? `${status.error || 'Import failed.'} Drop another file to try again.`
        : hints.length ? `Ready (${hints.join('; ')}).` : 'Drop a layer file or click Choose a file.');
    }

    function send(file) {
      if (busy || finished || !file || !token || !uploadUrl) return;
      if (!LAYER_EXT.test(file.name)) {
        say(`${file.name} is not a supported layer file (.geojson, .gpkg, or zipped .shp).`, 'error');
        return;
      }
      if (maxBytes && file.size > maxBytes) {
        say(`${file.name} is ${fmtBytes(file.size)}; the limit is ${fmtBytes(maxBytes)}.`, 'error');
        return;
      }
      busy = true;
      $('#u-drop').hidden = true;
      $('#l-summary').hidden = true;
      $('#u-progress').hidden = false;
      $('#u-fill').style.width = '0%';
      $('#u-pct').textContent = '0%';
      say(`Uploading ${file.name} (${fmtBytes(file.size)})…`);
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', `${uploadUrl}?name=${enc(file.name)}`);
      xhr.upload.onprogress = (e) => {
        if (!e.lengthComputable) return;
        const pct = Math.round(100 * e.loaded / e.total);
        $('#u-fill').style.width = `${pct}%`;
        $('#u-pct').textContent = e.loaded === e.total ? 'importing…' : `${pct}%`;
      };
      const failed = (text) => {
        busy = false;
        $('#u-progress').hidden = true;
        $('#u-drop').hidden = false;
        say(text, 'error');
      };
      xhr.onload = () => {
        let body = {};
        try { body = JSON.parse(xhr.responseText); } catch (_) { /* not JSON */ }
        if (xhr.status === 201 && body.state === 'ready') { finishImport(body, file.name); return; }
        failed(body.detail || body.error || `The import failed (HTTP ${xhr.status}).`);
      };
      xhr.onerror = () => failed('The upload failed: no answer from the server.');
      xhr.send(file);
    }

    return {show};
  })();

  // --- list-images: the images' thumbnails, for the user ------------------------------
  //
  // The result's _meta carries every image with its thumbnail as a data URL (the card can't fetch /thumb, which is
  // behind the demo's password) and its latest agent session: a click on an image with one opens its live page.
  // Without the _meta the tiles come from the JSON, without pictures. The card never folds.
  //
  // On the platform (PLAN.md 28.22) list-images shows the user's MyImagery: each mosaic, its thumbnail drawn from
  // Mapflow's own map layer, with its images' previews under it (Mapflow's too, no sign-in). A click on a mosaic or an
  // image opens the mosaic's map to pick the area on (the select-area card, `picker`), asking select-area through the
  // host for the images' outlines and whether the whole mosaic fits; an image's extent is the area to start from.
  // list-sessions shows the user's sessions as the demo's images, under their titles.

  const gallery = (() => {
    function progress(img) {
      if (img.state === 'error') return 'error';
      if (img.state !== 'ready') return img.state || '';
      const [done, total] = img.index || [];
      return total && done < total ? `indexing ${Math.floor(100 * done / total)}%` : '';
    }

    function head(title, sub) {
      return el('div', {class: 'w-head'},
        el('span', {class: 'w-title', text: title}),
        el('span', {class: 'w-sub', text: sub}),
        el('div', {class: 'w-actions'},
          el('button', {class: 'w-button', id: 'w-full', text: 'Full screen', hidden: true, onclick: toggleFullscreen})));
    }

    // Before the result, or the tool's failure; null once there is something to show.
    function waiting(d) {
      return !d ? el('div', {class: 'w-status', text: 'Waiting for the agent…'})
        : d.error ? el('div', {class: 'w-status error', text: `The tool failed: ${d.error}`}) : null;
    }

    // An image of the demo, or a session of the platform (its title, its mosaic's name: the JSON's is an object).
    function tile(img) {
      const s = img.session, name = img.title || img.name;
      const mosaic = typeof img.mosaic === 'string' ? img.mosaic : img.mosaic && img.mosaic.name;
      const pic = el('div', {class: 'g-pic'},
        img.thumb ? el('img', {src: img.thumb, alt: name, loading: 'lazy',
                               onerror: (e) => e.target.replaceWith(el('span', {class: 'g-none', text: 'no picture'}))})
          : el('span', {class: 'g-none', text: img.state === 'ready' ? 'no picture' : 'no picture yet'}),
        img.folder === 'agent' ? el('span', {class: 'g-badge', text: 'agent'}) : null);
      const size = img.width ? `${img.width} × ${img.height} px${img.gsd_m ? ` · ${gsdText(img.gsd_m)}` : ''}` : '';
      const state = progress(img);
      const children = [pic, el('div', {class: 'g-name', text: name, title: img.title ? `${name} (${img.name})` : name}),
        mosaic ? el('div', {class: 'g-meta', text: mosaic, title: `Of the mosaic ${mosaic}`}) : null,
        size ? el('div', {class: 'g-meta', text: `${size}${img.georeferenced === false ? ' · no georeference' : ''}`})
          : null,
        img.added ? el('div', {class: 'g-meta', text: `added ${when(img.added)}`}) : null,
        state ? el('div', {class: `g-meta${img.state === 'error' ? ' error' : ''}`, text: state}) : null,
        s ? el('div', {class: 'g-session', text: [`session ${s.handle || ''}`.trim(),
          `${s.runs} run${s.runs === 1 ? '' : 's'}`, s.finished ? 'finished' : null].filter(Boolean).join(' · ')})
          : null];
      if (!s) return el('div', {class: 'g-tile'}, ...children);
      return el('button', {class: 'g-tile link', title: 'Open its session’s live page',
                           onclick: () => openLink(`${BASE}/agent/${enc(s.sid)}`)}, ...children);
    }

    // A MyImagery image: Mapflow's preview, its file's name, size and state. The JSON's (no _meta) have no preview
    // and no extent, so they open nothing.
    function imageTile(m, img) {
      const name = img.name || img.filename, state = (img.state || '').toUpperCase();
      const size = [img.width ? `${img.width} × ${img.height} px` : null, img.gsd_m ? gsdText(img.gsd_m) : null]
        .filter(Boolean).join(' · ');
      const children = [
        el('div', {class: 'g-pic'},
          img.preview ? el('img', {src: img.preview, alt: name, loading: 'lazy',
                                   onerror: (e) => e.target.replaceWith(el('span', {class: 'g-none', text: 'no preview'}))})
            : el('span', {class: 'g-none', text: 'no preview'})),
        el('div', {class: 'g-name', text: name, title: name}),
        size ? el('div', {class: 'g-meta', text: size}) : null,
        state && state !== 'READY' ? el('div', {class: `g-meta${state === 'FAILED' ? ' error' : ''}`,
                                                 text: state.toLowerCase().replace(/_/g, ' ')}) : null];
      if (!img.bounds) return el('div', {class: 'g-tile'}, ...children);
      return el('button', {class: 'g-tile link', title: 'Pick the area to work on in this image',
                           onclick: () => openMosaic(m, img)}, ...children);
    }

    // A mosaic: its map's thumbnail, name and size, and its images under it.
    function mosaicSection(m) {
      const images = m.images, total = m.images_total || (images ? images.length : 0);
      const open = () => openMosaic(m);
      return el('section', {class: 'g-mosaic'},
        el('div', {class: 'g-mosaic-head'},
          el('button', {class: 'g-mosaic-pic', title: 'Pick the area to work on in this mosaic', onclick: open},
            mosaicThumb(m)),
          el('div', {class: 'g-mosaic-text'},
            el('div', {class: 'g-name', text: m.name, title: m.name}),
            el('div', {class: 'g-meta', text: [plural(total, 'image'), m.created ? `added ${when(m.created)}` : null]
              .filter(Boolean).join(' · ')})),
          el('button', {class: 'w-button', text: 'Pick area', title: 'Pick the area to work on in this mosaic',
                        onclick: open})),
        m.images_error ? el('div', {class: 'w-status error', text: `Its images can’t be listed: ${m.images_error}`})
          : !images ? null
            : !images.length ? el('div', {class: 'w-status', text: 'No images in it.'})
              : el('div', {class: 'g-grid'}, images.map((i) => imageTile(m, i))),
        images && total > images.length
          ? el('p', {class: 'w-hint', text: `${plural(total - images.length, 'more image')} not shown here.`}) : null);
    }

    // The mosaic's map; with `image`, its extent is the area to start from.
    async function openMosaic(m, image = null) {
      const d = W.data || {}, s = W.shown || {};
      const key = picker.show({mosaic: m, images: [], area: null, check: null, focus: image,
                               max_tiles: s.max_tiles || d.max_tiles}, showImagery, true);
      let r;
      try {
        r = await host.request('tools/call', {name: 'select-area', arguments: {mosaic: m.id}}, CALL_MS);
      } catch (_) {
        picker.more(key, null); // this chat doesn't let the card call tools: the user draws, the agent checks
        return;
      }
      const meta = r._meta && r._meta['mapflow-interactive/widget'];
      picker.more(key, meta && meta.mosaic ? meta : callData(r));
    }

    // list-images on the platform: the user's MyImagery.
    function showImagery() {
      const d = W.data, s = W.shown || {};
      const mosaics = 'mosaics' in s ? s.mosaics : d ? d.mosaics : undefined; // the JSON's have no map layers
      const failed = d && !d.error && !mosaics ? s.mosaics_error || d.mosaics_error || 'Mapflow didn’t list them' : null;
      const images = (mosaics || []).reduce((n, m) => n + (m.images_total || (m.images ? m.images.length : 0)), 0);
      const sub = !d || d.error || !mosaics ? '' : [plural(mosaics.length, 'mosaic'),
        images ? plural(images, 'image') : null].filter(Boolean).join(' · ');
      $('#app').replaceChildren(el('div', {class: 'w g'},
        head('Your MyImagery', sub),
        waiting(d) || (failed ? el('div', {class: 'w-status error', text: `Your mosaics can’t be listed: ${failed}`})
          : !mosaics.length ? el('div', {class: 'w-status', text: 'No mosaics in your MyImagery yet: give the agent a '
            + 'GeoTIFF to upload, or upload imagery on Mapflow.'})
            : el('div', {class: 'g-list', id: 'g-grid'}, mosaics.map(mosaicSection))),
        mosaics && mosaics.length
          ? el('p', {class: 'w-hint', text: 'Click an image or a mosaic to pick the area to work on.'}) : null));
      applyContext();
    }

    // list-sessions on the platform: the user's sessions, each a mosaic cut to an area.
    function showSessions() {
      const d = W.data;
      const sessions = (W.shown && W.shown.images) || (d && d.sessions) || [];
      const hint = !d || d.error || !sessions.length ? null : [
        sessions.some((i) => i.session) ? 'Click a session an agent worked on to open its live page.' : null,
        'Tell the agent which session to work on.'].filter(Boolean).join(' ');
      $('#app').replaceChildren(el('div', {class: 'w g'},
        head('Your sessions', !d || d.error ? '' : plural(sessions.length, 'session')),
        waiting(d) || (!sessions.length ? el('div', {class: 'w-status', text: 'No sessions yet: pick the area of one '
          + 'of your mosaics to make one.'})
          : el('div', {class: 'g-grid', id: 'g-grid'}, sessions.map(tile))),
        hint ? el('p', {class: 'w-hint', text: hint}) : null));
      applyContext();
    }

    // The platform MCP's list-mosaics, which this card is attached to (PLAN.md 28.29, the manifest's `attach`): its
    // answer is a page of the user's mosaics without their images, so the card asks list-images, through the host, for
    // those mosaics' images and previews and shows them as list-images' card does. Without tool calls here, the
    // mosaics alone.
    let askedFor = null;
    async function showMosaics() {
      const d = W.data, items = d && Array.isArray(d.items) ? d.items : [];
      if (!d || d.error) { showImagery(); return; }
      const ids = items.map((m) => m && m.id).filter((id) => typeof id === 'string').slice(0, 50);
      const key = ids.join(',');
      if (askedFor === key && W.shown && 'mosaics' in W.shown) { showImagery(); return; }
      askedFor = key;
      const bare = items.filter((m) => m && typeof m.id === 'string')
        .map((m) => ({id: m.id, name: m.name, created: m.created_at, images: null}));
      W.shown = {tool: 'list-mosaics', mosaics: bare};
      showImagery();
      if (!ids.length) return;
      let r;
      try {
        r = await host.request('tools/call', {name: 'list-images', arguments: {mosaics: ids}}, CALL_MS);
      } catch (_) {
        return; // the mosaics stay, without their images
      }
      if (askedFor !== key) return; // a newer answer came meanwhile
      const meta = r && r._meta && r._meta['mapflow-interactive/widget'];
      if (meta && Array.isArray(meta.mosaics)) W.shown = {...meta, tool: 'list-mosaics'};
      showImagery();
    }

    function show() {
      if (PLATFORM) {
        if (W.tool === 'list-sessions') showSessions();
        else if (W.tool === 'list-mosaics') showMosaics();
        else showImagery();
        return;
      }
      const d = W.data, folder = (W.args || {}).folder;
      const title = folder === 'agent' ? 'Images agents brought in'
        : folder === 'images' ? 'The gallery’s images' : 'Images in the demo';
      const images = (W.shown && W.shown.images) || (d && d.images) || [];
      const fromAgents = images.filter((i) => i.folder === 'agent').length;
      const sub = !d ? '' : [`${images.length} image${images.length === 1 ? '' : 's'}`,
        fromAgents && fromAgents < images.length ? `${fromAgents} from agents` : null].filter(Boolean).join(' · ');
      const pictures = images.filter((i) => i.thumb).length;
      const hint = !d || d.error || !images.length ? null : [
        images.some((i) => i.session) ? 'Click an image with a session to open its live page.' : null,
        'Tell the agent which image to work on.',
        W.shown && pictures < images.filter((i) => i.state === 'ready').length
          ? 'Some have no picture here: ask the agent to list one folder.' : null].filter(Boolean).join(' ');
      $('#app').replaceChildren(el('div', {class: 'w g'},
        head(title, sub),
        waiting(d) || (!images.length ? el('div', {class: 'w-status', text: folder === 'agent'
          ? 'No images from agents yet.' : 'No images yet.'})
          : el('div', {class: 'g-grid', id: 'g-grid'}, images.map(tile))),
        hint ? el('p', {class: 'w-hint', text: hint}) : null));
      applyContext();
    }

    return {show};
  })();

  // --- select-area: a mosaic's map, to pick a session's area on (PLAN.md 28.21) -------
  //
  // Mapflow's own map layer of the mosaic (its tiles need no sign-in; the card's CSP names their host), the mosaic's
  // and its images' outlines, and the area: the whole mosaic when a session of it fits the tile cap at ×1, else the
  // user drags a rectangle. Each area is checked through the host (check-area, a tool only the card calls), as the
  // page checks it; a chat that doesn't let the card call tools leaves the check to the agent. "Use this area" writes
  // the mosaic and the area into the chat, and the agent makes the session (add-image). Opened for an image of
  // list-images' card (PLAN.md 28.22), the map shows that image, and its extent is the area when it fits likewise.

  const picker = (() => {
    const AREA = {color: YELLOW, weight: 2, fillOpacity: 0.08, interactive: false};
    const OUTLINE = {color: CYAN, weight: 1.5, fill: false, interactive: false};
    const IMAGE = {color: CYAN, weight: 1, opacity: 0.7, dashArray: '4 4', fill: false, interactive: false};
    const FOCUS = {color: CYAN, weight: 2.5, fill: false, interactive: false};
    const SCALES = [['0.25', '÷4'], ['0.5', '÷2'], ['1', '×1'], ['2', '×2'], ['4', '×4']];
    // As the page words them (app.js).
    const fmtInt = (n) => Math.round(n).toLocaleString('en-US');
    const fmtKm2 = (a) => (a < 0.01 ? `${fmtInt(a * 1e6)} m²`
      : `${a.toLocaleString('en-US', {maximumSignificantDigits: a < 1000 ? 3 : 21, maximumFractionDigits: 3})} km²`);
    const fmtGsd = (m) => `${m >= 10 ? fmtInt(m) : m.toPrecision(2)} m/px`;
    // Degrees to 6 decimals (10 cm), outwards: what the chat is told is what was checked.
    const outwards = (b) => [Math.floor(b[0] * 1e6) / 1e6, Math.floor(b[1] * 1e6) / 1e6, Math.ceil(b[2] * 1e6) / 1e6,
                             Math.ceil(b[3] * 1e6) / 1e6];
    let amap = null, rect = null, imageLayer = null, drawing = false, loaded = 0, failed = 0;
    let home = null, moved = false; // the mosaic's bounds, fitted again on a new display mode until the user moves
    let P = null, key = 0, aoi = null, verdict = null, checks = 0, canCheck = true, shownFor = null;

    // The card of select-area: its _meta, else its JSON (no map layer then, only the mosaic's bounds).
    function fromResult() {
      const d = W.data, s = W.shown || {};
      if (!d || d.error) {
        teardown();
        shownFor = null;
        $('#app').replaceChildren(el('div', {class: 'w'},
          el('div', {class: 'w-head'}, el('span', {class: 'w-title', text: BRAND}),
            el('span', {class: 'w-sub', text: 'the area to work on'})),
          el('div', {class: `w-status${d ? ' error' : ''}`, text: d ? `The tool failed: ${d.error}`
            : 'Waiting for the agent…'})));
        return;
      }
      if (shownFor === d) return;
      shownFor = d;
      show(s.mosaic ? s : {mosaic: d.mosaic, images: [], area: d.area, check: d.whole, max_tiles: d.max_tiles});
    }

    // `back` returns to list-images' card; `pending`: the rest comes with `more`; `p.focus`, an image of that card,
    // whose extent to start from. The key names this showing.
    function show(p, back = null, pending = false) {
      teardown();
      P = {...p};
      key++;
      aoi = verdict = null;
      checks++;
      loaded = failed = 0;
      drawing = false;
      $('#app').replaceChildren(el('div', {class: 'w a'},
        el('div', {class: 'w-head'},
          back ? el('button', {class: 'w-button', text: '← MyImagery', title: 'Back to your MyImagery',
                               onclick: () => { teardown(); back(); }}) : null,
          el('span', {class: 'w-title', text: P.mosaic.name, title: P.mosaic.name}),
          el('span', {class: 'w-sub', text: P.focus ? `${P.focus.name} · the area to work on` : 'the area to work on'}),
          el('div', {class: 'w-actions'},
            el('button', {class: 'w-button', id: 'a-draw', text: 'Draw area', title: 'Then drag a rectangle on the map',
                          onclick: () => setDrawing(!drawing)}),
            el('button', {class: 'w-button', id: 'w-full', text: 'Full screen', hidden: true, onclick: toggleFullscreen}))),
        el('div', {class: 'w-map-wrap'},
          el('div', {class: 'w-map', id: 'a-map'}),
          el('div', {class: 'w-message', id: 'a-message', hidden: true}),
          el('div', {class: 'w-legend', id: 'a-legend', hidden: true})),
        el('div', {class: 'a-verdict', id: 'a-verdict'}),
        el('div', {class: 'w-send'},
          el('button', {class: 'w-button primary', id: 'a-use', text: 'Use this area', disabled: true, onclick: use}),
          el('span', {class: 'w-status', id: 'a-status'}))));
      applyContext();
      buildMap();
      if (pending) say('Loading the mosaic…', 'muted'); else begin();
      return key;
    }

    // select-area's answer for a mosaic opened from the grid (null: the card can't call tools here).
    function more(k, p) {
      if (k !== key || !amap) return; // the user went back meanwhile
      if (!p) canCheck = false;
      else if (p.error) note(p.error);
      else {
        if (p.mosaic && p.mosaic.tile_url && !P.mosaic.tile_url) P.mosaic = p.mosaic;
        if (p.images && p.images.some((i) => i.footprint)) P.images = p.images;
        P.area = p.area || null;
        P.check = p.check || p.whole || null;
        P.max_tiles = p.max_tiles || P.max_tiles;
        drawImages();
      }
      begin();
    }

    // The area to start from: the image's extent or the whole mosaic when it fits, else the user draws.
    function begin() {
      if (P.focus) focus();
      else if (P.area) setArea(P.area, P.check);
      else setDrawing(true);
    }

    // The image's extent, checked first: a session of it that takes more tiles at ×1 than one may has the user draw,
    // told why, as the whole mosaic's does. Unchecked (no tools/call here) it is the area, and the agent checks it.
    async function focus() {
      const k = key, b = P.focus.bounds;
      say('Checking the image…', 'muted');
      const v = canCheck ? await checked(b) : null;
      if (k !== key || !amap) return; // the user went back meanwhile
      const cap = P.max_tiles || (v && v.max_tiles);
      if (v && v.ok && v.tiles && cap && v.tiles['1'] > cap) {
        P.check = v;
        P.what = 'image';
        setDrawing(true);
        return;
      }
      setArea(b, v);
    }

    function buildMap() {
      const m = P.mosaic, touch = 'ontouchstart' in window;
      amap = L.map('a-map', {zoomSnap: 0.25, zoomDelta: 0.5, minZoom: 1, maxZoom: 22, boxZoom: false,
                             attributionControl: false, worldCopyJump: true, scrollWheelZoom: fullscreen(),
                             dragging: !touch || fullscreen()});
      amap._rsTouch = touch;
      if (m.tile_url) {
        const layer = L.tileLayer(m.tile_url, {maxZoom: 22});
        layer.on('tileload', () => { loaded++; tilesNote(); });
        layer.on('tileerror', () => { failed++; tilesNote(); });
        layer.addTo(amap);
      } else {
        note('Only the mosaic’s outline: this chat didn’t pass its map.');
      }
      const b = m.bounds;
      const outline = m.footprint ? L.geoJSON(m.footprint, {style: OUTLINE})
        : b ? L.rectangle(L.latLngBounds([b[1], b[0]], [b[3], b[2]]), OUTLINE) : null;
      imageLayer = L.layerGroup().addTo(amap);
      const f = P.focus && P.focus.bounds;
      home = f ? L.latLngBounds([f[1], f[0]], [f[3], f[2]]) : outline ? outline.getBounds() : null;
      moved = false;
      if (outline) outline.addTo(amap);
      if (home) amap.fitBounds(home, {padding: [16, 16], animate: false}); else amap.setView([20, 0], 2);
      const c = amap.getContainer();
      c.addEventListener('wheel', () => { if (fullscreen()) moved = true; }, {passive: true}); // inline it scrolls the chat
      for (const type of ['keydown', 'dblclick']) c.addEventListener(type, () => { moved = true; });
      c.addEventListener('pointerdown', (e) => { if (e.target.closest('.leaflet-control')) moved = true; });
      amap.on('dragstart', () => { moved = true; });
      drawImages();
      enableDrawing();
    }

    function drawImages() {
      if (!imageLayer) return;
      imageLayer.clearLayers();
      const focused = P.focus && P.focus.name;
      for (const i of P.images || []) {
        if (i.footprint) {
          L.geoJSON(i.footprint, {style: i.name === focused ? FOCUS : IMAGE}).bindTooltip(escapeHTML(i.name), {sticky: true})
            .addTo(imageLayer);
        }
      }
    }

    function tilesNote() {
      if (loaded || failed < 2) { if (loaded) note(null); return; }
      note('The mosaic’s map doesn’t load here; its outline shows where it is.');
    }

    function note(text) {
      const box = $('#a-message');
      if (!box) return;
      box.hidden = !text;
      if (text) box.textContent = text;
    }

    function say(text, kind = '') {
      const box = $('#a-verdict');
      box.textContent = text;
      box.className = `a-verdict ${kind}`;
    }

    function said(text, kind = '') {
      const line = $('#a-status');
      line.textContent = text;
      line.className = `w-status ${kind}`;
    }

    function setDrawing(on) {
      drawing = on && !!amap;
      const button = $('#a-draw');
      button.classList.toggle('active', drawing);
      button.textContent = drawing ? 'Drawing…' : aoi ? 'Redraw area' : 'Draw area';
      amap.getContainer().classList.toggle('drawing', drawing);
      if (drawing) amap.dragging.disable(); else if (!amap._rsTouch || fullscreen()) amap.dragging.enable();
      const legend = $('#a-legend');
      legend.hidden = !drawing;
      legend.textContent = 'Drag a rectangle over the area to work on';
      showVerdict();
    }

    // Pointer events, so that a finger draws too; the map doesn't pan meanwhile.
    function enableDrawing() {
      const c = amap.getContainer();
      let start = null, last = null, draft = null;
      c.addEventListener('pointerdown', (e) => {
        if (!drawing || e.button !== 0 || e.target.closest('.leaflet-control')) return;
        e.preventDefault();
        c.setPointerCapture(e.pointerId);
        start = last = amap.mouseEventToLatLng(e);
        draft = L.rectangle(L.latLngBounds(start, start), {...AREA, dashArray: '5 4'}).addTo(amap);
      });
      c.addEventListener('pointermove', (e) => {
        if (!start) return;
        last = amap.mouseEventToLatLng(e);
        draft.setBounds(L.latLngBounds(start, last));
      });
      const finish = () => {
        if (!start) return;
        const a = amap.latLngToContainerPoint(start), b = amap.latLngToContainerPoint(last);
        const bounds = L.latLngBounds(start, last);
        start = null;
        draft.remove();
        draft = null;
        setDrawing(false);
        if (Math.abs(a.x - b.x) < 4 || Math.abs(a.y - b.y) < 4) return; // a click, not an area
        const w = L.Util.wrapNum(bounds.getWest(), [-180, 180], true);
        setArea([w, bounds.getSouth(), w + bounds.getEast() - bounds.getWest(), bounds.getNorth()]);
      };
      c.addEventListener('pointerup', finish);
      c.addEventListener('pointercancel', finish);
    }
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drawing) setDrawing(false); });

    // `given`: the area's check came with it (select-area's of the whole mosaic).
    function setArea(b, given = null) {
      aoi = outwards(b);
      const ll = L.latLngBounds([aoi[1], aoi[0]], [aoi[3], aoi[2]]);
      if (rect) rect.setBounds(ll); else rect = L.rectangle(ll, AREA).addTo(amap);
      $('#a-draw').textContent = 'Redraw area';
      said('');
      if (!given) { check(); return; }
      checks++;
      verdict = given;
      showVerdict();
      update();
    }

    async function check() {
      const seq = ++checks;
      verdict = null;
      showVerdict();
      update();
      if (!canCheck) return;
      const d = await checked(aoi);
      if (seq !== checks) return;
      verdict = d; // null: the agent checks the area
      showVerdict();
      update();
    }

    // check-area's answer for an area through the host ({ok: false, problem} when it failed), or null when this chat
    // doesn't let the card call tools.
    async function checked(b) {
      let r;
      try {
        r = await host.request('tools/call', {name: 'check-area', arguments: {mosaic: P.mosaic.id, aoi: b}}, CALL_MS);
      } catch (_) {
        canCheck = false;
        return null;
      }
      const d = callData(r);
      return d.error ? {ok: false, problem: d.error} : d;
    }

    function showVerdict() {
      const r = verdict, whole = P.check, cap = P.max_tiles || (r && r.max_tiles);
      if (!aoi) {
        const tiles = whole && whole.tiles && whole.tiles['1'];
        say(tiles && cap && tiles > cap ? `The whole ${P.what || 'mosaic'} takes ${fmtInt(tiles)} tiles at ×1, and a `
          + `session at most ${fmtInt(cap)}: drag a rectangle over the part to work on.`
          : drawing ? 'Drag a rectangle over the part of the mosaic to work on.'
            : 'Press Draw area and drag a rectangle over the part of the mosaic to work on.', 'muted');
        return;
      }
      if (!r) {
        say(canCheck ? 'Checking the area…' : 'This chat doesn’t let the card check the area: the agent checks it when '
          + 'you use it.', 'muted');
        return;
      }
      if (!r.width) { say(r.problem || 'The area can’t be checked.', 'error'); return; }
      const tiles = SCALES.filter(([k]) => r.tiles && k in r.tiles).map(([k, label]) => `${label} ${fmtInt(r.tiles[k])}`)
        .join(', ');
      const parts = [`${fmtInt(r.width)} × ${fmtInt(r.height)} px`];
      if (r.area_km2 !== undefined && r.area_km2 !== null) parts.push(fmtKm2(r.area_km2));
      if (r.gsd_m) parts.push(fmtGsd(r.gsd_m));
      if (r.images) parts.push(plural(r.images.length, 'image'));
      let text = `${parts.join(' · ')}. Tiles: ${tiles}${cap ? ` (at most ${fmtInt(cap)} at the resolution a prompt `
        + 'runs at)' : ''}.`;
      if (r.left_out && r.left_out.length) text += ` Left out: ${r.left_out.map((o) => `${o.image} (${o.why})`).join('; ')}.`;
      say(r.ok ? text : `${text} ${r.problem}`, r.ok ? '' : 'error');
    }

    function update() {
      $('#a-use').disabled = !aoi || (verdict ? verdict.ok === false : canCheck);
    }

    // Into the chat as the user's message (claude.ai puts it into the chat box; ChatGPT sends it), and into the
    // model's context, should the message not go.
    async function use() {
      if (!aoi) return;
      const m = P.mosaic, box = `[${aoi.join(', ')}]`;
      const size = verdict && verdict.ok ? `, ${fmtInt(verdict.width)} × ${fmtInt(verdict.height)} px` : '';
      const text = `Please work on this area of my mosaic “${m.name}” (mosaic ${m.id}): ${box} (west, south, east, `
        + `north in degrees${size}).`;
      host.request('ui/update-model-context', {content: [{type: 'text', text: 'On the map card the user picked the '
        + `area to work on: the mosaic ${m.id}, aoi ${box}. Make its session with add-image(mosaic, aoi).`}]})
        .catch(() => {});
      try {
        const r = await host.request('ui/message', {role: 'user', content: [{type: 'text', text}]});
        if (r.isError) throw new Error('refused');
        said(/claude/i.test((W.hostInfo || {}).name || '') ? 'It is in the chat box: press Send.' : 'Sent to the chat.',
             'ok');
      } catch (_) {
        said(`The chat didn’t take it; tell the agent: ${text}`, 'error');
      }
    }

    function teardown() {
      if (amap) amap.remove();
      amap = rect = imageLayer = null;
    }

    // Full screen: the wheel zooms and the map pans; inline they leave the chat's scrolling alone.
    function displayMode() {
      if (!amap) return;
      if (fullscreen()) {
        amap.scrollWheelZoom.enable();
        if (!drawing) amap.dragging.enable();
      } else {
        amap.scrollWheelZoom.disable();
        if (amap._rsTouch) amap.dragging.disable();
      }
      setTimeout(() => {
        if (!amap) return;
        amap.invalidateSize();
        if (home && !moved) amap.fitBounds(home, {padding: [16, 16], animate: false});
      }, 100);
    }

    return {fromResult, show, more, displayMode};
  })();

  // --- Rendering ----------------------------------------------------------------------

  function message(text) {
    const box = $('#w-message');
    if (!box) return; // the upload card
    box.hidden = !text;
    if (text) box.textContent = text;
  }

  function status(text, error = false) {
    const line = $('#w-status-line');
    line.textContent = text;
    line.classList.toggle('error', error);
  }

  function queryLine(q) {
    if (!q) return '';
    const pos = q.examples.filter((e) => e.sign === '+').length, neg = q.examples.length - pos;
    const parts = [q.texts.length ? q.texts.map((t) => `“${t}”`).join(', ') : 'no text'];
    if (q.examples.length) parts.push(`examples +${pos}${neg ? ` −${neg}` : ''}`);
    parts.push(scaleText(q.scale));
    return parts.join(' · ');
  }

  function renderRun(run) {
    const box = $('#w-run');
    const runs = W.state.runs;
    if (!run) {
      box.replaceChildren(el('div', {class: 'w-run-query', text: W.state.intent.text
        ? `Intent: ${W.state.intent.text}` : 'No run yet: the agent is getting ready.'}));
      return;
    }
    const last = runs[runs.length - 1];
    const done = run.tiles_total ? run.tiles_done / run.tiles_total : 0;
    const inAoi = run.count_in_aoi !== null && run.count_in_aoi !== undefined ? ` (${run.count_in_aoi} in the area)` : '';
    box.replaceChildren(...[
      el('div', {class: 'w-run-line'}, el('b', {text: run.run}),
        el('span', {text: `${run.count} objects${inAoi}`}),
        run.threshold !== null ? el('span', {class: 'w-run-query', text: `score ≥ ${fmt(run.threshold)}`}) : null,
        el('span', {class: 'w-run-query', text: queryLine(run.query)})),
      run.note ? el('div', {class: 'w-note', text: run.note}) : null,
      run.status === 'running' ? el('div', {class: 'w-progress'},
        el('div', {class: 'w-bar'}, el('div', {class: 'w-fill', style: `width:${Math.round(done * 100)}%`})),
        el('span', {text: run.waiting_for ? `waiting for ${run.waiting_for}`
          : `${run.tiles_done}/${run.tiles_total} tiles`})) : null,
      run.error ? el('div', {class: 'w-status error', text: run.error}) : null,
      last && last.run !== run.run ? el('div', {class: 'w-newer'}, `${last.run} is newer. `,
        el('button', {text: `Show ${last.run}`, onclick: () => { W.picked = last.run; render(); }})) : null,
      W.picked && W.picked !== (W.run || last.run) ? el('div', {class: 'w-newer'},
        el('button', {text: 'Back to this card’s run', onclick: () => { W.picked = null; render(); }})) : null,
    ].filter(Boolean));
  }

  function renderFinished(run) {
    const box = $('#w-finished');
    const f = W.state.finished;
    box.hidden = !f || !run || f.run !== run.run;
    if (box.hidden) return;
    const base = `${BASE}/agent/${enc(W.sid)}/export/${enc(f.run)}`;
    const links = [['pixels.geojson', 'GeoJSON (pixels)'], ['mask.png', 'Mask PNG'], ['csv', 'CSV']];
    if (W.state.image_info.georeferenced) links.unshift(['geojson', 'GeoJSON']);
    box.replaceChildren(el('p', {class: 'w-summary', text: f.summary}),
      el('div', {class: 'w-links'}, links.map(([ext, label]) => el('button', {class: 'w-button', text: label,
                                                                            onclick: () => openLink(authed(`${base}.${ext}`))}))));
  }

  function markChipText(m) {
    if (m.kind === 'wrong') return `✕ ${m.det}${m.comment ? `: ${m.comment}` : ' wrong'}`;
    if (m.kind === 'objects') {
      const dets = m.dets || [];
      const head = dets.length <= 2 ? dets.join(', ') : `${dets.slice(0, 2).join(', ')} +${dets.length - 2}`;
      const note = (m.comment || 'feedback').slice(0, 48);
      return `◎ ${head}: ${note}`;
    }
    if (m.kind === 'region') {
      const b = (m.box_px || []).map(Math.round).join(', ');
      const note = (m.comment || 'region').slice(0, 44);
      return `▢ [${b}]: ${note}`;
    }
    const pts = m.points_px || (m.point_px ? [m.point_px] : []);
    const where = pts.length <= 2 ? pts.map(px).join(', ') : `${px(pts[0])} +${pts.length - 1}`;
    return `+ ${where}${m.comment ? `: ${m.comment.slice(0, 40)}` : ''}`;
  }

  function renderMarks() {
    const list = marks().slice(-MAX_MARKS_SHOWN);
    $('#w-mark-list').replaceChildren(...list.map((m) => el('span', {class: `w-mark ${m.kind}`, title: m.comment || null},
      markChipText(m),
      m.scope ? el('span', {class: `w-scope-badge ${m.scope}`, text: m.scope === 'pattern' ? 'pattern' : 'local'}) : null,
      el('span', {class: `w-mark-state${m.seen ? ' seen' : ''}`,
                  text: m.seen ? '✓ agent has it' : W.sent.has(m.id) ? 'sent' : 'new'}),
      m.seen ? null : el('button', {title: 'Take back', text: '×', onclick: () => removeMark(m.id)}))));
    const unsent = pending().filter((m) => !W.sent.has(m.id)).length;
    const draftCount = (draft.dets.length ? 1 : 0) + (draft.points.length ? 1 : 0) + (draft.region ? 1 : 0);
    const total = unsent + draftCount;
    const send = $('#w-send');
    send.disabled = !total;
    send.textContent = total ? `Send ${total} to the agent` : 'Send to the agent';
  }

  // --- Folding: one open map in the chat ---------------------------------------------
  //
  // A card folds when its session has a newer card, unless the user opened it again or worked in it a moment ago
  // (then it folds at a later poll). Folded, it keeps its head line with the run in brief.

  const superseded = () => !!(W.card && W.state && W.state.cards > W.card);

  // A connector's cards share an origin, so a new card tells the older ones of its session at once (claude.ai's
  // docs suggest this, "instance supersession"); the polled state is the fallback, e.g. for a reopened chat.
  const cards = (() => { try { return new BroadcastChannel('mapflow-interactive-cards'); } catch (_) { return null; } })();
  if (cards) {
    cards.onmessage = (e) => {
      const m = e.data || {};
      if (m.sid !== W.sid || !W.card || !(m.card > W.card) || !W.state) return;
      W.state.cards = Math.max(W.state.cards || 0, m.card);
      render();
    };
  }

  function foldSummary(run) {
    if (!run) return W.state.intent.text ? `Intent: ${W.state.intent.text}` : 'no run yet';
    return [`${run.count} objects`, queryLine(run.query), run.note].filter(Boolean).join(' · ');
  }

  function setFolded(folded) {
    W.folded = folded;
    W.opened = !folded;
    render();
    if (folded) return;
    if (map) setTimeout(() => { map.invalidateSize(); refit(); }, 0);
    poll.now();
  }

  function render() {
    const s = W.state;
    if (!W.folded && !W.opened && superseded() && Date.now() - lastTouch > TOUCH_MS) W.folded = true;
    $('.w').classList.toggle('folded', W.folded);
    $('#w-fold').hidden = W.folded || !superseded();
    const run = shownRun();
    $('#w-title').textContent = s.image;
    const what = W.tool === 'start-session' ? 'session' : W.tool;
    $('#w-sub').textContent = PLATFORM ? what : `${s.model} · ${what}`; // the model's key ("sam3") isn't for users
    const pill = $('#w-status');
    pill.className = `w-pill ${!run ? '' : run.status === 'ready' ? 'done' : run.status === 'failed' ? 'error' : 'partial'}`;
    pill.textContent = s.finished && run && s.finished.run === run.run ? 'finished'
      : !run ? 'getting ready' : `${run.run}: ${run.status}`;
    $('#w-fold-sum').textContent = W.folded ? foldSummary(run) : '';
    if (W.folded) { updateContext(); return; }
    ensureMap(s.image_info);
    renderQaBar(run);
    renderRun(run);
    micro.syncState(s);
    renderFinished(run);
    renderMarks();
    if (map) {
      drawExamples();
      drawRun(run);
      styleMarked();
    } else if (s.image_info.state !== 'ready') {
      message(`The image is ${s.image_info.state || 'not ready'}…`);
    }
    updateContext();
  }

  function openLink(url) {
    host.request('ui/open-link', {url}).catch(() => window.open(url, '_blank', 'noopener'));
  }

  // --- The host's context: theme, styles, display mode, size --------------------------

  function applyContext() {
    const ctx = W.context;
    const root = document.documentElement;
    if (ctx.theme) root.dataset.theme = ctx.theme;
    const styles = ctx.styles || {};
    for (const [k, v] of Object.entries(styles.variables || {})) if (v) root.style.setProperty(k, v);
    if (styles.css && styles.css.fonts && !$('#w-fonts')) {
      document.head.append(el('style', {id: 'w-fonts', text: styles.css.fonts}));
    }
    // ChatGPT draws its own display-mode buttons; claude.ai leaves them to the app.
    const modes = ctx.availableDisplayModes || [];
    const full = $('#w-full'), wrap = $('.w-map-wrap'), grid = $('#g-grid'); // no map on the upload card or gallery
    if (full) full.hidden = !modes.includes('fullscreen') || 'openai' in window;
    const dims = ctx.containerDimensions || {};
    const limit = dims.height || dims.maxHeight;
    if (limit && !fullscreen() && wrap) wrap.style.height = `${Math.max(200, Math.min(340, limit - 190))}px`;
    if (grid) grid.style.maxHeight = limit && !fullscreen() ? `${Math.max(200, Math.min(560, limit - 110))}px` : '';
    applyDisplayMode();
  }

  async function toggleFullscreen() {
    const mode = fullscreen() ? 'inline' : 'fullscreen';
    try {
      const r = await host.request('ui/request-display-mode', {mode});
      W.context.displayMode = r.mode || mode;
    } catch (_) { return; }
    applyContext();
  }

  // As the ext-apps SDK measures it: the content's height (html at max-content) and the window's width.
  function reportSize() {
    let last = '', queued = false;
    const send = () => {
      queued = false;
      const html = document.documentElement;
      const before = html.style.height;
      html.style.height = 'max-content';
      const height = Math.ceil(html.getBoundingClientRect().height);
      html.style.height = before;
      const size = {width: Math.ceil(window.innerWidth), height};
      const key = `${size.width}x${size.height}`;
      if (key === last) return;
      last = key;
      host.notify('ui/notifications/size-changed', size);
    };
    const observer = new ResizeObserver(() => { if (!queued) { queued = true; requestAnimationFrame(send); } });
    observer.observe(document.documentElement);
    observer.observe(document.body);
    send();
  }

  // --- Start --------------------------------------------------------------------------

  function buildDom() {
    $('#app').replaceChildren(el('div', {class: 'w'},
      el('div', {class: 'w-head'},
        el('span', {class: 'w-title', id: 'w-title', text: BRAND}),
        el('span', {class: 'w-sub', id: 'w-sub', text: 'session'}),
        el('span', {class: 'w-pill', id: 'w-status', text: 'starting'}),
        el('span', {class: 'w-fold-sum', id: 'w-fold-sum'}),
        el('div', {class: 'w-actions'},
          el('button', {class: 'w-button', id: 'w-unfold', text: 'Show map', title: 'A newer card is below',
                        onclick: () => setFolded(false)}),
          el('button', {class: 'w-button', id: 'w-fold', text: 'Fold', hidden: true, title: 'A newer card is below',
                        onclick: () => setFolded(true)}),
          el('button', {class: 'w-button', id: 'w-live', text: 'Live page', title: 'The session’s live page',
                        onclick: () => W.sid && openLink(`${BASE}/agent/${enc(W.sid)}`)}),
          el('button', {class: 'w-button', id: 'w-demo', text: PLATFORM ? 'Continue by hand' : 'Open in demo',
                        title: 'The image page with this run’s query',
                        onclick: () => { const r = shownRun(); const url = r ? r.open_in_demo : W.state && W.state.open_in_demo; if (url) openLink(url); }}),
          el('button', {class: 'w-button', id: 'w-full', text: 'Full screen', hidden: true, onclick: toggleFullscreen}))),
      el('div', {class: 'w-qa', id: 'w-qa', hidden: true},
        el('select', {class: 'w-select', id: 'w-run-select', 'aria-label': 'Run', title: 'Switch run',
                      onchange: (e) => { W.picked = e.target.value; render(); }}),
        el('select', {class: 'w-select', id: 'w-color-by', 'aria-label': 'Color by', title: 'Color outlines by',
                      onchange: (e) => {
                        qa.colorBy = e.target.value;
                        styleMarked();
                        updateLegend();
                      }},
          el('option', {value: 'status', text: 'Color: Status (diff)'}),
          el('option', {value: 'class', text: 'Color: Class'}),
          el('option', {value: 'confidence', text: 'Color: Confidence'}),
          el('option', {value: 'area', text: 'Color: Area'})),
        el('span', {class: 'w-qa-spacer'}),
        el('button', {type: 'button', class: 'w-button active', id: 'w-toggle-removed', hidden: true,
                      'aria-pressed': 'true', title: 'Toggle removed polygons from parent run',
                      onclick: () => {
                        qa.showRemoved = !qa.showRemoved;
                        syncLayerVisibility();
                        updateQaButtons();
                      }}, 'Hide removed'),
        el('button', {type: 'button', class: 'w-button active', id: 'w-toggle-outlines', 'aria-pressed': 'true',
                      title: 'Hide or show outlines (press or hold Space to peek at raw imagery)',
                      onclick: () => setOutlinesVisible(!qa.outlinesVisible)},
          'Outlines', el('span', {class: 'w-kbd', text: 'Space'}))),
      el('div', {class: 'w-map-wrap'},
        el('div', {class: 'w-map', id: 'w-map'}),
        el('div', {class: 'w-map-tools'},
          el('button', {type: 'button', class: 'w-map-btn', id: 'w-region-btn', 'aria-pressed': 'false',
                        title: 'Drag a rectangle on the map to attach a region note (Esc to cancel)',
                        text: '▢ Region box', onclick: () => setRegionMode(!regionMode)})),
        el('div', {class: 'w-message', id: 'w-message', text: 'Waiting for the session…'}),
        el('div', {class: 'w-tooltip', id: 'w-tooltip', hidden: true}),
        el('div', {class: 'w-legend', id: 'w-legend', hidden: true})),
      el('div', {class: 'w-run', id: 'w-run'}),
      el('div', {class: 'w-microbar', id: 'w-microbar', hidden: true},
        el('button', {type: 'button', class: 'w-button danger', id: 'w-me-delete', text: 'Delete', disabled: true,
                      title: 'Instantly delete selected outlines (0 LLM tokens)', onclick: () => micro.deleteSelected()}),
        el('button', {type: 'button', class: 'w-button', id: 'w-me-wand', text: 'Wand +',
                      title: 'Click a missed object on the map to outline & add directly',
                      onclick: () => micro.setWandMode(!micro.wandMode)}),
        el('button', {type: 'button', class: 'w-button', id: 'w-me-undo', text: 'Undo', disabled: true,
                      title: 'Instantly undo last edit batch', onclick: () => micro.undo()}),
        el('button', {type: 'button', class: 'w-button', id: 'w-me-filter-toggle', text: 'Keep filter',
                      title: 'Live min-score & min-area filter sliders', onclick: () => micro.toggleKeep()}),
        el('button', {type: 'button', class: 'w-button', id: 'w-me-suspects-toggle', text: 'Suspects (0)',
                      title: 'Step through oversized, tiny, or low-score outlines', onclick: () => micro.toggleSuspects()}),
        el('span', {class: 'w-me-badge', id: 'w-me-badge', hidden: true})),
      el('div', {class: 'w-me-panel', id: 'w-wand-panel', hidden: true},
        el('div', {class: 'w-me-row'},
          el('span', {class: 'w-me-summary', id: 'w-wand-summary'}),
          el('button', {type: 'button', class: 'w-button ok', id: 'w-wand-accept', text: 'Accept', hidden: true,
                        onclick: () => micro.acceptWand()}),
          el('button', {type: 'button', class: 'w-button', id: 'w-wand-cancel', text: 'Exit wand',
                        onclick: () => micro.cancelWand()}))),
      el('div', {class: 'w-me-panel', id: 'w-keep-panel', hidden: true},
        el('div', {class: 'w-keep-grid'},
          el('div', {class: 'w-keep-field', id: 'w-keep-score-wrap'},
            el('label', {for: 'w-keep-score', text: 'Min score'}),
            el('input', {type: 'range', id: 'w-keep-score', min: '0', max: '0.95', step: '0.01', value: '0',
                         oninput: (e) => micro.setMinScore(e.target.value)}),
            el('span', {class: 'w-keep-val', id: 'w-keep-score-val', text: '0.00'})),
          el('div', {class: 'w-keep-field'},
            el('label', {for: 'w-keep-area', text: 'Min area'}),
            el('input', {type: 'range', id: 'w-keep-area', min: '0', max: '100', step: '1', value: '0',
                         oninput: (e) => micro.setMinArea(e.target.value)}),
            el('span', {class: 'w-keep-val', id: 'w-keep-area-val', text: '0 px²'}))),
        el('div', {class: 'w-me-row'},
          el('span', {class: 'w-me-summary', id: 'w-keep-summary'}),
          el('button', {type: 'button', class: 'w-button', id: 'w-keep-reset', text: 'Reset',
                        onclick: () => micro.resetKeep()}),
          el('button', {type: 'button', class: 'w-button primary', id: 'w-keep-apply', text: 'Apply filter',
                        disabled: true, onclick: () => micro.applyKeep()}))),
      el('div', {class: 'w-me-panel', id: 'w-suspects-panel', hidden: true},
        el('div', {class: 'w-me-row'},
          el('span', {class: 'w-me-summary', id: 'w-sus-summary'}),
          el('button', {type: 'button', class: 'w-button', id: 'w-sus-prev', text: '←',
                        onclick: () => micro.suspectStep(-1)}),
          el('button', {type: 'button', class: 'w-button ok', id: 'w-sus-ok', text: 'OK',
                        onclick: () => micro.suspectOk()}),
          el('button', {type: 'button', class: 'w-button danger', id: 'w-sus-delete', text: 'Delete',
                        onclick: () => micro.suspectDelete()}),
          el('button', {type: 'button', class: 'w-button', id: 'w-sus-next', text: 'Next →',
                        onclick: () => micro.suspectStep(1)}))),
      el('div', {class: 'w-finished', id: 'w-finished', hidden: true}),
      el('div', {class: 'w-marks'},
        el('p', {class: 'w-hint', text: 'Click or Shift-drag objects to multi-select, click the map for points, '
          + 'or draw a Region box. Choose Fix only here vs. Pattern across image, then press Send.'}),
        el('div', {class: 'w-draft', id: 'w-draft', hidden: true},
          el('div', {class: 'w-draft-head'},
            el('span', {class: 'w-draft-summary', id: 'w-draft-summary'}),
            el('button', {type: 'button', class: 'w-button', text: 'Clear', onclick: clearDraft})),
          el('div', {class: 'w-scope-toggle', id: 'w-draft-scope', role: 'group', 'aria-label': 'Feedback scope'}),
          el('div', {class: 'w-chips', id: 'w-draft-chips'}),
          el('form', {class: 'w-draft-form', onsubmit: (e) => { e.preventDefault(); submitDraft(); }},
            el('input', {type: 'text', class: 'w-feedback-input', id: 'w-feedback-text', maxlength: '500'}),
            el('button', {type: 'submit', class: 'w-button', text: 'Add'}))),
        el('div', {class: 'w-mark-list', id: 'w-mark-list'}),
        el('div', {class: 'w-send'},
          el('button', {class: 'w-button primary', id: 'w-send', text: 'Send to the agent', disabled: true,
                        onclick: sendToAgent}),
          el('span', {class: 'w-status', id: 'w-status-line'})))));
  }

  host.on('ui/notifications/tool-input', (p) => { W.args = p.arguments || {}; bind(); });
  host.on('ui/notifications/tool-input-partial', () => {});
  host.on('ui/notifications/tool-result', (p) => { W.data = parseResult(p); bind(); });
  host.on('ui/notifications/tool-cancelled', (p) => {
    if (!W.sid) message(`The call was cancelled${p.reason ? `: ${p.reason}` : ''}.`);
  });
  host.on('ui/notifications/host-context-changed', (p) => { Object.assign(W.context, p); applyContext(); });
  host.on('ui/resource-teardown', () => { poll.stop(); return {}; });

  async function start() {
    buildDom();
    for (const type of ['pointerdown', 'wheel', 'keydown']) {
      document.addEventListener(type, () => { lastTouch = Date.now(); }, {passive: true, capture: true});
    }
    reportSize();
    try {
      const r = await host.request('ui/initialize', {
        appInfo: {name: 'mapflow-interactive-session', version: '1'},
        appCapabilities: {availableDisplayModes: ['inline', 'fullscreen']},
        protocolVersion: PROTOCOL,
      });
      W.context = r.hostContext || {};
      W.capabilities = r.hostCapabilities || {};
      W.hostInfo = r.hostInfo || {};
      applyContext();
      host.notify('ui/notifications/initialized', {});
    } catch (e) {
      message(`This card shows a session of ${BRAND}; open it from a chat.`);
    }
  }

  // Hold or press Space to peek at raw imagery underneath (ignored when typing in inputs/selects).
  let spaceDownAt = 0, spacePrevVisible = true;
  const isEditable = (el) => !!(el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)));
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || !map || W.folded || isEditable(e.target)) return;
    e.preventDefault();
    if (e.repeat || spaceDownAt) return;
    spaceDownAt = Date.now();
    spacePrevVisible = qa.outlinesVisible;
    if (qa.outlinesVisible) setOutlinesVisible(false);
  });
  document.addEventListener('keyup', (e) => {
    if (e.code !== 'Space' || !spaceDownAt) return;
    e.preventDefault();
    const heldMs = Date.now() - spaceDownAt;
    spaceDownAt = 0;
    if (heldMs >= 220) {
      setOutlinesVisible(spacePrevVisible);
    } else {
      setOutlinesVisible(!spacePrevVisible);
    }
  });
  window.addEventListener('blur', () => {
    if (!spaceDownAt) return;
    spaceDownAt = 0;
    setOutlinesVisible(spacePrevVisible);
  });

  start();
})();

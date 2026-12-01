/* NetReviews — monitor contínuo de qualidade de conexão (PWA em JS puro) */
(() => {
'use strict';

// ============================================================
// Constantes
// ============================================================
const APP_NAME = 'NetReviews';
const APP_SLUG = 'netreviews';
const SCHEMA = 1;
const LS_CONFIG = 'netreviews:config:v1';
const LS_THEME = 'netreviews:theme:v1';
const LS_RECORDS = 'netreviews:records:v1'; // usado só se IndexedDB estiver indisponível
const CHART_POINTS = 60;
const HISTORY_ROWS = 30;

// Calibração da nota (latência HTTP de ida e volta, não ICMP)
const LAT_BEST = 80;    // ms ou menos = latência perfeita
const LAT_WORST = 2000; // ms ou mais = latência zero
const JIT_WORST = 300;  // variação média (ms) que zera a estabilidade

const DEFAULT_ENDPOINTS = [
  { name: 'Cloudflare',        url: 'https://www.cloudflare.com/cdn-cgi/trace' },
  { name: 'Cloudflare 1.1.1.1', url: 'https://1.1.1.1/cdn-cgi/trace' },
  { name: 'Google',            url: 'https://www.google.com/generate_204' },
  { name: 'Google Static',     url: 'https://www.gstatic.com/generate_204' },
  { name: 'Wikipedia',         url: 'https://www.wikipedia.org/static/favicon/wikipedia.ico' },
  { name: 'GitHub',            url: 'https://github.com/favicon.ico' },
  { name: 'AWS (Amazon)',      url: 'https://aws.amazon.com/favicon.ico' },
  { name: 'jsDelivr CDN',      url: 'https://cdn.jsdelivr.net/npm/jquery@3.7.1/package.json' },
  { name: 'Microsoft',         url: 'https://www.microsoft.com/favicon.ico' },
  { name: 'Apple',             url: 'https://www.apple.com/favicon.ico' },
  { name: 'Fastly',            url: 'https://www.fastly.com/favicon.ico' },
  { name: 'Mozilla',           url: 'https://www.mozilla.org/favicon.ico' },
];

const STATUS_TXT = { ok: 'OK', timeout: 'Timeout', erro: 'Falha', offline: 'Offline' };

// ============================================================
// Utilitários
// ============================================================
const $ = (s, r = document) => r.querySelector(s);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const round1 = n => Math.round(n * 10) / 10;
const fmt1 = n => round1(n).toFixed(1).replace('.', ',');               // 8.7 -> "8,7"
const pad = n => String(n).padStart(2, '0');
const dateStr = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeHMS = ts => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const timeHM = ts => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const localDateTime = ts => `${dateStr(new Date(ts))} ${timeHMS(ts)}`;
const uid = () => 'p_' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
const slug = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'perfil';
const hostOf = u => { try { return new URL(u).host; } catch { return u; } };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
const secs = ms => `${Math.max(0, Math.ceil(ms / 1000))} s`;

// ============================================================
// Configuração (localStorage)
// ============================================================
const defaultConfig = () => ({
  profiles: [{ id: 'p_casa', name: 'Casa' }],
  activeProfileId: 'p_casa',
  endpoints: DEFAULT_ENDPOINTS.map(e => ({ ...e, enabled: true })),
  settings: {
    cadence: 'auto',        // 'auto' = 60s / nº servidores ; 'fixed5' = 5s fixos
    timeoutMs: 3000,
    exportFormat: 'json',   // json | csv | both
    exportScope: 'profile', // profile | all
    retentionDays: 14,
    wakeLock: false,
    window: 12,             // medições usadas na nota instantânea (~1 min)
  },
  running: false,
  lastSave: null,
});

function loadConfig() {
  const d = defaultConfig();
  try {
    const raw = localStorage.getItem(LS_CONFIG);
    if (raw) {
      const c = JSON.parse(raw);
      const cfg = { ...d, ...c, settings: { ...d.settings, ...(c.settings || {}) } };
      if (!Array.isArray(cfg.profiles) || !cfg.profiles.length) cfg.profiles = d.profiles;
      if (!cfg.profiles.some(p => p.id === cfg.activeProfileId)) cfg.activeProfileId = cfg.profiles[0].id;
      if (!Array.isArray(cfg.endpoints) || !cfg.endpoints.length) cfg.endpoints = d.endpoints;
      return cfg;
    }
  } catch (e) { console.warn('Config inválida, usando padrão', e); }
  return d;
}
let C = loadConfig();
function saveConfig() { try { localStorage.setItem(LS_CONFIG, JSON.stringify(C)); } catch (e) { console.warn(e); } }

const activeProfile = () => C.profiles.find(p => p.id === C.activeProfileId) || C.profiles[0];
const enabledEndpoints = () => C.endpoints.filter(e => e.enabled && e.url);

// ============================================================
// Estado em memória
// ============================================================
const S = {
  records: [],              // todas as medições (ordenadas por ts)
  byProfile: new Map(),     // profileId -> [records]
  lastByKey: new Map(),     // `${profileId}|${url}` -> último record
  running: false,
  idx: 0,                   // índice do PRÓXIMO servidor na fila
  current: null,            // { ep, i, startedAt, pending, result }
  nextAt: 0,
  cycleMs: 60000,
  timer: null,
  worker: null,
  wakeLock: null,
  dirHandle: null,
  installEvt: null,
};

function rebuildIndexes() {
  S.records.sort((a, b) => a.ts - b.ts);
  S.byProfile = new Map();
  S.lastByKey = new Map();
  for (const r of S.records) {
    if (!S.byProfile.has(r.p)) S.byProfile.set(r.p, []);
    S.byProfile.get(r.p).push(r);
    S.lastByKey.set(`${r.p}|${r.u}`, r);
  }
}
const profileRecords = (p = C.activeProfileId) => S.byProfile.get(p) || [];

// ============================================================
// IndexedDB (com fallback para localStorage)
// ============================================================
let lsSaveT = null;
function lsSaveRecords() {
  clearTimeout(lsSaveT);
  lsSaveT = setTimeout(() => {
    try { localStorage.setItem(LS_RECORDS, JSON.stringify(S.records.slice(-20000))); }
    catch { try { localStorage.setItem(LS_RECORDS, JSON.stringify(S.records.slice(-4000))); } catch {} }
  }, 800);
}
function lsLoadRecords() { try { return JSON.parse(localStorage.getItem(LS_RECORDS) || '[]'); } catch { return []; } }

const DB = {
  db: null,
  get ok() { return !!this.db; },
  open() {
    return new Promise(res => {
      if (!('indexedDB' in window)) return res();
      let r;
      try { r = indexedDB.open('netreviews', 1); } catch { return res(); }
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('m')) {
          const st = d.createObjectStore('m', { keyPath: 'k' });
          st.createIndex('ts', 'ts');
          st.createIndex('p', 'p');
        }
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      };
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => res();
      r.onblocked = () => res();
    });
  },
  run(store, mode, fn) {
    return new Promise((res, rej) => {
      const tx = this.db.transaction(store, mode);
      const st = tx.objectStore(store);
      let out;
      const req = fn(st);
      if (req) req.onsuccess = () => { out = req.result; };
      tx.oncomplete = () => res(out);
      tx.onerror = () => rej(tx.error);
      tx.onabort = () => rej(tx.error);
    });
  },
  async all() { return this.ok ? (await this.run('m', 'readonly', s => s.getAll())) || [] : lsLoadRecords(); },
  async putMany(recs) {
    if (!recs.length) return;
    if (!this.ok) return lsSaveRecords();
    return this.run('m', 'readwrite', s => { recs.forEach(r => s.put(r)); });
  },
  async deleteBefore(ts) {
    if (!this.ok) return lsSaveRecords();
    return this.run('m', 'readwrite', s => {
      s.index('ts').openCursor(IDBKeyRange.upperBound(ts, true)).onsuccess = e => {
        const c = e.target.result; if (c) { c.delete(); c.continue(); }
      };
    });
  },
  async deleteProfile(p) {
    if (!this.ok) return lsSaveRecords();
    return this.run('m', 'readwrite', s => {
      s.index('p').openCursor(IDBKeyRange.only(p)).onsuccess = e => {
        const c = e.target.result; if (c) { c.delete(); c.continue(); }
      };
    });
  },
  async kvGet(k) { return this.ok ? this.run('kv', 'readonly', s => s.get(k)) : null; },
  async kvSet(k, v) { if (this.ok) return this.run('kv', 'readwrite', s => { s.put(v, k); }); },
  async kvDel(k) { if (this.ok) return this.run('kv', 'readwrite', s => { s.delete(k); }); },
};

// ============================================================
// Nota instantânea (0 a 10)
// ============================================================
// Usa as últimas N medições do perfil (≈1 min), com peso maior nas mais recentes.
// nota = 10 × sucesso² × (0,7 × latência + 0,3 × estabilidade)
function computeScore(win) {
  if (!win || !win.length) return null;
  let wSum = 0, okW = 0, latSum = 0, jitSum = 0, jitW = 0;
  win.forEach((r, i) => {
    const w = Math.pow(1.15, i);
    wSum += w;
    if (r.st === 'ok' && r.ms != null) {
      okW += w; latSum += r.ms * w;
      if (r.d != null) { jitSum += r.d * w; jitW += w; }
    }
  });
  const success = okW / wSum;
  if (!okW) return { score: 0, success: 0, latency: null, jitter: null, n: win.length };
  const latency = latSum / okW;
  const jitter = jitW ? jitSum / jitW : null;
  const latS = clamp(1 - Math.log(Math.max(latency, LAT_BEST) / LAT_BEST) / Math.log(LAT_WORST / LAT_BEST), 0, 1);
  const jitS = jitter == null ? 1 : clamp(1 - jitter / JIT_WORST, 0, 1);
  const score = round1(clamp(10 * success * success * (0.7 * latS + 0.3 * jitS), 0, 10));
  return { score, success, latency, jitter, n: win.length };
}

function levelOf(score, success) {
  if (score == null) return ['none', 'Aguardando medições'];
  if (success === 0) return ['off', 'Sem conexão'];
  if (score < 4) return ['bad', 'Ruim'];
  if (score < 6.5) return ['reg', 'Regular'];
  if (score < 8.5) return ['good', 'Boa'];
  return ['exc', 'Excelente'];
}

// ============================================================
// Medição (HTTP leve com timeout)
// ============================================================
function intervalMs() {
  const n = enabledEndpoints().length || 1;
  return C.settings.cadence === 'fixed5' ? 5000 : Math.max(1000, Math.round(60000 / n));
}

async function measure(ep) {
  if (!navigator.onLine) return { ok: false, st: 'offline', ms: null };
  const ctrl = new AbortController();
  const timeout = clamp(Math.min(+C.settings.timeoutMs || 3000, intervalMs() - 300), 500, 10000);
  const t = setTimeout(() => ctrl.abort(), timeout);
  const url = ep.url + (ep.url.includes('?') ? '&' : '?') + '_nr=' + Date.now();
  const t0 = performance.now();
  try {
    // no-cors: a resposta é opaca, mas chegar até ela já prova a ida e volta HTTP.
    await fetch(url, {
      method: 'GET', mode: 'no-cors', cache: 'no-store', credentials: 'omit',
      redirect: 'follow', referrerPolicy: 'no-referrer', signal: ctrl.signal,
    });
    return { ok: true, st: 'ok', ms: Math.round(performance.now() - t0) };
  } catch (e) {
    return { ok: false, st: e && e.name === 'AbortError' ? 'timeout' : 'erro', ms: null };
  } finally {
    clearTimeout(t);
  }
}

// ============================================================
// Agendador (Web Worker para não sofrer throttling em segundo plano)
// ============================================================
function makeWorker() {
  try {
    const src = `
      let t = null, next = 0, iv = 5000;
      function loop() {
        postMessage(Date.now());
        next += iv;
        while (next <= Date.now()) next += iv;
        t = setTimeout(loop, next - Date.now());
      }
      onmessage = e => {
        const d = e.data;
        clearTimeout(t); t = null;
        if (d.cmd === 'start') { iv = d.interval; next = Date.now(); loop(); }
      };`;
    const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    w.onmessage = () => tick();
    return w;
  } catch { return null; }
}
function startTimer() {
  stopTimer();
  const iv = intervalMs();
  if (!S.worker) S.worker = makeWorker();
  if (S.worker) S.worker.postMessage({ cmd: 'start', interval: iv });
  else { const loop = () => { tick(); S.timer = setTimeout(loop, iv); }; loop(); }
}
function stopTimer() {
  if (S.worker) S.worker.postMessage({ cmd: 'stop' });
  clearTimeout(S.timer); S.timer = null;
}

function start() {
  if (!enabledEndpoints().length) { toast('Ative ao menos um servidor em “Servidores”.'); return; }
  S.running = true; C.running = true; saveConfig();
  startTimer(); acquireWake(); renderRun(); renderNow();
}
function pause() {
  S.running = false; C.running = false; saveConfig();
  stopTimer(); S.nextAt = 0; releaseWake(); renderRun(); renderNow();
  document.title = APP_NAME;
}

async function tick() {
  if (!S.running) return;
  const eps = enabledEndpoints();
  if (!eps.length) { pause(); return; }
  const i = S.idx % eps.length;
  const ep = eps[i];
  S.idx = (i + 1) % eps.length;
  const iv = intervalMs();
  const now = Date.now();
  S.current = { ep, i, startedAt: now, pending: true, result: null };
  S.nextAt = now + iv;
  S.cycleMs = iv * eps.length;
  renderNow();
  const p = C.activeProfileId;
  const res = await measure(ep);
  if (S.current && S.current.startedAt === now) { S.current.pending = false; S.current.result = res; }
  addRecord(p, ep, now, res);
}

function addRecord(p, ep, ts, res) {
  const key = `${p}|${ep.url}`;
  const prev = S.lastByKey.get(key);
  // jitter = variação em relação à medição anterior do MESMO servidor
  const d = (res.ok && prev && prev.st === 'ok' && prev.ms != null && ts - prev.ts < 5 * 60000)
    ? Math.abs(res.ms - prev.ms) : null;
  const rec = { k: `${p}|${ts}|${ep.url}`, ts, p, s: ep.name, u: ep.url, ms: res.ms, st: res.st, d };
  const win = profileRecords(p).slice(-(C.settings.window - 1));
  win.push(rec);
  rec.sc = computeScore(win).score;

  S.records.push(rec);
  if (!S.byProfile.has(p)) S.byProfile.set(p, []);
  S.byProfile.get(p).push(rec);
  S.lastByKey.set(key, rec);
  DB.putMany([rec]).catch(e => console.warn(e));
  if (p === C.activeProfileId) renderAll();
}

// ============================================================
// Renderização
// ============================================================
function renderAll() {
  renderProfiles();
  renderScore();
  renderNow();
  renderHistory();
  drawChart();
  renderSaveHint();
}

function renderRun() {
  const b = $('#btnRun');
  b.textContent = S.running ? '⏸ Pausar' : '▶ Iniciar';
  b.classList.toggle('running', S.running);
  const pill = $('#runPill');
  pill.textContent = S.running ? 'Monitorando' : 'Pausado';
  pill.classList.toggle('on', S.running);
}

function renderProfiles() {
  const sel = $('#profileSelect');
  sel.innerHTML = C.profiles.map(p => `<option value="${esc(p.id)}" ${p.id === C.activeProfileId ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  $('#activeProfileName').textContent = activeProfile().name;
}

function renderScore() {
  const recs = profileRecords();
  const st = computeScore(recs.slice(-C.settings.window));
  const [lvl, label] = levelOf(st ? st.score : null, st ? st.success : null);
  $('#scoreCard').dataset.level = lvl;
  $('#scoreValue').textContent = st ? fmt1(st.score) : '–';
  $('#scoreLabel').textContent = label;
  $('#scoreBarFill').style.width = st ? `${st.score * 10}%` : '0';
  $('#statLat').textContent = st && st.latency != null ? `${Math.round(st.latency)} ms` : '–';
  $('#statLoss').textContent = st ? `${Math.round((1 - st.success) * 100)}%` : '–';
  $('#statJit').textContent = st && st.jitter != null ? `${Math.round(st.jitter)} ms` : '–';
  const t0 = startOfToday();
  let sum = 0, n = 0;
  for (let i = recs.length - 1; i >= 0 && recs[i].ts >= t0; i--) { sum += recs[i].sc || 0; n++; }
  $('#statDay').textContent = n ? fmt1(sum / n) : '–';
  document.title = st && S.running ? `${fmt1(st.score)} · ${APP_NAME}` : APP_NAME;
}

function renderNow() {
  const eps = enabledEndpoints();
  const n = eps.length;
  const iv = intervalMs();
  const now = Date.now();
  const cur = S.current;

  $('#nowCycle').textContent = n
    ? (C.settings.cadence === 'fixed5'
        ? `${n} servidores × 5 s = ciclo de ${Math.round(n * 5)} s`
        : `${n} servidores × ${(iv / 1000).toFixed(1).replace('.', ',').replace(',0', '')} s = cada um 1× por minuto`)
    : 'nenhum servidor ativo';

  if (cur) {
    $('#nowServer').textContent = cur.ep.name;
    $('#nowHost').textContent = cur.pending ? `${hostOf(cur.ep.url)} · medindo…`
      : `${hostOf(cur.ep.url)} · ${cur.result.ok ? cur.result.ms + ' ms' : STATUS_TXT[cur.result.st]}`;
  } else {
    $('#nowServer').textContent = '–';
    $('#nowHost').textContent = '\u00a0';
  }

  if (S.running && S.nextAt) {
    const left = S.nextAt - now;
    $('#nowNext').textContent = `em ${secs(left)}`;
    $('#nowNextServer').textContent = n ? eps[S.idx % n].name : '\u00a0';
    $('#nextBar').style.width = `${clamp(100 * (1 - left / iv), 0, 100)}%`;
    $('#nowBack').textContent = cur ? `em ${secs(cur.startedAt + S.cycleMs - now)}` : '–';
  } else {
    $('#nowNext').textContent = 'pausado';
    $('#nowNextServer').textContent = n ? eps[S.idx % n].name : '\u00a0';
    $('#nextBar').style.width = '0';
    $('#nowBack').textContent = '–';
  }

  // Fila
  const p = C.activeProfileId;
  $('#queueList').innerHTML = eps.map((ep, j) => {
    const last = S.lastByKey.get(`${p}|${ep.url}`);
    let dot = '', lastTxt = '–';
    if (last) {
      if (last.st === 'ok') { dot = last.ms > 600 ? 'slow' : 'ok'; lastTxt = `${last.ms} ms`; }
      else { dot = 'fail'; lastTxt = STATUS_TXT[last.st]; }
    }
    const isNow = cur && cur.i === j && cur.ep.url === ep.url && S.running;
    let eta = '–';
    if (S.running && S.nextAt) {
      if (isNow && cur.pending) eta = 'agora';
      else eta = `em ${secs(((j - S.idx + n) % n) * iv + (S.nextAt - now))}`;
    }
    return `<li class="q-item ${isNow ? 'is-now' : ''}" title="${esc(ep.url)}">
      <span class="q-num">${j + 1}</span>
      <span class="q-name"><i class="dot ${dot}"></i>${esc(ep.name)}</span>
      <span class="q-last">${lastTxt}</span>
      <span class="q-eta">${eta}</span></li>`;
  }).join('');
}

function renderHistory() {
  const recs = profileRecords();
  const rows = recs.slice(-HISTORY_ROWS).reverse();
  $('#histBody').innerHTML = rows.length ? rows.map(r => {
    const [lvl] = levelOf(r.sc, r.sc === 0 && r.st !== 'ok' ? 0 : 1);
    return `<tr>
      <td>${timeHMS(r.ts)}</td>
      <td>${esc(r.s)}</td>
      <td class="num">${r.ms != null ? r.ms + ' ms' : '–'}</td>
      <td class="${r.st === 'ok' ? 'st-ok' : 'st-fail'}">${STATUS_TXT[r.st] || r.st}</td>
      <td class="num"><span class="badge ${lvl}">${fmt1(r.sc || 0)}</span></td></tr>`;
  }).join('') : `<tr><td colspan="5" class="muted">Nenhuma medição neste perfil ainda.</td></tr>`;
  const today = recs.filter(r => r.ts >= startOfToday()).length;
  $('#histCount').textContent = `${recs.length} medições no perfil “${activeProfile().name}” · ${today} hoje`;
}

function latColor(ms, col) {
  if (ms < 150) return col('--exc');
  if (ms < 400) return col('--good');
  if (ms < 800) return col('--reg');
  return col('--bad');
}

function drawChart() {
  const cv = $('#chart');
  const w = cv.clientWidth, h = cv.clientHeight;
  if (!w || !h) return;
  const dpr = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  }
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const cs = getComputedStyle(document.documentElement);
  const col = n => cs.getPropertyValue(n).trim();
  const data = profileRecords().slice(-CHART_POINTS);
  const pl = 44, pr = 30, pt = 10, pb = 22;
  const pw = w - pl - pr, ph = h - pt - pb;

  ctx.font = '11px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  const okMs = data.filter(r => r.ms != null).map(r => r.ms);
  let max = Math.max(200, ...okMs);
  const step = max <= 500 ? 100 : max <= 1000 ? 250 : max <= 2000 ? 500 : 1000;
  max = Math.ceil(max / step) * step;

  ctx.strokeStyle = col('--border'); ctx.fillStyle = col('--muted'); ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = Math.round(pt + ph * i / 4) + .5;
    ctx.beginPath(); ctx.moveTo(pl, y); ctx.lineTo(pl + pw, y); ctx.stroke();
    ctx.textAlign = 'right'; ctx.fillText(String(Math.round(max * (1 - i / 4))), pl - 6, y);
    ctx.textAlign = 'left'; ctx.fillText(fmt1(10 * (1 - i / 4)).replace(',0', ''), pl + pw + 6, y);
  }
  if (!data.length) {
    ctx.textAlign = 'center';
    ctx.fillText('Sem medições ainda — toque em Iniciar', pl + pw / 2, pt + ph / 2);
    return;
  }
  const slot = pw / CHART_POINTS;
  const off = CHART_POINTS - data.length;
  const bw = Math.max(1, slot * 0.7);
  data.forEach((r, i) => {
    const x = pl + (off + i) * slot + (slot - bw) / 2;
    if (r.ms == null) {
      ctx.fillStyle = col('--bad');
      ctx.globalAlpha = .22; ctx.fillRect(x, pt, bw, ph);
      ctx.globalAlpha = 1; ctx.fillRect(x, pt + ph - 5, bw, 5);
    } else {
      const bh = Math.max(2, ph * Math.min(r.ms, max) / max);
      ctx.fillStyle = latColor(r.ms, col);
      ctx.globalAlpha = .8; ctx.fillRect(x, pt + ph - bh, bw, bh); ctx.globalAlpha = 1;
    }
  });
  ctx.strokeStyle = col('--line'); ctx.lineWidth = 2.2; ctx.lineJoin = 'round';
  ctx.beginPath();
  data.forEach((r, i) => {
    const x = pl + (off + i) * slot + slot / 2;
    const y = pt + ph * (1 - (r.sc || 0) / 10);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  });
  ctx.stroke();
  ctx.fillStyle = col('--muted');
  ctx.textAlign = 'left'; ctx.fillText(timeHM(data[0].ts), pl + off * slot, h - 8);
  ctx.textAlign = 'right'; ctx.fillText(timeHM(data[data.length - 1].ts), pl + pw, h - 8);
}

// ============================================================
// Salvar (arquivo diário) e Abrir
// ============================================================
function saveBaseName() {
  const scope = C.settings.exportScope;
  return `${APP_SLUG}_${dateStr()}${scope === 'profile' ? '_' + slug(activeProfile().name) : ''}`;
}

function buildExport(recs, profiles) {
  const scores = recs.map(r => r.sc || 0);
  const okN = recs.filter(r => r.st === 'ok').length;
  const prof = activeProfile();
  return {
    app: APP_NAME,
    schema: SCHEMA,
    date: dateStr(),
    exportedAt: new Date().toISOString(),
    scope: C.settings.exportScope,
    activeProfile: { id: prof.id, name: prof.name },
    profiles: profiles.map(p => ({ id: p.id, name: p.name })),
    endpoints: C.endpoints.map(e => ({ name: e.name, url: e.url, enabled: !!e.enabled })),
    summary: {
      measurements: recs.length,
      from: recs.length ? new Date(recs[0].ts).toISOString() : null,
      to: recs.length ? new Date(recs[recs.length - 1].ts).toISOString() : null,
      successRate: recs.length ? round1(100 * okN / recs.length) : null,
      averageScore: scores.length ? round1(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
    },
    measurements: recs.map(r => ({
      timestamp: new Date(r.ts).toISOString(),
      ts: r.ts,
      profileId: r.p,
      profile: (C.profiles.find(p => p.id === r.p) || {}).name || r.p,
      server: r.s,
      url: r.u,
      latency_ms: r.ms,
      status: r.st,
      jitter_ms: r.d,
      score: round1(r.sc || 0),
    })),
  };
}

function csvField(v) {
  const s = v == null ? '' : String(v);
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const CSV_HEAD = ['data_hora', 'timestamp_ms', 'perfil_id', 'perfil', 'servidor', 'url', 'latencia_ms', 'status', 'jitter_ms', 'nota'];
function buildCsv(data) {
  const lines = [CSV_HEAD.join(';')];
  for (const m of data.measurements) {
    lines.push([localDateTime(m.ts), m.ts, m.profileId, m.profile, m.server, m.url,
      m.latency_ms ?? '', m.status, m.jitter_ms ?? '', fmt1(m.score)].map(csvField).join(';'));
  }
  return '\uFEFF' + lines.join('\r\n');
}

function downloadFile(f) {
  const url = URL.createObjectURL(new Blob([f.content], { type: f.type }));
  const a = document.createElement('a');
  a.href = url; a.download = f.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function ensurePerm(handle) {
  try {
    const opts = { mode: 'readwrite' };
    if ((await handle.queryPermission(opts)) === 'granted') return true;
    return (await handle.requestPermission(opts)) === 'granted';
  } catch { return false; }
}

async function doSave() {
  const dirOk = S.dirHandle ? await ensurePerm(S.dirHandle) : false; // pedir antes (gesto do usuário)
  const scope = C.settings.exportScope;
  const prof = activeProfile();
  const recs = scope === 'all' ? S.records : profileRecords(prof.id);
  if (!recs.length) { toast('Ainda não há medições para salvar.'); return; }
  const base = saveBaseName();
  const data = buildExport(recs, scope === 'all' ? C.profiles : [prof]);
  const fmt = C.settings.exportFormat;
  const files = [];
  if (fmt === 'json' || fmt === 'both') files.push({ name: base + '.json', type: 'application/json', content: JSON.stringify(data, null, 1) });
  if (fmt === 'csv' || fmt === 'both') files.push({ name: base + '.csv', type: 'text/csv;charset=utf-8', content: buildCsv(data) });

  const sameDay = !!(C.lastSave && C.lastSave.base === base);
  let wroteToFolder = false;
  if (dirOk) {
    try {
      for (const f of files) {
        const fh = await S.dirHandle.getFileHandle(f.name, { create: true });
        const w = await fh.createWritable(); // sobrescreve o arquivo do dia
        await w.write(new Blob([f.content], { type: f.type }));
        await w.close();
      }
      wroteToFolder = true;
    } catch (e) { console.warn('Falha ao gravar na pasta, usando download', e); }
  }
  if (!wroteToFolder) files.forEach(downloadFile);

  C.lastSave = { base, date: dateStr(), at: Date.now(), count: recs.length };
  saveConfig();
  DB.kvSet('daily:' + base, { savedAt: Date.now(), count: recs.length }).catch(() => {}); // registro do dia (substituído)
  renderSaveHint();

  const names = files.map(f => f.name).join(' + ');
  if (wroteToFolder) toast(sameDay ? `Arquivo de hoje atualizado: ${names}` : `Novo arquivo do dia criado: ${names}`, 4500);
  else toast(sameDay
    ? `Registro de hoje atualizado (${names}). Se o navegador criar uma cópia “(1)”, escolha uma pasta em Ajustes para substituir automaticamente.`
    : `Arquivo do dia salvo: ${names}`, 6000);
}

function renderSaveHint() {
  const base = saveBaseName();
  const ext = C.settings.exportFormat === 'csv' ? '.csv' : C.settings.exportFormat === 'both' ? '.json/.csv' : '.json';
  const dest = S.dirHandle ? `pasta “${S.dirHandle.name}”` : 'downloads do navegador';
  const ls = C.lastSave;
  const msg = ls && ls.base === base
    ? `Salvo hoje às ${timeHM(ls.at)} → ${base}${ext}. Salvar de novo atualiza o arquivo de hoje.`
    : `Próximo salvamento: ${base}${ext}`;
  $('#saveHint').textContent = `${msg} · Destino: ${dest}`;
}

// --- CSV parser (para reabrir arquivos .csv do próprio app) ---
function parseCsv(text, sep = ';') {
  text = text.replace(/^\uFEFF/, '');
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.filter(r => r.length > 1);
}
function csvToData(text) {
  const rows = parseCsv(text);
  const head = rows.shift().map(h => h.trim());
  const ix = n => head.indexOf(n);
  if (ix('timestamp_ms') < 0) throw new Error('CSV sem cabeçalho do NetReviews');
  const profiles = new Map();
  const measurements = rows.map(r => {
    const pid = r[ix('perfil_id')], pname = r[ix('perfil')];
    if (pid && !profiles.has(pid)) profiles.set(pid, { id: pid, name: pname || pid });
    const lat = r[ix('latencia_ms')], jit = r[ix('jitter_ms')];
    return {
      ts: Number(r[ix('timestamp_ms')]), profileId: pid, profile: pname,
      server: r[ix('servidor')], url: r[ix('url')],
      latency_ms: lat === '' ? null : Number(lat), status: r[ix('status')] || 'ok',
      jitter_ms: jit === '' ? null : Number(jit),
      score: Number(String(r[ix('nota')] || '0').replace(',', '.')),
    };
  });
  const list = [...profiles.values()];
  return { app: APP_NAME, profiles: list, activeProfile: list.length === 1 ? list[0] : null, measurements };
}

async function importFile(file) {
  let data;
  try {
    const text = await file.text();
    data = (/\.csv$/i.test(file.name) || /^\uFEFF?data_hora;/.test(text)) ? csvToData(text) : JSON.parse(text);
  } catch (e) { toast('Não foi possível ler o arquivo (JSON/CSV inválido).'); return; }
  if (!data || !Array.isArray(data.measurements)) { toast('Arquivo não reconhecido como do NetReviews.'); return; }

  // Perfis: reaproveita por id ou por nome; cria os que faltarem
  const idMap = new Map();
  const resolveProfile = (id, name) => {
    if (id && idMap.has(id)) return idMap.get(id);
    let p = id && C.profiles.find(x => x.id === id);
    if (!p && name) p = C.profiles.find(x => x.name.trim().toLowerCase() === String(name).trim().toLowerCase());
    if (!p) { p = { id: id || uid(), name: name || 'Importado' }; C.profiles.push(p); }
    if (id) idMap.set(id, p.id);
    return p.id;
  };
  (data.profiles || []).forEach(fp => resolveProfile(fp.id, fp.name));

  const existing = new Set(S.records.map(r => r.k));
  const added = [];
  for (const m of data.measurements) {
    const ts = Number(m.ts ?? Date.parse(m.timestamp));
    if (!Number.isFinite(ts)) continue;
    const p = (m.profileId || m.profile) ? resolveProfile(m.profileId, m.profile) : C.activeProfileId;
    const u = m.url || m.server || '';
    const rec = {
      k: `${p}|${ts}|${u}`, ts, p, s: m.server || hostOf(u), u,
      ms: m.latency_ms == null || m.latency_ms === '' ? null : Number(m.latency_ms),
      st: STATUS_TXT[m.status] ? m.status : (m.latency_ms != null ? 'ok' : 'erro'),
      d: m.jitter_ms == null || m.jitter_ms === '' ? null : Number(m.jitter_ms),
      sc: typeof m.score === 'number' ? m.score : Number(String(m.score ?? 0).replace(',', '.')) || 0,
    };
    if (existing.has(rec.k)) continue;
    existing.add(rec.k);
    added.push(rec);
  }
  S.records.push(...added);
  rebuildIndexes();
  await DB.putMany(added).catch(e => console.warn(e));

  if (data.activeProfile && (data.activeProfile.id || data.activeProfile.name)) {
    C.activeProfileId = resolveProfile(data.activeProfile.id, data.activeProfile.name);
  }
  saveConfig();
  renderAll();
  toast(`Arquivo carregado: ${data.measurements.length} medições (${added.length} novas). O monitoramento continua a partir deste histórico.`, 5500);
  if (!S.running) start();
}

// ============================================================
// Perfis
// ============================================================
function switchProfile(id) {
  if (!C.profiles.some(p => p.id === id)) return;
  C.activeProfileId = id;
  saveConfig();
  renderAll();
  renderProfileList();
  toast(`Perfil ativo: ${activeProfile().name}`);
}

function renderProfileList() {
  $('#profileList').innerHTML = C.profiles.map(p => `
    <li data-id="${esc(p.id)}" class="${p.id === C.activeProfileId ? 'active' : ''}">
      <input class="pname" value="${esc(p.name)}" maxlength="40" aria-label="Nome do perfil">
      <span class="pcount">${profileRecords(p.id).length} med.</span>
      <button class="btn" data-act="use" ${p.id === C.activeProfileId ? 'disabled' : ''}>${p.id === C.activeProfileId ? 'Ativo' : 'Usar'}</button>
      <button class="btn danger" data-act="del">Excluir</button>
    </li>`).join('');
}

async function deleteProfile(id) {
  if (C.profiles.length <= 1) { toast('Mantenha pelo menos um perfil.'); return; }
  const p = C.profiles.find(x => x.id === id);
  const n = profileRecords(id).length;
  if (!confirm(`Excluir o perfil “${p.name}” e suas ${n} medições deste aparelho?`)) return;
  C.profiles = C.profiles.filter(x => x.id !== id);
  if (C.activeProfileId === id) C.activeProfileId = C.profiles[0].id;
  S.records = S.records.filter(r => r.p !== id);
  rebuildIndexes();
  await DB.deleteProfile(id).catch(() => {});
  saveConfig(); renderAll(); renderProfileList();
}

// ============================================================
// Servidores
// ============================================================
let draft = [];
function renderServerRows() {
  $('#serverList').innerHTML = draft.map((e, i) => `
    <div class="srow" data-i="${i}">
      <input type="checkbox" data-f="enabled" ${e.enabled ? 'checked' : ''} aria-label="Ativo">
      <input type="text" data-f="name" value="${esc(e.name)}" placeholder="Nome">
      <input type="url" data-f="url" value="${esc(e.url)}" placeholder="https://exemplo.com/favicon.ico">
      <button class="icon-btn" data-act="del" aria-label="Remover">✕</button>
    </div>`).join('');
  updateServerInfo();
}
function updateServerInfo() {
  const n = draft.filter(e => e.enabled && e.url).length;
  const iv = C.settings.cadence === 'fixed5' ? 5 : (n ? Math.max(1, 60 / n) : 0);
  $('#serverInfo').textContent = n
    ? `${n} servidores ativos → 1 medição a cada ${iv.toFixed(1).replace('.', ',').replace(',0', '')} s${C.settings.cadence === 'fixed5' ? ` (ciclo de ${n * 5} s)` : ' (cada servidor 1× por minuto)'}.`
    : 'Nenhum servidor ativo.';
}
function applyServers() {
  const clean = [];
  for (const e of draft) {
    const url = (e.url || '').trim(), name = (e.name || '').trim();
    if (!url) continue;
    let u;
    try { u = new URL(url); } catch { toast(`URL inválida: ${url}`); return; }
    if (!/^https?:$/.test(u.protocol)) { toast(`Use http(s): ${url}`); return; }
    if (location.protocol === 'https:' && u.protocol === 'http:') { toast(`Navegadores bloqueiam HTTP dentro de páginas HTTPS: ${url}`); return; }
    clean.push({ name: name || u.host, url: u.href, enabled: !!e.enabled });
  }
  if (!clean.some(e => e.enabled)) { toast('Ative ao menos um servidor.'); return; }
  C.endpoints = clean;
  S.idx = 0; S.current = null;
  saveConfig();
  if (S.running) startTimer();
  renderAll();
  $('#dlgServers').close();
  toast('Servidores atualizados. A fila recomeçou do primeiro.');
}

// ============================================================
// Ajustes
// ============================================================
function fillSettings() {
  const s = C.settings;
  $('#setCadence').value = s.cadence;
  $('#setTimeout').value = s.timeoutMs;
  $('#setFormat').value = s.exportFormat;
  $('#setScope').value = s.exportScope;
  $('#setRetention').value = s.retentionDays;
  $('#setWake').checked = !!s.wakeLock;
  const fsOk = 'showDirectoryPicker' in window;
  $('#btnPickFolder').disabled = !fsOk;
  $('#btnClearFolder').disabled = !S.dirHandle;
  $('#folderName').textContent = S.dirHandle ? S.dirHandle.name : 'Downloads do navegador';
  $('#folderHelp').textContent = fsOk
    ? 'Com uma pasta escolhida, “Salvar” substitui o arquivo do dia na própria pasta e cria um novo arquivo a cada novo dia.'
    : 'Este navegador não permite gravar direto em pasta (comum no celular, Safari e Firefox). O app baixa o arquivo do dia; o navegador pode criar cópias “(1)”.';
  if (!('wakeLock' in navigator)) { $('#setWake').disabled = true; }
}
function readSettings() {
  const s = C.settings;
  const old = { cadence: s.cadence, timeoutMs: s.timeoutMs };
  s.cadence = $('#setCadence').value;
  s.timeoutMs = clamp(parseInt($('#setTimeout').value, 10) || 3000, 500, 10000);
  s.exportFormat = $('#setFormat').value;
  s.exportScope = $('#setScope').value;
  s.retentionDays = clamp(parseInt($('#setRetention').value, 10) || 14, 1, 365);
  s.wakeLock = $('#setWake').checked;
  saveConfig();
  if (S.running && (old.cadence !== s.cadence)) { S.idx = 0; startTimer(); }
  if (s.wakeLock) acquireWake(); else releaseWake();
  prune();
  renderAll();
}

async function prune() {
  const cutoff = Date.now() - C.settings.retentionDays * 86400000;
  if (S.records.length && S.records[0].ts < cutoff) {
    S.records = S.records.filter(r => r.ts >= cutoff);
    rebuildIndexes();
    await DB.deleteBefore(cutoff).catch(() => {});
  }
}

// ============================================================
// Wake Lock, rede, instalação, toast
// ============================================================
async function acquireWake() {
  if (!C.settings.wakeLock || !S.running || S.wakeLock || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  try {
    S.wakeLock = await navigator.wakeLock.request('screen');
    S.wakeLock.addEventListener('release', () => { S.wakeLock = null; });
  } catch {}
}
function releaseWake() { try { S.wakeLock && S.wakeLock.release(); } catch {} S.wakeLock = null; }

function renderNet() {
  const on = navigator.onLine;
  const el = $('#netState');
  el.classList.toggle('offline', !on);
  el.lastElementChild.textContent = on ? 'Online' : 'Offline';
}

let toastT = null;
function toast(msg, ms = 3500) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('show'), ms);
}

// ============================================================
// Menu hambúrguer, tema e tela cheia
// ============================================================
const menuEls = () => ({ btn: $('#btnMenu'), panel: $('#menuPanel'), back: $('#menuBackdrop') });
function setMenu(open) {
  const { btn, panel, back } = menuEls();
  panel.hidden = !open; back.hidden = !open;
  btn.setAttribute('aria-expanded', String(open));
  if (open) panel.querySelector('.mbtn').focus();
}
const menuOpen = () => !menuEls().panel.hidden;

const sysDark = () => !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
function effectiveTheme() {
  const t = document.documentElement.dataset.theme;
  return t === 'dark' || t === 'light' ? t : (sysDark() ? 'dark' : 'light');
}
function applyTheme(t) { // t: 'light' | 'dark' | null (seguir o sistema)
  const r = document.documentElement;
  if (t) r.dataset.theme = t; else delete r.dataset.theme;
  const eff = effectiveTheme();
  r.dataset.eff = eff;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = eff === 'dark' ? '#0b1120' : '#2563eb';
  drawChart();
}
function loadTheme() {
  let t = null;
  try { t = localStorage.getItem(LS_THEME); } catch {}
  applyTheme(t === 'light' || t === 'dark' ? t : null);
}
function toggleTheme() {
  const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem(LS_THEME, next); } catch {}
  applyTheme(next);
}

const fsEnabled = () => document.fullscreenEnabled || document.webkitFullscreenEnabled;
async function toggleFullscreen() {
  const d = document, el = d.documentElement;
  const on = d.fullscreenElement || d.webkitFullscreenElement;
  try {
    if (on) await (d.exitFullscreen || d.webkitExitFullscreen).call(d);
    else if (fsEnabled()) await (el.requestFullscreen || el.webkitRequestFullscreen).call(el);
    else toast('Este navegador não oferece tela cheia. Instale o app na tela inicial para abrir sem barras.', 5000);
  } catch { toast('Não foi possível entrar em tela cheia.'); }
}
function renderFullscreen() {
  const on = !!(document.fullscreenElement || document.webkitFullscreenElement);
  document.documentElement.classList.toggle('is-fullscreen', on);
  const b = $('#btnFullscreen');
  const label = on ? 'Sair da tela cheia' : 'Tela cheia';
  b.title = label; b.setAttribute('aria-label', label);
}

// ============================================================
// Eventos
// ============================================================
function bindUI() {
  // Menu
  $('#btnMenu').addEventListener('click', () => setMenu(!menuOpen()));
  $('#menuBackdrop').addEventListener('click', () => setMenu(false));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && menuOpen()) { setMenu(false); $('#btnMenu').focus(); } });
  // qualquer item do menu (exceto tema e tela cheia) fecha o painel
  $('#menuPanel').addEventListener('click', e => {
    const b = e.target.closest('.mbtn'); if (!b) return;
    if (b.id !== 'btnTheme' && b.id !== 'btnFullscreen') setMenu(false);
  });
  $('#btnTheme').addEventListener('click', toggleTheme);
  $('#btnFullscreen').addEventListener('click', toggleFullscreen);
  document.addEventListener('fullscreenchange', renderFullscreen);
  document.addEventListener('webkitfullscreenchange', renderFullscreen);

  $('#btnRun').addEventListener('click', () => (S.running ? pause() : start()));
  $('#btnSave').addEventListener('click', doSave);
  $('#btnOpen').addEventListener('click', () => $('#fileInput').click());
  $('#fileInput').addEventListener('change', e => {
    const f = e.target.files && e.target.files[0];
    if (f) importFile(f);
    e.target.value = '';
  });
  $('#profileSelect').addEventListener('change', e => switchProfile(e.target.value));

  // Perfis
  $('#btnProfiles').addEventListener('click', () => { renderProfileList(); $('#dlgProfiles').showModal(); });
  $('#formAddProfile').addEventListener('submit', e => {
    e.preventDefault();
    const name = $('#newProfileName').value.trim();
    if (!name) return;
    if (C.profiles.some(p => p.name.toLowerCase() === name.toLowerCase())) { toast('Já existe um perfil com esse nome.'); return; }
    const p = { id: uid(), name };
    C.profiles.push(p);
    $('#newProfileName').value = '';
    switchProfile(p.id);
  });
  $('#profileList').addEventListener('click', e => {
    const btn = e.target.closest('button[data-act]'); if (!btn) return;
    const id = btn.closest('li').dataset.id;
    if (btn.dataset.act === 'use') switchProfile(id);
    if (btn.dataset.act === 'del') deleteProfile(id);
  });
  $('#profileList').addEventListener('change', e => {
    if (!e.target.classList.contains('pname')) return;
    const id = e.target.closest('li').dataset.id;
    const p = C.profiles.find(x => x.id === id);
    const name = e.target.value.trim();
    if (!name) { e.target.value = p.name; return; }
    if (C.profiles.some(x => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) {
      toast('Já existe um perfil com esse nome.'); e.target.value = p.name; return;
    }
    p.name = name; saveConfig(); renderAll(); toast('Perfil renomeado.');
  });

  // Servidores
  $('#btnServers').addEventListener('click', () => {
    draft = C.endpoints.map(e => ({ ...e }));
    renderServerRows();
    $('#dlgServers').showModal();
  });
  $('#serverList').addEventListener('input', e => {
    const row = e.target.closest('.srow'); if (!row) return;
    const f = e.target.dataset.f; if (!f) return;
    draft[+row.dataset.i][f] = f === 'enabled' ? e.target.checked : e.target.value;
    updateServerInfo();
  });
  $('#serverList').addEventListener('click', e => {
    const b = e.target.closest('button[data-act="del"]'); if (!b) return;
    draft.splice(+b.closest('.srow').dataset.i, 1);
    renderServerRows();
  });
  $('#btnAddServer').addEventListener('click', () => { draft.push({ name: '', url: 'https://', enabled: true }); renderServerRows(); });
  $('#btnResetServers').addEventListener('click', () => { draft = DEFAULT_ENDPOINTS.map(e => ({ ...e, enabled: true })); renderServerRows(); });
  $('#btnSaveServers').addEventListener('click', applyServers);

  // Ajustes
  $('#btnSettings').addEventListener('click', () => { fillSettings(); $('#dlgSettings').showModal(); });
  ['#setCadence', '#setTimeout', '#setFormat', '#setScope', '#setRetention', '#setWake']
    .forEach(s => $(s).addEventListener('change', readSettings));
  $('#btnPickFolder').addEventListener('click', async () => {
    try {
      const h = await window.showDirectoryPicker({ id: 'netreviews', mode: 'readwrite' });
      S.dirHandle = h;
      await DB.kvSet('dir', h).catch(() => {});
      fillSettings(); renderSaveHint();
      toast(`Pasta escolhida: ${h.name}`);
    } catch (e) { if (e.name !== 'AbortError') toast('Não foi possível usar essa pasta.'); }
  });
  $('#btnClearFolder').addEventListener('click', async () => {
    S.dirHandle = null; await DB.kvDel('dir').catch(() => {});
    fillSettings(); renderSaveHint();
  });
  $('#btnClearHistory').addEventListener('click', async () => {
    const p = activeProfile();
    if (!confirm(`Apagar todas as medições do perfil “${p.name}” deste aparelho? (Arquivos já salvos não são afetados.)`)) return;
    S.records = S.records.filter(r => r.p !== p.id);
    rebuildIndexes();
    await DB.deleteProfile(p.id).catch(() => {});
    renderAll(); toast('Histórico do perfil apagado.');
  });

  // Rede / visibilidade / instalação
  window.addEventListener('online', renderNet);
  window.addEventListener('offline', renderNet);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { acquireWake(); renderAll(); }
  });
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault(); S.installEvt = e; $('#btnInstall').hidden = false;
  });
  window.addEventListener('appinstalled', () => { $('#btnInstall').hidden = true; toast('NetReviews instalado!'); });
  $('#btnInstall').addEventListener('click', async () => {
    if (!S.installEvt) return;
    S.installEvt.prompt();
    await S.installEvt.userChoice.catch(() => {});
    S.installEvt = null; $('#btnInstall').hidden = true;
  });

  if ('ResizeObserver' in window) new ResizeObserver(() => drawChart()).observe($('#chart'));
  else window.addEventListener('resize', drawChart);
  if (window.matchMedia) window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyTheme(document.documentElement.dataset.theme || null));
}

// ============================================================
// Inicialização
// ============================================================
async function init() {
  loadTheme();
  bindUI();
  renderFullscreen();
  renderNet();
  renderRun();
  renderAll();

  await DB.open();
  S.records = (await DB.all().catch(() => [])) || [];
  rebuildIndexes();
  await prune();
  try { S.dirHandle = (await DB.kvGet('dir')) || null; } catch { S.dirHandle = null; }

  renderAll();
  if (C.running) start(); // retoma o monitoramento contínuo após recarregar

  setInterval(() => { if (document.visibilityState === 'visible') renderNow(); }, 500);
  setInterval(() => { renderSaveHint(); }, 60000); // virada do dia muda o nome do arquivo

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW não registrado', e));
  }
}

init();
})();

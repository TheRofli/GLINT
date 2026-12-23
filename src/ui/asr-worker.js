'use strict';
// Offline real-time streaming TinyASR WebAssembly worker (MV3-safe, zero blob: URLs, zero external network).
// Reads built-in files from chrome-extension://<id>/assets/asr/ and extra language packs from IndexedDB (glint-asr-db).

const DB_NAME = 'glint-asr-db';
const DB_STORE = 'packs';
const BUILTIN_FILE = 'en-ru-uk.tzf';
const BEAM = 1; // Matches official TinyASR web demo for fast streaming
const LID_AT = [[1, 0.85], [2, 0.75], [5, 0.6]];
const LID_MOVE = 0.4;
const MAX_REPLAY_SAMPLES = 30 * 16000;

let assetBase = '';
let wasmBytes = null;
let vadBytes = null;

let asrEx = null;
let lidEx = null;
let lidHandle = 0;
let lidLangs = [];

const models = {}; // filename -> tinyasr_models pointer
let activeSession = 0;
let activeFile = '';
let activeLang = 'ru';
let autoMode = true;
let availablePacks = {}; // baseLang -> { file, code }

let committedWords = [];
let openWords = [];
let tailWords = [];
let recAudio = [];
let recSamples = 0;
let lidStep = 0;
let lidConfirmed = false;
let lidSwitching = false;

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('indexedDB open failed'));
  });
}

async function idbGetPack(file) {
  const db = await openDb();
  return await new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readonly');
    const req = tx.objectStore(DB_STORE).get(file);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error || new Error('indexedDB get failed'));
  });
}

async function gunzip(buf) {
  const head = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b) return buf;
  return await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

async function fetchLocalArrayBuffer(name) {
  const r = await fetch(assetBase + name);
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  return await r.arrayBuffer();
}

async function loadWasmBytes() {
  try {
    const relaxed = await fetchLocalArrayBuffer('tinyasr-relaxed.wasm');
    if (relaxed && WebAssembly.validate(relaxed)) return relaxed;
  } catch {}
  return await fetchLocalArrayBuffer('tinyasr.wasm');
}

function instantiateSingle(bytes) {
  return new WebAssembly.Instance(new WebAssembly.Module(bytes), {
    env: { now: () => performance.now() / 1000 },
  }).exports;
}

function memU8(ex) {
  return new Uint8Array(ex.memory.buffer);
}

function readCString(ex, ptr) {
  if (!ptr) return '';
  const m = memU8(ex);
  let end = ptr;
  while (m[end]) end++;
  return new TextDecoder().decode(m.slice(ptr, end));
}

function putBytes(ex, bytes) {
  const p = ex.tinyasr_alloc(bytes.length);
  memU8(ex).set(bytes, p);
  return [p, bytes.length];
}

function putCString(ex, s) {
  return putBytes(ex, new TextEncoder().encode(String(s || '') + '\0'));
}

function freeBuf(ex, pair) {
  ex.tinyasr_dealloc(pair[0], pair[1]);
}

function withPcm(ex, arr, fn) {
  const p = ex.tinyasr_alloc(arr.length * 4);
  new Float32Array(ex.memory.buffer, p, arr.length).set(arr);
  try {
    return fn(p);
  } finally {
    ex.tinyasr_dealloc(p, arr.length * 4);
  }
}

function formatWords(list) {
  let out = '';
  for (let i = 0; i < list.length; i++) {
    const w = list[i];
    if (!w) continue;
    const t = String(w.text || '');
    if (!t) continue;
    if (t === '\n' || t === '\n\n') {
      out += t;
      continue;
    }
    if (out && !out.endsWith('\n') && !w.join) out += ' ';
    out += t;
  }
  return out;
}

function currentText() {
  const all = [...committedWords, ...openWords, ...tailWords];
  return formatWords(all).trim();
}

function applyEvents(evList) {
  if (!Array.isArray(evList)) return;
  for (const e of evList) {
    if (!e || typeof e !== 'object') continue;
    if (e.type === 'commit' && Array.isArray(e.words)) {
      committedWords.push(...e.words);
      openWords = [];
      tailWords = [];
    } else if (e.type === 'replace' && Array.isArray(e.words)) {
      committedWords = [...e.words];
      openWords = [];
      tailWords = [];
    } else if (e.type === 'partial') {
      openWords = Array.isArray(e.open) ? e.open : [];
      tailWords = Array.isArray(e.tail) ? e.tail : [];
    }
  }
}

async function ensureModelLoaded(file) {
  if (models[file]) return models[file];
  let gzBuf = null;
  if (file === BUILTIN_FILE) {
    gzBuf = await fetchLocalArrayBuffer(BUILTIN_FILE + '.gz');
  } else {
    gzBuf = await idbGetPack(file);
  }
  if (!gzBuf) throw new Error(`Model pack missing: ${file}`);
  const raw = await gunzip(gzBuf);
  const a = putBytes(asrEx, new Uint8Array(raw));
  const v = putBytes(asrEx, vadBytes);
  const errPtr = asrEx.tinyasr_alloc(256);
  memU8(asrEx)[errPtr] = 0;
  const ptr = asrEx.tinyasr_load(a[0], a[1], v[0], v[1], errPtr, 256);
  freeBuf(asrEx, a);
  freeBuf(asrEx, v);
  const errMsg = readCString(asrEx, errPtr);
  asrEx.tinyasr_dealloc(errPtr, 256);
  if (!ptr) throw new Error(errMsg || `Could not load ${file}`);
  models[file] = ptr;
  return ptr;
}

function openSession(modelPtr, lang) {
  const l = putCString(asrEx, lang);
  const errPtr = asrEx.tinyasr_alloc(512);
  memU8(asrEx)[errPtr] = 0;
  const s = asrEx.tinyasr_session_new(modelPtr, l[0], asrEx.tinyasr_clock(), BEAM, 0, errPtr, 512);
  const errMsg = readCString(asrEx, errPtr);
  freeBuf(asrEx, l);
  asrEx.tinyasr_dealloc(errPtr, 512);
  if (!s) throw new Error(errMsg || `Could not start session for ${lang}`);
  return s;
}

function closeActiveSession(emitFinish) {
  if (!activeSession) return;
  if (emitFinish) {
    const raw = asrEx.tinyasr_session_finish(activeSession);
    const json = readCString(asrEx, raw);
    if (json) {
      try { applyEvents(JSON.parse(json)); } catch {}
    }
  }
  asrEx.tinyasr_session_free(activeSession);
  activeSession = 0;
}

function speechOnly(a) {
  const hop = 480;
  const nf = Math.floor(a.length / hop);
  if (!nf) return a.subarray(0, 0);
  const db = new Float32Array(nf);
  for (let f = 0; f < nf; f++) {
    let e = 0;
    for (let i = f * hop; i < (f + 1) * hop; i++) e += a[i] * a[i];
    db[f] = 10 * Math.log10(e / hop + 1e-12);
  }
  const sorted = Float32Array.from(db).sort();
  const floor = sorted[Math.floor(nf * 0.1)];
  const thr = Math.max(floor + 12, -55);
  const pad = Math.round(0.2 / 0.03);
  const keep = new Uint8Array(nf);
  for (let f = 0; f < nf; f++) {
    if (db[f] > thr) {
      for (let g = Math.max(0, f - pad); g <= Math.min(nf - 1, f + pad); g++) keep[g] = 1;
    }
  }
  let count = 0;
  for (let f = 0; f < nf; f++) count += keep[f];
  const out = new Float32Array(count * hop);
  let o = 0;
  for (let f = 0; f < nf; f++) {
    if (keep[f]) {
      out.set(a.subarray(f * hop, (f + 1) * hop), o);
      o += hop;
    }
  }
  return out;
}

function mergeRecAudio() {
  const merged = new Float32Array(recSamples);
  let off = 0;
  for (const c of recAudio) {
    merged.set(c, off);
    off += c.length;
  }
  return merged;
}

function predictLanguage(audioSlice) {
  if (!lidEx || !lidHandle || !lidLangs.length || !audioSlice.length) return null;
  const n = lidLangs.length;
  const aPtr = lidEx.tinylid_alloc(audioSlice.length * 4);
  const oPtr = lidEx.tinylid_alloc(n * 4);
  new Float32Array(lidEx.memory.buffer, aPtr, audioSlice.length).set(audioSlice);
  const rc = lidEx.tinylid_predict(lidHandle, aPtr, audioSlice.length, 16000, 0, oPtr);
  const probs = rc === 0 ? new Float32Array(lidEx.memory.buffer, oPtr, n).slice() : null;
  lidEx.tinylid_dealloc(aPtr, audioSlice.length * 4);
  lidEx.tinylid_dealloc(oPtr, n * 4);
  if (!probs) return null;
  const top = [];
  for (let i = 0; i < n; i++) top.push({ lang: lidLangs[i], p: probs[i] });
  top.sort((a, b) => b.p - a.p);
  return top;
}

function resolveAvailableLang(rawLang) {
  if (!rawLang || rawLang === 'other') return null;
  const alias = rawLang === 'nn' ? 'no' : (rawLang === 'kmr' || rawLang === 'ckb' ? 'ku' : rawLang);
  if (availablePacks[alias]) return { base: alias, ...availablePacks[alias] };
  return null;
}

async function switchLanguageAndReplay(target, newBase) {
  if (!target || (target.file === activeFile && target.code === activeLang)) return;
  const modelPtr = await ensureModelLoaded(target.file);
  closeActiveSession(false);
  activeFile = target.file;
  activeLang = target.code;
  committedWords = [];
  openWords = [];
  tailWords = [];
  activeSession = openSession(modelPtr, activeLang);
  for (const ch of recAudio) {
    const raw = withPcm(asrEx, ch, p => asrEx.tinyasr_session_push(activeSession, p, ch.length));
    const json = readCString(asrEx, raw);
    if (json) {
      try { applyEvents(JSON.parse(json)); } catch {}
    }
  }
  postMessage({ type: 'live', text: currentText(), lang: newBase || activeLang });
}

async function maybeAutoDetect(isFinal) {
  if (!autoMode || lidConfirmed || lidSwitching || !lidHandle || !recAudio.length) return;
  if (!isFinal && lidStep >= LID_AT.length) return;
  const merged = mergeRecAudio();
  const sp = speechOnly(merged);
  const spSec = sp.length / 16000;
  if (isFinal) {
    if (spSec < 0.5 || spSec > 30) return;
    const top = predictLanguage(sp.subarray(0, Math.min(sp.length, 30 * 16000)));
    if (!top || !top.length) return;
    const first = top[0];
    const resolved = resolveAvailableLang(first.lang);
    if (first.p >= 0.6 && first.lang !== 'other' && resolved) {
      lidSwitching = true;
      try { await switchLanguageAndReplay(resolved, resolved.base); } finally { lidSwitching = false; }
      return;
    }
    const likeliest = top.find(t => t.p >= LID_MOVE && resolveAvailableLang(t.lang));
    if (likeliest) {
      const r2 = resolveAvailableLang(likeliest.lang);
      lidSwitching = true;
      try { await switchLanguageAndReplay(r2, r2.base); } finally { lidSwitching = false; }
    }
    return;
  }
  const [sec, minP] = LID_AT[lidStep];
  if (spSec < sec) return;
  lidStep++;
  const top = predictLanguage(sp.subarray(0, Math.round(sec * 16000)));
  if (!top || !top.length) return;
  const best = top[0];
  if (best.p < minP || best.lang === 'other') return;
  const resolved = resolveAvailableLang(best.lang);
  if (!resolved) return;
  lidConfirmed = true;
  if (resolved.file !== activeFile || resolved.code !== activeLang) {
    lidSwitching = true;
    try { await switchLanguageAndReplay(resolved, resolved.base); } finally { lidSwitching = false; }
  }
}

onmessage = async ev => {
  const m = ev.data || {};
  try {
    if (m.type === 'init') {
      assetBase = String(m.assetBase || '');
      const [wb, vadGz, lidGz] = await Promise.all([
        loadWasmBytes(),
        fetchLocalArrayBuffer('silero_vad.onnx.gz'),
        fetchLocalArrayBuffer('tinylid.bin.gz'),
      ]);
      wasmBytes = wb;
      vadBytes = new Uint8Array(await gunzip(vadGz));
      asrEx = instantiateSingle(wasmBytes);
      // Separate WASM instance for tinylid so recognition and language ID stay isolated
      try {
        const lidRaw = await gunzip(lidGz);
        lidEx = instantiateSingle(wasmBytes);
        const lb = new Uint8Array(lidRaw);
        const p = lidEx.tinylid_alloc(lb.length);
        memU8(lidEx).set(lb, p);
        lidHandle = lidEx.tinylid_load(p, lb.length);
        lidEx.tinylid_dealloc(p, lb.length);
        if (lidHandle) {
          const n = lidEx.tinylid_num_languages(lidHandle);
          lidLangs = [];
          for (let i = 0; i < n; i++) lidLangs.push(readCString(lidEx, lidEx.tinylid_language(lidHandle, i)));
        }
      } catch {}
      await ensureModelLoaded(BUILTIN_FILE);
      postMessage({ type: 'ready', lidReady: !!lidHandle, langs: lidLangs.length });
      return;
    }

    if (m.type === 'preload' && m.file) {
      await ensureModelLoaded(String(m.file));
      postMessage({ type: 'loaded', file: String(m.file) });
      return;
    }

    if (m.type === 'unload' && m.file) {
      const f = String(m.file);
      if (f !== BUILTIN_FILE && models[f]) {
        delete models[f];
      }
      postMessage({ type: 'unloaded', file: f });
      return;
    }

    if (m.type === 'start') {
      closeActiveSession(false);
      availablePacks = m.availablePacks && typeof m.availablePacks === 'object' ? m.availablePacks : {};
      autoMode = m.mode === 'auto';
      const targetFile = String(m.file || BUILTIN_FILE);
      const targetLang = String(m.lang || 'ru');
      const modelPtr = await ensureModelLoaded(targetFile);
      activeFile = targetFile;
      activeLang = targetLang;
      committedWords = [];
      openWords = [];
      tailWords = [];
      recAudio = [];
      recSamples = 0;
      lidStep = 0;
      lidConfirmed = false;
      activeSession = openSession(modelPtr, activeLang);
      postMessage({ type: 'started', lang: activeLang, file: activeFile });
      return;
    }

    if (m.type === 'audio' && activeSession) {
      const x = m.x instanceof Float32Array ? m.x : new Float32Array(m.x || []);
      if (!x.length) return;
      if (recSamples < MAX_REPLAY_SAMPLES) {
        recAudio.push(x.slice());
        recSamples += x.length;
      }
      const raw = withPcm(asrEx, x, p => asrEx.tinyasr_session_push(activeSession, p, x.length));
      const json = readCString(asrEx, raw);
      if (json) {
        try { applyEvents(JSON.parse(json)); } catch {}
      }
      postMessage({ type: 'live', text: currentText(), lang: activeLang });
      if (autoMode && !lidConfirmed) {
        await maybeAutoDetect(false);
      }
      return;
    }

    if (m.type === 'stop') {
      if (autoMode && !lidConfirmed) {
        await maybeAutoDetect(true);
      }
      closeActiveSession(true);
      const text = currentText();
      recAudio = [];
      recSamples = 0;
      postMessage({ type: 'final', text, lang: activeLang });
      return;
    }

    if (m.type === 'abort') {
      closeActiveSession(false);
      committedWords = [];
      openWords = [];
      tailWords = [];
      recAudio = [];
      recSamples = 0;
      return;
    }
  } catch (err) {
    postMessage({ type: 'error', text: String((err && err.message) || err || 'TinyASR error') });
  }
};

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const asrDir = path.resolve('assets/asr');
const relaxedBuf = fs.readFileSync(path.join(asrDir, 'tinyasr-relaxed.wasm'));
const plainBuf = fs.readFileSync(path.join(asrDir, 'tinyasr.wasm'));
assert.ok(WebAssembly.validate(plainBuf), 'tinyasr.wasm must be valid WebAssembly');
const wasmBuf = WebAssembly.validate(relaxedBuf) ? relaxedBuf : plainBuf;
console.log(`Using WASM build: ${wasmBuf === relaxedBuf ? 'tinyasr-relaxed.wasm' : 'tinyasr.wasm'} (${(wasmBuf.length / 1024).toFixed(1)} KB)`);

const vadRaw = zlib.gunzipSync(fs.readFileSync(path.join(asrDir, 'silero_vad.onnx.gz')));
const lidRaw = zlib.gunzipSync(fs.readFileSync(path.join(asrDir, 'tinylid.bin.gz')));
const modelRaw = zlib.gunzipSync(fs.readFileSync(path.join(asrDir, 'en-ru-uk.tzf.gz')));
console.log(`Decompressed: vad=${(vadRaw.length / 1e6).toFixed(2)} MB, lid=${(lidRaw.length / 1e6).toFixed(2)} MB, en-ru-uk=${(modelRaw.length / 1e6).toFixed(2)} MB`);

function makeHelpers(ex) {
  const mem = () => new Uint8Array(ex.memory.buffer);
  const readStr = ptr => {
    if (!ptr) return '';
    const m = mem();
    let e = ptr;
    while (m[e]) e++;
    return new TextDecoder().decode(m.slice(ptr, e));
  };
  const putBytes = bytes => {
    const p = ex.tinyasr_alloc(bytes.length);
    mem().set(bytes, p);
    return [p, bytes.length];
  };
  const putStr = s => putBytes(new TextEncoder().encode(s + '\0'));
  const free = ([p, n]) => ex.tinyasr_dealloc(p, n);
  return { mem, readStr, putBytes, putStr, free };
}

// 1) Load TinyASR + en-ru-uk + Silero VAD and run a streaming session
const asrEx = new WebAssembly.Instance(new WebAssembly.Module(wasmBuf), {
  env: { now: () => performance.now() / 1000 },
}).exports;
const h = makeHelpers(asrEx);
const mBuf = h.putBytes(modelRaw);
const vBuf = h.putBytes(vadRaw);
const errPtr = asrEx.tinyasr_alloc(256);
h.mem()[errPtr] = 0;
const modelPtr = asrEx.tinyasr_load(mBuf[0], mBuf[1], vBuf[0], vBuf[1], errPtr, 256);
const loadErr = h.readStr(errPtr);
h.free(mBuf);
h.free(vBuf);
asrEx.tinyasr_dealloc(errPtr, 256);
assert.ok(modelPtr !== 0, `tinyasr_load failed: ${loadErr}`);

const lBuf = h.putStr('ru');
const sErrPtr = asrEx.tinyasr_alloc(512);
h.mem()[sErrPtr] = 0;
const sess = asrEx.tinyasr_session_new(modelPtr, lBuf[0], asrEx.tinyasr_clock(), 1, 0, sErrPtr, 512);
const sErr = h.readStr(sErrPtr);
h.free(lBuf);
asrEx.tinyasr_dealloc(sErrPtr, 512);
assert.ok(sess !== 0, `tinyasr_session_new failed: ${sErr}`);

const chunk = new Float32Array(640);
for (let i = 0; i < 25; i++) {
  const ptr = asrEx.tinyasr_alloc(chunk.length * 4);
  new Float32Array(asrEx.memory.buffer, ptr, chunk.length).set(chunk);
  const raw = asrEx.tinyasr_session_push(sess, ptr, chunk.length);
  asrEx.tinyasr_dealloc(ptr, chunk.length * 4);
  const parsed = JSON.parse(h.readStr(raw));
  assert.ok(Array.isArray(parsed), 'tinyasr_session_push must return JSON array');
}
const fin = JSON.parse(h.readStr(asrEx.tinyasr_session_finish(sess)));
assert.ok(Array.isArray(fin), 'tinyasr_session_finish must return JSON array');
asrEx.tinyasr_session_free(sess);

// 2) Load tinylid and verify languages + predict
const lidEx = new WebAssembly.Instance(new WebAssembly.Module(wasmBuf), {
  env: { now: () => performance.now() / 1000 },
}).exports;
const lh = makeHelpers(lidEx);
const lb = lidEx.tinylid_alloc(lidRaw.length);
lh.mem().set(lidRaw, lb);
const lidH = lidEx.tinylid_load(lb, lidRaw.length);
lidEx.tinylid_dealloc(lb, lidRaw.length);
assert.ok(lidH !== 0, 'tinylid_load failed');
const nLang = lidEx.tinylid_num_languages(lidH);
assert.ok(nLang >= 50, `Expected >= 50 tinylid languages, got ${nLang}`);
const langs = [];
for (let i = 0; i < nLang; i++) langs.push(lh.readStr(lidEx.tinylid_language(lidH, i)));
assert.ok(langs.includes('ru') && langs.includes('en'), 'tinylid must include ru and en');

const pcm = new Float32Array(16000);
const aPtr = lidEx.tinylid_alloc(pcm.length * 4);
const oPtr = lidEx.tinylid_alloc(nLang * 4);
new Float32Array(lidEx.memory.buffer, aPtr, pcm.length).set(pcm);
const rc = lidEx.tinylid_predict(lidH, aPtr, pcm.length, 16000, 0, oPtr);
lidEx.tinylid_dealloc(aPtr, pcm.length * 4);
lidEx.tinylid_dealloc(oPtr, nLang * 4);
assert.equal(rc, 0, `tinylid_predict returned ${rc}`);

console.log(`PASS: TinyASR WASM + en-ru-uk + silero_vad + tinylid (${nLang} langs) verified`);

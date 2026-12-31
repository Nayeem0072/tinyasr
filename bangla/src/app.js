// Bangla test page. engine.js and helper.js are the workers of web/index.html (see build.mjs).
const RATE = 16000;
const MODELS = [
  { file: "bn.tzf", name: "Bangla model" },
  { file: "gu-bn-pa-si-or-as.tzf", name: "Multilingual Indic model" },
];
const $ = id => document.getElementById(id);
const status = text => { $("status").textContent = text; };

let worker, threads = 1;
let run = null;        // the transcript card being written
let mic = null;        // { stream, ctx } while recording
let last = null;       // last audio, 16 kHz mono Float32Array
let onLoaded = null, onFailed = null;  // pending model load
const loaded = new Set();

// ---- files ----
async function bytes(url, onProgress) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  if (!onProgress) return r.arrayBuffer();
  const total = +r.headers.get("content-length") || 37e6, parts = [], reader = r.body.getReader();
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length;
    onProgress(Math.min(1, got / total), got);
  }
  return new Blob(parts).arrayBuffer();
}
// unpacks gzip; data the server already unpacked (Content-Encoding) stays as it is
async function gunzip(buf) {
  const b = new Uint8Array(buf, 0, 2);
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}
// the relaxed-SIMD build where the browser supports it, else the plain one
async function wasm(name) {
  const fast = await bytes(`${name}-relaxed.wasm`).catch(() => null);
  return fast && WebAssembly.validate(fast) ? fast : bytes(`${name}.wasm`);
}

// ---- engine ----
async function boot() {
  const want = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
  const [single, mt, helper, vad, para] = await Promise.all([
    wasm("tinyasr"),
    want > 1 ? wasm("tinyasr-mt").catch(() => null) : null,
    fetch("helper.js").then(r => r.text()),
    bytes("models/silero_vad.onnx.gz").then(gunzip),
    bytes("models/tinypar.tpar.gz").then(gunzip).catch(() => null),
  ]);
  worker = new Worker("engine.js");
  await new Promise((resolve, reject) => {
    worker.onerror = e => reject(new Error(e.message || "the engine did not start"));
    worker.onmessage = ({ data }) => {
      if (data.type === "ready") { threads = data.threads; resolve(); }
      else if (data.type === "error") reject(new Error(data.text));
    };
    worker.postMessage({ type: "init", wasm: single, mt, helper, vad, para, threads: want });
  });
  worker.onmessage = onEngine;
  worker.onerror = e => fail(new Error(e.message || "the engine stopped"));
}

async function loadModel(m) {
  if (loaded.has(m.file)) return;
  const bar = $("progress");
  bar.hidden = false;
  try {
    const packed = await bytes(`models/${m.file}.gz`, (p, got) => {
      bar.value = p; status(`Downloading the ${m.name}: ${(got / 1e6).toFixed(0)} MB`);
    });
    status(`Loading the ${m.name}…`);
    const buf = await gunzip(packed);
    await new Promise((resolve, reject) => {
      onLoaded = resolve; onFailed = reject;
      worker.postMessage({ type: "model", file: m.file, buf }, [buf]);
    });
    loaded.add(m.file);
  } finally { bar.hidden = true; onLoaded = onFailed = null; }
}

function onEngine({ data: m }) {
  if (m.type === "loaded") onLoaded?.();
  else if (m.type === "error") { if (onFailed) onFailed(new Error(m.text)); else fail(new Error(m.text)); }
  else if (m.type === "events") {
    for (const e of m.ev) {
      if (e.type === "commit") { run.words.push(...e.words); run.open = []; run.tail = []; }
      else if (e.type === "replace") { run.words = e.words; run.open = []; run.tail = []; }
      else if (e.type === "partial") { run.open = e.open; run.tail = e.tail; }
    }
    draw();
  }
  else if (m.type === "progress") status(`Transcribing: ${Math.round(100 * m.done)}%`);
  else if (m.type === "stopped") finish("live");
  else if (m.type === "filedone") finish(`${(1 / m.rtf).toFixed(1)}× faster than real time`);
}

// ---- transcripts ----
const join = words => words.reduce((s, w) => s + (!s || w.join || /^\n+$/.test(w.text) || s.endsWith("\n") ? "" : " ") + w.text, "");

function newRun(model) {
  const el = document.createElement("section");
  el.className = "run";
  el.innerHTML = `<div class="head"><span class="muted"></span><button hidden>Copy</button></div><p class="text" lang="bn"><span></span><span class="tail"></span></p>`;
  el.querySelector(".head span").textContent = model.name;
  $("runs").prepend(el);
  run = { el, model, words: [], open: [], tail: [] };
}
function draw() {
  const [firm, tail] = run.el.querySelectorAll(".text span");
  firm.textContent = join([...run.words, ...run.open]);
  tail.textContent = (firm.textContent && run.tail.length && !run.tail[0].join ? " " : "") + join(run.tail);
}
function finish(how) {
  const { el, model, words } = run, text = join(words);
  el.querySelector(".head span").textContent = `${model.name} · ${(last.length / RATE).toFixed(1)} s · ${how}`;
  if (text) {
    const copy = el.querySelector("button");
    copy.hidden = false;
    copy.onclick = () => navigator.clipboard.writeText(text).then(() => { copy.textContent = "Copied"; }, () => status("Could not copy. Select the text instead."));
  } else {
    const p = el.querySelector(".text");
    p.textContent = "No speech was recognized."; p.classList.add("muted");
  }
  const audio = document.createElement("audio");
  audio.controls = true; audio.src = URL.createObjectURL(wav(last));
  el.append(audio);
  status("Done. Pick the other model and run the last audio again to compare.");
  busy(false);
}
function busy(b) {
  for (const id of ["mic", "model", "file"]) $(id).disabled = b;
  $("again").disabled = b || !last;
}
function fail(err) {
  console.error(err);
  if (mic) { closeMic(mic); mic = null; micButton(false); }
  status(`Error: ${err.message}`);
  if (worker) busy(false);
}

// ---- microphone ----
// Recorded at the device's own rate, resampled to 16 kHz in the worklet (mic-worklet.js). raw: without the browser's
// echo cancellation, noise suppression and gain control, as the models were trained on unprocessed audio.
async function openMic(raw, onChunk) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: raw ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : true,
  });
  const ctx = new AudioContext();
  try {
    await ctx.audioWorklet.addModule("mic-worklet.js");
    const node = new AudioWorkletNode(ctx, "mic");
    node.port.onmessage = e => onChunk(e.data);
    ctx.createMediaStreamSource(stream).connect(node);
    if (ctx.state === "suspended") await ctx.resume();
  } catch (err) { closeMic({ stream, ctx }); throw err; }
  return { stream, ctx };
}
function closeMic(m) { m.stream.getTracks().forEach(t => t.stop()); m.ctx.close(); }
function micButton(on) { $("mic").textContent = on ? "Stop" : "Record"; $("mic").classList.toggle("on", on); if (!on) level(0); }
const level = v => { $("level").firstElementChild.style.transform = `scaleX(${v})`; };

let chunks = [];
async function record() {
  const model = MODELS[$("model").value];
  busy(true);
  await loadModel(model);
  chunks = [];
  const early = [];  // audio that arrives before the session starts
  let started = false, peak = 0, heard = 0, raw = true;
  const onChunk = x => {
    if (!started) { early.push(x); return; }
    if (!mic) return;
    let p = 0;
    for (const v of x) p = Math.max(p, Math.abs(v));
    peak = Math.max(peak, p); heard += x.length;
    level(Math.min(1, p * 1.5));
    // some devices deliver only silence without the browser's processing: reopen with it, then say so
    if (peak < 0.001 && heard >= 2 * RATE) {
      heard = 0;
      if (raw) {
        raw = false;
        const old = mic;
        openMic(false, onChunk).then(m => { if (mic === old) { closeMic(old); mic = m; } else closeMic(m); }, fail);
      } else status("No sound from the microphone. Check that it is not muted and is the right input.");
    }
    chunks.push(x);
    worker.postMessage({ type: "audio", x });
  };
  mic = await openMic(true, onChunk);
  newRun(model);
  worker.postMessage({ type: "start", file: model.file, lang: "bn" });
  started = true;
  early.forEach(onChunk);
  micButton(true); $("mic").disabled = false;
  status("Listening. Speak in Bangla.");
}
function stop() {
  closeMic(mic); mic = null;
  micButton(false); busy(true);
  last = concat(chunks); chunks = [];
  status("Finishing…");
  worker.postMessage({ type: "stop" });
}

// ---- whole recordings ----
async function transcribe(x) {
  const model = MODELS[$("model").value];
  busy(true);
  await loadModel(model);
  last = x;
  newRun(model);
  status("Transcribing…");
  worker.postMessage({ type: "file", file: model.file, lang: "bn", x });
}
async function decode(file) {
  const ctx = new AudioContext();
  let audio;
  try { audio = await ctx.decodeAudioData(await file.arrayBuffer()); }
  catch { throw new Error(`this browser cannot decode ${file.name}`); }
  finally { ctx.close(); }
  const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(audio.duration * RATE)), RATE);
  const src = off.createBufferSource();
  src.buffer = audio; src.connect(off.destination); src.start();
  return (await off.startRendering()).getChannelData(0).slice();
}
function concat(list) {
  const out = new Float32Array(list.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of list) { out.set(c, o); o += c.length; }
  return out;
}
// 16 kHz mono 16-bit WAV: the audio the model heard
function wav(x) {
  const b = new DataView(new ArrayBuffer(44 + 2 * x.length));
  const tag = (o, s) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
  tag(0, "RIFF"); b.setUint32(4, 36 + 2 * x.length, true); tag(8, "WAVEfmt "); b.setUint32(16, 16, true);
  b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, RATE, true); b.setUint32(28, 2 * RATE, true);
  b.setUint16(32, 2, true); b.setUint16(34, 16, true); tag(36, "data"); b.setUint32(40, 2 * x.length, true);
  x.forEach((v, i) => b.setInt16(44 + 2 * i, Math.max(-1, Math.min(1, v)) * 32767, true));
  return new Blob([b], { type: "audio/wav" });
}

// ---- page ----
MODELS.forEach((m, i) => $("model").add(new Option(m.name, i)));
$("mic").onclick = () => mic ? stop() : record().catch(fail);
$("again").onclick = () => transcribe(last).catch(fail);
$("file").onchange = async e => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  busy(true); status(`Reading ${f.name}…`);
  try { await transcribe(await decode(f)); } catch (err) { fail(err); }
};
boot().then(() => loadModel(MODELS[0])).then(() => {
  status(`Ready (${threads} ${threads > 1 ? "threads" : "thread"}). Press Record and speak in Bangla.`);
  busy(false);
}).catch(fail);

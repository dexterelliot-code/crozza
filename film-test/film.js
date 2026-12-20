/* Crozza filming test: one take, kept on the phone as it films, uploaded in pieces that can resume. */
(() => {
"use strict";
const CFG = window.CROZZA_TEST || {}, $ = id => document.getElementById(id);
const MAX_S = 180, MAX_BYTES = 48e6, BITS = 2e6, BUCKET = "film-test", PIECE = 6 * 1024 * 1024, STALL_MS = 30000;
const TYPES = ["video/mp4;codecs=avc1.42E01F", "video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=h264", "video/webm;codecs=vp8", "video/webm"];
const connected = !!(CFG.url && CFG.key);
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const mb = b => (b / 1e6).toFixed(1) + " MB";
const say = (id, text, tone = "") => { const e = $(id); if (e.textContent !== text) e.textContent = text; e.className = "msg " + tone; };
let clip = null, blob = null, playUrl = "";

/* ---- clips on the phone (IndexedDB), so a closed page or a dead battery doesn't lose the take ---- */
let dbp;
const db = () => dbp ||= new Promise((ok, no) => { const r = indexedDB.open("crozza-film-test", 1);
  r.onupgradeneeded = () => { r.result.createObjectStore("clips", { keyPath: "id" }); r.result.createObjectStore("parts", { keyPath: ["clip", "n"] }); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const tx = async (store, mode, fn) => { const d = await db(); return new Promise((ok, no) => { const t = d.transaction(store, mode), q = fn(t.objectStore(store));
  t.oncomplete = () => ok(q && q.result); t.onerror = t.onabort = () => no(t.error); }); };
const range = id => IDBKeyRange.bound([id, 0], [id, Infinity]);
const saveClip = c => tx("clips", "readwrite", s => s.put(c));
const loadBlob = async c => new Blob((await tx("parts", "readonly", s => s.getAll(range(c.id)))).map(p => p.data), { type: c.mime });
const dropClip = async c => { await tx("parts", "readwrite", s => s.delete(range(c.id))); await tx("clips", "readwrite", s => s.delete(c.id)); };

/* ---- 1. film ---- */
let stream = null, rec = null, wake = null;
const mime = () => window.MediaRecorder ? TYPES.find(t => MediaRecorder.isTypeSupported(t)) : undefined;
function camError(e) {
  return ({ NotAllowedError: "The camera is blocked. Allow the camera for this page in your browser's settings, then try again.",
    NotFoundError: "No camera was found on this device.",
    NotReadableError: "Another app is using the camera. Close it, then try again." })[e.name] || `The camera didn't start (${e.name}).`;
}
async function cameraOn() {
  if (!navigator.mediaDevices?.getUserMedia || !mime()) return say("film-msg", "This browser can't film inside a page. Use Safari on iPhone or Chrome on Android, kept up to date.", "bad");
  $("cam-on").disabled = true; say("film-msg", "");
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } } });
    $("live").srcObject = stream; $("live").play().catch(() => {});
    $("cam").hidden = $("rec").hidden = false; $("cam-on").hidden = true;
  } catch (e) { say("film-msg", camError(e), "bad"); }
  $("cam-on").disabled = false;
}
function cameraOff() { stream?.getTracks().forEach(t => t.stop()); stream = null; $("live").srcObject = null; $("cam").hidden = $("rec").hidden = true; $("cam-on").hidden = false; }

async function startTake() {
  const type = mime(), track = stream.getVideoTracks()[0], s = track.getSettings();
  $("rec").disabled = true;
  const c = { id: [...crypto.getRandomValues(new Uint8Array(12))].map(x => x.toString(16).padStart(2, "0")).join(""), at: Date.now(), mime: type, w: s.width, h: s.height, seconds: 0, bytes: 0, state: "filming", ended: "", sent: null };
  try { await saveClip(c); } catch { $("rec").disabled = false; return say("film-msg", "The phone wouldn't store the clip. Free up some space, or leave private browsing, then try again.", "bad"); }
  let n = 0, writes = Promise.resolve(), t0 = 0, tick, ended = "", lost = false;
  try { rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: BITS, videoKeyFrameIntervalDuration: 2000 }); }
  catch (e) { $("rec").disabled = false; await dropClip(c); return say("film-msg", `Filming didn't start (${e.name}).`, "bad"); }
  const end = why => { if (rec?.state === "recording") { ended = why; c.seconds = (performance.now() - t0) / 1000; rec.stop(); } };
  const hidden = () => { if (document.hidden) end("cut"); }, gone = () => end("cut");
  rec.ondataavailable = e => { if (!e.data.size) return; const i = n++; c.bytes += e.data.size;
    writes = writes.then(async () => { const data = await e.data.arrayBuffer(); await tx("parts", "readwrite", s => s.put({ clip: c.id, n: i, data })); c.seconds = Math.max(c.seconds, t0 && rec?.state === "recording" ? (performance.now() - t0) / 1000 : 0); await saveClip(c); })
      .catch(() => { lost = true; end("space"); });
    if (c.bytes > MAX_BYTES) end("size"); };
  rec.onerror = () => end("cut");
  rec.onstart = () => { t0 = performance.now(); $("clock").hidden = false; $("rec").disabled = false; $("rec").textContent = "Stop filming"; $("rec").classList.add("on");
    tick = setInterval(() => { const s = (performance.now() - t0) / 1000; $("clock-t").textContent = mmss(s); if (s >= MAX_S) end("limit"); }, 200); };
  rec.onstop = async () => {
    clearInterval(tick); document.removeEventListener("visibilitychange", hidden); track.removeEventListener("ended", gone); wake?.release?.().catch(() => {}); wake = null;
    if (t0 && !c.seconds) c.seconds = (performance.now() - t0) / 1000;
    $("clock").hidden = true; $("clock-t").textContent = "0:00"; $("rec").textContent = "Start filming"; $("rec").classList.remove("on"); $("rec").disabled = false; rec = null;
    await writes; c.state = "ready"; c.ended = ended || "cut"; cameraOff();
    if (!c.bytes || lost) { await dropClip(c).catch(() => {}); return say("film-msg", lost ? "The phone ran out of space while filming. Free some up and try again." : "The phone didn't save any video. Try again.", "bad"); }
    await saveClip(c); await openClip(c);
  };
  document.addEventListener("visibilitychange", hidden); track.addEventListener("ended", gone);
  say("film-msg", ""); try { wake = await navigator.wakeLock?.request("screen"); } catch {}
  stopTake = () => end("player"); rec.start(1000);
}
let stopTake = () => {};

/* ---- 2. watch it back ---- */
const ENDS = { player: "", limit: "Stopped at the 3-minute limit.", size: "Stopped early because the file got too big to upload.",
  cut: "Filming was interrupted, so this wouldn't count as one take. You can still upload it for the test." };
async function openClip(c) {
  clip = c; blob = await loadBlob(c); c.bytes = blob.size;
  if (playUrl) URL.revokeObjectURL(playUrl); playUrl = URL.createObjectURL(blob);
  $("play").src = playUrl; $("play").load();
  $("take-line").textContent = `${mmss(c.seconds)} long, ${mb(c.bytes)}. ${ENDS[c.ended] || ""}`.trim();
  document.querySelectorAll("[name=played]").forEach(r => r.checked = r.value === c.played);
  $("saved").hidden = true; $("s-watch").hidden = $("s-send").hidden = $("s-result").hidden = false;
  $("send-on").hidden = !connected; $("send-off").hidden = connected;
  $("send").hidden = $("code").parentElement.hidden = !!c.sent; $("bar-wrap").hidden = !c.sent; $("bar").value = c.sent ? 100 : 0;
  say("send-msg", c.sent ? "Uploaded." : "", "good"); facts(); $("s-watch").scrollIntoView({ block: "start" });
}
async function closeClip() { const c = clip; stopSending(); clip = blob = null; $("play").removeAttribute("src"); $("play").load(); if (playUrl) URL.revokeObjectURL(playUrl); playUrl = "";
  $("s-watch").hidden = $("s-send").hidden = $("s-result").hidden = true; if (c) await dropClip(c); }

/* ---- 3. upload: sign in as a nameless guest, then send 6 MB pieces that can pick up where they stopped ---- */
const base = (CFG.url || "").replace(/\/+$/, ""), store = base.replace(/^(https:\/\/[a-z0-9]+)\.supabase\.co$/, "$1.storage.supabase.co");
async function auth(path, body) {
  const r = await fetch(`${base}/auth/v1/${path}`, { method: "POST", headers: { apikey: CFG.key, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error("sign-in"), { status: r.status, why: j.error_code || j.msg || "" });
  const s = { access: j.access_token, refresh: j.refresh_token, until: Date.now() + (j.expires_in || 3600) * 1000, uid: j.user.id };
  localStorage.setItem("crozza-film-guest", JSON.stringify(s)); return s;
}
let signing = null;
const guest = () => signing ||= (async () => {
  const s = JSON.parse(localStorage.getItem("crozza-film-guest") || "null");
  if (s && s.until - Date.now() > 120000) return s;
  if (s) try { return await auth("token?grant_type=refresh_token", { refresh_token: s.refresh }); } catch (e) { if (!e.status || e.status >= 500 || e.status === 429) throw e; }
  return auth("signup", {});
})().finally(() => signing = null);

let up = null, watch = 0, retry = 0, job = 0;
function stopSending() { job++; clearInterval(watch); clearTimeout(retry); up?.abort().catch(() => {}); up = null; }
async function sendClip() {
  const code = $("code").value.trim().toLowerCase();
  if (!/^[a-z0-9-]{4,24}$/.test(code)) { $("code").focus(); return say("send-msg", "Enter the test code you were given.", "bad"); }
  localStorage.setItem("crozza-film-code", code);
  stopSending(); const me = job, c = clip, file = blob;
  $("send").disabled = $("code").disabled = true; $("bar-wrap").hidden = false; $("again").disabled = $("drop").disabled = true;
  c.began ||= Date.now(); c.drops ||= 0; await saveClip(c).catch(() => {});
  let last = Date.now(), waiting = false;
  const finish = () => { clearInterval(watch); clearTimeout(retry); removeEventListener("online", again); $("send").disabled = $("code").disabled = $("again").disabled = $("drop").disabled = false; };
  const fail = text => { job++; finish(); up = null; say("send-msg", text, "bad"); facts(); };
  const pause = () => { if (me !== job) return; if (!waiting) { waiting = true; c.drops++; saveClip(c).catch(() => {}); facts(); }
    say("send-msg", "The signal dropped. The upload will carry on when it's back.", ""); clearTimeout(retry); retry = setTimeout(again, 5000); };
  const again = () => { if (me !== job || !waiting) return; clearTimeout(retry); if (!navigator.onLine) { retry = setTimeout(again, 5000); return; } last = Date.now(); run(); };
  addEventListener("online", again);
  const done = async () => { if (me !== job) return; job++; finish(); c.sent = { seconds: (Date.now() - c.began) / 1000 }; $("bar").value = 100; $("send").hidden = $("code").parentElement.hidden = true;
          say("send-msg", c.drops ? `Uploaded. It carried on after ${c.drops} ${c.drops === 1 ? "drop" : "drops"} in signal.` : "Uploaded.", "good"); facts(); await saveClip(c).catch(() => {}); };
  const onError = e => { if (me !== job) return; const st = e.status || e.originalResponse?.getStatus?.() || 0, body = e.originalResponse?.getBody?.() || "";
    if (e.message === "sign-in" && st && st < 500 && st !== 429) return fail(`Uploading isn't set up properly yet (sign-in ${st}${e.why ? ", " + e.why : ""}).`);
    if (st === 413 || /exceeded the maximum|too large/i.test(body)) return fail("The clip is too big to upload.");
    /* the file name is unique to this clip, so "already exists" means the last piece arrived but its reply was lost */
    if (/already exists|duplicate/i.test(body)) return done();
    if (st === 400 || st === 401 || st === 403) return fail(`The upload was refused. Check the test code, then try again. (${st})`);
    if (st >= 400 && st < 500 && ![408, 409, 423, 429].includes(st)) return fail(`The upload stopped with error ${st}. Try again.`);
    pause(); };
  async function run() {
    try {
      const g = await guest(); if (me !== job) return;
      const ext = /mp4/.test(c.mime) ? "mp4" : "webm", type = c.mime.split(";")[0];
      const old = up; up = null; if (old) await old.abort().catch(() => {});
      const u = new tus.Upload(file, {
        endpoint: `${store}/storage/v1/upload/resumable`, chunkSize: PIECE, uploadDataDuringCreation: true, removeFingerprintOnSuccess: true, retryDelays: null,
        fingerprint: async () => `crozza-film-${c.id}-${g.uid}-${code}`, headers: { apikey: CFG.key },
        metadata: { bucketName: BUCKET, objectName: `${g.uid}/${code}/${c.id}.${ext}`, contentType: type, cacheControl: "3600" },
        onBeforeRequest: async q => q.setHeader("Authorization", "Bearer " + (await guest()).access),
        onProgress: (sent, all) => { if (me !== job || u !== up) return; last = Date.now(); waiting = false; $("bar").value = Math.max($("bar").value, sent / all * 100);
          say("send-msg", `${mb(sent)} of ${mb(all)} sent`); },
        onError: e => { if (u === up) onError(e); },
        onSuccess: done });
      up = u; const prev = await u.findPreviousUploads(); if (me !== job) return; if (prev.length) u.resumeFromPreviousUpload(prev[0]); u.start();
    } catch (e) { onError(e); }
  }
  clearInterval(watch); watch = setInterval(() => { if (me === job && !waiting && Date.now() - last > STALL_MS) { const u = up; up = null; u?.abort().catch(() => {}); pause(); } }, 2000);
  say("send-msg", "Starting the upload"); run();
}

/* ---- 4. the result ---- */
let hint = "";
navigator.userAgentData?.getHighEntropyValues?.(["model", "platformVersion"]).then(v => { hint = [v.model, v.platformVersion && "Android " + v.platformVersion].filter(Boolean).join(", "); if (navigator.userAgentData.platform === "Android" && v.model && !$("phone").value) $("phone").value = v.model; facts(); }).catch(() => {});
function browser() { const u = navigator.userAgent, m = u.match(/(?:EdgA?|CriOS|SamsungBrowser|FxiOS|Firefox|Chrome)\/\d+/) || u.match(/Version\/[\d.]+/), os = u.match(/OS (\d+[_\d]*) like Mac/) || u.match(/Android [\d.]+/);
  return [m && m[0].replace("Version/", "Safari ").replace("/", " "), os && (os[1] ? "iOS " + os[1].replace(/_/g, ".") : os[0])].filter(Boolean).join(", ") || "Unknown"; }
function rows() { const c = clip; return [["Phone", $("phone").value.trim() || hint || "Not given"], ["Browser", browser()], ["Filmed", `${mmss(c.seconds)} at ${c.w || "?"} x ${c.h || "?"}`],
  ["File", `${mb(c.bytes)}, ${c.mime.split(";")[0]}`], ["One take", c.ended === "cut" ? "Interrupted" : c.ended === "size" ? "Stopped early, file too big" : "Yes"], ["Played back", c.played || "Not answered"],
  ["Upload", c.sent ? `Finished in ${mmss(c.sent.seconds)}` : connected ? "Not finished" : "Not connected yet"], ["Signal drops", connected ? String(c.drops || 0) : "Not tested"]]; }
function facts() { if (!clip) return; $("facts").replaceChildren(...rows().map(([k, v]) => { const d = document.createElement("div"), a = document.createElement("dt"), b = document.createElement("dd"); a.textContent = k; b.textContent = v; d.append(a, b); return d; })); }
async function shareResult() {
  const text = "Crozza filming test\n" + rows().map(r => r.join(": ")).join("\n");
  if (navigator.share) try { await navigator.share({ text }); return say("share-msg", "Shared.", "good"); } catch (e) { if (e.name === "AbortError") return; }
  try { await navigator.clipboard.writeText(text); say("share-msg", "Copied. Paste it into a message.", "good"); } catch { say("share-msg", text); }
}

$("play").onerror = () => { if (clip && $("play").getAttribute("src")) $("take-line").textContent += " This phone couldn't play it back."; };
$("cam-on").onclick = cameraOn;
$("rec").onclick = () => rec?.state === "recording" ? stopTake() : startTake();
$("again").onclick = async () => { await closeClip(); cameraOn(); $("h-film").scrollIntoView(); };
$("drop").onclick = async () => { await closeClip(); say("film-msg", "The clip is deleted from this phone.", "good"); $("h-film").scrollIntoView(); };
$("send").onclick = sendClip; $("share").onclick = shareResult; $("phone").oninput = facts;
$("code").value = localStorage.getItem("crozza-film-code") || "";
document.querySelectorAll("[name=played]").forEach(r => r.onchange = () => { clip.played = r.value; saveClip(clip).catch(() => {}); facts(); });

/* a clip left from last time: filming cut off by a closed page, or an upload that never finished */
(async () => { try {
  const all = (await tx("clips", "readonly", s => s.getAll())).sort((a, b) => b.at - a.at), c = all[0];
  for (const old of all.slice(1)) await dropClip(old);
  if (!c) return;
  if (c.state === "filming") { if (c.bytes < 50000) { await dropClip(c); return say("film-msg", "The page closed before your last take was saved. Film it again."); } c.state = "ready"; c.ended = "cut"; await saveClip(c); }
  if (c.sent) $("h-saved").textContent = "Your last clip is still on this phone";
  $("saved-line").textContent = `${mmss(c.seconds)} long, ${mb(c.bytes)}.` + (c.began && !c.sent ? " The upload can carry on from where it stopped." : "");
  $("saved").hidden = false; $("saved-open").onclick = () => openClip(c);
  $("saved-drop").onclick = async () => { await dropClip(c); $("saved").hidden = true; };
} catch {} })();
})();

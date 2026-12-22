// node tools/watch.js файл.jsonl [минут] - опыт с человеком у прибора.
// 1) После рывка посылает H, H, P, P: что делает экран, видит только человек.
// 2) Ждёт выключения и включения, пишет ещё 40 с и заканчивает.
"use strict";
const fs = require("fs"), bridge = require("./bridge.js"), LS = require("../linescale.js");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const [file, min] = [process.argv[2], Number(process.argv[3]) || 8];
  const io = bridge(), d = new LS.Dyno(io), t0 = Date.now();
  fs.writeFileSync(file, "");
  const now = () => (Date.now() - t0) / 1000, say = (...a) => console.log(now().toFixed(1), ...a);
  const put = (dir, hex, extra) => fs.appendFileSync(file, JSON.stringify({ t: now(), dir, hex, ...extra }) + "\n");
  const open = io.open, write = io.write;
  io.open = (data, close) => open((b, t) => { put("rx", Buffer.from(b).toString("hex")); data(b, t); }, close);
  io.write = (b) => { put("tx", Buffer.from(b).toString("hex"), { cmd: String.fromCharCode(b[0]) }); return write(b); };
  let key = "", shown = null, tug = 0;
  d.onstate = (s, k) => { put(s, ""); say("связь:", s, k || ""); };
  const see = (f) => {
    const k = `${f.kind} ${f.relative ? "REL" : "ABS"} ${f.unit} ${f.hz} Гц, опорный ${(f.ref_N / 1000).toFixed(2)}`;
    if (k !== key) { key = k; say(k, "| показание", (f.shown_N / 1000).toFixed(2)); }
    if (shown !== null && Math.abs(f.shown_N - shown) >= 40) { tug = Date.now(); say("  сила", (f.shown_N / 1000).toFixed(2)); shown = f.shown_N; }
    if (shown === null) shown = f.shown_N;
  };
  await d.connect();
  await d.startStream(see);
  say("ГОТОВО, жду действий");
  const end = t0 + min * 60000, until = async (ok) => { while (!ok() && Date.now() < end) await sleep(100); return ok(); };
  if (await until(() => tug)) {
    for (const [c, s] of [["H", 10], ["H", 5], ["P", 10], ["P", 3]]) { say("посылаю", c); await d._send(c); await sleep(s * 1000); }
    say("жду выключения");
    if (await until(() => d.quiet_ms > 7000)) {
      say("молчит");
      if (await until(() => d.quiet_ms < 500)) { key = ""; say("снова пишет"); await sleep(40000); }
    }
  }
  await d.disconnect(); io.end();
  say("КОНЕЦ");
})().catch((e) => { console.log("bad", e.message); process.exit(1); });

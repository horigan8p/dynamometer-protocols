// node tools/peaks.js файл.jsonl [минут] - пики на 40 Гц для сравнения с PEAK на экране.
// Заканчивает, когда прибор выключили и включили снова; возвращает 10 Гц.
"use strict";
const fs = require("fs"), bridge = require("./bridge.js"), LS = require("../linescale.js");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const [file, min] = [process.argv[2], Number(process.argv[3]) || 25];
  const io = bridge(), d = new LS.Dyno(io), t0 = Date.now();
  fs.writeFileSync(file, "");
  const now = () => (Date.now() - t0) / 1000, say = (...a) => console.log(now().toFixed(1), ...a);
  const open = io.open;
  io.open = (data, close) => open((b, t) => {
    fs.appendFileSync(file, JSON.stringify({ t: now(), dir: "rx", hex: Buffer.from(b).toString("hex") }) + "\n"); data(b, t);
  }, close);
  d.onstate = (s, k) => say("связь:", s, k || "");
  let base = null, cur = null, low = 0, n = 0;
  const kN = (x) => (x / 1000).toFixed(2);
  await d.connect();
  await d.startStream((f) => {
    if (base === null) base = f.shown_N;
    if (!cur) { if (f.shown_N > base + 80) { cur = [f.shown_N]; low = 0; } return; }
    cur.push(f.shown_N);
    low = f.shown_N < base + 50 ? low + 1 : 0;
    if (low < 20) return;
    const i = cur.indexOf(Math.max(...cur));
    say(`пик ${++n}: ${kN(cur[i])} кН на экране, вокруг`, cur.slice(Math.max(0, i - 6), i + 7).map(kN).join(" "));
    cur = null;
  });
  await sleep(1500);
  await d.setRate(40);
  await sleep(2500);
  say("ГОТОВО,", d.last.hz, "Гц, показание", kN(d.last.shown_N));
  const end = t0 + min * 60000, until = async (ok) => { while (!ok() && Date.now() < end) await sleep(100); return ok(); };
  if (await until(() => d.quiet_ms > 7000)) { say("молчит"); await until(() => d.quiet_ms < 500); await sleep(3000); }
  if (d.connected) { await d.setRate(10); await sleep(1500); say("вернул", d.last.hz, "Гц"); }
  await d.disconnect(); io.end(); say("КОНЕЦ");
})().catch((e) => { console.log("bad", e.message); process.exit(1); });

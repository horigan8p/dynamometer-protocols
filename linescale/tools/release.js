// node tools/release.js файл.jsonl [минут] - ответ прибора на мгновенный сброс груза.
// Три сброса на 40 Гц, затем сам переходит на 10 Гц и ждёт ещё три.
"use strict";
const fs = require("fs"), bridge = require("./bridge.js"), LS = require("../linescale.js");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const [file, min] = [process.argv[2], Number(process.argv[3]) || 30];
  const io = bridge(), d = new LS.Dyno(io), t0 = Date.now();
  fs.writeFileSync(file, "");
  const now = () => (Date.now() - t0) / 1000, say = (...a) => console.log(now().toFixed(1), ...a);
  const open = io.open;
  io.open = (data, close) => open((b, t) => {
    fs.appendFileSync(file, JSON.stringify({ t: now(), dir: "rx", hex: Buffer.from(b).toString("hex") }) + "\n"); data(b, t);
  }, close);
  d.onstate = (s, k) => say("связь:", s, k || "");
  let w = [], skip = 0, n = 0;
  const span = (a) => Math.max(...a) - Math.min(...a), mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  await d.connect();
  await d.startStream((f) => {
    w.push(f.shown_N); if (w.length > 40) w.shift();
    if (skip) { skip--; return; }
    if (w.length < 40) return;
    // груз висел спокойно, потом не более 20 отсчётов перехода, потом снова покой
    const a = w.slice(0, 12), z = w.slice(32);
    if (span(a) > 20 || span(z) > 20 || mean(a) - mean(z) < 60) return;
    skip = 40; n++;
    say(`сброс ${n}, ${f.hz} Гц:`, w.slice(8, 36).map((x) => (x / 1000).toFixed(2)).join(" "));
  });
  const end = t0 + min * 60000, until = async (ok) => { while (!ok() && Date.now() < end) await sleep(100); };
  for (const hz of [40, 10]) {
    await sleep(1500); await d.setRate(hz); await sleep(2500); w = []; n = 0;
    say("ГОТОВО,", d.last.hz, "Гц"); await until(() => n >= 3);
  }
  await d.disconnect(); io.end(); say("КОНЕЦ");
})().catch((e) => { console.log("bad", e.message); process.exit(1); });

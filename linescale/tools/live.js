// node tools/live.js [секунд] - сам linescale.js на живом приборе через bridge.py.
// Меняет частоту на 40 Гц и возвращает прежнюю; ноль и единицы не трогает.
"use strict";
const assert = require("assert"), bridge = require("./bridge.js");
const LS = require("../linescale.js");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const io = bridge(), d = new LS.Dyno(io), sec = Number(process.argv[2]) || 15;
  let hz0 = null;
  const t0 = Date.now(), log = [];
  d.onstate = (s, k) => { log.push(s); console.log(((Date.now() - t0) / 1000).toFixed(2), s, k || ""); };
  try {
    await d.connect();
    await d.startStream(() => {});
    await sleep(1000);
    const info = await d.info();
    console.log(info);
    hz0 = info.hz;
    await d.setRate(40);
    await sleep(1500);
    assert.equal(d.last.hz, 40);
    d.startLog({ point: "проверка" });
    await sleep(sec * 1000);
    await assert.rejects(d.zero(), { code: "RECORDING" });
    const r = d.stopLog(), n = r.force_N.length;
    console.log(r.meta);
    console.log(`отсчётов ${n}, длина ${(r.t_device_ms[n - 1] / 1000).toFixed(2)} с, сила ${Math.min(...r.force_N).toFixed(0)}…${Math.max(...r.force_N).toFixed(0)} Н, повреждено байт ${d.parser.dropped}`);
    assert.equal(r.meta.lost, 0);
    assert(r.meta.capacity_N > 29000);
    assert(Math.abs(n / sec - 40.2) < 2);
    // Подключение без повторного поиска кнопкой: поток после чистого закрытия молчит до A.
    if (hz0 === 10) { await d.setRate(10); await sleep(1500); assert.equal(d.last.hz, 10); }
    await d.disconnect();
    await sleep(300);
    assert.equal(d.state, "off");
    await d.connect();
    let k = 0;
    await d.startStream(() => k++);
    await sleep(2000);
    assert(k > 10, "после переподключения кадров " + k);
    console.log("новое подключение: кадров", k, "частота", d.last.hz);
    assert(/^[0-9A-F]{12}$/.test(d.id), "адрес прибора не прочитан");
    const saved = { ...d.profile(), tare_N: 0 }; d.useProfile(saved);
    // Два обрыва посреди записи: модуль возвращается сам.
    d.startLog({ role: "dyno", place: "анкер" });
    for (let i = 0; i < 2; i++) {
      await sleep(4000);
      const t = Date.now();
      await io.drop();
      while (d.state !== "on" || d.drops !== i + 1) { assert(Date.now() - t < 30000, "не вернулся"); await sleep(20); }
      console.log("вернулся за", Date.now() - t, "мс");
    }
    await sleep(4000);
    const q = d.stopLog();
    console.log(q.meta.parts, q.meta.gaps, "lost", q.meta.lost);
    assert.equal(q.meta.gaps.length, 2); assert.equal(q.meta.device_id, d.id); assert.equal(q.meta.zero_from, "saved");
    console.log("профиль: ноль", q.meta.zero_from, "сила в среднем", Math.round(q.force_N.reduce((a, b) => a + b, 0) / q.force_N.length), "Н");
    for (let i = 1; i < q.t_device_ms.length; i++) assert(q.t_device_ms[i] > q.t_device_ms[i - 1], "время пошло назад");
    await d.disconnect();
    console.log("ok");
  } catch (e) {
    console.log("bad", e.message);
    process.exitCode = 1;
    if (hz0 === 10 && d.connected) { d.rec = null; await d.setRate(10).catch(() => {}); await d.disconnect().catch(() => {}); }
  } finally { io.end(); }
})();

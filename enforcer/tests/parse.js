// node tests/parse.js: разбор и связь Enforcer. Байты составлены по PROTOCOL.md, живого прибора у нас не было.
"use strict";
const assert = require("assert"), E = require("../enforcer.js"), LS = require("../../linescale/linescale.js");
const ascii = (s) => Uint8Array.from(Buffer.from(s, "latin1")), near = (a, b, e, m) => assert(Math.abs(a - b) <= e, `${m || ""} ${a} вместо ${b}`), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const DUMP = 'd"T"=" 400";"a"=" 233";"z"="500";"i"="12345678";"h"="214";"l"="0";\r', jobs = [], test = (n, f) => jobs.push([n, f]);
const quick = (io) => Object.assign(new E.Dyno(io), { settle: 5, patience: 400 });

test("калибровка из прибора, первые 0,6 с отброшены, сила по формуле", () => {
  const p = new E.Parser(); assert.equal(p.push(ascii("l 733\r"), 0).length, 0, "без калибровки силы нет"); p.push(ascii(DUMP), 100); assert.deepEqual(p.cal, { a: 233, z: 500 }); near(p.temp_C, 21.4, 1e-9);
  assert.equal(p.push(ascii("l 733\r"), 1000).length, 0); assert.equal(p.push(ascii("l 733\r"), 1500).length, 0); const [f] = p.push(ascii("l 733\r"), 2000);
  near(f.shown_N, 1000, 1e-9); near(f.abs_N - f.ref_N, 1000, 1e-9); assert.equal(f.kind, "R"); assert.equal(f.hz, 2); assert.equal(f.battery, null);
});
test("строки, разрезанные по байту, температура между отсчётами, минус", () => {
  const p = new E.Parser({ a: 200, z: 500 }), out = []; for (const b of ascii("l 509\rk214\rl507\rl  490\rl -20\r")) out.push(...p.push([b], 0)); assert.deepEqual(out.map((f) => Math.round(f.shown_N)), [45, 35, -50, -2600]); assert.equal(p.dropped, 0);
});
test("испорченная строка не становится силой", () => {
  const p = new E.Parser({ a: 200, z: 500 }); assert.equal(p.push(ascii("l 5\x0009\rl 509\r"), 0).length, 1); assert.equal(p.dropped, 1); assert.equal(p.push(ascii("l 99999\r"), 0).length, 0); assert.equal(p.dropped, 2);
});
test("калибровка нелепая или неполная: сила неизвестна", () => {
  for (const s of ['"a"="0";"z"="500";', '"a"="x";"z"="500";', '"a"="233";', '"z"="500";']) { const p = new E.Parser(); p.push(ascii(s), 0); assert.equal(p.cal, null, s); assert.equal(p.push(ascii("l 700\r"), 9000).length, 0); }
});
test("20 кН и больше: перегрузка, число остаётся", () => { const [f] = new E.Parser({ a: 200, z: 500 }).push(ascii("l 4600\r"), 0); assert.equal(f.kind, "O"); near(f.shown_N, 20500, 1e-9); });
test("время: приход; шаг прибора 0,52 с не выглядит потерями, пропажа и обрыв видны, пачка расставлена", () => {
  const rx = Array.from({ length: 400 }, (_, i) => 520 * i + 30 * Math.abs(Math.sin(i))), seg = rx.map(() => 1); let r = E.timeline(rx, seg); assert.equal(r.lost, 0); assert.equal(r.parts.length, 1); near(r.period[2], 520, 6);
  r = E.timeline([0, 500, 1000, 2000, 2500], [1, 1, 1, 1, 1]); assert.equal(r.lost, 1); r = E.timeline([0, 500, 1000, 9000, 9500], [1, 1, 1, 2, 2]); assert.equal(r.parts.length, 2); assert.equal(r.lost, 0);
  r = E.timeline([0, 500, 2000, 2000, 2001, 2500], [1, 1, 1, 1, 1, 1]); assert(r.t.every((x, i) => !i || x > r.t[i - 1])); near(r.t[4], 2001, 1); assert(r.t[2] > 1000 && r.t[2] < 1400);
});
test("прибор: калибровка, поток, ноль, запись; лишних команд нет", async () => {
  let N = 0; const io = E.fakeTransport({ force: () => N, step: 20, answer: 10 }), d = quick(io); d.parser.reset(); await d.connect(); assert.equal(d.id, "ENF12345678"); assert.equal(d.capacity_N, 20000);
  N = 100; const got = []; await d.startStream((f) => got.push(f)); await wait(1000); near(d.tare() - d.last.ref_N, 100, 4.5); N = 3000; await wait(150); d.startLog(); await wait(400); const r = d.stopLog();
  assert(r.force_N.length > 5); near(r.force_N[3], 2900, 9); assert.equal(r.meta.slow, true); assert.equal(r.meta.zero_from, "tare"); assert.deepEqual(io.seen, ['d"T";', "l"]);
  await assert.rejects(d.zero(), { code: "NO_OP" }); await assert.rejects(d.powerOff(), { code: "NO_OP" }); assert(d.wanted); await d.disconnect(); io.stop(); assert.deepEqual(io.seen, ['d"T";', "l"]);
});
test("обрыв: калибровка прочитана заново, идущий поток не трогается, ноль программы цел", async () => {
  const io = E.fakeTransport({ force: () => 1000, step: 20, answer: 10 }), d = quick(io), got = []; await d.connect(); await d.startStream((f) => got.push(f)); const until = async (ok) => { for (let i = 0; i < 100 && !ok(); i++) await wait(100); }; await until(() => got.length > 40); const zero = d.tare(), seg = d.seg;
  io.cut(0.2); assert.equal(d.state, "lost"); io.set({ a: 233, z: 500 }); const n = got.length; await until(() => d.state === "on" && got.length > n + 40); assert.equal(d.state, "on"); assert(d.seg > seg); assert.deepEqual(io.seen, ['d"T";', "l", 'd"T";']); near(d.last.abs_N - zero, 0, 5); await d.disconnect(); io.stop();
});
test("другой прибор после отключения: ноль прежнего сброшен и не попадает в его профиль, свой прибор ноль сохраняет", async () => {
  const A = E.fakeTransport({ serial: "11111111", force: () => 300, step: 20, answer: 10 }), B = E.fakeTransport({ serial: "22222222", force: () => 0, step: 20, answer: 10 });
  let cur = A; const d = quick({ open: (...x) => cur.open(...x), reopen: (...x) => cur.reopen(...x), write: (b) => cur.write(b), read: (i) => cur.read(i), close: () => cur.close() });
  const until = async (ok) => { for (let i = 0; i < 100 && !ok(); i++) await wait(50); };
  await d.connect(); await d.startStream(() => {}); await until(() => d.recent.length >= 5); const zero = d.tare(); await d.disconnect();
  await d.connect(); assert.equal(d.id, "ENF11111111"); near(d.tare_N, zero, 1e-9, "тот же прибор потерял ноль"); await d.disconnect(); A.stop();
  cur = B; await d.connect(); assert.equal(d.id, "ENF22222222"); assert.equal(d.tare_N, undefined, "ноль первого прибора остался"); assert.equal(d.profile().tare_N, undefined); assert.equal(d.profile().id, "ENF22222222"); await d.disconnect(); B.stop();
});
test("замолчал: напоминание, потом новое подключение", async () => {
  const io = E.fakeTransport({ step: 20, answer: 10 }), d = quick(io); d.silence = 700; await d.connect(); await d.startStream(() => {}); await wait(300); io.mute(); await wait(1400); assert.deepEqual(io.seen, ['d"T";', "l", "l"]); await d.disconnect(); io.stop();
});
test("чужой прибор с тем же модулем связи: сила не показана", async () => {
  const io = E.fakeTransport(), seen = io.seen; io.write = async (b) => { seen.push(String.fromCharCode(...b).trim()); }; const d = quick(io); d.patience = 60; await assert.rejects(d.connect(), { code: "NO_CALIBRATION" }); assert.deepEqual(seen, ['d"T";', 'd"T";', "d"]); assert.notEqual(d.state, "on");
});
test("дневник связи: чужой ответ и отказ видны целиком, у своего прибора есть все ключи", async () => {
  const rows = (d) => d.diary.text().trim().split("\n").slice(1).map((s) => { const [, dir, , hex, , text] = s.split(","); return dir + " " + (text ? JSON.parse(text) : Buffer.from(hex, "hex").toString("latin1")); });
  let data; const x = quick({ open: async (a) => { data = a; return { name: E.NAME }; }, write: async () => data(ascii("v 4.1\r"), 1), close: async () => {} }); x.patience = 60; await assert.rejects(x.connect(), { code: "NO_CALIBRATION" });
  assert.deepEqual(rows(x), ["ev open " + E.NAME, 'tx d"T";\r\n', "rx v 4.1\r", 'tx d"T";\r\n', "rx v 4.1\r", "tx d", "rx v 4.1\r", "ev NO_CALIBRATION"]);
  const io = E.fakeTransport({ step: 20, answer: 10 }), d = quick(io); await d.connect(); await d.startStream(() => {}); await wait(100); await d.disconnect(); io.stop(); const s = rows(d).filter((r) => r.startsWith("rx")).map((r) => r.slice(3)).join(""); for (const k of ['"T"=" 400"', '"f"="5926"', '"j"="1D2"', "l 500\r"]) assert(s.includes(k), k);
});

(async () => { const res = await Promise.all(jobs.map(async ([n, f]) => { try { await f(); console.log("ok ", n); return 1; } catch (e) { console.log("BAD", n + ":", e.message); return 0; } })); const ok = res.reduce((a, b) => a + b, 0); console.log(`${ok} из ${jobs.length}`); process.exit(ok === jobs.length ? 0 : 1); })();

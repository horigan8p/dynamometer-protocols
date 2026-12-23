// node tests/parse.js - разбор на байтах живого LineScale 2.
"use strict";
const fs = require("fs"), path = require("path"), assert = require("assert");
const LS = require("../linescale.js");
const load = (f) => fs.readFileSync(path.join(__dirname, "data", f), "utf8").trim().split("\n").map((l) => JSON.parse(l));
const bytes = (h) => Uint8Array.from(Buffer.from(h, "hex"));
const ascii = (s) => Uint8Array.from(Buffer.from(s, "latin1"));
const rx = (f) => load(f).filter((r) => r.dir === "rx").map((r) => ({ t: r.t * 1000, b: bytes(r.hex) }));
const near = (a, b, e, m) => assert(Math.abs(a - b) <= e, `${m || ""} ${a} вместо ${b}`);
let n = 0;
const jobs = [];
const test = (name, fn) => jobs.push([name, fn]);

function record(f) {
  const p = new LS.FrameParser(), r = new LS.Recording();
  for (const x of rx(f)) for (const fr of p.push(x.b)) r.add(fr, x.t);
  return { p, r, out: r.finish() };
}
const frame = (s) => { // 17 знаков -> кадр с суммой
  const c = [...s].reduce((a, x) => a + x.charCodeAt(0), 0) % 100;
  return ascii(s + String(c).padStart(2, "0") + "\r");
};

test("команды: суммы из таблицы производителя", () => {
  const hex = (c) => Buffer.from(LS.command(c)).toString("hex");
  assert.equal(hex("O"), "4f0d0a66");
  assert.equal(hex("A"), "410d0a58");
  assert.equal(hex("R00"), "5230300d0ac9");
  assert.equal(hex("R99"), "5239390d0adb");
});
test("пример кадра из документа LS3", () => {
  const f = LS.parseFrame(ascii("R000.63Z-32.84RNS10\r"));
  near(f.shown_N, 630, 1e-6); near(f.ref_N, -32840, 1e-6); near(f.abs_N, -32210, 1e-6);
  assert.equal(f.battery, 100); assert.equal(f.hz, 10); assert.equal(f.relative, true);
});
test("кгс, фунты, минус, перегрузка", () => {
  near(LS.parseFrame(frame("R-00100N000000RGF")).shown_N, -980.665, 1e-6);
  near(LS.parseFrame(frame("O006600N000000RBF")).shown_N, 29358.26, 0.01);
  assert.equal(LS.parseFrame(frame("O006600N000000RBF")).kind, "O");
});
// Кадры составлены нами: что именно шлёт перегруженный LineScale, на приборе не видели.
test("перегрузка без числа: кадр остаётся, силы в нём нет, нулём она не становится", () => {
  for (const field of ["------", "      ", " OVER ", "OL    "]) {
    const f = LS.parseFrame(frame("O" + field + "N000000RNF"));
    assert.equal(f.kind, "O", field); assert(Number.isNaN(f.shown_N) && Number.isNaN(f.abs_N), field); assert.equal(f.hz, 40);
    assert.equal(LS.parseFrame(frame("R" + field + "N000000RNF")), null, "без числа и без перегрузки кадр испорчен: " + field);
  }
  const p = new LS.FrameParser(), r = new LS.Recording(), say = ["O------Z-32.84RNF", "R000.10Z-32.84RNF", "R005.00Z-32.84RNF", "O      Z-32.84RNF", "R004.00Z-32.84RNF"];
  say.forEach((s, i) => { for (const f of p.push(frame(s))) r.add(f, 1000 + 24.86 * i); });
  const { force_N: v, meta } = r.finish(); assert.equal(p.dropped, 0); assert.equal(v.length, 5); assert.deepEqual(meta.overload, [0, 3]); near(meta.zero_N, -32840, 1e-6);
  assert(Number.isNaN(v[0]) && Number.isNaN(v[3])); near(v[1], 100, 0.01); near(v[2], 5000, 0.01); near(v[4], 4000, 0.01);
});
test("перегрузка без числа не попадает в ноль", async () => {
  let data; const io = { open: async (d) => { data = d; return { name: "x", id: "1" }; }, write: async () => {}, read: async () => null, close: async () => {}, reopen: async () => {} };
  const d = new LS.Dyno(io); await d.connect(); for (let i = 0; i < 6; i++) data(frame("R000.10N000000RNF"), 25 * i); near(d.tare(), 100, 1e-6);
  data(frame("O------N000000RNF"), 200); assert.throws(() => d.tare(), (e) => e.code === "NO_STREAM"); for (let i = 0; i < 5; i++) data(frame("R000.20N000000RNF"), 225 + 25 * i); near(d.tare(), 200, 1e-6); await d.disconnect();
});
test("живые записи: все кадры целые", () => {
  for (const [f, k] of [["ls2_stream.jsonl", 206], ["ls2_10hz_long.jsonl", 559], ["ls2_readlog.jsonl", 107]]) {
    const p = new LS.FrameParser();
    assert.equal(rx(f).flatMap((x) => p.push(x.b)).length, k, f);
    assert.equal(p.dropped, 0); assert.equal(p.tail.length, 0);
  }
});
test("поток, разрезанный по 7 байт, и мусор между кадрами", () => {
  const all = Buffer.concat(rx("ls2_10hz_long.jsonl").map((x) => Buffer.from(x.b)));
  const p = new LS.FrameParser(); let k = 0;
  for (let i = 0; i < all.length; i += 7) k += p.push(all.subarray(i, i + 7)).length;
  assert.equal(k, 559);
  const q = new LS.FrameParser();
  const good = all.subarray(200, 220), bad = Uint8Array.from(good); bad[3] ^= 1;
  assert.equal(q.push(Buffer.concat([good, bad, Buffer.from("xyz"), good])).length, 2);
});
test("рывки рукой: сила, батарея, предел прибора", () => {
  const { out } = record("ls2_10hz_long.jsonl");
  near(Math.max(...out.force_N), 190, 0.5); near(out.force_N[0], 0, 0.01);
  near(out.meta.capacity_N, 29419.95, 0.1);
  assert.equal(out.meta.battery, 38);
  // прибор сам сдвинул ноль на 0,01 кН, экран показывал 0,00
  near(out.force_N[out.force_N.length - 1], -10, 0.5);
});
test("время: период 99,44 мс, приход никогда не раньше отсчёта больше чем на шаг радио", () => {
  const { out, r } = record("ls2_10hz_long.jsonl");
  near(out.meta.period_ms[10], 99.444, 0.01); assert.equal(out.meta.lost, 0);
  for (let i = 0; i < r.rx.length; i++) {
    const late = r.rx[i] - out.meta.t0_phone_ms - out.t_device_ms[i];
    assert(late > -15 && late < 110, "задержка " + late);
  }
});
test("пропажа трёх кадров находится, время не съезжает", () => {
  const p = new LS.FrameParser(), a = new LS.Recording(), b = new LS.Recording();
  let i = 0;
  for (const x of rx("ls2_10hz_long.jsonl")) for (const f of p.push(x.b)) {
    a.add(f, x.t); if (i < 300 || i > 302) b.add(f, x.t); i++;
  }
  const A = a.finish(), B = b.finish(), e = (o) => o.meta.t0_phone_ms + o.t_device_ms[o.t_device_ms.length - 1];
  assert.equal(B.meta.lost, 3); near(e(A), e(B), 5);
});
test("обрыв и новое подключение дают два отрезка", () => {
  const p = new LS.FrameParser(), r = new LS.Recording();
  for (const [s, f] of [[1, "ls2_stream.jsonl"], [2, "ls2_10hz_long.jsonl"]])
    for (const x of rx(f)) for (const fr of p.push(x.b)) r.add(fr, x.t + (s - 1) * 60000, s);
  const m = r.finish().meta;
  assert.equal(m.parts.length, 2); assert.equal(m.lost, 0);
});
test("пачка накопленных кадров после обрыва не считается пропажей", () => {
  const p = new LS.FrameParser(), r = new LS.Recording();
  for (const x of rx("ls2_restart.jsonl")) if (x.t < 8000) for (const f of p.push(x.b)) r.add(f, x.t);
  const out = r.finish();
  assert.equal(out.meta.lost, 0);
  for (let i = 1; i < out.t_device_ms.length; i++) near(out.t_device_ms[i] - out.t_device_ms[i - 1], 99.44, 0.1);
});
test("буфер после переподключения: кадры, разрезанные между уведомлениями", () => {
  const { p, r, out } = record("ls2_backlog.jsonl");
  assert.equal(p.dropped, 0); assert.equal(r.f.length, 29);
  assert.equal(r.f.filter((f) => f.unit === "lbf").length, 12); assert.equal(out.meta.lost, 0);
});
test("режим ABS и команды HOLD, PEAK, X, Y на живом приборе", () => {
  const p = new LS.FrameParser();
  const f = rx("ls2_modes.jsonl").flatMap((x) => p.push(x.b)).filter((x) => x.kind !== "C");
  const abs = f.filter((x) => !x.relative);
  assert.equal(abs.length, 20); assert(abs.every((x) => x.ref_N === 0 && Math.abs(x.abs_N + 2080) < 1));
  assert(f.every((x) => x.kind === "R")); // поток от H и P не меняется
  assert.equal(LS.parseFrame(frame("P000.63N000.00RNF")).kind, "P");
});
test("HOLD и PEAK кнопками: экран замер, поток живой; абсолютный ноль пережил выключение", () => {
  const p = new LS.FrameParser();
  const f = rx("ls2_buttons.jsonl").flatMap((x) => p.push(x.b).map((y) => ({ ...y, t: x.t }))).filter((x) => x.kind !== "C");
  assert.equal(p.dropped, 0); assert(f.every((x) => x.kind === "R"));
  // t в этом файле в секундах, rx() переводит в мс
  for (const [a, b] of [[43, 51], [67, 73]]) {
    const v = f.filter((x) => x.t >= a * 1000 && x.t < b * 1000).map((x) => x.shown_N);
    assert(Math.max(...v) > 350 && v[v.length - 1] < 70); // дошло до пика и вернулось
  }
  const mean = (a, b) => { const v = f.filter((x) => x.t >= a * 1000 && x.t < b * 1000); return v.reduce((s, x) => s + x.abs_N, 0) / v.length; };
  near(mean(75, 83), -2130, 15); near(mean(90, 97), 0, 10); near(mean(135, 150), 0, 10);
});
test("включение под грузом без кабеля: экран показывает груз, оба нуля на месте", () => {
  const p = new LS.FrameParser();
  const f = rx("ls2_under_load.jsonl").flatMap((x) => p.push(x.b).map((y) => ({ ...y, t: x.t }))).filter((x) => x.kind !== "C");
  const i = f.findIndex((x, k) => k && x.t - f[k - 1].t > 100000);
  assert(i > 0); near(f[i - 1].abs_N, 0, 10);
  assert(f.slice(i).every((x) => x.ref_N === 0 && x.shown_N === 130));
});
test("профиль: два прибора с одним именем, ноль ставится только своему", async () => {
  const f = frame("R000.10N000.00RNS");
  const dyno = async (hw) => {
    let feed;
    const d = new LS.Dyno({
      open: async (a) => { feed = a; return { name: "LineScale II", id: "система" }; }, reopen: async () => {},
      write: async () => {}, read: async () => { if (!hw) throw new Error("нет поля"); return hw; }, close: async () => {},
    });
    await d.connect(); await d.startStream(() => {});
    for (let i = 0; i < 10; i++) feed(f, i * 100);
    return d;
  };
  const a = await dyno("aabbccddeeff"), b = await dyno("112233445566"), c = await dyno(null);
  assert.equal(a.id, "AABBCCDDEEFF"); assert.equal(c.id, "система");
  a.tare(); const p = JSON.parse(JSON.stringify({ ...a.profile(), label: "красный" })); near(p.tare_N, 100, 0.1); assert(p.tare_at);
  assert.throws(() => b.useProfile(p), { code: "OTHER_DEVICE" }); assert.equal(b.tare_N, undefined);
  a.tare(null); a.useProfile(p); a.startLog(); const m = a.stopLog().meta;
  assert.equal(m.zero_from, "saved"); assert.equal(m.device_id, "AABBCCDDEEFF"); assert.equal(m.tare_at, p.tare_at);
  for (const d of [a, b, c]) await d.disconnect();
});
test("пики на 40 Гц совпали с экраном в режиме PEAK до 0,01 кН", () => {
  const p = new LS.FrameParser(), peaks = []; let last = -9e9;
  for (const x of rx("ls2_peaks.jsonl")) for (const f of p.push(x.b)) {
    if (x.t - last > 1500) peaks.push(0); // записаны только окна вокруг рывков
    last = x.t; peaks[peaks.length - 1] = Math.max(peaks[peaks.length - 1], f.shown_N);
  }
  assert.equal(peaks.length, 8);
  [340, 350, 370, 370, 380].forEach((v, i) => near(peaks[i], v, 10.5));
});
test("сглаживание: спад на 10 и 40 Гц одинаков в отсчётах, а не во времени", () => {
  const load1 = (n) => { const p = new LS.FrameParser(); return rx(n).flatMap((x) => p.push(x.b).map((f) => ({ v: f.shown_N, t: x.t / 1000 }))); };
  // спад с 90 до 10 % высоты, в отсчётах; первый отсчёт куска ещё под нагрузкой
  const fall = (v) => {
    const hi = v[0], lo = v[v.length - 1], at = (q) => {
      const y = lo + q * (hi - lo); let i = v.length - 1; while (v[i] < y) i--;
      return i + (v[i] - y) / (v[i] - v[i + 1]);
    };
    return at(0.1) - at(0.9);
  };
  const cut = (f, end, n) => { const e = f.findIndex((x) => x.t >= end); return f.slice(e - n, e + 1).map((x) => x.v); };
  const fast = load1("ls2_peaks.jsonl"), slow = load1("ls2_release.jsonl");
  const a = [284.2, 290.0].map((t) => fall(cut(fast, t, 34))), b = [627.8, 652.3].map((t) => fall(cut(slow, t, 20)));
  for (const x of [...a, ...b]) near(x, 6.1, 0.8);
  assert.equal(record("ls2_peaks.jsonl").out.meta.slow, false); assert.equal(record("ls2_release.jsonl").out.meta.slow, true);
  near(LS.SMOOTH_LS2.reduce((x, y) => x + y), 1, 1e-9);
  near(fall(LS.smoothLS2([...Array(12).fill(1), ...Array(12).fill(0)])), 6.1, 0.8);
});
test("сглаживание: чужой LS3 на 40 Гц спадает так же, как наш LS2", () => {
  // github.com/markkohdev/ls3-playground, 13_00_33.CSV, сброс с 0,88 кН
  const v = [0.88, 0.77, 0.67, 0.54, 0.38, 0.22, 0.13, 0.05, 0].map((x) => x / 0.88);
  const w = LS.smoothLS2([...Array(12).fill(1), ...Array(12).fill(0)]);
  const best = Math.min(...[0, 1, 2, 3, 4].flatMap((k) => [0, 0.25, 0.5, 0.75].map((q) =>
    Math.max(...v.map((x, i) => Math.abs(x - (w[10 + k + i] * (1 - q) + w[11 + k + i] * q)))))));
  assert(best < 0.07, `отличие ${best}`);
});
test("ноль: сохранённый заранее и найденный после записи дают одно и то же", () => {
  const live = rx("ls2_stream.jsonl"), all = (r) => { const p = new LS.FrameParser(); for (const x of live) for (const f of p.push(x.b)) r.add(f, x.t, 0); return r.finish(); };
  const a = new LS.Recording(); a.tare_N = -1900; a.tare_from = "saved";
  const x = all(a), y = LS.rezero(all(new LS.Recording()), -1900);
  assert.equal(x.meta.zero_from, "saved"); assert.equal(y.meta.zero_from, "after"); assert.equal(x.meta.screen_zero_N, y.meta.screen_zero_N);
  for (let i = 0; i < x.force_N.length; i++) near(x.force_N[i], y.force_N[i], 0.01);
});
test("40 Гц: период 24,86 мс, рывки рукой, без пропаж внутри отрезка", () => {
  const { out } = record("ls2_40hz.jsonl");
  near(out.meta.period_ms[40], 24.86, 0.005);
  assert.deepEqual(out.meta.parts.map((p) => p.hz), [10, 40, 10]);
  assert.equal(out.meta.lost, 0); near(Math.max(...out.force_N), 180, 15);
});
test("единицы: ноль и опорный ноль одинаковы в кН, кгс и фунтах", () => {
  const p = new LS.FrameParser(), seen = new Set();
  for (const x of rx("ls2_commands.jsonl")) for (const f of p.push(x.b)) if (f.kind === "R") {
    seen.add(f.unit); assert(f.abs_N >= 0 && f.abs_N < 21, f.unit + " " + f.abs_N);
  }
  assert.deepEqual([...seen].sort(), ["kN", "kgf", "lbf"]);
});
test("ZERO под нагрузкой: экран прыгает на 0,24 кН, force_N нет", () => {
  const { r, out } = record("ls2_zero.jsonl");
  const k = r.f.findIndex((f) => f.ref_N > 200);
  near(r.f[k - 1].shown_N, 240, 1); near(r.f[k].shown_N, 0, 1);
  near(out.force_N[k], out.force_N[k - 1], 11);
  near(out.force_N[out.force_N.length - 1], -10, 1);
  assert(out.meta.lost >= 6 && out.meta.lost <= 12, "пропажа " + out.meta.lost);
});
test("журнал LS3: старый и новый заголовок", () => {
  const old = LS.parseOnboardLog("No.10\r\n12.12.21\r\n13:00:33\r\nSpeed=40Hz\r\n Trig=0.07kN\r\n Stop=0.03kN\r\n  Pre=3sec\r\nCatch=5sec\r\nTotal=8sec\r\n0.98\r\n-0.02\r\nEnd\r\n");
  assert.equal(old.force_N.length, 2); near(old.force_N[0], 980, 0.01); near(old.t_device_ms[1], 25, 1e-9);
  assert.throws(() => LS.parseOnboardLog("No.10\nSpeed=40Hz\nTrig=0.07kN\nTotal=8sec\n0.98\n0.9#8\n0.97\nEnd\n"), (e) => e.code === "DAMAGED" && /строка 6 /.test(e.message)); // не пропускать молча
  assert.equal(old.meta.expected, 320);
  // Свой журнал в том же виде: читается обратно, пик цел, дыра делит его на два.
  { const t = [], f = []; for (let i = 0; i < 400; i++) { if (i === 50 || i >= 200 && i < 240) continue; t.push(i * 0.02486); f.push(i === 101 ? 7770 : 1000 + i); }
    const l = LS.onboardLogs(t, f, { at: Date.UTC(2026, 11, 22, 12), id: "112233445566", zero_N: 20 }), a = LS.parseOnboardLog(l[0].text), b = LS.parseOnboardLog(l[1].text); assert.equal(l.length, 2); assert(l[0].text.startsWith("44:55:66\r\n22.12.26\r\n"));
    assert.equal(a.meta.nominal_hz, 40); assert(Math.abs(Math.max(...a.force_N) - 7770) < 1); assert(Math.abs(a.force_N.length / 40 - 200 * 0.02486) < 0.06); assert(Math.abs(l[1].t - 240 * 0.02486) < 1e-9); assert(Math.abs(b.force_N[0] - 1240) < 6); }
  const nw = LS.parseOnboardLog("AA:BB:CC\n01.02.23\n10:11:12\nLogNo=007\nUnit=kgf\nMode=REL\nRelZero=12\nSpeed=640\nTrig=10\nStop=5\nPre=3sec\nCatch=5sec\nTotal=8sec\n100\n101\n102\n");
  assert.equal(nw.force_N.length, 3); near(nw.force_N[0], 980.665, 0.01); assert.equal(nw.meta.head.Device, "AA:BB:CC");
});
test("журнал LS3 из записи с перегрузкой читается, перегрузка не ниже предела и отмечена", () => {
  // Раньше у перегрузки (сила NaN) в файл шла строка NaN, и parseOnboardLog() отказывался от всего журнала.
  const t = [], f = []; for (let i = 0; i < 80; i++) { t.push(i * 0.02486); f.push(i === 40 || i === 41 ? NaN : 1000 + 100 * i); }
  for (const [opt, at_least] of [[{ capacity_N: 30000, zero_N: 200 }, 29800], [{}, 8900]]) {
    const l = LS.onboardLogs(t, f, opt); assert.equal(l.length, 1); assert(!/NaN/.test(l[0].text), "NaN в файле");
    const a = LS.parseOnboardLog(l[0].text); assert.equal(a.force_N.length, l[0].text.split("\r\n").length - 14);
    assert.deepEqual(l[0].overload, [40, 41]); for (const k of l[0].overload) assert(a.force_N[k] >= at_least - 5, `перегрузка ${a.force_N[k]} ниже ${at_least}`);
  }
  // запись целиком в перегрузке без известного предела: файл всё равно читается
  const all = LS.onboardLogs([0, 0.025, 0.05], [NaN, NaN, NaN]); assert(!/NaN/.test(all[0].text)); assert.deepEqual(all[0].overload, [0, 1, 2]); LS.parseOnboardLog(all[0].text);
});
test("журнал LS3: заголовки всех прошивок и файл приложения", () => {
  const v = "0.00\r\n1.41\r\n-0.02\r\n", tail = ["Trig=0.25", "Stop=0.00", "Pre=3", "Catch=15", "Total=18"];
  const heads = {
    "до 2.530": ["No.1", "12.12.21", "12:53:18", "Speed=1280Hz", " Trig=0.10kN", " Stop=0.00kN", "  Pre=3sec", "Catch=15sec", "Total=18sec"],
    "2.530": ["AA:BB:CC", "001", "05.09.22", "08:58:54", "Unit=kN", "Speed=1280", ...tail],
    "2.600–3.220": ["AA:BB:CC", "05.09.22", "08:58:54", "LogNo=001", "Unit=kN", "Mode=ABS", "RelZero=n/a", "Speed=1280", ...tail],
    "4.240": ["AA:BB:CC", "05.09.22", "08:58:54", "LogNo=001", "Unit=kN", "Mode=REL", "RelZero=0.02", "Speed=1280", "Shift=2.00", "Time=500", ...tail],
  };
  for (const [name, h] of Object.entries(heads)) { const o = LS.parseOnboardLog(h.join("\r\n") + "\r\n" + v + "End\r\n"); assert.deepStrictEqual([o.force_N.length, o.meta.nominal_hz, Math.round(o.force_N[1]), +o.meta.head.LogNo, /^\d\d:\d\d:\d\d$/.test(o.meta.head.Clock)], [3, 1280, 1410, 1, true], name); }
  const a = LS.parseAppLog("1,0.5,kgf,0\n2,1.5,kgf,0\n5,2,kgf,0\n", "2026-02-17 11-21-58.csv"); assert.deepStrictEqual(Array.from(a.t_device_ms), [0, 25, 100]); near(a.force_N[2], 19.6133, 1e-3); assert.strictEqual(new Date(a.meta.at).getMinutes(), 21); assert.throws(() => LS.parseAppLog("1,x,kN,0"), /приложения/);
  // без своего нуля прибор пишет Mode=ABS и RelZero=n/a, мы тоже
  assert(/Mode=ABS\r\nRelZero=n\/a\r\n/.test(LS.onboardLogs([0, 0.025, 0.05], [1, 2, 3])[0].text));
});

// Подставной LS3 на кабеле: отвечает, как описано у инструмента производителя, и только на своей скорости порта.
function wire(logs, baud = 460800) {
  const seen = []; let data, hz = "F", timer = 0, i = 0, ending = "";
  const send = (s) => { for (let k = 0; k < s.length; k += 61) data(ascii(s.slice(k, k + 61)), performance.now()); };
  const stop = () => clearInterval(timer), go = () => { stop(); let due = performance.now(); timer = setInterval(() => { let s = "", n = 0; const now = performance.now(), T = 1000 / { S: 10, F: 40, M: 640, Q: 1280 }[hz]; /* by the clock, as a device does: a late tick sends all that is due */ while (due <= now) { due += T; n++; } for (let k = 0; k < n; k++) s += String.fromCharCode(...frame(`R0${(1 + 0.5 * Math.sin(i++ / 200)).toFixed(2).padStart(5, "0")}N000.00RN${hz}`)); send(s); }, 25); };
  return { serial: true, baud, seen, stop, async open(d) { data = d; return { name: "LineScale USB" }; }, async reopen() {}, async read() { throw new Error("нет"); }, async close() { stop(); },
    async write(b) { const c = Buffer.from(b).toString("latin1").split("\r")[0]; seen.push(c); if (c === "A") go(); else if (c === "E") stop(); else if (c[0] === "R") { const t = logs[+c.slice(1)]; send(t ? "Begin\r\n" + t + "End\r\n" : "Begin\r\nEnd\r\n"); } else if ("SFMQ".includes(c)) hz = c; } };
}
test("кабель: 1280 Гц без потерь, журналы из памяти, поток возвращается", async () => {
  const log = (n) => ["AA:BB:CC", "05.09.22", "08:58:5" + n, "LogNo=00" + n, "Unit=kN", "Mode=ABS", "RelZero=n/a", "Speed=1280", "Trig=0.25", "Stop=0.00", "Pre=3", "Catch=15", "Total=18", ...Array.from({ length: 23040 }, (_, i) => (i % 97 / 10).toFixed(2))].join("\r\n") + "\r\n";
  const io = wire([log(1), log(2)]), d = new LS.Dyno(io), got = []; await d.connect(); await d.startStream((f) => got.push(f)); await assert.rejects(d.setRate(100), /Гц/); await d.setRate(1280); await new Promise((r) => setTimeout(r, 200)); d.startLog(); await new Promise((r) => setTimeout(r, 1500)); const r = d.stopLog();
  assert(r.force_N.length > 1200, "мало отсчётов " + r.force_N.length); assert.strictEqual(r.meta.lost, 0); assert.strictEqual(r.meta.parts.length, 1); assert(r.t_device_ms.every((x, i) => !i || x > r.t_device_ms[i - 1]), "время назад");
  const said = [], logs = await d.readLogs((n) => said.push(n)); assert.deepStrictEqual(said, [1, 2]); assert(logs.every((x, i) => x.whole && x.text === log(i + 1)), "журнал не побайтно тот же"); assert.strictEqual(LS.parseOnboardLog(logs[1].text).force_N.length, 23040);
  assert.deepStrictEqual(io.seen.slice(-5), ["E", "R00", "R01", "R02", "A"]); const n = got.length; await new Promise((r) => setTimeout(r, 200)); assert(got.length > n, "поток не вернулся"); await d.disconnect(); io.stop();
});
test("прибор на 10 % медленнее номинала: лишних потерь нет, настоящие найдены", () => {
  let s = 9; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647, T = 25 * 1.1, rx = [], gone = new Set([700, 701, 1500, 2600]); for (let i = 0; i < 4000; i++) if (!gone.has(i)) rx.push(500 + i * T + 12 * rnd() ** 3);
  const q = LS.timeline(rx, rx.map(() => 40), rx.map(() => 1)); near(q.period[40], T, 0.01, "шаг"); assert.strictEqual(q.lost, 4);
});
test("прибор на 1 % быстрее или медленнее номинала: потери найдены все", () => {
  for (const k of [0.99, 0.997, 1.003, 1.01]) { const T = 24.86 * k, rx = [], gone = new Set([700, 701, 1500, 2600, 2601, 2602]); let s = 9; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647; for (let i = 0; i < 4000; i++) if (!gone.has(i)) rx.push(500 + i * T + 12 * rnd() ** 3); const q = LS.timeline(rx, rx.map(() => 40), rx.map(() => 1)); assert.strictEqual(q.lost, 6, k + ": " + q.lost); near(q.period[40], T, 0.01, "шаг"); }
});
// Радио как в PROTOCOL.md: время прихода округлено до 15 мс, задержка 30 мс и разброс до jit мс. Возвращает потери и худшую ошибку времени.
const radio = (T, hz, n, gone, seed, jit) => {
  let s = seed, last = -1; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647, rx = [], real = [];
  for (let i = 0; i < n; i++) { if (gone.some(([a, m]) => i >= a && i < a + m)) continue; const at = Math.max(last, Math.ceil((1000 + i * T + 30 + jit * rnd()) / 15) * 15); last = at; rx.push(at); real.push(1000 + i * T); }
  const q = LS.timeline(rx, rx.map(() => hz), rx.map(() => 1)), d = q.t.map((t, i) => t - real[i]).sort((a, b) => a - b); return { lost: q.lost, T: q.period[hz], worst: d.at(-1) - d[0] };
};
test("40 Гц, часы прибора на 0,05–0,15 % быстрее 24,86 мс: потери в 2 и 5 кадров находятся", () => {
  // Раньше найденный шаг ближе 0,2 % к номиналу заменялся номиналом, и уход часов за 5 с съедал скачок: пропущено 48 из 240.
  let missed = 0;
  for (const k of [0.9995, 0.999, 0.9985]) for (const len of [2, 5]) for (let seed = 1; seed <= 40; seed++) {
    const r = radio(24.86 * k, 40, 4800, [[2400 + seed * 17, len]], seed, 14); assert(r.lost <= len, `${k} ${len} ${seed}: лишние потери ${r.lost}`); if (r.lost < len) missed++;
  }
  assert(missed <= 6, "пропущено " + missed + " из 240"); // остаток: округление времени прихода радио
});
test("10 Гц: несколько потерь в пределах 20 с не портят шаг и время", () => {
  // Шаг брался 30-м процентилем окон по 200 кадров; если потери задели больше 70 % окон, он удлинялся на 0,5 %, а время уходило на 0,15 с.
  for (let seed = 1; seed <= 20; seed++) {
    const r = radio(99.44, 10, 790, [[300, 1], [302, 5], [521, 4]], seed, 10);
    assert.strictEqual(r.lost, 10, "потерь " + r.lost); near(r.T, 99.44, 0.05, "шаг"); assert(r.worst < 30, "ошибка времени " + r.worst);
  }
});
test("40 Гц, тесный эфир: заторы Bluetooth не потери и не сдвигают время, настоящие потери в них найдены", () => {
  // так было на живом LineScale 2 23.12.2026: рядом подключался телефон, кадры опаздывали до 1,1 с, но пришли все; прежний код насчитал 73 потери и ошибся во времени на 1,5 с
  const T = 24.86, make = (n, stalls, gone = []) => { let s = 3, free = 0; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647, rx = [], real = []; for (let i = 0; i < n; i++) { const st = stalls.find((x) => x[0] === i); if (st) free = i * T + st[1]; if (gone.some(([a, m]) => i >= a && i < a + m)) continue; rx.push(1000 + Math.max(i * T + 20 * rnd() ** 3, free) + i * 1e-6); real.push(i * T); }
    const q = LS.timeline(rx, rx.map(() => 40), rx.map(() => 1)), d = q.t.map((t, i) => t - real[i]).sort((a, b) => a - b); return { lost: q.lost, T: q.period[40], worst: d.at(-1) - d[0] }; };
  const chain = [[2000, 480], [2015, 700], [2040, 1100], [2090, 900], [2140, 700], [2400, 380]];
  for (const [n, st] of [[4000, chain], [2500, chain], [500, [[250, 900]]], [4000, [[3990, 200]]], [2500, [[2470, 600]]]]) { const r = make(n, st); assert.strictEqual(r.lost, 0, `${n} ${st[0]}: ${r.lost}`); near(r.T, T, 0.03, "шаг"); assert(r.worst < 15, "ошибка времени " + r.worst); }
  { const r = make(4000, [[1800, 3200]]); assert.strictEqual(r.lost, 0); near(r.T, T, 0.01, "молчание 3,2 с наклонило шаг"); }
  let r = make(4000, chain, [[1000, 12], [2050, 10], [3000, 1]]); assert.strictEqual(r.lost, 23); near(r.T, T, 0.03, "шаг");
  r = make(3000, [], [[2900, 30]]); assert.strictEqual(r.lost, 30); assert(r.worst < 15);
});
test("1280 Гц: опоздавшая последняя пачка не потеря, настоящая пропажа найдена", () => {
  const T = 1000 / 1280, make = (late, gone) => { const rx = []; for (let i = 0; i < 1920; i += 32) for (let k = i; k < i + 32; k++) if (k < gone || k >= gone + 64) rx.push(1000 + (i + 31) * T + (i >= 1920 - 32 * 3 ? late : 0)); return LS.timeline(rx, rx.map(() => 1280), rx.map(() => 1)); };
  for (const late of [0, 25, 60, 120]) assert.strictEqual(make(late, 1e9).lost, 0, "опоздание " + late); assert.strictEqual(make(0, 640).lost, 64);
  // программа замерла: всё, что накопилось, приходит одной пачкой, и она бывает длиннее окна
  for (const len of [50, 300, 450, 900]) for (let at = 100; at < 2900; at += 175) { const rx = []; for (let now = 25, k = 0; now <= 3000; now += 25) if (now <= at || now >= at + len) for (; k * T <= now; k++) rx.push(1000 + now + k * 1e-3); assert.strictEqual(LS.timeline(rx, rx.map(() => 1280), rx.map(() => 1)).lost, 0, `замерла на ${len} мс в ${at}`); }
});
test("время на 1280 Гц: пачки по кабелю с задержками до 15 мс не принимаются за потери", () => {
  const rx = [], hz = [], seg = [], T = 1000 / 1280 * 1.01; let s = 5; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647; for (let i = 0; i < 40000; i += 13) { const at = 1000 + (i + 12) * T + 15 * rnd(); for (let k = 0; k < 13; k++) { rx.push(at); hz.push(1280); seg.push(1); } }
  const q = LS.timeline(rx, hz, seg); assert.strictEqual(q.lost, 0); near(q.period[1280], T, 1e-4, "шаг"); let worst = 0; q.t.forEach((x, i) => { worst = Math.max(worst, Math.abs(x - q.t[0] - i * T)); }); assert(worst < 2, "ошибка времени " + worst);
});

test("Dyno: живые байты через подставной транспорт", async () => {
  const sent = []; let feed;
  const d = new LS.Dyno({
    open: async (onData) => { feed = onData; return { name: "LineScale II" }; },
    write: async (b) => { sent.push(String.fromCharCode(b[0])); },
    read: async (id) => (id === "2a26" ? "V3.3" : null), close: async () => {},
  });
  await d.connect();
  assert.throws(() => d.startLog(), { code: "NO_STREAM" });
  let seen = 0;
  await d.startStream(() => seen++);
  const live = rx("ls2_stream.jsonl");
  feed(live[0].b, live[0].t); // пять кадров предела до начала записи
  d.startLog();
  for (const x of live.slice(1)) feed(x.b, x.t);
  await assert.rejects(d.zero(), { code: "RECORDING" });
  const r = d.stopLog();
  assert.equal(seen, 201); assert.equal(r.force_N.length, 201);
  near(r.meta.capacity_N, 29419.95, 0.1);
  const i = await d.info();
  assert.equal(i.model, "LS2"); assert.equal(i.ble_firmware, "V3.3"); assert.equal(i.hz, 10);
  await assert.rejects(d.download(), { code: "NO_MEMORY" });
  near(d.tare(), -1990, 1);
  d.startLog(); for (const x of live.slice(1, 30)) feed(x.b, x.t + 60000);
  const w = d.stopLog(); near(w.force_N[0], 0, 0.1); assert.equal(w.meta.zero_from, "tare"); assert.equal(r.meta.zero_from, "screen");
  feed(frame("R000.90Z-01.99RNS"), 99000); assert.throws(() => d.tare(), { code: "MOVING" });
  await d.setRate(40); await d.setUnit("kgf"); await d.zero(); await d.setRelative(false); await d.absoluteZero();
  assert.equal(d.tare_N, undefined);
  await d.disconnect();
  assert.deepEqual(sent, ["A", "F", "G", "Z", "Y", "T", "E"]);
});
test("переподключение: две неудачи, запись цела, дыра отмечена, отключение останавливает попытки", async () => {
  const sent = []; let feed, drop, tries = 0, broken = false;
  const d = new LS.Dyno({
    open: async (a, b) => { feed = a; drop = b; return { name: "LineScale II" }; },
    reopen: async () => { if (broken || ++tries < 3) throw new Error("нет прибора"); },
    write: async (b) => { sent.push(String.fromCharCode(b[0])); }, read: async () => null, close: async () => drop(),
  });
  const states = [];
  d.onstate = (s, k) => states.push(s + (k || ""));
  d._sleep = () => new Promise((r) => setImmediate(r));
  await d.connect(); await d.startStream(() => {}); d.startLog({ role: "dyno" });
  const f = frame("R000.10N000.00RNS");
  for (let i = 0; i < 20; i++) feed(f, i * 100);
  feed(f.slice(0, 9), 2000); // обрыв посреди кадра
  drop(); drop();            // система может сообщить дважды
  while (d.state !== "on") await new Promise((r) => setImmediate(r));
  for (let i = 0; i < 20; i++) feed(f, 9000 + i * 100);
  const m = d.stopLog().meta;
  assert.deepEqual(states, ["on", "lost", "lost1", "lost2", "lost3", "on"]);
  assert.deepEqual(sent, ["A", "A"]); assert.equal(d.drops, 1); assert.equal(m.role, "dyno");
  assert.equal(m.gaps.length, 1); assert.equal(m.gaps[0].at, 20); near(m.gaps[0].ms, 7100, 20);
  broken = true; drop();
  await new Promise((r) => setTimeout(r, 20));
  await d.disconnect(); const n = states.length;
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(states.length, n); assert.equal(d.state, "off");
});
test("молчание прибора: сначала A, потом разрыв и новое подключение", async () => {
  const sent = []; let drop, back = 0;
  const d = new LS.Dyno({
    open: async (a, b) => { drop = b; return { name: "LineScale II" }; }, reopen: async () => { back++; },
    write: async (b) => { sent.push(String.fromCharCode(b[0])); }, read: async () => null, close: async () => drop(),
  });
  d._sleep = async () => {};
  await d.connect(); await d.startStream(() => {});
  d.heard = Date.now() - 2500; await d._watch(); assert.deepEqual(sent, ["A", "A"]);
  d.heard = Date.now() - 4500; await d._watch();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(back, 1); assert.equal(d.state, "on");
  drop = () => {}; // событие обрыва потерялось
  d.heard = Date.now() - 4500; await d._watch();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(back, 2); assert.equal(d.state, "on"); await d.disconnect();
});

// строки дневника: [мс, направление, номер связи, hex, приход, слова]
const diary = (d) => d.diary.text().trim().split("\n").slice(1).map((s) => { const m = /^([\d.]+),(rx|tx|ev),(\d+),([0-9a-f]*),([\d.]*),(.*)$/.exec(s); assert(m, s); return { t: +m[1], dir: m[2], seg: +m[3], hex: m[4], rx: m[5], text: m[6] && JSON.parse(m[6]) }; });
const hexOf = (b) => Buffer.from(b).toString("hex"), A = hexOf(LS.command("A"));
test("дневник связи: обе стороны по порядку, байты как есть, адреса прибора нет", async () => {
  let feed; const d = new LS.Dyno({ open: async (a) => { feed = a; return { name: "LineScale II", id: "x" }; }, write: async (b) => { if (b[0] === 65) { feed(buf, 5000); buf.fill(0); } }, read: async () => "AABBCCDDEEFF", close: async () => {} });
  const f = frame("R000.10N000.00RNS"), buf = Uint8Array.from(f), t0 = Date.now(); await d.connect(); await d.startStream(() => {}); feed([1, 2, 255], 5100); const l = diary(d); await d.disconnect();
  assert.deepEqual(l.map((x) => x.dir + x.hex + x.text), ["evopen LineScale II", "tx" + A, "rx" + hexOf(f), "rx0102ff"]); assert.deepEqual(l.map((x) => x.rx), ["", "", "5000.000", "5100.000"]);
  assert(l.every((x) => Math.abs(x.t - t0) < 2000)); assert.deepEqual(l.map((x) => x.seg), [1, 2, 2, 2]); assert(!d.diary.text().includes("AABBCC")); assert.equal(diary(d).at(-1).hex, hexOf(LS.command("E")));
});
test("дневник связи: остаётся, когда подключиться не вышло и когда команда не ушла", async () => {
  const no = new LS.Dyno({ open: async () => { throw Object.assign(new Error("no service, sorry"), { code: "NO_SERVICE" }); } }); await assert.rejects(no.connect(), { code: "NO_SERVICE" }); assert.deepEqual(diary(no).map((x) => x.text), ["open: NO_SERVICE"]);
  const d = new LS.Dyno({ open: async () => ({ name: 'a "b", c' }), read: async () => null, write: async () => { throw new Error("busy, later"); }, close: async () => {} }); await d.connect(); await assert.rejects(d.startStream(() => {}), /busy/); d.wanted = false; clearInterval(d.timer);
  assert.deepEqual(diary(d).map((x) => x.dir + x.text), ['evopen a "b", c', "tx", "evwrite: busy, later"]);
});
test("дневник связи: час попыток вернуться не вытесняет того, что было перед обрывом", async () => {
  let feed, drop, k = 0; const d = new LS.Dyno({ open: async (a, b) => { feed = a; drop = b; return { name: "LineScale II" }; }, reopen: async () => { if (++k < 900) throw new Error(k % 2 ? "not in the air" : "timeout"); }, write: async () => {}, read: async () => null, close: async () => {} });
  let now = 1e6; d.diary.now = () => now; d._sleep = () => { now += 4000; return new Promise((r) => setImmediate(r)); };
  await d.connect(); await d.startStream(() => {}); feed([7], 1); drop(); while (d.state !== "on") await new Promise((r) => setImmediate(r));
  assert.deepEqual(diary(d).map((x) => x.hex || x.text), ["open LineScale II", A, "07", "closed", "reopen: not in the air ×450", "reopen: timeout ×449", "reopen", A]); assert(now > 3.6e6); await d.disconnect();
});
test("дневник связи: минута и не больше 4 МБ; спавшая страница телефона отдаёт всё разом", () => {
  let now = 0; const g = new LS.Diary(() => now); for (let i = 0; i < 4000; i++) { now = i * 25; g.add("rx", 1, [i & 255], 9e6 + now); } assert.equal(g.rows.length, 2401); assert.equal(g.bytes, 2401); assert.equal(g.rows[0].t_ms, 3999 * 25 - 60000);
  now += 3.6e6; for (let i = 0; i < 4000; i++) g.add("rx", 1, [0], 2e7 + i * 25); assert.equal(g.rows.length, 2401); assert.equal(g.rows[0].rx_ms, 2e7 + 3999 * 25 - 60000);
  const big = new LS.Diary(() => 0); for (let i = 0; i < 50; i++) big.add("rx", 1, new Uint8Array(1e5), 0); assert.equal(big.rows.length, 40); assert.equal(big.bytes, 4e6); big.add("rx", 1, new Uint8Array(5e6), 0); assert.equal(big.rows.length, 1);
});
test("дневник связи: кабель, на котором никто не ответил по-нашему, виден со всеми скоростями", async () => {
  const old = Object.getOwnPropertyDescriptor(globalThis, "navigator"); let wake; const port = { async open(o) { this.baud = o.baudRate; }, async setSignals() {}, async close() {}, readable: { getReader: () => ({ read: () => new Promise((r) => { wake = r; }), cancel: async () => wake({ done: true }), releaseLock() {} }) }, writable: { getWriter: () => ({ write: async () => wake({ value: Uint8Array.from([port.baud & 255, 10]), done: false }), releaseLock() {} }) } };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { serial: { requestPort: async () => port } } });
  try { const d = new LS.Dyno(LS.webSerialTransport()); await assert.rejects(d.connect(), { code: "CABLE_SILENT" }); const l = diary(d); assert.deepEqual(l.filter((x) => x.dir === "ev").map((x) => x.text), ["baud 230400", "baud 460800", "baud 9600", "baud 38400", "baud 19200", "open: CABLE_SILENT"]); assert.deepEqual(l.filter((x) => x.dir === "rx").map((x) => x.hex), [230400, 460800, 9600, 38400, 19200].map((b) => hexOf([b & 255, 10]))); assert.equal(l.filter((x) => x.hex === A).length, 5); }
  finally { if (old) Object.defineProperty(globalThis, "navigator", old); else delete globalThis.navigator; }
});

(async () => {
  for (const [name, fn] of jobs) {
    try { await fn(); n++; console.log("ok  " + name); }
    catch (e) { console.log("bad " + name + ": " + e.message); process.exitCode = 1; }
  }
  console.log(`${n} из ${jobs.length}`);
  process.exit(); // упавшая проверка могла оставить таймер
})();

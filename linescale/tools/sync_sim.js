// Какой точности ждать от совмещения силы динамометра и акселерометра телефона
// по форме рывка. Численный опыт: истинный сдвиг известен, ищем его корреляцией.
"use strict";
let s = 7;
const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
// Рывок верёвки: полуволны растяжения с затуханием и свободным падением между.
function pull(T, damp) {
  return (t) => { if (t < 0) return 0; return Math.max(0, Math.sin((2 * Math.PI * t) / T)) * Math.exp(-damp * t); };
}
function lerp(a, dt, t) { const x = t / dt, i = Math.floor(x); return i < 0 || i + 1 >= a.length ? 0 : a[i] + (a[i + 1] - a[i]) * (x - i); }
function best(dyno, dtD, acc, dtA) {
  const score = (off) => {
    let n = 0, x = 0, y = 0, xx = 0, yy = 0, xy = 0;
    for (let i = 0; i < dyno.length; i++) {
      const v = lerp(acc, dtA, i * dtD + off), w = dyno[i];
      n++; x += w; y += v; xx += w * w; yy += v * v; xy += w * v;
    }
    return (n * xy - x * y) / Math.sqrt((n * xx - x * x) * (n * yy - y * y));
  };
  let o = 0, b = -2;
  for (let d = -1; d <= 1; d += 0.02) { const c = score(d); if (c > b) { b = c; o = d; } }
  for (const h of [0.004, 0.001]) { const m = o; for (let d = m - 5 * h; d <= m + 5 * h; d += h) { const c = score(d); if (c > b) { b = c; o = d; } } }
  return o;
}
for (const T of [1.5, 3]) for (const hz of [10, 40]) {
  const e = [];
  for (let k = 0; k < 200; k++) {
    const f = pull(T * (0.9 + 0.2 * rnd()), 0.25), start = 2 + rnd(), off = rnd() - 0.5;
    const dyno = Array.from({ length: 12 * hz }, (_, i) => Math.round(300 * (f(i / hz - start)) + gauss()) / 100);
    const acc = Array.from({ length: 1300 }, (_, i) => 4 * f(i / 100 - start - off) + 0.3 * gauss());
    e.push(Math.abs(best(dyno, 1 / hz, acc, 0.01) - off) * 1000);
  }
  e.sort((a, b) => a - b);
  console.log(`период качания ${T} с, динамометр ${hz} Гц: медиана ошибки ${e[100].toFixed(1)} мс, 95 % ниже ${e[190].toFixed(1)} мс`);
}

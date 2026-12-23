// Динамометры LineScale по BLE: разбор кадров, время отсчётов, управление.
// Протокол и что проверено на живом приборе: PROTOCOL.md.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.LineScale = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const uuid = (s) => "0000" + s + "-0000-1000-8000-00805f9b34fb";
  const SERVICE = uuid("1000"), CH_WRITE = uuid("1001"), CH_NOTIFY = uuid("1002");
  const DEVICE_INFO = uuid("180a");
  const FRAME = 20;
  const UNIT = { N: ["kN", 1000], G: ["kgf", 9.80665], B: ["lbf", 4.4482216152605] };
  const RATE = { S: 10, F: 40, M: 640, Q: 1280 };
  // 10 и 40 Гц измерены на LS2 (часы спешат на 0,56 %), 640 и 1280 номинал.
  const PERIOD_MS = { 10: 99.44, 40: 24.86, 640: 1000 / 640, 1280: 1000 / 1280 };
  const AHEAD_MS = 5000;     // столько ждём, что опоздавшие кадры догонят
  const GAP_MS = 3000;       // дольше: новый отрезок со своей привязкой
  const SILENCE_MS = 2000;   // поток молчит дольше: напоминаем, потом рвём связь сами
  const RETRY_MS = [300, 1000, 2000, 4000, 5000]; // дальше каждые 5 с
  const FIT_FRAMES = 300;    // меньше: период не подгоняем, берём известный

  function fail(code, text) {
    const e = new Error(text);
    e.code = code;
    return e;
  }

  // Команда: ASCII + CR LF + младший байт суммы.
  function command(text) {
    const b = [...text].map((c) => c.charCodeAt(0));
    b.push(13, 10);
    b.push(b.reduce((s, x) => s + x, 0) & 255);
    return Uint8Array.from(b);
  }

  // Один кадр из 20 байт или null, если он повреждён.
  function parseFrame(b, at = 0) {
    if (b.length - at < FRAME || b[at + 19] !== 13) return null;
    let sum = 0;
    for (let i = 0; i < 17; i++) sum += b[at + i];
    sum %= 100;
    if (b[at + 17] !== 48 + Math.floor(sum / 10) || b[at + 18] !== 48 + (sum % 10)) return null;
    const s = String.fromCharCode(...b.subarray(at, at + FRAME));
    const unit = UNIT[s[15]], hz = RATE[s[16]];
    // Пустое поле не ноль: Number("      ") дал бы 0, то есть «нет нагрузки».
    const num = (x) => (x.trim() ? Number(x) : NaN), shown = num(s.slice(1, 7)), ref = num(s.slice(8, 14));
    if (!"ROCHP".includes(s[0]) || !"NZ".includes(s[7]) || !unit || !hz) return null;
    // Перегрузка без числа остаётся кадром: сила NaN, время и отметка целы. Любой другой кадр без числа испорчен.
    if (s[0] !== "O" && !(Number.isFinite(shown) && Number.isFinite(ref))) return null;
    return {
      kind: s[0],                       // R отсчёт, O перегрузка, C предел, H и P экран заморожен (HOLD, PEAK)
      shown_N: shown * unit[1],         // как на экране; NaN только у O: силы больше предела прибор не назвал
      ref_N: ref * unit[1],             // опорный ноль режима REL
      abs_N: (shown + ref) * unit[1],   // от абсолютного нуля
      relative: s[7] === "Z",
      battery: (b[at + 14] - 32) * 2,
      unit: unit[0],
      hz,
    };
  }

  // Поток байтов -> кадры; уведомление может нести полкадра или сразу дюжину.
  class FrameParser {
    constructor() { this.reset(); this.dropped = 0; }
    reset() { this.tail = new Uint8Array(0); }
    push(bytes) {
      const b = new Uint8Array(this.tail.length + bytes.length);
      b.set(this.tail);
      b.set(bytes, this.tail.length);
      const out = [];
      let i = 0;
      while (b.length - i >= FRAME) {
        const f = parseFrame(b, i);
        if (f) { out.push(f); i += FRAME; } else { this.dropped++; i++; }
      }
      this.tail = b.slice(i);
      return out;
    }
  }

  // Времена отсчётов по временам прихода. В кадре нет ни метки, ни номера, но
  // прибор шлёт их ровно: t = начало + номер * период. Задержка радио только
  // добавляет время, поэтому начало берём по самым ранним приходам.
  // rx - мс по часам телефона, seg - номер подключения, hz - частота из кадра.
  function timeline(rx, hz, seg, knownPeriod) {
    const n = rx.length, t = new Float64Array(n), parts = [];
    let lost = 0;
    for (let a = 0; a < n;) {
      let z = a + 1;
      while (z < n && hz[z] === hz[a] && seg[z] === seg[a] && rx[z] - rx[z - 1] < GAP_MS) z++;
      parts.push({ a, z, hz: hz[a] });
      a = z;
    }
    const idx = new Float64Array(n), said = (h) => (knownPeriod && knownPeriod[h]) || PERIOD_MS[h];
    // Настоящий шаг части: у LS3 «секунда» бывает на 4–17 % длиннее, и по номиналу это выглядело бы потерями.
    // Середина среди шагов через 200 отсчётов: редкие потери её не сдвигают.
    const true_T = (p) => {
      const T = said(p.hz), m = p.z - p.a, fast = p.hz > 40, L = fast ? Math.min(4 * p.hz, m >> 2) : 200; if (m < 2 * L || L < 200) return T;
      const d = [];
      if (!fast) { // по самым ранним кадрам из 40: в них нет задержек радио
        const low = (k) => { let v = Infinity; for (let i = k; i < k + 40; i++) v = Math.min(v, rx[i] - (i - k) * T); return v; };
        for (let k = p.a; k + L + 40 <= p.z; k += Math.max(10, m >> 11)) d.push((low(k + L) - low(k)) / L);
        // Потеря j кадров внутри окна удлиняет его шаг ровно на j * T / L: шаги окон лежат кучками через T / L.
        // Настоящий шаг - самая нижняя кучка, в которой хватает окон, даже если потери задели большинство окон.
        // Номинал не подставляем: часы прибора могут отличаться от него на доли процента, и это прятало потери.
        d.sort((x, y) => x - y);
        const half = T / (2 * L), need = Math.max(5, Math.ceil(0.1 * d.length));
        for (let i = 0, j = 0; i < d.length; i++) {
          while (j < d.length && d[j] <= d[i] + half) j++;
          if (j - i < need) continue;
          // кучка найдена по нижнему краю; середина - по всей кучке, соседние кучки (потери) в неё не попадают
          const c = d[(i + j) >> 1], all = d.filter((x) => Math.abs(x - c) < half);
          return all[all.length >> 1];
        }
        return d[Math.floor(0.3 * d.length)];
      }
      { // пачка по кабелю приходит вся сразу, вовремя в ней только последний кадр: шаг меряем между концами пачек
        const ends = []; for (let k = p.a; k + 1 < p.z; k++) if (rx[k + 1] - rx[k] > 0.5 * T) ends.push(k);
        for (let i = 0, j = 0; i < ends.length; i += Math.max(1, ends.length >> 11)) { while (j < ends.length && ends[j] < ends[i] + L) j++; if (j === ends.length) break; d.push((rx[ends[j]] - rx[ends[i]]) / (ends[j] - ends[i])); }
        if (d.length < 5) return T;
      }
      const q = d.sort((x, y) => x - y)[d.length >> 1]; return Math.abs(q / T - 1) > 0.02 ? q : T;
    };
    for (const p of parts) {
      const T = true_T(p);
      // 640 и 1280 Гц идут по кабелю пачками: свидетелей надо больше (0,4 с), а опоздание короче 20 мс там обычное дело.
      // Bluetooth в тесном эфире задерживает кадры на секунду и дольше, но отдаёт все: пропажа только то, что за AHEAD_MS не вернулось к прежней задержке.
      const slow = p.hz <= 40, W = slow ? Math.round(AHEAD_MS / T) : Math.round(400 / T), late = slow ? 0.7 * T : 20, few = slow ? Math.min(Math.round(1000 / T), W) : W >> 1; // few: меньше свидетелей до конца записи, и опоздание от пропажи не отличить
      let floor = Infinity; // обычная задержка до этого кадра: помнит её через затор, расти может не быстрее ухода часов
      const r = (k) => rx[k] - (k - p.a) * T;
      // Наименьшее в скользящем окне: очереди номеров, в которых значения только растут. Каждый номер входит и выходит один раз.
      const m0 = p.z - p.a, back = new Int32Array(m0), low = new Float64Array(m0), next = new Int32Array(m0);
      let b0 = 0, b1 = 0, n0 = 0, n1 = 0, seen = p.a, burst = p.a; // burst: последний кадр той же пачки, вовремя пришёл только он
      let shift = 0;
      for (let k = p.a; k < p.z; k++) {
        if (burst < k) burst = k;
        if (p.hz > 40) while (burst + 1 < p.z && rx[burst + 1] - rx[burst] < 0.5 * T) burst++;
        const end = Math.min(p.z, burst + W);
        for (; seen < end; seen++) { const v = r(seen); while (n1 > n0 && r(next[n1 - 1]) >= v) n1--; next[n1++] = seen; }
        while (next[n0] < k) n0++;
        if (k > p.a && slow) floor = Math.min(r(k - 1) - shift * T, floor + 0.02 * T);
        else if (k > p.a) { const v = low[k - 1 - p.a] = r(k - 1) - (idx[k - 1] - (k - 1 - p.a)) * T; while (b1 > b0 && low[back[b1 - 1] - p.a] >= v) b1--; back[b1++] = k - 1; }
        while (b1 > b0 && back[b0] < k - W) b0++;
        if (k - p.a >= 5) {
          const before = slow ? floor : low[back[b0] - p.a], after = r(next[n0]) - shift * T;
          // Кадр опоздал насовсем: столько отсчётов пропало. У хвоста мало
          // свидетелей, там обычную задержку от пропажи не отличить.
          if (end - burst >= few && after - before > late && rx[k] - rx[k - 1] > 1.5 * T) {
            const m = Math.round((after - before) / T);
            shift += m;
            lost += m;
          }
        }
        idx[k] = k - p.a + shift;
      }
    }
    const period = {};
    for (const h of new Set(parts.map((p) => p.hz))) {
      let sxy = 0, sxx = 0, count = 0; const tilt = [];
      for (const p of parts) {
        if (p.hz !== h || p.z - p.a < 50) continue;
        // На 40 и 10 Гц прямую ведём по самому раннему кадру из каждых 40: затор в середине записи её иначе наклонял.
        const m = p.z - p.a, step = h <= 40 ? 40 : 1, T = said(h), on = [];
        for (let i = p.a; i < p.z; i += step) {
          let best = i; for (let k = i + 1; k < Math.min(i + step, p.z); k++) if (rx[k] - idx[k] * T < rx[best] - idx[best] * T) best = k;
          on.push(best);
        }
        count += m;
        if (h <= 40) { // середина наклонов через половину части: пачка, опоздавшая на секунды в её начале или конце, прямую не наклоняет
          for (let i = 0, half = on.length >> 1; half && i + half < on.length; i++) { const n = idx[on[i + half]] - idx[on[i]]; tilt.push([(rx[on[i + half]] - rx[on[i]]) / n, n * n]); }
          continue;
        }
        let mx = 0, my = 0;
        for (const k of on) { mx += idx[k] / on.length; my += (rx[k] - rx[p.a]) / on.length; }
        for (const k of on) {
          sxy += (idx[k] - mx) * (rx[k] - rx[p.a] - my);
          sxx += (idx[k] - mx) ** 2;
        }
      }
      if (tilt.length) { tilt.sort((x, y) => x[0] - y[0]); let rest = tilt.reduce((a, x) => a + x[1], 0) / 2, i = 0; while ((rest -= tilt[i][1]) > 0) i++; sxy = tilt[i][0]; sxx = 1; }
      period[h] = count >= FIT_FRAMES ? sxy / sxx
        : (knownPeriod && knownPeriod[h]) || PERIOD_MS[h];
    }
    for (const p of parts) {
      const T = period[p.hz], r = [];
      for (let k = p.a; k < p.z; k++) r.push(rx[k] - idx[k] * T);
      const start = r.slice().sort((x, y) => x - y)[Math.floor(0.05 * r.length)];
      for (let k = p.a; k < p.z; k++) t[k] = start + idx[k] * T;
    }
    return { t, period, lost, parts: parts.map((p) => ({ from: p.a, to: p.z, hz: p.hz })) };
  }

  // Накопитель записи. add() дёшев, вся математика времени в finish().
  class Recording {
    constructor(meta) { this.meta = meta || {}; this.rx = []; this.f = []; this.seg = []; }
    add(frame, tRx, seg) {
      if (frame.kind === "C") { this.capacity_N = frame.shown_N; return; }
      this.rx.push(tRx);
      this.f.push(frame);
      this.seg.push(seg || 0);
    }
    timeline(knownPeriod) { return timeline(this.rx, this.f.map((x) => x.hz), this.seg, knownPeriod); }
    // force_N отсчитана от tare(), а без него от нуля на экране в начале записи.
    // Автоподстройка нуля и кнопка ZERO дальше не вмешиваются. NaN: перегрузка, силу прибор не назвал.
    finish(knownPeriod) {
      const n = this.f.length;
      const tl = this.timeline(knownPeriod);
      const t0 = n ? tl.t[0] : null, tared = Number.isFinite(this.tare_N);
      const screen = this.f.find((x) => Number.isFinite(x.ref_N))?.ref_N ?? 0, zero = tared ? this.tare_N : screen;
      const last = this.f[n - 1];
      return {
        t_device_ms: tl.t.map((x) => x - t0),
        force_N: Float32Array.from(this.f, (x) => x.abs_N - zero),
        meta: Object.assign({}, this.meta, {
          t0_phone_ms: t0,
          zero_N: zero,
          zero_from: tared ? this.tare_from || "tare" : "screen",
          screen_zero_N: screen, // ноль самого прибора в начале записи
          period_ms: tl.period,
          lost: tl.lost,
          parts: tl.parts,
          // Дыры между отрезками: здесь связи не было и данных нет.
          gaps: tl.parts.slice(1).map((p) => ({
            at: p.from, t_ms: tl.t[p.from - 1] - t0, ms: tl.t[p.from] - tl.t[p.from - 1],
          })),
          // Есть куски реже 40 Гц: пики там занижены, предупредить.
          slow: tl.parts.some((p) => p.hz < 40),
          held: this.f.flatMap((x, i) => (x.kind === "H" || x.kind === "P" ? [i] : [])),
          overload: this.f.flatMap((x, i) => (x.kind === "O" ? [i] : [])),
          capacity_N: this.capacity_N || null,
          unit: last ? last.unit : null,
          relative: last ? last.relative : null,
          battery: last ? last.battery : null,
        }),
      };
    }
  }

  // Внутренний журнал LS3 (файл .CSV с флешки или по USB-UART).
  function parseOnboardLog(text) {
    const head = {}, values = []; let row = 0;
    for (const s of text.split(/\r?\n/).map((x) => x.trim())) {
      let m; row++;
      if (!s || s === "End") continue;
      if (/^-?\d+\.\d+$/.test(s) || (values.length && /^-?\d+$/.test(s))) values.push(Number(s));
      else if ((m = /^(\w+)=(.*)$/.exec(s))) head[m[1]] = m[2];
      else if (/^\d\d:\d\d:\d\d$/.test(s) && head.Date) head.Clock = s;
      else if (/^[0-9A-F]{2}(:[0-9A-F]{2}){2}$/i.test(s)) head.Device = s;
      else if (/^\d\d\.\d\d\.\d\d$/.test(s)) head.Date = s;
      else if ((m = /^(?:No\.)?(\d+)$/.exec(s))) {
        // В новых прошивках данные в кгс и фунтах целые: номер журнала один.
        if (head.LogNo === undefined && head.Speed === undefined) head.LogNo = m[1];
        else values.push(Number(s));
      }
      // Пропущенный отсчёт сдвинул бы время всех следующих, поэтому испорченный журнал не читается вовсе.
      else if (values.length || head.Speed && /^-?\d/.test(s)) throw fail("DAMAGED", `Журнал LS3 испорчен: строка ${row} не читается`);
    }
    const hz = parseInt(head.Speed, 10);
    if (!hz) throw fail("FORMAT", "В журнале LS3 нет строки Speed=");
    const name = head.Unit || (/[a-z]+$/i.exec(head.Trig || "") || ["kN"])[0];
    const unit = Object.values(UNIT).find((u) => u[0].toLowerCase() === name.toLowerCase());
    if (!unit) throw fail("FORMAT", "Неизвестные единицы журнала LS3: " + name);
    return {
      t_device_ms: Float64Array.from(values, (_, i) => (i * 1000) / hz),
      force_N: Float32Array.from(values, (v) => v * unit[1]),
      meta: { model: "LS3", head, nominal_hz: hz, expected: parseInt(head.Total, 10) * hz || null, clock: `${head.Date} ${head.Clock}`, needs_time_scale: true },
    };
  }

  // Файл приложения LS3 для телефона: «номер, сила, единицы, ещё число», без заголовка. Начало записи только в имени
  // файла (2026-02-17 11-21-58.csv), частоты нет вовсе: сам производитель считает такие файлы сорокагерцовыми.
  function parseAppLog(text, name = "") {
    const idx = [], f = []; let unit = null;
    for (const s of text.split(/\r?\n/)) {
      if (!s.trim()) continue;
      const p = s.split(","), u = Object.values(UNIT).find((x) => x[0].toLowerCase() === String(p[2]).trim().toLowerCase());
      if (p.length !== 4 || !p[0].trim() || !p[1].trim() || !Number.isFinite(+p[0]) || !Number.isFinite(+p[1]) || !u) throw fail("FORMAT", "Это не файл приложения LineScale");
      idx.push(+p[0]); f.push(+p[1] * u[1]); unit = u[0];
    }
    if (!f.length) throw fail("FORMAT", "Файл пуст");
    const m = /(\d{4})-(\d\d)-(\d\d)[ _T](\d\d)-(\d\d)-(\d\d)/.exec(name);
    return { t_device_ms: Float64Array.from(idx, (x) => (x - idx[0]) * 25), force_N: Float32Array.from(f), meta: { model: "LS3", app: true, head: { Unit: unit }, nominal_hz: 40, at: m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : null, needs_time_scale: true } };
  }

  // Запись в том же виде, в каком LS3 сохраняет свой журнал: его читают LineScale, linescaleGUI и parseOnboardLog().
  // Времени у отсчётов там нет, только частота, поэтому сила ставится на ровную сетку, а на каждом обрыве связи
  // начинается новый файл. Одиночные потерянные отсчёты (до 0,25 с) заполнены прямой. t: секунды, f: ньютоны.
  // Перегрузка (сила NaN) числа в формате не имеет: пишется предел прибора capacity_N минус zero_N, а без предела
  // наибольшая сила записи, то есть не меньше, чем было. Номера таких строк в файле - в overload каждого журнала.
  function onboardLogs(t, f, { at = 0, hz = 40, id = "", no = 1, zero_N = null, capacity_N = null } = {}) {
    const out = [], two = (n) => String(n).padStart(2, "0"), mac = (String(id).replace(/[^0-9a-f]/gi, "").toUpperCase().slice(-6).padStart(6, "0")).match(/../g).join(":");
    const over = Number.isFinite(capacity_N) ? capacity_N - (Number.isFinite(zero_N) ? zero_N : 0) : Array.prototype.reduce.call(f, (m, x) => (Number.isFinite(x) ? Math.max(m, Math.abs(x)) : m), 0);
    for (let a = 0; a < t.length;) {
      let b = a + 1; while (b < t.length && t[b] - t[b - 1] <= 0.25) b++;
      const n = Math.max(1, Math.round((t[b - 1] - t[a]) * hz) + 1), v = new Array(n).fill(null), o = new Set();
      // Прибор даёт чуть больше 40 отсчётов в секунду: из двух на одно место берётся больший, пик не теряется.
      for (let i = a; i < b; i++) { const k = Math.min(n - 1, Math.round((t[i] - t[a]) * hz)), x = Number.isNaN(f[i]) ? (o.add(k), over) : f[i]; if (v[k] === null || Math.abs(x) > Math.abs(v[k])) v[k] = x; }
      for (let k = 0, last = 0; k < n; k++) if (v[k] !== null) { for (let q = last + 1; q < k; q++) v[q] = v[last] + (v[k] - v[last]) * (q - last) / (k - last); last = k; }
      const d = new Date(at + 1000 * t[a]), sec = Math.ceil(n / hz);
      out.push({ t: t[a], text: [mac, `${two(d.getDate())}.${two(d.getMonth() + 1)}.${two(d.getFullYear() % 100)}`, `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`, `LogNo=${String(no + out.length).padStart(3, "0")}`, "Unit=kN", `Mode=${Number.isFinite(zero_N) ? "REL" : "ABS"}`, `RelZero=${Number.isFinite(zero_N) ? (zero_N / 1000).toFixed(2) : "n/a"}`, `Speed=${hz}`, "Trig=0.00", "Stop=0.00", "Pre=0", `Catch=${sec}`, `Total=${sec}`, ...v.map((x) => (x / 1000).toFixed(2).replace("-0.00", "0.00"))].join("\r\n") + "\r\n", overload: [...o].sort((x, y) => x - y) });
      a = b;
    }
    return out;
  }

  // LS2 сглаживает силу сам: веса последних девяти отсчётов, одинаковые на 10 и
  // 40 Гц. Сняты по мгновенному отпусканию верёвки, см. PROTOCOL.md.
  const SMOOTH_LS2 = [0.03, 0.09, 0.07, 0.13, 0.17, 0.17, 0.16, 0.13, 0.05];

  // Каким увидел бы LS2 расчётный график, взятый с шагом его отсчётов. Сравнивать
  // с записью надо его, а не сам расчёт: иначе короткий пик «не сойдётся».
  function smoothLS2(force) {
    return Array.from(force, (_, i) =>
      SMOOTH_LS2.reduce((s, w, k) => s + w * force[Math.max(0, i - k)], 0));
  }

  // Другой ноль для готовой записи: прибор разгрузили уже после неё.
  function rezero(rec, zero_N) {
    const d = rec.meta.zero_N - zero_N;
    return {
      ...rec, force_N: rec.force_N.map((x) => x + d),
      meta: { ...rec.meta, zero_N, zero_from: "after" },
    };
  }

  // Транспорт для браузера. В Android WebView Web Bluetooth нет: там нужен
  // мост к BluetoothGatt с теми же методами open/reopen/write/read/close.
  // open ищет прибор, reopen подключается к тому же без вопросов человеку.
  function webBluetoothTransport() {
    let device, writer, notifier, onData;
    async function link() {
      const server = await device.gatt.connect();
      const s = await server.getPrimaryService(SERVICE);
      writer = await s.getCharacteristic(CH_WRITE);
      notifier = await s.getCharacteristic(CH_NOTIFY);
      notifier.addEventListener("characteristicvaluechanged", (e) => {
        const v = e.target.value;
        onData(new Uint8Array(v.buffer, v.byteOffset, v.byteLength), performance.now());
      });
      await notifier.startNotifications();
      return { name: device.name };
    }
    return {
      async open(data, onClose) {
        onData = data;
        device = await navigator.bluetooth.requestDevice({
          filters: [{ services: [SERVICE] }], optionalServices: [DEVICE_INFO],
        });
        device.addEventListener("gattserverdisconnected", onClose);
        return link();
      },
      reopen: link,
      write: (bytes) => writer.writeValueWithResponse(bytes),
      async read(id) {
        const s = await device.gatt.getPrimaryService(DEVICE_INFO);
        const v = await (await s.getCharacteristic(uuid(id))).readValue();
        return new TextDecoder().decode(v);
      },
      async close() { device.gatt.disconnect(); },
    };
  }

  // Транспорт по кабелю USB (CH340) для Chromium: тот же поток, у LS3 ещё 640 и 1280 Гц и журнал. Скорость порта
  // стоит в меню прибора (с завода 230400), поэтому пробуем все: на чужой скорости ни один кадр не сойдётся по сумме.
  // LS2 по кабелю отвечает только пределом, силу не шлёт. 1280 Гц проходят лишь на 460800 бод, 640 Гц от 230400.
  const BAUD = [230400, 460800, 9600, 38400, 19200];
  function webSerialTransport() {
    let port, reader, writer, onData, onClose, run = 0;
    async function listen(me) {
      try { for (;;) { const { value, done } = await reader.read(); if (done || me !== run) break; onData(value, performance.now()); } } catch (e) { /* кабель вынули */ }
      if (me === run) onClose();
    }
    async function shut() { run++; const p = port; try { await reader?.cancel(); reader?.releaseLock(); } catch (e) { /* уже закрыт */ } try { writer?.releaseLock(); } catch (e) { /* уже закрыт */ } reader = writer = null; await p?.close().catch(() => {}); }
    async function begin(baudRate) {
      await port.open({ baudRate, bufferSize: 65536 }); await port.setSignals({ dataTerminalReady: true, requestToSend: false }).catch(() => {});
      reader = port.readable.getReader(); writer = port.writable.getWriter(); listen(++run);
    }
    async function link(list) {
      const say = onData;
      for (const baud of list) {
        const p = new FrameParser(); let heard = null; onData = (b, t) => { io.trace?.("rx", b, t); heard = p.push(b)[0] || heard; };
        io.trace?.("ev", "baud " + baud); await begin(baud); io.trace?.("tx", command("A")); await writer.write(command("A")); for (let i = 0; i < 14 && !heard; i++) await new Promise((r) => setTimeout(r, 50));
        if (heard) { onData = say; return baud; } await shut();
      }
      onData = say; throw fail("CABLE_SILENT", "По кабелю никто не ответил ни на одной скорости");
    }
    const io = {
      serial: true,
      async open(data, closed) { onData = data; onClose = closed; port = await navigator.serial.requestPort({ filters: [{ usbVendorId: 0x1a86 }] }); io.baud = await link(BAUD); return { name: "LineScale USB" }; },
      async reopen() { await shut(); await link([io.baud]); },
      write: (bytes) => writer.write(bytes), async read() { throw fail("NO_INFO", "По кабелю сведений о модуле нет"); }, close: shut,
    };
    return io;
  }

  // Дневник связи: последние 60 с обмена в обе стороны, байты как есть. Нужен, когда прибор ответил не то, чего ждали:
  // живёт в Dyno и остаётся после неудачного подключения. Минута считается по самому обмену, пауза идёт в счёт не больше
  // чем за секунду: прибор вернулся через час, а что было перед обрывом, ещё видно.
  const DIARY_MS = 60000, DIARY_PAUSE_MS = 1000, DIARY_BYTES = 4e6; // по кабелю на 460800 бод за минуту приходит до 2,8 МБ
  class Diary {
    constructor(clock) { this.now = clock || (() => performance.timeOrigin + performance.now()); this.rows = []; this.bytes = this.run = 0; } // UTC, мс, назад не идёт
    // dir: rx от прибора, tx ему. rx_ms: приход по часам транспорта, у телефона они свои; t_ms: когда байты увидел модуль.
    add(dir, seg, bytes, rx_ms) {
      // Страница телефона спала: за раз приходит всё, что накопилось, и настоящие паузы видны только по часам прихода.
      const b = new Uint8Array(bytes), t = this.now(), a = this.rows, pause = Number.isFinite(rx_ms) ? rx_ms - this.rx_ms : t - this.t_ms;
      this.run += Math.min(Math.max(pause || 0, 0), DIARY_PAUSE_MS); this.t_ms = t; if (Number.isFinite(rx_ms)) this.rx_ms = rx_ms;
      a.push({ t_ms: t, dir, seg, bytes: b, rx_ms, run: this.run }); this.bytes += b.length;
      while (a.length > 1 && (a[0].run < this.run - DIARY_MS || this.bytes > DIARY_BYTES)) this.bytes -= a.shift().bytes?.length || 0;
    }
    // Событие связи словами. Повторы с последних байтов считаются, а не копятся: прибора может не быть часами.
    note(seg, text) { let l; for (let k = this.rows.length - 1; this.rows[k]?.dir === "ev"; k--) if (this.rows[k].text === text) { l = this.rows[k]; break; } if (l) { l.times++; l.seg = seg; } else this.rows.push({ t_ms: this.now(), dir: "ev", seg, text, times: 1, run: this.run }); }
    text() {
      const ms = (x) => Number.isFinite(x) ? x.toFixed(3) : "", hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
      return "t_ms,dir,seg,bytes_hex,rx_ms,text\n" + this.rows.map((x) => `${ms(x.t_ms)},${x.dir},${x.seg},${x.bytes ? hex(x.bytes) : ""},${ms(x.rx_ms)},${x.text === undefined ? "" : JSON.stringify(x.text + (x.times > 1 ? ` ×${x.times}` : ""))}\n`).join("");
    }
  }
  const said = (e) => String(e?.code || e?.message || e);

  class Dyno {
    // Другой прибор (../enforcer/enforcer.js) берёт отсюда обрывы, ноль и запись, а своё ставит вместо
    // parser, connect, _ready, _poke и _record.
    constructor(transport, parser) {
      this.diary = new Diary();
      this.io = this._watched(transport || webBluetoothTransport());
      this.parser = parser || new FrameParser();
      this.silence = SILENCE_MS;
      this.seg = 0;
      this.last = null;
      this.recent = [];
      this.calm = 20;          // столько последних отсчётов идёт в ноль
      this.rec = null;
      this.state = "off";      // off, on, lost
      this.onstate = null;     // (состояние, номер попытки)
      this.drops = 0;
    }
    // Тот же транспорт, но команды и события связи попадают в дневник. Что пришло, пишет _data.
    _watched(io) {
      const log = this.diary, note = (text) => log.note(this.seg, text), tried = async (what, go) => { try { const r = await go(); note(what + (r?.name ? " " + r.name : "")); return r; } catch (e) { note(what + ": " + said(e)); throw e; } };
      io.trace = (dir, x, t) => { if (dir === "ev") note(x); else log.add(dir, this.seg, x, t); }; // транспорт сам говорит с прибором, пока ищет скорость
      return Object.assign(Object.create(io), {
        open: (data, closed) => tried("open", () => io.open(data, () => { note("closed"); closed(); })),
        reopen: () => tried("reopen", () => io.reopen()),
        write: async (bytes) => { log.add("tx", this.seg, bytes); try { return await io.write(bytes); } catch (e) { note("write: " + said(e)); throw e; } },
        read: (id) => io.read(id), close: () => io.close(), // прочитанное сюда не идёт: там адрес прибора
      });
    }
    get connected() { return this.state === "on"; }
    // Сколько нет данных. Связь при этом может быть: выключенный LS2 на
    // зарядке подключается по Bluetooth, но молчит.
    get quiet_ms() { return this.dataAt ? Date.now() - this.dataAt : Infinity; }

    _set_state(s, attempt) {
      this.state = s;
      if (this.onstate) this.onstate(s, attempt || 0);
    }

    async connect() {
      this.wanted = true;
      this.seg++;
      this.parser.reset();
      const d = await this.io.open((b, t) => this._data(b, t), () => this._closed());
      this.name = d.name || "";
      // Имя LS3 в эфире не проверено, поэтому узнаём только LS2.
      this.model = /LineScale II$/.test(this.name) ? "LS2" : "LS3?";
      // Имя у всех LS2 одно. Различает их адрес модуля Bluetooth: он записан в
      // поле «версия железа» и читается одинаково с любого телефона.
      const hw = await this.io.read("2a27").catch(() => null);
      const id = /^[0-9A-F]{12}$/i.test(hw || "") ? hw.toUpperCase() : d.id || null;
      if (id !== this.id) { this.tare(null); this.capacity_N = undefined; this.recent = []; }
      this.id = id;
      this._set_state("on");
      return this;
    }

    // Связь пропала. Если её не закрывали сами, возвращаемся, пока не выйдет:
    // запись при этом не прерывается, в ней остаётся дыра.
    async _closed() {
      if (!this.wanted || this.state !== "on") return;
      this.drops++;
      this._set_state("lost");
      for (let k = 0; this.wanted; k++) {
        await this._sleep(RETRY_MS[Math.min(k, RETRY_MS.length - 1)]);
        if (!this.wanted) return;
        this._set_state("lost", k + 1);
        this.seg++;
        this.parser.reset();
        try {
          await this.io.reopen();
          // Пока подключались, человек мог нажать «отключить».
          if (!this.wanted) { await this.io.close(); return; }
          await this._ready();
          if (!this.wanted) { await this.io.close(); return; }
          this.heard = Date.now();
          this._set_state("on");
          return;
        } catch (e) {
          this.lastError = e;
          await this.io.close().catch(() => {}); // не оставить полуоткрытую связь
        }
      }
    }

    // Связь вернулась. LS2 передачу не прекращал, но A ему не мешает, а выключенному и включённому заново прибору она нужна.
    async _ready() { if (this.cb) await this._poke(); }
    _poke() { return this._send("A"); } // «шли отсчёты»
    _record(meta) { return new Recording(meta); }

    _sleep(ms) {
      return new Promise((r) => {
        this._wake = r;
        setTimeout(r, ms);
      });
    }

    // Связь есть, а кадров нет (меню прибора, зависший стек Bluetooth).
    async _watch() {
      if (!this.cb || this.state !== "on") return;
      const quiet = Date.now() - this.heard;
      try {
        if (quiet > 2 * this.silence) {
          this.heard = Date.now();
          // Если связь оборвалась в миг восстановления, события уже не будет:
          // поэтому возвращаемся сами, а не ждём его.
          const n = this.drops;
          await this.io.close().catch(() => {});
          if (this.drops === n) this._closed();
        }
        else if (quiet > this.silence) await this._poke();
      } catch (e) { this.lastError = e; }
    }

    _data(bytes, tRx) {
      this.heard = this.dataAt = Date.now(); this.diary.add("rx", this.seg, bytes, tRx);
      if (this.catch) { this.catch(bytes); return; } // идёт чтение журнала
      for (const f of this.parser.push(bytes, tRx)) {
        if (this.rec) this.rec.add(f, tRx, this.seg);
        // Предел прибор присылает только в ответ на A, обычно до начала записи.
        if (f.kind === "C") { this.capacity_N = f.shown_N; continue; }
        this.last = f;
        if (Number.isFinite(f.abs_N)) this.recent.push(f.abs_N); else this.recent.length = 0; // по перегрузке ноль не ставят
        if (this.recent.length > this.calm) this.recent.shift();
        if (this.cb) this.cb(f, tRx);
      }
    }

    _send(text) { return this.io.write(command(text)); }

    // cb(кадр, время прихода). LS3 с 640/1280 Гц команда опускает до 40 Гц.
    async startStream(cb) {
      this.cb = cb;
      this.seg++;
      this.heard = Date.now();
      clearInterval(this.timer);
      this.timer = setInterval(() => this._watch(), 500);
      await this._poke();
    }
    async stopStream() {
      this.cb = null;
      clearInterval(this.timer);
      if (this.connected) await this._send("E");
    }

    // Журнал ведёт телефон: команды «начать запись» нет ни у LS2, ни у LS3.
    // Что хранить на телефоне для этого прибора. Имя, цвет, заметки и дату
    // поверки приложение добавляет само, лишние поля модулю не мешают.
    profile() {
      return {
        id: this.id, model: this.model, capacity_N: this.capacity_N,
        tare_N: this.tare_N, tare_at: this.tare_at,
      };
    }
    useProfile(p) {
      if (!this.id || p.id !== this.id) throw fail("OTHER_DEVICE", "Профиль от другого прибора");
      if (Number.isFinite(p.tare_N)) { this.tare(p.tare_N); this.tare_at = p.tare_at; }
    }

    startLog(meta) {
      if (!this.cb) throw fail("NO_STREAM", "Сначала startStream(): запись идёт из потока");
      this.rec = this._record(Object.assign({ model: this.model, name: this.name, device_id: this.id, tare_at: this.tare_at }, meta));
      this.rec.capacity_N = this.capacity_N;
      this.rec.tare_N = this.tare_N;
      this.rec.tare_from = this.tare_from;
    }
    stopLog(knownPeriod) {
      if (!this.rec) throw fail("NO_LOG", "Запись не начата");
      const r = this.rec.finish(knownPeriod);
      this.rec = null;
      return r;
    }

    // Ноль на стороне телефона: прибор разгружен, запоминаем его показание.
    // Прибор не меняется, поток не рвётся. Сбросить: tare(null).
    // Прибор уже в системе: tare(число), сохранённое для него раньше. Не было и
    // его: записать как есть, а после разборки пересчитать через rezero().
    tare(value) {
      this.tare_at = undefined;
      if (value === null) { this.tare_N = undefined; return null; }
      if (Number.isFinite(value)) { this.tare_from = "saved"; return (this.tare_N = value); }
      const a = this.recent;
      if (a.length < 5) throw fail("NO_STREAM", "Ещё нет показаний");
      if (Math.max(...a) - Math.min(...a) > 50) throw fail("MOVING", "Показание меняется: разгрузите прибор и подождите");
      this.tare_from = "tare";
      this.tare_at = new Date().toISOString();
      this.tare_N = a.reduce((x, y) => x + y, 0) / a.length;
      return this.tare_N;
    }

    async download() {
      throw this.model === "LS2"
        ? fail("NO_MEMORY", "У LineScale 2 нет внутреннего журнала: сохраняется только запись телефона")
        : fail("USB_ONLY", "Журнал LS3 отдаётся только по USB: откройте файл и передайте его в parseOnboardLog()");
    }

    // Дальше команды, меняющие прибор. Вызывать только по нажатию человека.
    // Каждая прерывает поток на 0,5-0,9 с, поэтому во время записи запрещена.
    async _set(text) {
      if (this.rec) throw fail("RECORDING", "Идёт запись: команда оставит в ней дыру почти в секунду");
      await this._send(text);
    }
    zero() { return this._set("Z"); }
    // Абсолютный ноль в самом приборе. Только для разгруженного, с подтверждением;
    // прежний tare() после этого неверен.
    async absoluteZero() { await this._set("T"); this.tare(null); this.recent = []; }
    async setRelative(on) { await this._set(on ? "X" : "Y"); }
    async setRate(hz) {
      if (this.io.serial && (hz === 640 || hz === 1280)) return this._set(hz === 640 ? "M" : "Q");
      if (hz !== 10 && hz !== 40) throw fail("RATE", "По Bluetooth только 10 или 40 Гц");
      return this._set(hz === 10 ? "S" : "F");
    }
    async setUnit(unit) {
      const c = Object.keys(UNIT).find((k) => UNIT[k][0] === unit);
      if (!c) throw fail("UNIT", "Единицы: kN, kgf, lbf");
      return this._set(c);
    }

    clearPeak() { return this._set("C"); }
    // Работает как кнопка питания: прибор гаснет, поэтому и связь больше не нужна.
    async powerOff() { this.wanted = false; await this._set("O"); }

    // Журналы из памяти LS3, только по кабелю: R00…R99, строки до End. report(номер, текст) по мере чтения.
    // На живом LS3 не проверено. Порядок команд такой же, как у инструмента производителя, см. PROTOCOL.md.
    async readLogs(report, silence = 2500) {
      if (!this.io.serial) throw fail("USB_ONLY", "Журнал LS3 отдаётся только по USB");
      if (this.rec) throw fail("RECORDING", "Идёт запись");
      clearInterval(this.timer); const out = []; let got = "", at = 0; const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      try {
        this.catch = (b) => { got += String.fromCharCode(...b); at = performance.now(); };
        /* the stream must be silent first: its frames would fall into the log, and the silence that ends a log would never come */
        for (let i = 0; ; i++) { await this._send("E"); await pause(500); got = ""; await pause(100); if (!got) break; if (i > 3) throw fail("BUSY_STREAM", "Прибор не останавливает поток"); }
        for (let i = 0; i < 100; i++) {
          got = ""; at = performance.now(); await this._send("R" + String(i).padStart(2, "0"));
          while (!/(^|\n)End\s*$/.test(got.slice(-12)) && performance.now() - at < silence) await pause(20);
          if (!/\n-?\d+(\.\d+)?\r?\n/.test(got)) break; // пусто: журналы кончились
          const whole = /(^|\n)End\s*$/.test(got.slice(-12)); got = got.replace(/^\s*Begin\s*\r?\n/, "").replace(/(^|\n)End\s*$/, "$1"); out.push({ text: got, whole }); report?.(i + 1, got, whole);
        }
      } finally { this.catch = null; if (this.cb) await this.startStream(this.cb); }
      return out;
    }

    // Батарея, единицы и частота приходят в кадрах, до потока они null.
    // Версия относится к модулю Bluetooth: прошивку динамометра прибор не сообщает.
    async info() {
      const read = async (id) => { try { return await this.io.read(id); } catch (e) { return null; } };
      const f = this.last;
      return {
        model: this.model, name: this.name,
        ble_module: await read("2a24"), ble_firmware: await read("2a26"), ble_date: await read("2a25"),
        battery: f && f.battery, unit: f && f.unit, hz: f && f.hz, relative: f && f.relative,
      };
    }

    async disconnect() {
      this.wanted = false;
      if (this._wake) this._wake();
      const was = this.connected;
      if (this.cb) await this.stopStream().catch(() => {});
      this._set_state("off");
      if (was) await this.io.close();
    }
  }

  return { SERVICE, CH_WRITE, CH_NOTIFY, command, parseFrame, FrameParser, timeline, Recording, parseOnboardLog, parseAppLog, onboardLogs, rezero, SMOOTH_LS2, smoothLS2, webBluetoothTransport, webSerialTransport, Diary, Dyno };
});

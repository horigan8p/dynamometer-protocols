// Rock Exotica Enforcer (LC1) по BLE, медленный режим: 2 отсчёта в секунду. Протокол, его источники и ловушки: PROTOCOL.md.
// На живом приборе не проверено. Обрывы, ноль и запись общие с ../linescale/linescale.js, здесь только своё.
(function (root, factory) {
  if (typeof module === "object" && module.exports) { let LS; try { LS = require("../linescale/linescale.js"); } catch (e) { if (e.code !== "MODULE_NOT_FOUND") throw e; LS = require("./linescale.js"); } module.exports = factory(LS); }
  else root.Enforcer = factory(root.LineScale);
})(typeof self !== "undefined" ? self : this, function (LS) {
  "use strict";

  const SERVICE = "0bd51666-e7cb-469b-8e4d-2742f1ba77cc", CHAR = "e7add780-b042-4876-aae1-112855353cc1";
  const NAME = "Bluegiga CR device";  // имя модуля связи, такое же бывает у чужих приборов
  const HZ = 2, STEP_MS = 1000 / HZ;
  const CAPACITY_N = 20000;           // предел прибора; выше он пишет OVERLOADED и для страховки больше не годится
  const ODD_N = 60000;                // разрушение 36 кН: такого отсчёта быть не может, строка испорчена
  const TAIL_MS = 600;                // начало потока: остаток прошлой сессии
  const SETTLE_MS = 400;              // пауза после подключения, раньше прибор команду теряет
  const ASK_MS = 9000;                // выдача параметров занимает 3,8–6,5 с
  // Больше приборы не посылаем ничего: калибровка лежит в тех же ключах, и чужая команда может её испортить.
  const ASK = ['d"T";\r\n', 'd"T";\r\n', "d"], STREAM = "l\r\n";

  const fail = (code, text) => Object.assign(new Error(text), { code });
  const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  const number = (s) => (/^\s*-?\d+(\.\d+)?\s*$/.test(s ?? "") ? Number(s) : NaN);
  // a: отсчётов на кН, z: отсчёт без нагрузки. Без них сила неизвестна; запасных чисел нет нарочно.
  function calibration(keys) { const a = number(keys.a), z = number(keys.z); return a >= 20 && a <= 5000 && Math.abs(z) < 1e6 ? { a, z } : null; }

  // Поток байтов -> кадры того же вида, что у LineScale. Отсчёт приходит строкой «l 509\r», без контрольной суммы.
  // Опорный ноль здесь z самого прибора: abs_N от него не зависит, и ноль программы переживает POWER+FORCE на приборе.
  class Parser {
    // cal: калибровка, с которой запись началась; без неё отсчёты ждут, пока прибор её отдаст
    constructor(cal = null) { this.dropped = 0; this.reset(); this.cal = cal; }
    reset() { this.tail = ""; this.keys = {}; this.cal = null; this.temp_C = this.temp_C ?? null; this.from = null; }
    get told() { return !!this.cal && Number.isFinite(number(this.keys.i)); }
    push(bytes, t = 0) {
      this.tail += String.fromCharCode(...bytes); const out = [], say = /"([^"\r\n]{1,8})"="([^"\r\n]*)";|([kl])[ ]*(-?\d{1,6})\r/g; let m, at = 0;
      while ((m = say.exec(this.tail))) {
        if (/[kl][ ]*-?\d/.test(this.tail.slice(at, m.index))) this.dropped++; // обрывок отсчёта
        at = say.lastIndex;
        if (m[1]) { this.keys[m[1]] = m[2].trim(); if (m[1] === "a" || m[1] === "z") { const c = calibration(this.keys); if (c) { this.cal = c; this.from = NaN; } } if (m[1] === "h" && Number.isFinite(number(m[2]))) this.temp_C = number(m[2]) / 10; continue; }
        if (m[3] === "k") { this.temp_C = m[4] / 10; continue; }
        if (!this.cal) continue;
        if (Number.isNaN(this.from)) this.from = t + TAIL_MS; // первый отсчёт после калибровки
        if (this.from !== null && t < this.from) continue;
        const { a, z } = this.cal, shown_N = 1000 * (m[4] - z) / a; if (Math.abs(shown_N) > ODD_N) { this.dropped++; continue; }
        out.push({ kind: shown_N >= CAPACITY_N ? "O" : "R", shown_N, ref_N: 1000 * z / a, abs_N: 1000 * m[4] / a, relative: null, battery: null, unit: null, hz: HZ });
      }
      this.tail = this.tail.slice(at).slice(-200); return out;
    }
  }

  // Время отсчёта: время прихода. Настоящий шаг прибора неизвестен, а задержка радио против полусекунды мала, поэтому
  // ровная сетка, как у LineScale, здесь только придумала бы потери.
  function timeline(rx, seg) {
    const n = rx.length, t = Float64Array.from(rx), parts = [], steps = [];
    // Несколько отсчётов одной пачкой: вовремя пришёл последний, остальные были раньше.
    for (let k = n - 2; k >= 0; k--) if (seg[k] === seg[k + 1] && t[k + 1] - t[k] < 0.4 * STEP_MS) t[k] = t[k + 1] - 0.8 * STEP_MS;
    for (let k = 1; k < n; k++) if (t[k] <= t[k - 1]) t[k] = t[k - 1] + 1;
    for (let k = 1; k < n; k++) if (seg[k] === seg[k - 1]) steps.push(t[k] - t[k - 1]);
    const step = steps.length ? steps.sort((x, y) => x - y)[steps.length >> 1] : STEP_MS; let lost = 0;
    for (let a = 0; a < n;) {
      let z = a + 1; for (; z < n && seg[z] === seg[a] && t[z] - t[z - 1] < 6 * step; z++) lost += Math.max(0, Math.round((t[z] - t[z - 1]) / step) - 1);
      parts.push({ from: a, to: z, hz: HZ }); a = z;
    }
    return { t, period: { [HZ]: step }, lost, parts };
  }
  class Recording extends LS.Recording { timeline() { return timeline(this.rx, this.seg); } }

  // Сервис есть не во всех объявлениях прибора в эфире, поэтому годится и имя. Он это или нет, решает ответ на вопрос о калибровке.
  function webBluetoothTransport() {
    let device, char, onData;
    async function link() {
      const s = await (await device.gatt.connect()).getPrimaryService(SERVICE); char = await s.getCharacteristic(CHAR);
      char.addEventListener("characteristicvaluechanged", (e) => { const v = e.target.value; onData(new Uint8Array(v.buffer, v.byteOffset, v.byteLength), performance.now()); });
      await char.startNotifications(); // включает и indicate, которым отвечает этот модуль
      return { name: device.name, id: device.id };
    }
    return {
      async open(data, onClose) { onData = data; device = await navigator.bluetooth.requestDevice({ filters: [{ services: [SERVICE] }, { name: NAME }], optionalServices: [SERVICE] }); device.addEventListener("gattserverdisconnected", onClose); return link(); },
      reopen: link,
      write: (b) => (char.properties.write ? char.writeValueWithResponse(b) : char.writeValueWithoutResponse(b)),
      async read() { throw fail("NO_INFO", "Этих сведений модуль Enforcer не даёт"); },
      async close() { device.gatt.disconnect(); },
    };
  }

  class Dyno extends LS.Dyno {
    constructor(transport) {
      super(transport || webBluetoothTransport(), new Parser());
      this.model = "ENF"; this.hz = HZ; this.capacity_N = CAPACITY_N; this.silence = 4000; this.calm = 6; // ноль по трём последним секундам
      this.settle = SETTLE_MS; this.patience = ASK_MS;
    }
    get calibration() { return this.parser.cal; }
    get temp_C() { return this.parser.temp_C; }
    async connect() {
      this.wanted = true; this.seg++; this.parser.reset(); this.broken = false;
      const d = await this.io.open((b, t) => this._data(b, t), () => { this.broken = true; this._closed(); });
      this.name = d.name || ""; await this._ask(); this.recent = []; this._set_state("on"); return this;
    }
    // Калибровку прибор отдаёт заново при каждом подключении: её могли сдвинуть кнопками, пока связи не было.
    async _ask() {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms)), p = this.parser; await pause(this.settle);
      for (const line of ASK) {
        await this.io.write(ascii(line));
        // Последним нужен ключ l: он говорит, идёт ли уже поток.
        for (const end = Date.now() + this.patience; Date.now() < end && !(p.told && p.keys.l !== undefined);) { if (this.broken) throw fail("LOST", "Связь пропала"); if (!this.wanted) throw fail("OFF", "Отключено"); await pause(50); }
        // Другой прибор: ноль прежнего ему не годится и не должен попасть в его профиль (как у LineScale в connect()).
        if (p.told) { const id = "ENF" + p.keys.i; if (id !== this.id) { this.tare(null); this.recent = []; } this.serial = p.keys.i; this.id = id; return; }
      }
      this.diary.note(this.seg, "NO_CALIBRATION"); throw fail("NO_CALIBRATION", "Прибор не отдал калибровку: это не Enforcer или связь слишком слабая");
    }
    async _ready() { this.broken = false; await this._ask(); if (this.cb && this.parser.keys.l !== "1") await this._poke(); }
    async startStream(cb) { this.first = this.parser.keys.l === "1"; await super.startStream(cb); }
    // Поверх идущего потока команду не слать: она портит ответы.
    async _poke() { if (this.first) { this.first = false; return; } await this.io.write(ascii(STREAM)); }
    _record(meta) { return new Recording(meta); }
    // Команды остановки не найдено: поток кончается сам, когда прибор выключают.
    async stopStream() { this.cb = null; clearInterval(this.timer); }
    async _set() { throw fail("NO_OP", "Enforcer этой команды не знает"); }
    async powerOff() { return this._set(); }
    async readLogs() { throw fail("NO_OP", "Команда скачивания быстрых записей неизвестна"); }
    async download() { return this.readLogs(); }
    async info() { const k = this.parser.keys; return { model: this.model, name: this.name, serial: k.i ?? null, temp_C: this.temp_C, calibration: this.calibration, hz: HZ, battery: null, unit: null, relative: null }; }
  }

  // Поддельный прибор для опытов: отвечает, как описано в PROTOCOL.md. force(мс от начала) -> Н. Посылки до 20 байт.
  function fakeTransport({ force = () => 0, a = 233, z = 500, serial = "12345678", step = STEP_MS, answer = 60, now = () => performance.now() } = {}) {
    let data, closed, timer = 0, running = false, gone = false, seen = [], t0 = now(); const put = (s) => { for (let i = 0; i < s.length; i += 20) data?.(ascii(s.slice(i, i + 20)), now()); };
    const run = () => { clearInterval(timer); running = true; let k = 0; timer = setInterval(() => { if (gone) return; put("l " + Math.round(z + a * force(now() - t0) / 1000) + "\r"); if (++k % 20 === 0) put("k214\r"); }, step); };
    const io = {
      seen, sent: seen, async open(d, c) { data = d; closed = c; return { name: NAME, id: "FAKE" }; }, async reopen() { if (gone) throw new Error("not in the air"); return {}; }, async read() { throw new Error("none"); },
      async write(b) {
        const s = String.fromCharCode(...b).trim(); seen.push(s);
        if (s[0] === "d") setTimeout(() => { if (!gone) put(`d"T"=" 400";"a"=" ${a}";"z"="${z}";"i"="${serial}";"h"="214";"j"="1D2";"f"="5926";"l"="${running ? 1 : 0}";\r`); }, answer);
        else if (s === "l") run();
      },
      async close() {}, stop() { clearInterval(timer); }, mute() { clearInterval(timer); running = false; },
      cut(s) { gone = true; closed(); setTimeout(() => { gone = false; }, 1000 * s); }, set(o) { ({ a, z } = { a, z, ...o }); },
    };
    return io;
  }

  return { SERVICE, CHAR, NAME, HZ, CAPACITY_N, calibration, Parser, Recording, timeline, webBluetoothTransport, Dyno, fakeTransport };
});

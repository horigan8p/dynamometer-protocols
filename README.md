# dynamometer-protocols

What is known about talking to the load cells used on highlines, in rope rescue and rope testing: **LineScale 2, LineScale 3 and the Rock Exotica Enforcer**. Bluetooth services, commands, frames, logs, traps, raw captures, and parsers in plain JavaScript.

[![test](https://github.com/horigan8p/dynamometer-protocols/actions/workflows/test.yml/badge.svg)](https://github.com/horigan8p/dynamometer-protocols/actions/workflows/test.yml)

[Русская версия ниже](#по-русски)

> [!CAUTION]
> This is not a safety device and not an official document. A wrong or missing number can hurt somebody: check your program against the screen of the device and a known weight. A recording never proves that a rig is safe.

An independent project, not connected with LineGrip or Rock Exotica. The names belong to their owners.

## What is here

| | LineScale 2 | LineScale 3 | Enforcer |
|---|---|---|---|
| Description | [protocol](linescale/PROTOCOL.md), [capabilities](linescale/CAPABILITIES.md) | the same two | [protocol](enforcer/PROTOCOL.md) |
| How far it is checked | **a live device**, one copy | documents and other people's logs, **no device** | two other programs, **no device** |
| Live stream over Bluetooth | 10 and 40 Hz | 10 and 40 Hz | 2 Hz |
| Fast samples | none | 640 and 1280 Hz over USB or in its log | 500 Hz in its memory, **download command unknown** |
| Can the stream measure a jerk | at 40 Hz, short ones come out low | the same | **no** |
| Official protocol | not found; LS3 commands are [published](https://github.com/beniseman/lineScale) and mostly fit | [published](https://github.com/beniseman/lineScale) | not found |
| Raw captures | [14 files](linescale/DATA.md) | links in the protocol | none |

Every statement carries a mark: tried on a live device, taken from documents, or guessed. When a guess is confirmed or refuted, the text is changed.

## Five things that surprise

1. **LineScale averages about nine samples.** At 10 Hz a jerk of 0.3 s loses about 70 % of its peak, at 40 Hz about 15 %. [More](linescale/PROTOCOL.md#the-device-smooths-the-force)
2. **The number on the screen hides slow changes.** Auto Zero Tracking moves the zero under a line that creeps. Keep "reading + reference zero". [More](linescale/PROTOCOL.md#which-force-to-keep)
3. **A frame has no time.** The clock of the tested LS2 is 0.56 % fast, logs of LS3 are out by 4–17 %. [More](linescale/PROTOCOL.md#time-of-the-samples)
4. **The Enforcer answers by indicate, not notify**, and other devices use the same radio module under the same name. [More](enforcer/PROTOCOL.md#bluetooth)
5. **A calibration of the Enforcer belongs to one device.** Constants from somebody's code can be off by several per cent. [More](enforcer/PROTOCOL.md#commands-and-answers)

## The modules

No dependencies, Node 22+ and the browser. Comments and error texts are in Russian; errors have codes in English (`e.code`).

```js
const { LineScale, Enforcer } = { LineScale: require("./linescale/linescale.js"), Enforcer: require("./enforcer/enforcer.js") };

// bytes only
const p = new LineScale.FrameParser();
p.push(Buffer.from("R000.19Z-02.003NS65\r"));   // [{ kind: "R", shown_N: 190, ref_N: -2000, abs_N: -1810, battery: 38, hz: 10, … }]

// a device: Web Bluetooth in the browser, or a transport of your own
const d = new LineScale.Dyno(transport);        // or new Enforcer.Dyno(transport)
await d.connect();
await d.startStream((frame, tRx) => {});
d.startLog({ place: "anchor" });
const r = d.stopLog();                           // { t_device_ms, force_N, meta }
await d.disconnect();
```

If the device answers something unexpected, `d.diary.text()` gives the last 60 seconds of the exchange in both directions as CSV, with the raw bytes. It is there after a failed `connect()` too, which is when it is needed most. A diary of an Enforcer holds its serial number: take it out before publishing.

A transport is an object with `open(onData, onClose)`, `reopen()`, `write(bytes)`, `read(uuid)`, `close()`. `linescale/tools/bridge.py` with `bridge.js` is an example on [bleak](https://github.com/hbldh/bleak). Android WebView has no Web Bluetooth and needs such a bridge to `BluetoothGatt`.

- An overload without a number has the force `NaN`. `JSON.stringify` turns it into `null`: do not let it become a zero.
- `onboardLogs()` writes an overload as the capacity of the device (pass `capacity_N`, it is in `meta`), or without it as the largest force of the recording, so the file stays readable and the peak is not lower than it was. The lines of such samples are listed in `overload` of each log.
- The Web Bluetooth transports were never run against a device; LineScale 2 was driven through the bridge.

`linescale/tools/` holds the scripts of the trials. `ls.py` and `usb.py` refuse commands that change the device unless you add `--allow`.

```
npm test
python -X utf8 linescale/tools/ls.py gatt
```

## Help wanted

- **Enforcer:** a CSV of the official app; a Bluetooth log of the app downloading a recording ([how](enforcer/PROTOCOL.md#how-to-find-the-download-command)); any run of `enforcer.js` on a live device.
- **LineScale 3:** a capture of the stream at 10 and 40 Hz; a log with the stream recorded at the same time.
- **Any of them:** the bytes sent at overload. Do not overload a device for this, but if you have an old recording, share it.

Take serial numbers and Bluetooth addresses out before you post.

## Where this comes from

The texts and modules grow in a set of rope calculators and are published from there; the physics of the same calculators is in [height-physics](https://github.com/horigan8p/height-physics). `node tools/sync.js` copies the modules, tests and captures and tells which descriptions are behind. `node tools/lint.js` looks for addresses, mail and dead links.

## Licence

Code: [MIT](LICENSE). Texts and captures: [CC BY 4.0](LICENSE-DATA.md).

## По-русски

Что известно об обмене данными с динамометрами **LineScale 2, LineScale 3 и Rock Exotica Enforcer**: сервисы Bluetooth, команды, кадры, журналы, ловушки, сырые записи и готовый разбор на JavaScript. Подробные описания на английском, комментарии в коде на русском.

> [!CAUTION]
> Это не средство безопасности и не документ производителя. Проверяйте свою программу по экрану прибора и известному грузу. Одна запись не доказывает, что навеска безопасна.

Проект независимый, с LineGrip и Rock Exotica не связан.

**Что проверено.** LineScale 2: на живом приборе, на одном экземпляре. LineScale 3: только по документам и чужим журналам. Enforcer: по двум чужим программам, прибора у нас нет. В описаниях у каждого утверждения стоит пометка, откуда оно.

**Главное:**

- LineScale 2 и 3 говорят на одном протоколе: кадры по 20 байт, команды из одной буквы. По Bluetooth 10 и 40 Гц.
- LineScale усредняет около девяти отсчётов. На 10 Гц рывок длиной 0,3 с теряет около 70 % пика, на 40 Гц около 15 %. Рывки записывать только на 40 Гц и выше.
- Число на экране скрывает медленную вытяжку: прибор сам сдвигает ноль. Хранить надо сумму «показание + опорный ноль».
- Журнала внутри LineScale 2 не нашлось. У LineScale 3 он есть, забирается по кабелю или с флешки.
- Enforcer передаёт 2 отсчёта в секунду. Для натяжения и веса годится, рывок так не измерить. Записи на 500 Гц лежат в приборе, команда их скачивания неизвестна.
- Калибровка у каждого Enforcer своя, читать её надо из прибора.

**Нужна помощь:** CSV официального приложения Enforcer, журнал Bluetooth во время скачивания записи, поток с живого LineScale 3. Серийные номера и адреса приборов перед публикацией убирайте.

Лицензии: код [MIT](LICENSE), тексты и записи [CC BY 4.0](LICENSE-DATA.md).

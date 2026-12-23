# LineScale 2 and 3: protocol, frames, time

How the marks read:

- **[tested]** seen on a live LineScale 2 in December 2026. One device, so another copy may differ.
- **[docs]** from the maker's pages or from other people's projects, not tried by us. **We never had a LineScale 3**, so everything about it carries this mark.

What the devices can and cannot do, zero, sleep and settings: [CAPABILITIES.md](CAPABILITIES.md).

## In short

- LS2 and LS3 speak the same protocol: 20 byte text frames, one letter commands. LS2 has no encryption, password or pairing. **[tested]**
- **No log was found inside LS2.** It does not answer `R00` or `R01`, neither over Bluetooth nor over USB. **[tested]** A recording exists only while somebody receives the stream.
- **LS3 has a log, but Bluetooth can neither start nor download it.** It starts by a force threshold set in the menu of the device and leaves over USB or a flash drive. **[docs]**
- A frame carries neither a time nor a number. The time has to be rebuilt from the even step of the samples.
- Both devices average the last nine samples or so. At 10 Hz a short jerk comes out several times lower than it was.

## Bluetooth

| What | UUID | Properties |
|---|---|---|
| Service, also advertised | `00001000-0000-1000-8000-00805f9b34fb` | |
| Commands to the device | `00001001-…` | write, write without response, read |
| Stream from the device | `00001002-…` | notify, read |
| Unknown | `00001003-…`, `1004`, `1005` | write; read; write and read |
| Firmware update of the radio module, **do not write** | `f000ffd0-0451-4000-b000-000000000000` | write |

- The name of LS2 is `LineScale II`, the same for every copy. Look for the service instead: it is the same for LS2 **[tested]** and LS3 **[docs]**.
- The standard service `180A` describes the radio module, not the dynamometer: firmware `V3.3`, date `2020-4-23`, maker `www.tuner168.com`. The field `2A27` ("hardware revision") holds the address of the module, which tells two devices apart on any phone. **[tested]** The address never changes, so leave it out of files you publish.
- Connecting from a PC takes 1.4–2.8 s. **[tested]**
- Range of LS3: up to 50 m in the open, 20–30 m indoors. The antenna radiates through the screen, the body shields it. **[docs]** Not measured for LS2.
- LS3 has a Bluetooth password in its menu. How it is sent is unknown; keep `0000`. **[docs]**

## Commands

A packet is the letter, `0D 0A`, and the low byte of the sum of the bytes before it. `A` is `41 0D 0A 58`.

| Command | What it does | Checked |
|---|---|---|
| `A` | Start the stream | **[tested]** |
| `E` | Stop the stream | **[tested]** |
| `S`, `F` | 10 Hz, 40 Hz | **[tested]** |
| `M`, `Q` | 640 and 1280 Hz, USB only | **[docs]** |
| `N`, `G`, `B` | kN, kgf, lbf | **[tested]** |
| `Z` | The ZERO button. In REL: a new reference zero | **[tested]** |
| | In ABS: clears min and max | **[docs]** |
| `X`, `Y` | REL mode, ABS mode | **[tested]** |
| `L` | Toggle REL and ABS | **[docs]** |
| `T` | A new **absolute** zero | **[docs]** |
| `H`, `P` | HOLD and PEAK, again to release. The screen freezes, the stream stays live | **[tested]** |
| `C` | Clear the peak | **[docs]** |
| `O` | Switch off; on LS3 it is said to act as the power button | **[docs]** |
| `R00`…`R99` | Read log 1…100, LS3 over USB only | LS2 is silent **[tested]** |

There is no command to erase the logs and none to switch the device on.

How `A` and `E` behave on LS2 **[tested]**:

- The first frames come 45–160 ms after `A`.
- Before the samples the device sends the frame `C` five times, with its capacity of 3000 kgf. A repeated `A` sends them again and does not break the stream.
- `A` does not change the rate. LS3 is said to drop from 640 or 1280 Hz to 40 Hz on connection and not to go back by itself. **[docs]**
- **After a break without `E`, LS2 goes on sending.** The next connection gets the stream without a new `A`.
- **All samples taken during the break are lost.** A burst of 12–27 frames comes right after reconnecting, but these were taken while the system was setting the link up. We checked by switching the units over the cable: the burst shows the units that were on just before the connection. In time the burst belongs directly before the frames that follow it.
- In such a burst a frame can be cut between two notifications (248 bytes do not divide by 20).

Settings **interrupt the stream** of LS2: `F` for 0.9 s, `S` for 0.6 s, `Z` for 0.5 s, and those samples are gone. Set the rate, the units and the zero before recording. **[tested]**

## The frame, 20 bytes of ASCII

A real one: `R000.19Z-02.003NS65\r`

| Bytes | Meaning |
|---|---|
| 1 | `R` sample, `O` overload, `C` capacity of the device. `H` and `P` are expected by the LS2 app, we never received them |
| 2–7 | The reading, as on the screen |
| 8 | `N` ABS mode, `Z` REL mode |
| 9–14 | The reference zero; 0 in ABS |
| 15 | Battery: (code − 32) × 2 % |
| 16 | `N` kN, `G` kgf, `B` lbf |
| 17 | `S` 10, `F` 40, `M` 640, `Q` 1280 Hz |
| 18–19 | Sum of bytes 1–17, its last two decimal digits |
| 20 | `0D` |

- The LS3 document says "sum of bytes 1–16", but its own example adds up 17. So does LS2: every checked frame agrees. **[tested]**
- One notification holds from 1 to 12 frames and pieces of frames. Parse the stream as one continuous text. **[tested]**
- The step is 0.01 kN, 1 kgf or 2 lbf **[docs]**, in each case 9–10 N.
- **What an overloaded device really sends, we have not seen.** The parser here keeps an `O` frame with a correct sum but without a number as an overload with the force `NaN`. Do not turn blanks into zero: a program would show "no load" at the worst moment.

## Which force to keep

In REL mode the device runs Auto Zero Tracking: it takes changes slower than about 0.01 kN per second (factory setting of LS3) for temperature drift and moves the reference zero. A line that slowly loses tension can go on showing the old number. **[docs]**

LS2 does it too: the reading stayed 0.00 while the reference zero moved from −2.00 to −2.01 kN. **[tested]**

**"Reading + reference zero" does not depend on this.** Nor on the ZERO button: under 0.24 kN the screen jumped to 0.00, the reference zero became 0.25, the sum stayed. **[tested]** So the module stores the sum and subtracts a zero of its own. The price is that temperature drift stays in as well, on LS3 about 0.2 kN per 15 °C. **[docs]**

## The device smooths the force

A rope was pulled by hand and let go at once. The force fell from 90 to 10 % in **6 samples, both at 40 Hz and at 10 Hz**, that is in 0.14 s and in 0.6 s, and the shape of the fall, counted in samples, was the same within 0.04. A hand cannot let go exactly four times slower, so this is an average of the last nine samples inside the device. **[tested]** The screen in PEAK mode takes the same smoothed numbers.

How much of the peak is lost, for a jerk shaped as a half sine (calculated from the measured weights):

| Length of the jerk | 40 Hz | 10 Hz |
|---|---|---|
| 0.2 s | 30 % | 80 % |
| 0.3 s | 15 % | 70 % |
| 0.5 s | 5 % | 50 % |
| 0.8 s | 2 % | 30 % |
| 1.2 s | 1 % | 15 % |
| 2 s | < 1 % | 5 % |

- The weights are `SMOOTH_LS2` in the module. To compare a calculation with a recording, pass the calculated curve through `smoothLS2()`. Do not try to restore the peak backwards: the 0.01 kN step and the noise grow with it.
- Smoothing also **delays** the force by at least 4.4 samples: 0.11 s at 40 Hz and 0.44 s at 10 Hz.
- Measured at 0.2–0.3 kN only.
- **LS3 looks the same.** In [somebody else's recording](https://github.com/markkohdev/ls3-playground) at 40 Hz a release from 0.88 kN took 5.7 samples (143 ms), the shape differs from ours by no more than 0.05. On the same webbing at 640 Hz it took about 5 samples, 8 ms. So LS3 over Bluetooth lowers short peaks too, and its own log at 640 or 1280 Hz hardly does. This rests on one clean release at each rate.
- The maker speaks only of missing peaks shorter than 25 ms. An [independent tester](https://hwstock.org/rope/undersample/) finds 40 Hz enough (an error of 2–3 %) and assumes no averaging; the LS3 recordings above do not agree with that.

**Record jerks at 40 Hz or faster, never at 10 Hz.**

## Time of the samples

Measured on LS2 **[tested]**:

- The real step is **99.44 ms** at 10 Hz and **24.86 ms** at 40 Hz. Both rates are 0.56 % above the nominal: that is the clock of the device. Ignore it and a ten minute recording is 3.4 s off. Another copy may differ, `timeline()` fits the step by itself, even when it is only 0.05–0.15 % off: snapping such a step to 24.86 ms used to hide lost frames.
- The radio works in steps of 15 ms, so at 10 Hz frames arrive after 90 or 105 ms. The spread around the even step is 8–10 ms at 10 Hz and ±7 ms at 40 Hz; single frames are 60–90 ms late.
- At 40 Hz every frame has its own notification: 1981 frames in 50 s without a loss.
- When the air is crowded, frames are late but not lost **[tested]** (LS2). While a phone nearby was searching for the same device, frames came up to 1.1 s late for twelve seconds and then caught up: all 7276 of 181 s arrived. So at 10 and 40 Hz `timeline()` calls it a loss only when the delay has not gone back within 5 s, and takes the step and the start from the earliest frame of every 40. Looking only 0.5 s ahead, as the module did before, gave false losses and times up to 1.5 s off.

`timeline()` draws a straight line "number of the frame → time", takes its start from the earliest arrivals and finds the missing frames. The step is fitted from 300 frames on; below that the known one is used. To look for losses at 10 and 40 Hz it first measures the step over windows of 200 frames: a window with j lost frames inside is longer by exactly j/200 of a step, so the steps of the windows fall into groups, and the lowest group with enough windows is the real step even when losses touch most of the windows. When every window holds a loss, as with one loss in the middle of a 40–50 s recording at 10 Hz, this cannot work, and that loss may be missed.

At 640 and 1280 Hz the frames come over the cable in bursts, and only the last one of a burst is on time. The module calls it a loss when the delay lasts 0.4 s beyond the end of the burst, and does not judge the last 0.2 s of a recording. A computer that lags for longer than 0.4 s can still produce a false loss. Tried in a simulation only.

Not measured: the constant delay from the force to the arrival of the frame. The averaging alone gives 0.11 s at 40 Hz and 0.44 s at 10 Hz.

To lay the force over the accelerometer of a phone, jerk the phone and the dynamometer together three times before and after the recording. The jerk is seen in both, and one shift takes in the averaging, the radio and the filters of the phone. `tools/sync_sim.js` estimates how exact that can be on ideal jerks: a median of 5–10 ms at 40 Hz and 9–17 ms at 10 Hz. Expect 20–50 ms in the field; we have not measured it.

## LS3 over USB **[docs]**

USB-UART on a CH340 chip, 8N1, the speed from the menu of the device (9600–460800). 1280 Hz needs 256 kbit/s, so set 460800; for 640 Hz 230400 is enough.

**Reading the logs:** DTR on, RTS off; send `E`, wait 500 ms, throw away what came, send `A`, then `R00`…`R99` with 200 ms between them. An answer runs from `Begin` to `End`. The first empty place means there are no more logs.

**Header**, then one value per line, CRLF, step 0.01, no times:

| Firmware | Fields |
|---|---|
| before 2.530 | `No.1`, date, time, `Speed=640Hz`, ` Trig=0.10kN`, ` Stop=0.00kN`, `  Pre=3sec`, `Catch=30sec`, `Total=33sec` |
| 2.530 | SN, LogNo, Date, Time, Unit, Speed, Trig, Stop, Pre, Catch, Total |
| 2.600–3.220 | SN, Date, Time, LogNo, Unit, Mode, RelZero, Speed, Trig, Stop, Pre, Catch, Total |
| 4.240 | the same, with `Shift=` and `Time=` after Speed |

**On a flash drive:** up to 4 GB, FAT32, `LS<number>/<yy_mm_dd>/HH_MM_SS.CSV`.

**CSV of the LineScale 3 app:** no header, `number, force, unit, one more field`. The start is only in the file name, `2026-02-17 11-21-58.csv`. The rate is not in the file; we read it as 40 Hz.

**The clock of the log is off.** Ten logs of [ls3-playground](https://github.com/markkohdev/ls3-playground) were taken one after another. Twice the end of one is repeated exactly at the start of the next, and by the clock of the device a nominal second lasts 1.04–1.17 real ones. PyLS3 found something close for its devices and corrects by 0.91 and 0.89. So `parseOnboardLog()` sets `needs_time_scale: true`; the scale has to come from a stream recorded at the same time.

A line that cannot be read makes the module refuse the whole log and name the line: skipping it would shift every later sample.

## Versions

| | LS2 (2019, discontinued) | LS3 (2021), LS3i (2023), LS3i+ |
|---|---|---|
| Bluetooth | 4; 10 and 40 Hz | 5.0; 10 and 40 Hz |
| USB | officially charging only; the tested one is a CH340 at 9600 baud that takes commands and sends no samples | stream up to 1280 Hz, logs |
| Log | none found | 100 places; one lasts up to 32 min at 10 Hz, 8 min at 40, 30 s at 640, 15 s at 1280 |
| Recorded before the trigger | – | 384, 96, 6 and 3 s |
| Clock | none | yes, one second in the log |

LS3i differs from LS3 in mechanics and stability with temperature, the electronics are the same. **[docs]**

## Sources

- [Command table and frame of LS3](https://github.com/beniseman/lineScale), a PDF in the root of that repository
- [PyLS3](https://gitlab.com/bjri/pyls3): logs over USB, correction of the clock
- [linescaleGUI](https://github.com/linescaleGUI/linescaleGUI), GPL-3.0: no code of it is used here
- [LineScale 2](https://www.linegrip.com/linescale-2/), [user page](https://www.linegrip.com/linescale-2-user-page/)
- [LineScale 3](https://www.linegrip.com/linescale-3/), [knowledge base](https://www.linegrip.com/linescale-3-knowledge-base/), [user page](https://www.linegrip.com/linescale-3-user-page/)
- [Auto Zero Tracking](https://www.linegrip.com/linescale-3-knowledge-base/what-is-auto-zero-tracking-azt/), [logs and the app](https://www.linegrip.com/linescale-3-knowledge-base/can-the-app-manage-access-onboard-logs/), [length of the logs](https://www.linegrip.com/linescale-3-knowledge-base/detailed-list-of-logging-time-max-rec-time-max-pre-capture-time/)
- Logs of real LS3: [ls3-playground](https://github.com/markkohdev/ls3-playground), [LineScale-3-Project](https://github.com/RoccoEFucetola/LineScale-3-Project), [linescale-analyzer](https://github.com/andrewscookies-ops/linescale-analyzer)
- Tools of the maker: [Log Extractor](https://www.linegrip.com/web-tools/LS3_Log_Extractor.php), [Graph Generator](https://www.linegrip.com/web-tools/LS3_Graph_Generator.php), [Log Merger](https://www.linegrip.com/web-tools/LS3_csv_Log_Merger.php)

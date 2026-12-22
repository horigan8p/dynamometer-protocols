# LineScale 2 and 3: what a program can do with them

Marks as in [PROTOCOL.md](PROTOCOL.md): **[tested]** on one live LineScale 2, **[docs]** from documents only. Nothing about LineScale 3 was tried on a device.

## Matrix

| | LS2, Bluetooth | LS2, USB | LS3, Bluetooth | LS3, USB |
|---|---|---|---|---|
| Live stream | 10 and 40 Hz **[tested]** | no: only the capacity frame **[tested]** | 10 and 40 Hz **[docs]** | up to 1280 Hz **[docs]** |
| Battery, units, rate, mode | in every frame **[tested]** | in the capacity frame **[tested]** | in every frame **[docs]** | in every frame **[docs]** |
| Set units and rate | yes **[tested]** | yes **[tested]** | yes **[docs]** | yes **[docs]** |
| ZERO | yes **[tested]** | not checked | yes **[docs]** | yes **[docs]** |
| ABS / REL | yes **[tested]** | not checked | yes **[docs]** | yes **[docs]** |
| Absolute zero, switch off | expected, not sent by us | not checked | yes **[docs]** | yes **[docs]** |
| Switch on | no | no | no | no |
| 640 and 1280 Hz | no | commands ignored **[tested]** | no **[docs]** | yes **[docs]** |
| Freeze the screen (HOLD, PEAK) | yes, the screen only **[tested]** | not checked | clear the peak **[docs]** | clear the peak **[docs]** |
| Start a log in the device | there is none | there is none | no **[docs]** | no such command **[docs]** |
| Download a log | silent **[tested]** | silent **[tested]** | no **[docs]** | yes **[docs]** |
| Calibration, clock, log thresholds | no | no | menu only **[docs]** | menu only **[docs]** |

## USB of LS2

LS2 has two ports and both charge it. The maker calls USB a charging port. On the tested device both are seen by a PC as a CH340 (`VID 1A86`, `PID 7523`), 9600 baud. It answers `A` with five capacity frames and obeys commands, but sends no samples. That leaves two uses: power during a long recording, and settings without Bluetooth. The Bluetooth stream goes on meanwhile. **[tested]**

## Zero when the device already stands in the line

A dynamometer in a tensioned line cannot be unloaded. The number you need, "reading + reference zero" of the empty device, can be taken whenever it is free:

| When it was empty | What to do | `meta.zero_from` |
|---|---|---|
| Right before the recording | `tare()` | `tare` |
| Earlier, before rigging | `tare()` then, keep the number for this device, later `tare(number)` | `saved` |
| Only after taking the line down | record as it is, then `rezero(recording, number)` | `after` |
| Never | the zero of the screen stays: changes of the force are right, its level is not | `screen` |

- A saved zero of LS2 was good to about 0.1 kN: over an hour the empty device moved between −2.00 and −2.14 kN; after a reset it settled at +0.08 kN. **[tested]** That is small against a jerk of several kN and 5–10 % of a line tension of 1–2 kN.
- **Accuracy of LS2 by [the maker](https://www.linegrip.com/shop/linescale-2-load-cell/): ±1 % only between 3 and 15 kN. Below that the error can reach 15 %, above all under 100 kg.** At −10 °C it is off by 0.35 kN. **[docs]** Our trials ran at 10–40 kg and say nothing about accuracy.
- LS3 moves by about −0.2 kN per +15 °C, and its absolute reading is never corrected. **[docs]** Take the zero again after a hot day and compare.
- The device shows this sum in its NET mode (long press of `>0<`); in the frame it is ABS. **[docs]**
- A long press of the power button offers to reset the absolute zero (`AbS 0`), `>0<` confirms. Never confirm under load. **[docs]**
- **LS2 may be switched on under load:** it does not zero itself. Switched on under a weight, it showed 0.13 kN at once and kept its reference zero. **[tested]**
- A reset absolute zero survived two power cycles, but the first reset we ever made was lost for reasons unknown. **[tested]** Look at the sum before rigging.

## Telling devices apart

Every LS2 is called `LineScale II`. The address of its radio module in `2A27` of the service `180A` reads the same from any phone. **[tested]** Keep the zero, the name and the date of the check per address, and never use the zero of another device.

## HOLD, PEAK and a device that is off

- With HOLD or PEAK **only the screen** freezes. Live samples with the letter `R` keep coming, and nothing in them tells that the screen is frozen. **[tested]**
- An LS2 that is switched off but charging connects over Bluetooth and stays silent. Watch how long there is no data, not only the state of the link. Once switched on, the stream came back by itself. **[tested]**

## Sleep

- **LS2:** automatic switch off is disabled from the factory. In the settings menu it is item `4.oFF`, in minutes. When enabled, it fires if **the force has not changed** for that time ([quick start guide](https://www.linegrip.com/wp-content/downloads/linescale/lineScale-2-quick-start-guide-v1.0-sml.pdf)). **[docs]** On the cable the device stayed awake for half an hour with a still load and no connection at all. **[tested]** Whether `4.oFF` fires during a stream, we do not know.
- **LS3** does not switch off while Bluetooth is connected, LOG is on or the load is 10 kgf and more ([exceptions](https://www.linegrip.com/linescale-3-knowledge-base/auto-power-off-exceptions/)). **[docs]**
- The battery of LS2 lasts about 48 hours, with Bluetooth about 24. **[docs]**

What the module here does: no samples for 2 s, it sends `A` again; for 4 s, it breaks the link and connects anew, and the recording goes on with the hole marked. A program should let go of a device nobody is watching: that doubles the life of the battery and lets another phone see it.

## Messages of LS2 at start

The tested device shows `229.13`, `U-388`, `30.00 KN`, `d-0.01` one after another. No description was found.

| Message | What it is |
|---|---|
| `30.00 KN` | the capacity; agrees with the frame `C`: 3000 kgf, 29.42 kN |
| `d-0.01` | the step of the reading, 0.01 kN |
| `U-388` | the battery, 3.88 V: the maker says the voltage is shown at start **[docs]** |
| `229.13` | unknown; perhaps a firmware version or a calibration number |

## Settings menu of LS2

To enter: the device is off, hold `>0<` and press power shortly. HOLD turns the pages, power leaves. The tested device has seven items and **none about recording**.

| Item | What it is |
|---|---|
| `0.code` | probably the raw code of the sensor, like "AD internal code" of LS3 |
| `1.CAL`, `2.line` | probably simple and linear calibration, as on LS3 |
| `3.A5T` | probably automatic zero tracking (AZT) |
| `4.off` | automatic switch off, disabled from the factory **[docs]** |
| `5.oLdG`, `6.nEwG` | probably the gravity at the place of calibration and at the place of use |

Items 1, 2, 5 and 6 change the readings. Do not enter them without a reference weight.

## LS3: catching a jerk **[docs]**

- Arm the log with the LOG button: no command does it, neither over Bluetooth nor over USB.
- With Bluetooth connected the device holds [no more than 40 Hz](https://www.linegrip.com/linescale-3-knowledge-base/when-i-connect-bluetooth-the-ls3-switches-from-a-high-scan-rate-to-40hz/). For 640 or 1280 Hz disconnect it first.
- The memory has 100 places. It can only be erased as a whole and only from the menu.
- Starting by a sudden change of load (Load Shift) is to be expected from firmware 4.240 on.
- A log keeps only the date and the second of its start, so it has to be laid over other recordings by the shape of the curve. If the jerks come at nearly equal intervals, several places fit equally well.

## Mounting

- The device measures tension along its axis only. A bent or twisted mounting distorts the reading.
- LS2 is not certified as personal protective equipment. If it stands in a chain that holds a person, a full backup must run in parallel, with some slack: a loaded backup takes a part of the force the device should show.
- The device weighs about half a kilogram. At an anchor that does not matter, in the middle of a line it is a load.
- It shows the force where it stands. At an anchor, in one leg of an equalised anchor and in the rope behind a pulley the forces are different.

## Still unknown

- What an overloaded device sends, on both models.
- The purpose of the characteristics `1003`, `1004` and `1005`. They read empty; we did not write into them blindly.
- Whether the automatic switch off of LS2 fires during a stream.
- Everything marked **[docs]** about LS3 waits for a live device.

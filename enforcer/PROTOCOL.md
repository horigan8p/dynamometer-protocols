# Rock Exotica Enforcer (LC1): protocol, storage, programs

Collected in December 2026 from public sources. **We have no Enforcer. Nothing here was tried on a live device by us.**

Marks: **[maker]** documents of the manufacturer; **[A]** the behaviour described in [alt17/enforcer-android](https://github.com/alt17/enforcer-android), whose author tested two devices; **[B]** the same for [cloudkoala/dyno-meter](https://github.com/cloudkoala/dyno-meter); **[guess]** our conclusion.

Neither of the two projects has a licence, so no code of theirs is here: only facts about the protocol. The module `enforcer.js` was written from this description.

## In short

- No official API, SDK or description of the protocol was found.
- The live stream is known from two independent programs. They agree on the UUIDs, on how the stream starts and on the form of a sample. It runs at **2 Hz**: good for a tension or a weight, **useless for a jerk**.
- Recordings at 500 Hz stay in the memory of the device. The official iPhone app downloads them, but **the download command is described nowhere**. [How to find it](#how-to-find-the-download-command).

## What the device stores

| What | Value | Source |
|---|---|---|
| Slow mode | 2 samples a second, with temperature compensation | **[maker]** |
| Fast mode | 500 samples a second, without it. To renew the compensation, go to slow mode for a moment | **[maker]** |
| Memory | up to 3 recordings, no. 1 is the newest | **[maker]** |
| Length | 1 s before the threshold and 3 s after it, about 2000 samples | **[maker]** |
| Start | the force passes a threshold, 4 kN by default, or a button in the app. Fast mode only | **[maker]** |
| Next start | take the load off or go to slow mode for a moment | **[maker]** |
| Empty battery | recording is switched off | **[maker]** |
| Overload | above 20 kN the word `OVERLOADED` stays for good. The device still measures but must not be used for life support any more | **[maker]** |
| Step of the screen | 0.1 kN, 10 kg, 20 lbf | **[maker]** |
| Accuracy | ±2 %, limit 20 kN, breaking 36 kN | **[maker]** |

One thing does not fit: a search excerpt of the 2013 manual names four blocks, `bl1`–`bl4`, while the instruction and the App Store speak of three recordings. The fourth may hold the current one **[guess]**.

Not found: whether the recordings survive switching off, whether they have a date, whether they hold raw or smoothed samples.

## Bluetooth

| What | Value | Source |
|---|---|---|
| Name | `Bluegiga CR device` | **[A]** |
| Service | `0bd51666-e7cb-469b-8e4d-2742f1ba77cc` | **[A, B]** |
| Characteristic | `e7add780-b042-4876-aae1-112855353cc1`: commands are written into it, answers come from it by **indicate, not notify** | **[A, B]** |
| Connections | one; while the device is taken, a second phone cannot connect | **[A]** |
| Range | up to 10 m | RopeLab |
| Pairing | neither program does it | **[A, B]** |

- This is the stock "Cable Replacement" service of Bluegiga, a bridge to a serial port. Other devices have it too: the [Radex RD1212](https://github.com/Minish144/radex-rd1212-python) dosimeter, the [EEVblog 121GW](https://github.com/bigtimer-dev/121gw-linux) multimeter. **Do not trust the service or the name alone**: ask for the parameters and see whether a calibration comes.
- The 121GW projects tell that one packet holds up to 20 bytes and that at a short connection interval this module damaged some answers. The lines of the Enforcer have no checksum, so such damage would pass unseen. Check that a sample is plausible **[guess]**.

## Commands and answers

Plain ASCII, answers end with `\r`.

| Command | What it does | Source |
|---|---|---|
| `d` | give out the parameters | **[B]**, one byte without an end of line |
| `d"T";` + `\r\n` | the same; the answer takes 3.8–6.5 s | **[A]** |
| `?"h";` + `\r\n` | read one key; the answer takes 1.3–3.5 s | **[A]** |
| `l` | start the 2 Hz stream. No command to stop it was found | **[A, B]** |

| Answer | Meaning |
|---|---|
| `l 509\r` | a sample of the force, raw counts |
| `k214\r` | temperature, 21.4 °C; there may be no space after the letter **[A]** |
| `"key"="value";` | a parameter |

| Key | What it is |
|---|---|
| `a` | counts per kN **[A]** |
| `z` | zero, about 500 **[A, B]** |
| `i` | serial number, 8 digits **[A, B]** |
| `h` | temperature × 10 **[A]** |
| `l` | `1` if the stream is already running **[A]** |
| `j` | `1D2` on both devices of A, so not a number of the copy **[A]** |
| `T` | ` 400` was seen. Looks like the threshold, 4.00 kN **[guess]** |
| `f` | `5926` was seen, meaning unknown |

**Force, kN = (sample − z) / a**

- Read `a` and `z` from the device. A falls back to 233 and 500; with that `a` one count is 4.3 N.
- B does not read the calibration but fits it through two points (505 is 0 kN, 575 is 0.32 kN), which gives 219 counts per kN, 6 % away from 233.
- The module here has no fallback: without a calibration from the device it shows no force and fails with `NO_CALIBRATION`.

## Traps

All from **[A]**.

- Throw away the first 0.6 s of the stream: it is left over from the last session.
- POWER+FORCE on the device moves `z`. Read the calibration at every connection.
- A command sent over a running stream spoils the answers. Parameters first, then `l`; if the key `l` is `1`, do not start the stream again.
- The stream survives a broken connection.
- After a break Android does not see the device in a scan but connects by the remembered address. If that fails, hold SAMPLE twice: Bluetooth goes off and on.
- Zero in software: there is no zero command.
- **Do not send unknown commands blindly.** The calibration lives in the same keys, and the app can update the firmware over Bluetooth.

## Why 2 Hz cannot measure a jerk

In a RopeLab test (Richard Delaney, 2022) the same jerk gave a peak of more than 12 kN at 500 and at 100 Hz, about 6 kN at 20 Hz and 1.66 kN at 5 Hz. The stream of the Enforcer is slower still. A program should say so beside the number, keep the mark in its files and never compare such a peak with a calculation.

## Programs

| Program | Systems | What it does | What it lacks |
|---|---|---|---|
| [Enforcer](https://apps.apple.com/us/app/enforcer/id741293624), official | iPhone; by the App Store also Macs with M1 | 2 Hz stream, threshold, starting and downloading recordings, CSV, alarm, firmware | version 1.1.1 of 2017; one device at a time |
| [enforcer-android](https://github.com/alt17/enforcer-android) | Android 5+ | stream, calibration from the device, up to 4 devices (2 tested), CSV, alarm | 500 Hz recordings |
| [dyno-meter](https://github.com/cloudkoala/dyno-meter) | Windows, macOS, Linux, Chrome and Edge | LineScale 3 and Enforcer together, video, CSV | 500 Hz recordings, calibration from the device |

The official CSV has a name like `2013-11-10… EnfLog.csv` and since 1.1.1 the serial number inside. Its columns are described nowhere and we found no sample. **If you have one, please open an issue.**

## How to find the download command

There is no need to take the app apart: it is enough to see what it sends.

| Way | What you need | Remarks |
|---|---|---|
| **1. Bluetooth log on the iPhone** | iPhone with the app, Enforcer, cable, computer | Apple's profile "Bluetooth for iOS/iPadOS" with PacketLogger on a Mac, or [`idevicebtlogger -f pcap`](https://man.archlinux.org/man/idevicebtlogger.1.en) of libimobiledevice |
| 2. The app on a Mac with M1 | Mac, Enforcer | the App Store promises that it starts; whether it reaches the device is unknown |
| 3. From the air | nRF52840 Dongle and [nRF Sniffer](https://www.nordicsemi.com/Products/Development-tools/nrf-sniffer-for-bluetooth-le) | the start of the connection has to be caught; the iPhone with the app is needed all the same |
| 4. A fake device | an Android phone with the same service, iPhone with the app | no Enforcer needed. Shows the first command, after that the app waits for a right answer **[guess]** |

What to do in one session, noting the time of every step:

1. Connect, wait 10 s.
2. Change the threshold from 4 to 5 kN. This checks that `T` is the threshold.
3. Switch fast mode on, start a recording with the button.
4. Make a recording by a jerk through the threshold, with a known weight.
5. Download recordings 1, 2 and 3 one by one.
6. Export the CSV of each: the raw numbers and the columns are checked against it.
7. **Do not update the firmware.**

A good sign: after one command about 2000 numbers come, and with `a` and `z` they repeat the CSV. A log holds the serial number of the device, so take it out before publishing. Rules about studying programs differ between countries, look up yours.

## The module

`enforcer.js` needs `../linescale/linescale.js`: links, breaks, zero and recording are shared.

- It sends `d"T";`, takes `a`, `z` and the serial number, and only then `l`. After a break it reads the calibration again.
- The zero of the program belongs to the serial number: when another device answers, the zero is dropped and does not reach its `profile()`. The same device keeps it after a break or a new `connect()`.
- An answer unlike those described here stays whole in the diary of the link, `d.diary.text()`, also after `NO_CALIBRATION`.
- The time of a sample is the time of its arrival: the real step of the device is unknown, and an even grid would be invented.
- From 20 kN a sample is marked as an overload. Beyond 60 kN in either direction it is taken for damage and dropped.

To check on a live device: is it found by name and service; how long does the calibration take; the sign of `z` and the force of a known weight; what comes at overload; does it fall asleep while streaming.

## Sources

- Rock Exotica: [the device](https://www.rockexotica.com/products/enforcer-load-cell), [recording a jerk](https://cdn.shopify.com/s/files/1/0749/9723/6013/files/enforcer-tutorial.pdf?v=1681888153), [card with the buttons](https://cdn.shopify.com/s/files/1/0749/9723/6013/files/enforcer-reference.pdf?v=1681887989), [manual](https://cdn.shopify.com/s/files/1/0749/9723/6013/files/enforcer-tech-notice.pdf?v=1790023313)
- [enforcer-android](https://github.com/alt17/enforcer-android), [dyno-meter](https://github.com/cloudkoala/dyno-meter)
- [RopeLab on load cells](https://www.ropelab.com.au/tension-load-cells/), [Physics for Roping Technicians](https://www.ropelab.com.au/files/physics.pdf), section "Sampling rate"
- [Over The Edge Rescue](https://overtheedgerescue.com/canyoning/canyon-rescue-testing/): drops of 200 kg in fast mode
- [How to log Bluetooth on an iPhone](https://novelbits.io/debugging-sniffing-secure-ble-ios/), [Apple's profiles](https://developer.apple.com/bug-reporting/profiles-and-logs/?name=bluetooth)

# Captures of a live LineScale 2

`tests/data/*.jsonl`: raw bytes of one LineScale 2, December 2026. One JSON object per line:

| Field | Meaning |
|---|---|
| `t` | seconds from the start of the program, clock of the PC |
| `dir` | `rx` from the device, `tx` to the device, `ack` the write was confirmed; `on`, `open`, `close`, `lost` the state of the link |
| `hex` | the bytes |
| `cmd` | the command, for `tx` and `ack` |

The files hold frames only: no address, no name, no place.

| File | What is in it |
|---|---|
| `ls2_stream.jsonl` | 20 s at 10 Hz, no load |
| `ls2_10hz_long.jsonl` | 55 s at 10 Hz, up to 0.19 kN: the step of 99.44 ms |
| `ls2_40hz.jsonl` | 55 s, from 10 to 40 Hz and back: the step of 24.86 ms and the holes that `F` and `S` leave |
| `ls2_commands.jsonl` | units `G`, `B`, `N`, zero `Z`, rate `S` |
| `ls2_zero.jsonl` | `Z` under load and without it: the reading jumps, the sum stays |
| `ls2_modes.jsonl` | `H`, `P`, `X`, `Y`: the screen freezes, the stream does not |
| `ls2_buttons.jsonl` | the buttons of the device, switching off and on, 145 s with breaks |
| `ls2_restart.jsonl` | the stream goes on after a break without `E` |
| `ls2_backlog.jsonl` | the burst right after a connection: units change inside it, frames cut between notifications |
| `ls2_under_load.jsonl` | switched off and on under a weight |
| `ls2_release.jsonl` | sudden releases at 10 Hz: 6 samples from 90 to 10 % |
| `ls2_peaks.jsonl` | jerks and releases by hand at 40 Hz, up to 0.41 kN |
| `ls2_readlog.jsonl` | `R00`, `R01` over Bluetooth: no answer |
| `ls2_usb.jsonl` | the cable: capacity frames only, `R00` and `R01` unanswered |

The forces are small, up to 0.45 kN. These files show how the device talks, not how exact it is.

`tests/parse.js` reads them all. Overload frames in the tests are made up: no real one was ever captured.

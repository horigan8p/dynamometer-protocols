"""LineScale по USB (CH340, у LS2 9600 бод): та же запись, что у ls.py.

  python -X utf8 tools/usb.py "A wait:5 E wait:1 R00 wait:3" --port COM5 --out запись.jsonl

A, E и чтение журнала Rxy прибор не меняют; остальное требует --allow.
Нужен пакет pyserial. Каждая строка файла: t, dir (rx/tx), hex.
"""
import argparse
import json
import re
import sys
import time

import serial


def packet(cmd):
    body = cmd.encode("ascii") + b"\r\n"
    return body + bytes([sum(body) & 0xFF])


def main():
    p = argparse.ArgumentParser()
    p.add_argument("steps")
    p.add_argument("--port", default="COM5")
    p.add_argument("--baud", type=int, default=9600)
    p.add_argument("--out")
    p.add_argument("--allow", action="store_true")
    a = p.parse_args()
    steps = a.steps.split()
    risky = [s for s in steps if not re.fullmatch(r"wait:[\d.]+|A|E|R\d\d", s)]
    if risky and not a.allow:
        sys.exit(f"команды {risky} меняют прибор: нужен --allow")
    s = serial.Serial()
    s.port, s.baudrate, s.timeout = a.port, a.baud, 0.005
    s.dtr = s.rts = False  # линии сброса и загрузчика не трогаем
    s.open()
    t0, rows = time.perf_counter(), []

    def now():
        return round(time.perf_counter() - t0, 6)

    try:
        for step in steps:
            if step.startswith("wait:"):
                end = time.perf_counter() + float(step[5:])
                while time.perf_counter() < end:
                    b = s.read(4096)
                    if b:
                        rows.append({"t": now(), "dir": "rx", "hex": b.hex()})
            else:
                rows.append({"t": now(), "dir": "tx", "hex": packet(step).hex(), "cmd": step})
                s.write(packet(step))
    finally:
        s.close()
        if a.out:
            with open(a.out, "w", encoding="utf-8", newline="\n") as f:
                f.writelines(json.dumps(r) + "\n" for r in rows)
    buf, cmd = b"", "до команд"
    for r in rows + [{"dir": "tx", "cmd": ""}]:
        if r["dir"] == "tx":
            print(f"{cmd}: {len(buf)} байт {buf[:120]!r}{' … ' + repr(buf[-60:]) if len(buf) > 180 else ''}")
            buf, cmd = b"", f"{r.get('t', '')} {r['cmd']}"
        else:
            buf += bytes.fromhex(r["hex"])


main()

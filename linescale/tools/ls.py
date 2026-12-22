"""LineScale по BLE с компьютера: поиск, сервисы, запись сырых пакетов, команды.

  python -X utf8 ls.py scan
  python -X utf8 ls.py gatt
  python -X utf8 ls.py run "wait:2 A wait:15 E wait:1" --out запись.jsonl

Шаги run: wait:<с> - слушать; остальное - команда прибору (A, E, S, R00 ...).
A и E включают и выключают передачу. Всё прочее меняет настройки или просит
память, поэтому требует флага --allow. Нужен пакет bleak.
Каждая строка файла: t - секунды от старта (часы ПК), dir - rx/tx, hex - байты.
"""
import argparse
import asyncio
import json
import sys
import time

from bleak import BleakClient, BleakScanner

SERVICE = "00001000-0000-1000-8000-00805f9b34fb"
RX = "00001001-0000-1000-8000-00805f9b34fb"  # сюда пишем команды
TX = "00001002-0000-1000-8000-00805f9b34fb"  # отсюда приходят уведомления
SAFE = {"A", "E"}


def packet(cmd):
    body = cmd.encode("ascii") + b"\r\n"
    return body + bytes([sum(body) & 0xFF])


async def find():
    dev = await BleakScanner.find_device_by_filter(
        lambda d, adv: SERVICE in adv.service_uuids, timeout=10)
    if not dev:
        sys.exit("LineScale не найден: включите прибор и закройте родное приложение")
    return dev


async def gatt(client):
    print("mtu", client.mtu_size)
    for s in client.services:
        print(s.uuid, s.description)
        for c in s.characteristics:
            val = ""
            if "read" in c.properties:
                try:
                    raw = bytes(await client.read_gatt_char(c))
                    val = f"{raw.hex()} {raw!r}"
                except Exception as e:
                    val = f"не читается: {e}"
            print("  ", c.uuid, ",".join(c.properties), val)


async def run(client, steps, out):
    t0 = time.perf_counter()
    rows = []

    def add(direction, data, **extra):
        rows.append({"t": round(time.perf_counter() - t0, 6), "dir": direction,
                     "hex": bytes(data).hex(), **extra})

    await client.start_notify(TX, lambda _, data: add("rx", data))
    props = client.services.get_characteristic(RX).properties
    with_response = "write" in props
    try:
        for step in steps:
            if step.startswith("wait:"):
                await asyncio.sleep(float(step[5:]))
            else:
                add("tx", packet(step), cmd=step)
                await client.write_gatt_char(RX, packet(step), response=with_response)
                add("ack", b"", cmd=step)
    finally:
        if out:
            with open(out, "w", encoding="utf-8", newline="\n") as f:
                f.writelines(json.dumps(r) + "\n" for r in rows)
    return rows


def show(rows):
    last = None
    n = 0
    for r in rows:
        if r["dir"] != "rx":
            print(f"{r['t']:9.3f} {r['dir']} {r.get('cmd', '')}")
            n = 0
            continue
        n += 1
        raw = bytes.fromhex(r["hex"])
        if n <= 3 or (raw[7:8] + raw[14:17]) != last:
            print(f"{r['t']:9.3f} rx {len(raw)} {raw!r}")
        last = raw[7:8] + raw[14:17]
    rx = [r["t"] for r in rows if r["dir"] == "rx"]
    if len(rx) > 1:
        print(f"уведомлений {len(rx)}, в среднем {(len(rx) - 1) / (rx[-1] - rx[0]):.3f} в секунду")


async def main():
    p = argparse.ArgumentParser()
    p.add_argument("mode", choices=["scan", "gatt", "run"])
    p.add_argument("steps", nargs="?", default="wait:2 A wait:15 E wait:1")
    p.add_argument("--out")
    p.add_argument("--allow", action="store_true", help="разрешить команды, меняющие прибор")
    a = p.parse_args()
    steps = a.steps.split()
    risky = [s for s in steps if not s.startswith("wait:") and s not in SAFE]
    if a.mode == "run" and risky and not a.allow:
        sys.exit(f"команды {risky} меняют прибор или читают память: нужен --allow")
    dev = await find()
    print("найден", dev.name)
    if a.mode == "scan":
        return
    t = time.perf_counter()
    async with BleakClient(dev) as client:
        print(f"подключение {time.perf_counter() - t:.2f} с")
        if a.mode == "gatt":
            await gatt(client)
        else:
            show(await run(client, steps, a.out))


asyncio.run(main())

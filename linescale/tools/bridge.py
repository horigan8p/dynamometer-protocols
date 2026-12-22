"""Мост BLE для tools/live.js: те же open/reopen/write/read/close, что нужны в Android.

Строки JSON. На вход: {"id":1,"op":"write","hex":"..."}; на выход ответы
{"id":1,"ok":...} и события {"ev":"data","t":мс,"hex":"..."}, {"ev":"close"}.
close и drop одинаковы; drop вызывает проверка, чтобы изобразить обрыв.
"""
import asyncio
import json
import sys
import threading
import time

from bleak import BleakClient, BleakScanner

BASE = "0000{}-0000-1000-8000-00805f9b34fb"


def say(**o):
    sys.stdout.write(json.dumps(o) + "\n")
    sys.stdout.flush()


async def main():
    loop, inbox, client, dev = asyncio.get_running_loop(), asyncio.Queue(), None, None
    name = []

    async def link():
        c = BleakClient(dev, disconnected_callback=lambda _: say(ev="close"))
        await c.connect()
        await c.start_notify(BASE.format("1002"), lambda _, b: say(
            ev="data", t=time.perf_counter() * 1000, hex=bytes(b).hex()))
        return c

    def feed():
        for line in sys.stdin:
            loop.call_soon_threadsafe(inbox.put_nowait, line)
        loop.call_soon_threadsafe(inbox.put_nowait, None)

    threading.Thread(target=feed, daemon=True).start()
    while (line := await inbox.get()) is not None:
        q = json.loads(line)
        try:
            res = None
            if q["op"] == "open":
                def match(d, adv):
                    if BASE.format("1000") not in adv.service_uuids:
                        return False
                    name.append(adv.local_name or d.name)
                    return True

                dev = await BleakScanner.find_device_by_filter(match, timeout=10)
                if not dev:
                    raise RuntimeError("прибор не найден")
                client = await link()
                gap = bytes(await client.read_gatt_char(BASE.format("2a00")))
                res = {"name": name[-1] or gap.decode("ascii", "replace"), "id": dev.address}
            elif q["op"] == "reopen":
                client = await link()
            elif q["op"] == "write":
                await client.write_gatt_char(BASE.format("1001"), bytes.fromhex(q["hex"]), response=True)
            elif q["op"] == "read":
                res = bytes(await client.read_gatt_char(BASE.format(q["uuid"]))).decode("ascii", "replace")
            elif q["op"] in ("close", "drop"):
                await client.disconnect()
            say(id=q["id"], ok=res)
        except Exception as e:
            say(id=q["id"], err=str(e) or type(e).__name__)
    if client and client.is_connected:
        await client.disconnect()


asyncio.run(main())

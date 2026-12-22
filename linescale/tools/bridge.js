// Транспорт для linescale.js на компьютере: запускает bridge.py и говорит с ним.
"use strict";
const { spawn } = require("child_process"), path = require("path");

function bridge() {
  const p = spawn("python", ["-B", "-X", "utf8", path.join(__dirname, "bridge.py")], { stdio: ["pipe", "pipe", "inherit"] });
  const wait = new Map(); let id = 0, tail = "", onData, onClose;
  p.stdout.setEncoding("utf8");
  p.stdout.on("data", (s) => {
    const lines = (tail + s).split("\n"); tail = lines.pop();
    for (const l of lines) {
      const m = JSON.parse(l);
      if (m.ev === "data") onData(Uint8Array.from(Buffer.from(m.hex, "hex")), m.t);
      else if (m.ev === "close") onClose();
      else { const w = wait.get(m.id); wait.delete(m.id); m.err ? w[1](new Error(m.err)) : w[0](m.ok); }
    }
  });
  p.on("exit", () => { for (const w of wait.values()) w[1](new Error("мост закрылся")); });
  const call = (o) => new Promise((a, b) => { wait.set(++id, [a, b]); p.stdin.write(JSON.stringify({ id, ...o }) + "\n"); });
  return {
    open(d, c) { onData = d; onClose = c; return call({ op: "open" }); },
    reopen: () => call({ op: "reopen" }),
    drop: () => call({ op: "drop" }),
    write: (b) => call({ op: "write", hex: Buffer.from(b).toString("hex") }),
    read: (uuid) => call({ op: "read", uuid }),
    close: () => call({ op: "close" }),
    end: () => p.stdin.end(),
  };
}

module.exports = bridge;

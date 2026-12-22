"use strict";
/* What must not be published here: addresses of real devices, mail, paths of somebody's computer. Also dead links between the files. */
const fs = require("fs"), path = require("path"), ROOT = path.join(__dirname, ".."), bad = [];
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => ([".git", "node_modules", "__pycache__"].includes(e.name) ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const MADE_UP = /^(112233445566|AABBCCDDEEFF|00000000[0-9A-F]{4}|(?:AABBCC|445566))$/;
for (const f of walk(ROOT)) {
  const name = path.relative(ROOT, f).replace(/\\/g, "/"), s = fs.readFileSync(f, "utf8"), say = (what) => bad.push(name + ": " + what);
  if (!name.endsWith(".jsonl")) for (const m of s.matchAll(/(?<![0-9A-Za-z-])(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}(?![0-9A-Za-z-])|(?<![0-9A-Za-z-])[0-9A-F]{12}(?![0-9A-Za-z-])/g)) if (!MADE_UP.test(m[0].replace(/[:-]/g, "").toUpperCase())) say("looks like the address of a device: " + m[0]);
  if (name.endsWith(".jsonl")) { const b = Buffer.concat(s.trim().split("\n").map((l) => JSON.parse(l)).filter((r) => r.dir === "rx").map((r) => Buffer.from(r.hex, "hex"))).toString("latin1").replace(/[ROCHP][0-9. -]{6}[NZ][0-9. -]{6}.[NGB][SFMQ]\d\d\r/gs, ""); if (b) say("bytes that are not frames: " + JSON.stringify(b.slice(0, 40))); }
  for (const m of s.matchAll(/[\w.+-]+@[\w-]+\.[a-z]{2,}|[A-Z]:[\\/]Users[\\/]\S*|\/home\/\w+/g)) say(m[0]);
  if (name.endsWith(".md")) {
    const slug = (h) => h.trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, "").replace(/ /g, "-"), heads = (t) => [...t.matchAll(/^#+ (.*)$/gm)].map((m) => slug(m[1]));
    for (const m of s.matchAll(/\]\((?!https?:)([^)#]*)(?:#([^)]*))?\)/g)) { const to = m[1] ? path.join(path.dirname(f), m[1]) : f; if (!fs.existsSync(to)) say("dead link " + m[0]); else if (m[2] && !heads(fs.readFileSync(to, "utf8")).includes(decodeURIComponent(m[2]))) say("no such heading " + m[0]); }
  }
}
for (const b of bad) console.log("BAD  " + b); console.log(bad.length ? bad.length + " bad" : "nothing private, all links between the files work"); process.exit(bad.length ? 1 : 0);

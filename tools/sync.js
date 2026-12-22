"use strict";
/* Copies the modules, tests, tools and captures from the calculator, where they are developed.
     node tools/sync.js [path to highline-calc]           copy, then say which descriptions are behind
     node tools/sync.js --check [path]                    change nothing, exit 1 if anything is behind
     node tools/sync.js --described [path]                the descriptions here were brought up to date by hand: remember that
   The descriptions are not copied: there they are working notes in Russian, here they are rewritten for everybody.
   tools/source.json holds the hashes of the notes each description was last checked against. */
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const ROOT = path.join(__dirname, ".."), args = process.argv.slice(2), check = args.includes("--check"), described = args.includes("--described");
const FROM = path.join(path.resolve(args.find((a) => !a.startsWith("--")) || path.join(ROOT, "..", "highline-calc")), "calc", "app"), MARKS = path.join(__dirname, "source.json");
const NOTES = ["linescale/PROTOCOL.md", "linescale/CAPABILITIES.md", "enforcer/PROTOCOL.md"];
const walk = (d) => fs.readdirSync(path.join(FROM, d), { withFileTypes: true }).flatMap((e) => (e.name === "__pycache__" ? [] : e.isDirectory() ? walk(d + "/" + e.name) : [d + "/" + e.name]));
const text = (f) => fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n"), sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
if (!fs.existsSync(FROM)) { console.error("no source project at " + FROM); process.exit(2); }
let behind = 0; const files = ["linescale", "enforcer"].flatMap(walk).filter((f) => /\.(js|py|jsonl)$/.test(f));
for (const f of files) {
  const to = path.join(ROOT, f), s = text(path.join(FROM, f)); if (fs.existsSync(to) && text(to) === s) continue;
  if (check) { behind++; console.log("behind: " + f); } else { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, s); console.log("copied: " + f); }
}
const known = fs.existsSync(MARKS) ? JSON.parse(text(MARKS)) : {}, now = Object.fromEntries(NOTES.map((f) => [f, sha(text(path.join(FROM, f)))]));
if (described) { fs.writeFileSync(MARKS, JSON.stringify(now, null, 1) + "\n"); console.log("the descriptions are marked as up to date"); }
else for (const f of NOTES) if (known[f] !== now[f]) { behind++; console.log("the notes have changed, bring the description up to date: " + f); }
console.log(behind ? behind + " behind" : "up to date"); process.exit(check && behind ? 1 : 0);

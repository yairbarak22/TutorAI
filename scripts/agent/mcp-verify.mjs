// Drives `tutorai mcp` over stdio against the connections on this computer (read-only), with TUTORAI_MCP=on.
// Prints counts and timings only, never names or content. Usage: node scripts/agent/mcp-verify.mjs <path to the tutorai binary>
import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
const keptFiles = [];
const bin = process.argv[2];
const child = spawn(bin, ["mcp"], { env: { ...process.env, TUTORAI_MCP: "on" }, stdio: ["pipe", "pipe", "pipe"] });
let buf = ""; const waiting = new Map(); let errBytes = 0; let nonJson = 0;
child.stderr.on("data", (d) => (errBytes += d.length));
child.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line.trim()) continue; try { const m = JSON.parse(line); waiting.get(m.id)?.(m); } catch { nonJson++; } } });
let id = 0;
const rpc = (method, params) => new Promise((res) => { const n = ++id; waiting.set(n, res); child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n"); });
const call = async (name, args = {}) => { const t0 = Date.now(); const m = await rpc("tools/call", { name, arguments: args }); return { ms: Date.now() - t0, err: m.result?.isError, text: m.result?.content?.[0]?.text ?? JSON.stringify(m.error) }; };
const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "verify", version: "1" } });
console.log("server", init.result.serverInfo.version, "protocol", init.result.protocolVersion);
const lc = await call("list_courses");
if (lc.err) { console.log("list_courses ERROR:", lc.text); process.exit(1); }
const { courses, problems } = JSON.parse(lc.text);
const by = (s) => courses.filter((c) => c.source === s);
console.log(`list_courses ${lc.ms}ms: Moodle ${by("Moodle").length}, Piazza ${by("Piazza").length}, problems ${problems?.length ?? 0}${problems ? " -> " + problems.map((p) => p.replace(/^[^:]*:/, "<site>:")).join(" | ") : ""}`);
async function sample(source, pick) {
  for (const c of pick) {
    const lf = await call("list_files", { course: c.course });
    if (lf.err) { console.log(`${source} list_files ERROR: ${lf.text}`); continue; }
    const files = JSON.parse(lf.text).files; const readable = files.filter((f) => f.readable);
    console.log(`${source} list_files ${lf.ms}ms: ${files.length} files, ${readable.length} readable`);
    if (!readable.length) continue;
    const kinds = ["pdf", "pptx", "docx"]; let done = 0;
    for (const k of kinds) {
      const f = readable.filter((x) => x.name.toLowerCase().endsWith("." + k)).sort((a, b) => (a.sizeBytes ?? 0) - (b.sizeBytes ?? 0))[0];
      if (!f) continue;
      const rf = await call("read_file", { course: c.course, file: f.file });
      const head = rf.text.split("\n---\n")[0].split("\n").slice(1).join(" / ");
      console.log(`${source} read_file .${k} (${f.sizeBytes ? Math.round(f.sizeBytes / 1024) + " KB" : "size unknown"}) ${rf.ms}ms: ${rf.err ? "ERROR " + rf.text : head}`);
      if (!rf.err) { const again = await call("read_file", { course: c.course, file: f.file }); console.log(`  again (cached): ${again.ms}ms`); done++; }
      const gf = await call("get_file", { course: c.course, file: f.file });
      const saved = /^Saved: (.+)$/m.exec(gf.text)?.[1];
      const again = saved ? await call("get_file", { course: c.course, file: f.file }) : null;
      console.log(`${source} get_file .${k} ${gf.ms}ms: ${gf.err ? "ERROR " + gf.text : saved && existsSync(saved) ? `saved, ${statSync(saved).size} bytes, under Claude/: ${saved.includes("/Claude/")}, again ${again.ms}ms` : "NOT SAVED"}`);
      if (saved) keptFiles.push(saved);
    }
    if (done) return c;
  }
}
const active = (list) => list.filter((c) => !c.hidden && c.active !== false && c.current !== false);
console.log(`current Moodle courses: ${by("Moodle").filter((c) => c.current).length} of ${by("Moodle").length}`);
const m = await sample("Moodle", active(by("Moodle")).slice(0, 4));
let transcripts = 0;
for (const c of active(by("Moodle")).slice(0, 6)) {
  const lr = await call("list_recordings", { course: c.course });
  if (lr.err) { console.log("list_recordings:", lr.text); continue; }
  const recs = JSON.parse(lr.text).recordings; const withT = recs.filter((r) => r.transcript);
  console.log(`list_recordings ${lr.ms}ms: ${recs.length}, with transcript ${withT.length}`);
  if (withT[0]) { const rt = await call("read_file", { course: c.course, file: withT[0].file }); console.log(`transcript ${rt.ms}ms: ${rt.err ? "ERROR " + rt.text : rt.text.split("\n")[1]}`); transcripts++; break; }
}
const ld = await call("list_deadlines");
if (ld.err) console.log("list_deadlines ERROR", ld.text);
else { const j = JSON.parse(ld.text); console.log(`list_deadlines ${ld.ms}ms: ${j.deadlines.length} items, ${Math.round(ld.text.length / 1024)} KB, past left out ${j.pastLeftOut ?? 0}, courses not checked ${j.coursesNotChecked ?? 0}`); }
await sample("Piazza", active(by("Piazza")).slice(0, 3));
child.stdin.end();
await new Promise((r) => child.on("close", r));
console.log(`files kept by get_file: ${keptFiles.length} (left in the data folder under Claude/)`);
console.log(`stdout non-JSON lines: ${nonJson}; stderr bytes: ${errBytes}`);

// A stand-in for the way Claude Desktop runs a "node" extension: in its built-in Node, where the
// real stdin is closed and `process.stdin` / `process.stdout` are stand-ins fed by messages
// (docs/rfc-mcp.md M7). Usage: node claude-desktop-host.cjs <launcher.js> <expected answers>
// It sends the lines in HOST_LINES (JSON array), and prints what the launcher wrote as JSON on the real stdout.
const fs = require("node:fs");
const { Readable } = require("node:stream");

const [launcher, expected] = process.argv.slice(2);
let written = "";
process.stdout.write = (chunk, a, b) => {
  written += String(chunk);
  const done = typeof a === "function" ? a : b;
  if (done) process.nextTick(done);
  return true;
};
const stdin = new Readable({ read() {} });
for (const m of ["read", "push", "unshift", "pause", "resume", "pipe", "unpipe", "on", "once", "removeListener", "removeAllListeners", "setEncoding", "destroy", "isPaused"]) process.stdin[m] = stdin[m].bind(stdin);

const report = (why) => {
  fs.writeSync(1, JSON.stringify({ why, lines: written.split("\n").filter(Boolean) }));
  realExit(0);
};
// The launcher exits when TutorAI does: report what was written until then.
const realExit = process.exit.bind(process);
process.exit = (code) => report(`launcher exited ${code}`);
require(launcher);
for (const line of JSON.parse(process.env.HOST_LINES)) stdin.push(`${line}\n`);
const poll = setInterval(() => {
  if (written.split("\n").filter(Boolean).length >= Number(expected)) {
    clearInterval(poll);
    report("answered");
  }
}, 20);
setTimeout(() => report("timeout"), 20000);

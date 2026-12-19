import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";
import { isSea, selfCommand, VERSION } from "../lifecycle.ts";
import { openPath } from "../open-path.ts";
import { installedBinary } from "../paths.ts";
import { MCP_NAME, MCP_TITLE, mcpDir } from "./names.ts";
import type { Tool } from "./protocol.ts";

/**
 * The file that installs TutorAI in Claude Desktop in one click (docs/rfc-mcp.md D9): an MCP
 * bundle (`.mcpb`, a zip) with a manifest and a tiny launcher. Claude Desktop runs the launcher
 * with its own Node.js; the launcher starts the installed `tutorai mcp` and passes stdin and
 * stdout through. Nothing in the bundle is secret, and it never needs an update: TutorAI's own
 * updater replaces the program it points to.
 */

export const BUNDLE_NAME = "TutorAI.mcpb";

export function bundleManifest(version: string, tools: Pick<Tool, "name" | "description">[]) {
  return {
    manifest_version: "0.3",
    name: MCP_NAME,
    display_name: MCP_TITLE,
    version,
    description: "Read your own university Moodle and Piazza from Claude: courses, files, lecture transcripts, deadlines, grades, forums and more. Read-only until you turn on actions in TutorAI.",
    long_description:
      "Uses the Moodle and Piazza connections you already made in TutorAI on this computer. Claude can list your courses, files, lecture recordings and deadlines, and read the text of a file or a transcript. It cannot change anything on Piazza. On Moodle it changes something (a calendar event, a group choice, a message to course staff, a forum post, a file handed in) only after you turn on Actions in Moodle in TutorAI's Settings, and Claude asks you before each one. What Claude reads is sent to Anthropic under your Claude account, like anything else in a conversation. Turn the connection off at any time in TutorAI's Settings.",
    author: { name: "TutorAI", url: "https://github.com/yairbarak22/TutorAI" },
    homepage: "https://yairbarak22.github.io/TutorAI/",
    license: "Apache-2.0",
    server: { type: "node", entry_point: "server/index.js", mcp_config: { command: "node", args: ["${__dirname}/server/index.js"], env: {} } },
    tools: tools.map((t) => ({ name: t.name, description: t.description })),
    compatibility: { platforms: ["darwin", "win32", "linux"] },
  };
}

/**
 * The launcher: plain CommonJS, no dependencies. `command` is this installation of TutorAI.
 *
 * It copies the messages itself instead of letting TutorAI inherit its stdin and stdout: Claude
 * Desktop runs the launcher in its built-in Node, where `process.stdin` and `process.stdout` are
 * stand-ins fed by messages and the real stdin is closed. A child that inherited that would see
 * its input end at once and exit (docs/rfc-mcp.md M7).
 */
export function bundleLauncher(command: { file: string; args: string[] }): string {
  return `// Starts the TutorAI installed on this computer as a local MCP server (tutorai mcp)
// and copies the messages between Claude and it. Made by TutorAI; see docs/rfc-mcp.md.
const { spawn } = require("node:child_process");
const child = spawn(${JSON.stringify(command.file)}, ${JSON.stringify([...command.args, "mcp"])}, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
child.on("error", (e) => {
  console.error("TutorAI could not be started (" + e.message + "). Is TutorAI still installed? Connect again from TutorAI's Settings.");
  process.exit(1);
});
child.stdin.on("error", () => {}); // TutorAI has already stopped
process.stdin.on("data", (chunk) => child.stdin.write(chunk));
process.stdin.on("end", () => child.stdin.end());
// As text, so a letter is never cut in two between chunks.
child.stdout.setEncoding("utf8");
child.stdout.on("data", (text) => process.stdout.write(text));
child.stderr.setEncoding("utf8");
child.stderr.on("data", (text) => process.stderr.write(text));
child.on("exit", (code) => process.exit(code === null ? 1 : code));
process.on("exit", () => child.kill());
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
`;
}

/**
 * The program the launcher starts. An installed TutorAI is named by where the installers put it,
 * which stays the same across updates; a source checkout by node and its script.
 */
export function launchCommand(): { file: string; args: string[] } {
  if (!isSea()) return selfCommand();
  const installed = installedBinary();
  return { file: existsSync(installed) ? installed : process.execPath, args: [] };
}

export async function buildBundle(tools: Pick<Tool, "name" | "description">[], command = launchCommand(), version = VERSION): Promise<Buffer> {
  const zip = new JSZip();
  // A fixed date, so the same TutorAI always writes the same file.
  const date = new Date("2026-01-01T00:00:00Z");
  zip.file("manifest.json", `${JSON.stringify(bundleManifest(version, tools), null, 2)}\n`, { date });
  zip.file("server/index.js", bundleLauncher(command), { date });
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

/** Writes the bundle into TutorAI's own folder and returns its path. */
export async function writeBundle(tools: Pick<Tool, "name" | "description">[]): Promise<string> {
  const dir = mcpDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, BUNDLE_NAME);
  await writeFile(file, await buildBundle(tools));
  return file;
}

/** Hands the bundle to the computer's default app for it: Claude Desktop, which shows its own install dialog. */
export async function openBundle(tools: Pick<Tool, "name" | "description">[]): Promise<void> {
  openPath(await writeBundle(tools), false);
}

/** A best guess, for the hint under the button only: is Claude Desktop on this computer? */
export function claudeDesktopFound(home = homedir()): boolean {
  if (process.platform === "darwin") return existsSync("/Applications/Claude.app") || existsSync(join(home, "Applications", "Claude.app"));
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA || join(home, "AppData", "Local");
    const roaming = process.env.APPDATA || join(home, "AppData", "Roaming");
    return existsSync(join(local, "AnthropicClaude")) || existsSync(join(roaming, "Claude"));
  }
  return existsSync(join(home, ".config", "Claude"));
}

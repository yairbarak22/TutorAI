import { existsSync, readdirSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { launchCommand } from "./bundle.ts";
import { MCP_CLIENT_ENV, MCP_NAME } from "./names.ts";

/**
 * The ChatGPT app for Mac and Windows runs local MCP servers listed in Codex's settings file,
 * `~/.codex/config.toml`, for its regular chats and for Codex (docs/rfc-mcp.md M9, D11).
 * Connecting adds one table, `[mcp_servers.tutorai]`, that starts `tutorai mcp`; disconnecting
 * removes it. Nothing else in the file is touched, and nothing else in the folder is read: the
 * ChatGPT sign-in next to it (`auth.json`) is never opened.
 */

const HEADER = `[mcp_servers.${MCP_NAME}]`;

/** `CODEX_HOME` is Codex's own override; tests point it at a temporary folder. */
export const codexConfigPath = (home = homedir()) => join(process.env.CODEX_HOME || join(home, ".codex"), "config.toml");

/** True for TutorAI's table and for any sub-table of it, like `[mcp_servers.tutorai.env]`. */
function isOurs(header: string): boolean {
  const h = header.replace(/\s+/g, "");
  return h === HEADER || h.startsWith(`${HEADER.slice(0, -1)}.`);
}

/** A table header line, `[a.b]` or `[[a.b]]`, and not a line inside a multi-line array. */
const isHeader = (line: string) => /^\s*\[\[?[^[\]=,]+\]\]?\s*(#.*)?$/.test(line);

/** The file without TutorAI's table, comments and other tables exactly as they were. */
export function withoutTutorai(text: string): string {
  const out: string[] = [];
  let skip = false;
  for (const line of text.split(/\r?\n/)) {
    if (isHeader(line)) skip = isOurs(line.trim());
    if (!skip) out.push(line);
  }
  return `${out.join("\n").replace(/\n+$/, "")}\n`.replace(/^\n$/, "");
}

/** TutorAI's table. JSON strings are valid TOML basic strings, so a Windows path is quoted safely. */
export function tutoraiTable(command = launchCommand()): string {
  return [
    HEADER,
    `command = ${JSON.stringify(command.file)}`,
    `args = ${JSON.stringify([...command.args, "mcp"])}`,
    // Tells `tutorai mcp` it serves ChatGPT, so turning Claude off doesn't turn ChatGPT off (D11).
    `env = { ${MCP_CLIENT_ENV} = "chatgpt" }`,
    "startup_timeout_sec = 30",
    "",
  ].join("\n");
}

export function withTutorai(text: string, command = launchCommand()): string {
  const rest = withoutTutorai(text);
  return `${rest}${rest ? "\n" : ""}${tutoraiTable(command)}`;
}

export const hasTutorai = (text: string) => text.split(/\r?\n/).some((l) => isHeader(l) && l.trim().replace(/\s+/g, "") === HEADER);

async function read(file: string): Promise<string> {
  try {
    return await readFile(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw e;
  }
}

/** Written next to the file and renamed over it, so ChatGPT never reads half a file. */
async function write(file: string, text: string) {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.tutorai-${process.pid}.tmp`;
  await writeFile(tmp, text, { mode: 0o600 });
  await rename(tmp, file);
}

export async function chatgptConnected(file = codexConfigPath()): Promise<boolean> {
  return hasTutorai(await read(file));
}

export async function connectChatgpt(file = codexConfigPath(), command = launchCommand()): Promise<void> {
  const text = await read(file);
  const next = withTutorai(text, command);
  if (next !== text) await write(file, next);
}

export async function disconnectChatgpt(file = codexConfigPath()): Promise<void> {
  const text = await read(file);
  if (!hasTutorai(text)) return;
  await write(file, withoutTutorai(text));
}

/** A best guess, for the hint under the button only: is the ChatGPT app on this computer? */
export function chatgptDesktopFound(home = homedir()): boolean {
  if (process.platform === "darwin") return existsSync("/Applications/ChatGPT.app") || existsSync(join(home, "Applications", "ChatGPT.app"));
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA || join(home, "AppData", "Local");
    try {
      if (readdirSync(join(local, "Packages")).some((d) => d.startsWith("OpenAI.ChatGPT"))) return true;
    } catch {
      // no Store apps folder
    }
    return existsSync(join(local, "Programs", "ChatGPT"));
  }
  return false; // no ChatGPT app for Linux
}

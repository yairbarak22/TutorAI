import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { mcpDir } from "./names.ts";

/**
 * The log of what Claude or ChatGPT changed in Moodle (docs/rfc-mcp-write.md D8): one line per
 * action with the time, the tool and the ids it acted on. Never the text of a message or a post,
 * never a token. The hourly limits (D7) are counted from it, so restarting does not reset them.
 */

export interface ActionEntry {
  /** Unix milliseconds. */
  at: number;
  tool: string;
  site: string;
  /** The ids the action was given, as the tools name them ("moodle:12@…", "assign:7"). */
  target: string;
}

export interface ActionLog {
  add(entry: ActionEntry): Promise<void>;
  since(ms: number): Promise<ActionEntry[]>;
}

const KEEP_LINES = 500;
const TRIM_AT = 1000;

export function fileActionLog(path = join(mcpDir(), "actions.jsonl")): ActionLog {
  const read = async (): Promise<ActionEntry[]> => {
    const text = await readFile(path, "utf8").catch(() => "");
    const out: ActionEntry[] = [];
    for (const line of text.split("\n")) {
      if (!line) continue;
      try {
        const e = JSON.parse(line) as ActionEntry;
        if (typeof e.at === "number" && typeof e.tool === "string") out.push(e);
      } catch {
        /* a line cut short by a crash */
      }
    }
    return out;
  };
  return {
    async add(entry) {
      await mkdir(mcpDir(), { recursive: true, mode: 0o700 });
      const all = await read();
      if (all.length >= TRIM_AT) await writeFile(path, `${all.slice(-KEEP_LINES).map((e) => JSON.stringify(e)).join("\n")}\n`, { mode: 0o600 });
      await appendFile(path, `${JSON.stringify({ at: entry.at, tool: entry.tool, site: entry.site, target: entry.target.slice(0, 300) })}\n`, { mode: 0o600 });
    },
    since: async (ms) => (await read()).filter((e) => e.at >= ms),
  };
}

import type { Readable, Writable } from "node:stream";

/**
 * The part of the Model Context Protocol a tools-only server needs (docs/rfc-mcp.md D7): JSON-RPC
 * 2.0 over stdin/stdout, one JSON object per line. Written by hand so the binary that holds the
 * Moodle token gains no dependency.
 */

/** Newest first. A client that asks for one of these gets it; any other gets the newest. */
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
/** One message; anything longer is not a tool call. */
const MAX_LINE_BYTES = 1024 * 1024;

/** A failure the model should read and relay (a sign-in that ended, a file that isn't listed). */
export class ToolError extends Error {}

export interface Tool {
  name: string;
  title: string;
  description: string;
  /** JSON Schema of the arguments (an object). */
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[]; additionalProperties: false };
  /**
   * What a call does to Moodle (docs/rfc-mcp-write.md D2): nothing (the default), a change, or a
   * deletion. The client asks the student before a tool that is not read-only.
   */
  effect?: "read" | "write" | "delete";
  run(args: Record<string, unknown>): Promise<string>;
}

export interface McpOptions {
  input: Readable;
  output: Writable;
  name: string;
  title: string;
  version: string;
  instructions: string;
  tools: Tool[];
  /** Called with an unexpected error (never a ToolError). Must not write to `output`. */
  onError?: (e: unknown) => void;
}

type Id = string | number | null;
const isId = (v: unknown): v is string | number => typeof v === "string" || typeof v === "number";

/** Serves until `input` ends. Resolves when every started call has answered. */
export function serveMcp(o: McpOptions): Promise<void> {
  const tools = new Map(o.tools.map((t) => [t.name, t]));
  const running = new Set<Promise<void>>();

  const write = (message: object) => void o.output.write(`${JSON.stringify(message)}\n`);
  const result = (id: Id, value: object) => write({ jsonrpc: "2.0", id, result: value });
  const error = (id: Id, code: number, message: string) => write({ jsonrpc: "2.0", id, error: { code, message } });

  async function call(id: Id, params: unknown) {
    const p = (params ?? {}) as { name?: unknown; arguments?: unknown };
    const tool = typeof p.name === "string" ? tools.get(p.name) : undefined;
    if (!tool) return error(id, -32602, "Unknown tool");
    const args = p.arguments && typeof p.arguments === "object" && !Array.isArray(p.arguments) ? (p.arguments as Record<string, unknown>) : {};
    try {
      result(id, { content: [{ type: "text", text: await tool.run(args) }], isError: false });
    } catch (e) {
      if (!(e instanceof ToolError)) o.onError?.(e);
      // Only a ToolError's own words reach the model: nothing from an unexpected error does.
      result(id, { content: [{ type: "text", text: e instanceof ToolError ? e.message : "TutorAI could not complete this request. Try again; if it keeps failing, open TutorAI and check the Moodle or Piazza connection there." }], isError: true });
    }
  }

  function handle(line: string) {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return error(null, -32700, "Parse error");
    }
    if (!message || typeof message !== "object" || Array.isArray(message)) return error(null, -32600, "Invalid request");
    const m = message as { id?: unknown; method?: unknown; params?: unknown };
    if (typeof m.method !== "string") return; // an answer to something we never asked: ignored
    if (!isId(m.id)) return; // a notification (initialized, cancelled): nothing to answer
    const id = m.id;
    switch (m.method) {
      case "initialize": {
        const asked = (m.params as { protocolVersion?: unknown } | undefined)?.protocolVersion;
        return result(id, {
          protocolVersion: typeof asked === "string" && PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: { name: o.name, title: o.title, version: o.version },
          instructions: o.instructions,
        });
      }
      case "ping":
        return result(id, {});
      case "tools/list":
        return result(id, {
          tools: o.tools.map((t) => ({
            name: t.name,
            title: t.title,
            description: t.description,
            inputSchema: t.inputSchema,
            annotations: { title: t.title, readOnlyHint: !t.effect || t.effect === "read", destructiveHint: t.effect === "delete", idempotentHint: !t.effect || t.effect === "read", openWorldHint: true },
          })),
        });
      case "tools/call": {
        const done: Promise<void> = call(id, m.params).finally(() => running.delete(done));
        running.add(done);
        return;
      }
      default:
        return error(id, -32601, "Method not found");
    }
  }

  return new Promise<void>((resolve) => {
    let buffer = Buffer.alloc(0);
    let skipping = false; // inside a line that was too long
    o.input.on("data", (chunk: Buffer | string) => {
      buffer = Buffer.concat([buffer, typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk]);
      for (;;) {
        const end = buffer.indexOf(0x0a);
        if (end < 0) {
          if (buffer.length > MAX_LINE_BYTES) {
            buffer = Buffer.alloc(0);
            skipping = true;
          }
          return;
        }
        const tooLong = skipping || end > MAX_LINE_BYTES;
        const line = tooLong ? "" : buffer.subarray(0, end).toString("utf8").trim();
        buffer = buffer.subarray(end + 1);
        skipping = false;
        if (tooLong) error(null, -32600, "Invalid request");
        else if (line) handle(line);
      }
    });
    o.input.on("end", () => void Promise.allSettled([...running]).then(() => resolve()));
  });
}

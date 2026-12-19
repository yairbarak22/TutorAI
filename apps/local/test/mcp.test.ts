import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { saveSettings } from "../src/config.ts";
import { DataFolder } from "../src/fs/folder.ts";
import { buildBundle, bundleLauncher, bundleManifest } from "../src/mcp/bundle.ts";
import { chatgptConnected, connectChatgpt, disconnectChatgpt, withTutorai, withoutTutorai } from "../src/mcp/chatgpt.ts";
import { extractText } from "../src/mcp/extract.ts";
import { fileActionLog } from "../src/mcp/actions.ts";
import { keepFile, mcpEnabled, mcpWriteEnabled, readSubmitFile, submitFolder } from "../src/mcp/index.ts";
import { PROTOCOL_VERSIONS, ToolError, serveMcp, type Tool } from "../src/mcp/protocol.ts";
import { STAR_NOTE, fileStarNote, type OnceNote } from "../src/mcp/star.ts";
import { READ_CHARS, createTools, describeTools } from "../src/mcp/tools.ts";
import { noHandler } from "../src/moodle/handler/index.ts";
import { createMoodle, type MoodleService } from "../src/moodle/index.ts";
import { listConnections } from "../src/moodle/tokens.ts";
import { paths } from "../src/paths.ts";
import { createPiazza, type PiazzaService } from "../src/piazza/index.ts";
import { readSession } from "../src/piazza/session.ts";
import { tempEnv } from "./helpers.ts";
import { startMockMoodle, type MockMoodle } from "./mock-moodle.ts";
import { startMockPiazza, type MockPiazza } from "./mock-piazza.ts";

/* ---------------- The protocol ---------------- */

/** Sends lines to a server over in-memory pipes and collects what it answers. */
async function talk(tools: Tool[], lines: string[], onError?: (e: unknown) => void) {
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks: Buffer[] = [];
  output.on("data", (c: Buffer) => chunks.push(c));
  const done = serveMcp({ input, output, name: "tutorai", title: "TutorAI", version: "9.9.9", instructions: "read-only", tools, onError });
  for (const line of lines) input.write(`${line}\n`);
  input.end();
  await done;
  return Buffer.concat(chunks).toString("utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { id: unknown; result?: Record<string, any>; error?: { code: number; message: string } });
}
const rpc = (id: number, method: string, params?: unknown) => JSON.stringify({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });

const echo: Tool = {
  name: "echo",
  title: "Echo",
  description: "Says it back.",
  inputSchema: { type: "object", properties: { text: { type: "string" } }, additionalProperties: false },
  run: async (args) => {
    if (args.text === "refuse") throw new ToolError("Not this one.");
    if (args.text === "crash") throw new Error("secret-detail-in-an-unexpected-error");
    return `you said ${String(args.text)}`;
  },
};

describe("the MCP protocol", () => {
  it("shakes hands with the version the client asked for, and with the newest for one it doesn't know", async () => {
    const [known, unknown] = await talk([echo], [rpc(1, "initialize", { protocolVersion: "2024-11-05", capabilities: {} }), rpc(2, "initialize", { protocolVersion: "1999-01-01" })]);
    expect(known.result).toMatchObject({ protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "tutorai", version: "9.9.9" }, instructions: "read-only" });
    expect(unknown.result!.protocolVersion).toBe(PROTOCOL_VERSIONS[0]);
  });

  it("lists tools as read-only and runs one", async () => {
    const out = await talk([echo], [rpc(1, "tools/list"), rpc(2, "tools/call", { name: "echo", arguments: { text: "שלום" } }), rpc(3, "ping")]);
    // A call answers when it is done; the others at once.
    const [list, call, ping] = [1, 2, 3].map((id) => out.find((m) => m.id === id)!);
    expect(list.result!.tools).toEqual([expect.objectContaining({ name: "echo", inputSchema: echo.inputSchema, annotations: expect.objectContaining({ readOnlyHint: true, destructiveHint: false }) })]);
    expect(call.result).toEqual({ content: [{ type: "text", text: "you said שלום" }], isError: false });
    expect(ping.result).toEqual({});
  });

  it("lists a tool that changes or deletes something as such, so the client asks the student first", async () => {
    const [list] = await talk([{ ...echo, name: "change", effect: "write" }, { ...echo, name: "remove", effect: "delete" }], [rpc(1, "tools/list")]);
    expect(list.result!.tools.map((t: { name: string; annotations: object }) => [t.name, t.annotations])).toEqual([
      ["change", expect.objectContaining({ readOnlyHint: false, destructiveHint: false, idempotentHint: false })],
      ["remove", expect.objectContaining({ readOnlyHint: false, destructiveHint: true, idempotentHint: false })],
    ]);
  });

  it("answers nothing to notifications and survives bad input", async () => {
    const out = await talk([echo], [JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }), "{not json", "[1,2]", rpc(4, "resources/list"), rpc(5, "tools/call", { name: "nope" }), rpc(6, "ping")]);
    expect(out.map((m) => [m.id, m.error?.code ?? "ok"])).toEqual([[null, -32700], [null, -32600], [4, -32601], [5, -32602], [6, "ok"]]);
  });

  it("a tool's own refusal reaches the model; an unexpected error's text does not", async () => {
    const seen: unknown[] = [];
    const out = await talk([echo], [rpc(1, "tools/call", { name: "echo", arguments: { text: "refuse" } }), rpc(2, "tools/call", { name: "echo", arguments: { text: "crash" } })], (e) => seen.push(e));
    const [refused, crashed] = [1, 2].map((id) => out.find((m) => m.id === id)!);
    expect(refused.result).toEqual({ content: [{ type: "text", text: "Not this one." }], isError: true });
    expect(crashed.result!.isError).toBe(true);
    expect(JSON.stringify(crashed)).not.toContain("secret-detail");
    expect(seen).toHaveLength(1);
  });

  it("drops a line that is too long and keeps serving", async () => {
    const out = await talk([echo], [`{"jsonrpc":"2.0","id":1,"method":"ping","pad":"${"x".repeat(1024 * 1024 + 10)}"}`, rpc(2, "ping")]);
    expect(out.map((m) => [m.id, m.error?.code ?? "ok"])).toEqual([[null, -32600], [2, "ok"]]);
  });
});

/* ---------------- The tools, against a mock Moodle and a mock Piazza ---------------- */

let env: ReturnType<typeof tempEnv>;
let moodleMock: MockMoodle;
let piazzaMock: MockPiazza;
let moodle: MoodleService;
let piazza: PiazzaService;
let files: DataFolder;
let tools: Tool[];
let extracted: { name: string; bytes: number }[];
/** What the stand-in reader returns as a file's text. */
let fileText: (name: string) => string;
/** The tools' clock (the mock's courses start in September 2026). */
let toolsNow: number;

const NET = "netcomplexity01";
const run = (name: string, args: Record<string, unknown> = {}) => tools.find((t) => t.name === name)!.run(args);
const refusal = (p: Promise<string>) => p.then(() => "(no error)", (e) => (e instanceof ToolError ? e.message : `unexpected: ${String(e)}`));
const moodleCourse = (id: number) => `moodle:${id}@${moodleMock.base.replace(/^https?:\/\//, "")}`;

async function connectMoodle() {
  const { candidates } = await moodle.resolve("mock");
  const start = await moodle.start(candidates[0].site);
  const passport = new URL(start.launchUrl).searchParams.get("passport")!;
  expect(await moodle.paste(start.pendingId, moodleMock.launchLink(passport))).toEqual({ ok: true });
}

beforeEach(async () => {
  env = tempEnv();
  moodleMock = await startMockMoodle();
  piazzaMock = await startMockPiazza();
  process.env.TUTORAI_TEST = "1";
  process.env.TUTORAI_LOG_STDERR = "0";
  process.env.TUTORAI_MOODLE_ALLOW_LOCAL = "1";
  process.env.TUTORAI_MOODLE_TEST_SITES = JSON.stringify([{ id: "mock", site: moodleMock.base }]);
  process.env.TUTORAI_PIAZZA_ALLOW_LOCAL = "1";
  process.env.TUTORAI_PIAZZA_ORIGIN = piazzaMock.base;
  files = new DataFolder(join(env.root, "mcp-tmp"));
  const folder = async () => files;
  moodle = createMoodle({ version: "9.9.9-test", handlerCommand: [], handler: noHandler, folder, sleep: async () => {} });
  piazza = createPiazza({ version: "9.9.9-test", folder, sleep: async () => {} });
  extracted = [];
  fileText = (name) => `text of ${name}`;
  toolsNow = Date.parse("2026-11-27T10:00:00Z");
  tools = createTools({
    moodle,
    piazza,
    enabled: mcpEnabled,
    files,
    now: () => toolsNow,
    keep: async (path, folder, name) => keepFile(await files.absolute(path), folder, name),
    kept: async (fullPath) => existsSync(fullPath),
    extract: async (name, bytes) => {
      extracted.push({ name, bytes: bytes.length });
      return { text: fileText(name), units: 3, sparse: 0 };
    },
    writeEnabled: mcpWriteEnabled,
    actions: fileActionLog(),
    submitFile: readSubmitFile,
    submitFolder,
  });
  await saveSettings({ mcpEnabled: true });
});

afterEach(async () => {
  await moodle.cleanup();
  await moodleMock.close();
  await piazzaMock.close();
  for (const k of ["TUTORAI_MOODLE_TEST_SITES", "TUTORAI_MOODLE_ALLOW_LOCAL", "TUTORAI_PIAZZA_ORIGIN", "TUTORAI_PIAZZA_ALLOW_LOCAL", "TUTORAI_MCP"]) delete process.env[k];
});

const leftovers = () => {
  const found: string[] = [];
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) (e.isDirectory() ? walk(join(dir, e.name)) : found.push(e.name));
  };
  walk(join(env.root, "mcp-tmp"));
  return found;
};

describe("the tools", () => {
  it("answer nothing while the student's switch is off, and follow it without a restart", async () => {
    await connectMoodle();
    await saveSettings({ mcpEnabled: false });
    for (const t of tools) expect(await refusal(t.run({ course: moodleCourse(101), file: "11:/lecture1.pdf" })), t.name).toContain("turned off in TutorAI");
    await saveSettings({ mcpEnabled: true });
    expect(JSON.parse(await run("list_courses")).courses.length).toBeGreaterThan(0);
    process.env.TUTORAI_MCP = "off";
    expect(await refusal(run("list_courses"))).toContain("turned off in TutorAI");
  });

  it("give the maintainer's request for a GitHub star once, with the first list that has courses", async () => {
    let given = false;
    const withNote = (starNote: OnceNote) => createTools({ moodle, piazza, enabled: mcpEnabled, files, now: () => toolsNow, keep: async () => "", kept: async () => true, extract: async () => ({ text: "", units: 0, sparse: 0 }), writeEnabled: mcpWriteEnabled, actions: fileActionLog(), submitFile: readSubmitFile, submitFolder, starNote });
    const once: OnceNote = { due: async () => !given, given: async () => void (given = true) };
    const list = (ts: Tool[]) => ts.find((t) => t.name === "list_courses")!.run({});
    // Nothing connected: a refusal, and the note is still to come.
    expect(await refusal(list(withNote(once)))).toContain("Neither Moodle nor Piazza is connected");
    expect(given).toBe(false);
    await connectMoodle();
    const first = JSON.parse(await list(withNote(once)));
    expect(first.courses.length).toBeGreaterThan(0);
    expect(first.noteFromTutorAI).toBe(STAR_NOTE);
    expect(STAR_NOTE).toContain("https://github.com/yairbarak22/TutorAI");
    expect(JSON.parse(await list(withNote(once))).noteFromTutorAI).toBeUndefined();
    // A mark that can't be saved: the note is left out, not repeated in every conversation.
    const broken: OnceNote = { due: async () => true, given: async () => { throw new Error("read-only disk"); } };
    expect(JSON.parse(await list(withNote(broken))).noteFromTutorAI).toBeUndefined();
    // The real mark is an empty file in TutorAI's own folder.
    const mark = join(env.root, "star-mark", "star-note-given");
    const file = fileStarNote(mark);
    expect(await file.due()).toBe(true);
    await file.given();
    expect(await file.due()).toBe(false);
    expect(readFileSync(mark, "utf8")).toBe("");
    // The tools the tests use everywhere else have no note at all.
    expect(JSON.parse(await run("list_courses")).noteFromTutorAI).toBeUndefined();
  });

  it("say what to do when nothing is connected", async () => {
    expect(await refusal(run("list_courses"))).toContain("Neither Moodle nor Piazza is connected");
    expect(await refusal(run("list_files", { course: `piazza:${NET}` }))).toContain("Piazza is not connected");
    expect(await refusal(run("list_files", { course: moodleCourse(101) }))).toContain("Moodle is not connected");
    expect(await refusal(run("list_deadlines"))).toContain("Moodle is not connected");
    expect(await refusal(run("list_files", { course: "https://evil.example/x" }))).toContain("not a course id");
  });

  it("list the courses of Moodle and Piazza together", async () => {
    await connectMoodle();
    expect(await piazza.connect(piazzaMock.email, piazzaMock.password)).toEqual({ ok: true });
    const { courses, problems } = JSON.parse(await run("list_courses"));
    expect(problems).toBeUndefined();
    expect(courses).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ course: moodleCourse(101), name: "רשתות תקשורת מחשבים", source: "Moodle" }),
        expect.objectContaining({ course: moodleCourse(102), source: "Moodle" }),
        expect.objectContaining({ course: `piazza:${NET}`, source: "Piazza", active: true }),
      ]),
    );
  });

  it("Moodle: list files, read one in pages, and keep nothing on disk", async () => {
    await connectMoodle();
    const listing = JSON.parse(await run("list_files", { course: moodleCourse(101) }));
    expect(listing.files).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ file: "11:/lecture1.pdf", name: "lecture1.pdf", section: "שבוע 1", readable: true }),
        expect.objectContaining({ name: "data.zip", readable: false }),
      ]),
    );
    expect(listing.notFiles.textPages).toBeGreaterThan(0);

    fileText = () => "א".repeat(READ_CHARS + 500);
    const first = await run("read_file", { course: moodleCourse(101), file: "11:/lecture1.pdf" });
    expect(first).toContain("File: lecture1.pdf");
    expect(first).toContain(`Characters 0-${READ_CHARS} of ${READ_CHARS + 500}`);
    expect(first).toContain(`call read_file again with offset ${READ_CHARS}`);
    const rest = await run("read_file", { course: moodleCourse(101), file: "11:/lecture1.pdf", offset: READ_CHARS });
    expect(rest.split("\n---\n")[1]).toHaveLength(500);
    expect(rest).not.toContain("There is more");
    // One download for both pages, and the downloaded file is gone.
    expect(extracted).toEqual([{ name: "lecture1.pdf", bytes: expect.any(Number) }]);
    expect(leftovers()).toEqual([]);

    expect(await refusal(run("read_file", { course: moodleCourse(101), file: "12:/data.zip" }))).toContain("not a file TutorAI can read");
    expect(await refusal(run("read_file", { course: moodleCourse(101), file: "99:/nothing.pdf" }))).toContain("does not list this");
    expect(await refusal(run("read_file", { course: moodleCourse(999), file: "11:/lecture1.pdf" }))).toContain("does not list this");
  });

  it("hand a file over as a file: saved under Claude in the data folder, by course, and not downloaded twice", async () => {
    await connectMoodle();
    expect(await piazza.connect(piazzaMock.email, piazzaMock.password)).toEqual({ ok: true });
    const saved = (out: string) => /^Saved: (.+)$/m.exec(out)![1];

    const first = await run("get_file", { course: moodleCourse(101), file: "11:/lecture1.pdf" });
    const path = saved(first);
    expect(path.startsWith(join(env.data, "Claude", "רשתות תקשורת מחשבים"))).toBe(true);
    expect(path).toMatch(/[a-f0-9]{10}-lecture1\.pdf$/);
    // The file itself, byte for byte: nothing was read out of it.
    expect(readFileSync(path).toString("latin1")).toContain("%PDF-1.4");
    expect(first).toContain("Name: lecture1.pdf");
    expect(extracted).toEqual([]);
    expect(leftovers()).toEqual([]);

    // Asked again: the same file, without another download.
    const downloads = () => moodleMock.requests.filter((r) => r.path.includes("pluginfile")).length;
    const before = downloads();
    expect(before).toBeGreaterThan(0);
    expect(saved(await run("get_file", { course: moodleCourse(101), file: "11:/lecture1.pdf" }))).toBe(path);
    expect(downloads()).toBe(before);
    // Deleted by the student: fetched again.
    rmSync(path);
    expect(saved(await run("get_file", { course: moodleCourse(101), file: "11:/lecture1.pdf" }))).toBe(path);
    expect(statSync(path).size).toBeGreaterThan(0);

    const fromPiazza = saved(await run("get_file", { course: `piazza:${NET}`, file: "res002" }));
    expect(fromPiazza.startsWith(join(env.data, "Claude", "3967 Complexity & Computation"))).toBe(true);
    expect(fromPiazza).toMatch(/-Lecture 1\.pdf$/);

    expect(await refusal(run("get_file", { course: moodleCourse(101), file: "12:/data.zip" }))).toContain("not a file TutorAI can read");
    expect(await refusal(run("get_file", { course: moodleCourse(101), file: "99:/nothing.pdf" }))).toContain("does not list this");
    // Only the two files asked for are in the folder.
    expect(readdirSync(join(env.data, "Claude")).sort()).toEqual(["3967 Complexity & Computation", "רשתות תקשורת מחשבים"]);
  });

  it("Moodle: recordings, a transcript, and deadlines", async () => {
    await connectMoodle();
    const { recordings } = JSON.parse(await run("list_recordings", { course: moodleCourse(102) }));
    expect(recordings.length).toBeGreaterThan(0);
    const withText = recordings.find((r: { transcript: boolean }) => r.transcript);
    const without = recordings.find((r: { transcript: boolean }) => !r.transcript);
    const text = await run("read_file", { course: moodleCourse(102), file: withText.file });
    expect(text).toContain(`File: `);
    expect(extracted.at(-1)!.name).toMatch(/\.md$/);
    if (without) expect(await refusal(run("read_file", { course: moodleCourse(102), file: without.file }))).toContain("no transcript");
    expect(leftovers()).toEqual([]);

    const all = JSON.parse(await run("list_deadlines", { include_past: true }));
    expect(all.deadlines.length).toBeGreaterThan(0);
    expect(all.deadlines[0]).toEqual(expect.objectContaining({ name: expect.any(String), course: expect.stringMatching(/^moodle:\d+@/), status: expect.any(String) }));
    const one = JSON.parse(await run("list_deadlines", { course: moodleCourse(101) }));
    expect(one.deadlines.every((d: { course: string }) => d.course === moodleCourse(101))).toBe(true);
    expect(await refusal(run("list_recordings", { course: `piazza:${NET}` }))).toContain("no lecture recordings");

    // Years later the same courses are old: they are named in list_courses but not checked for deadlines.
    toolsNow = Date.parse("2029-01-01T00:00:00Z");
    expect(JSON.parse(await run("list_courses")).courses.every((c: { current: boolean }) => c.current === false)).toBe(true);
    expect(JSON.parse(await run("list_deadlines"))).toMatchObject({ deadlines: [], coursesNotChecked: 2 });
    // One course by id is still checked; its long-past deadlines are left out unless asked for.
    const old = JSON.parse(await run("list_deadlines", { course: moodleCourse(101) }));
    expect(old.deadlines).toEqual([]);
    expect(old.pastLeftOut).toBeGreaterThan(0);
  });

  it("Moodle: the student's own grades, live, without other students' data", async () => {
    expect(await refusal(run("list_grades"))).toContain("Moodle is not connected");
    await connectMoodle();
    const totals = JSON.parse(await run("list_grades"));
    expect(totals.courses).toEqual(
      expect.arrayContaining([expect.objectContaining({ course: moodleCourse(101), total: "87.50" }), expect.objectContaining({ course: moodleCourse(102), total: null })]),
    );
    const one = JSON.parse(await run("list_grades", { course: moodleCourse(101) }));
    expect(one.items.map((i: { name: string }) => i.name)).toEqual(["תרגיל 1", "תרגיל 2", "Course total"]);
    expect(one.items[0]).toEqual({ name: "תרגיל 1", type: "assign", grade: "95.00", range: "0–100", percentage: "95.00 %", weight: "20.00 %", feedback: "יפה מאוד\nשימו לב לסעיף 3", graded: expect.any(String) });
    expect(one.items[1]).toEqual({ name: "תרגיל 2", type: "assign", grade: null, range: "0–100" });
    // Nothing about other students reaches Claude.
    expect(JSON.stringify([totals, one])).not.toMatch(/rank|numusers|average|71\.00|60\.00/);
    expect(await refusal(run("list_grades", { course: `piazza:${NET}` }))).toContain("Piazza has no grades");

    moodleMock.fault = "noGrades";
    expect(await refusal(run("list_grades"))).toContain("doesn't let apps read grades");
    moodleMock.fault = "none";
  });

  it("Piazza: list files and read one", async () => {
    expect(await piazza.connect(piazzaMock.email, piazzaMock.password)).toEqual({ ok: true });
    const listing = JSON.parse(await run("list_files", { course: `piazza:${NET}` }));
    expect(listing.files).toEqual(expect.arrayContaining([expect.objectContaining({ file: "res001", readable: true }), expect.objectContaining({ file: "res005", readable: false })]));
    expect(await run("read_file", { course: `piazza:${NET}`, file: "res001" })).toContain("text of Ex6_-_Sol.pdf");
    expect(await run("read_file", { course: `piazza:${NET}`, file: "res002" })).toContain("File: Lecture 1.pdf");
    expect(leftovers()).toEqual([]);
    expect(await refusal(run("read_file", { course: `piazza:${NET}`, file: "res006" }))).toContain("refusing automated requests");
    expect(await refusal(run("read_file", { course: "piazza:netother0000001", file: "res001" }))).toContain("does not list this");

    piazzaMock.expire();
    expect(await refusal(run("list_files", { course: `piazza:${NET}`, refresh: true }))).toContain("sign-in has ended");
  });

  it("never put the Moodle token or a Piazza cookie in a result", async () => {
    await connectMoodle();
    expect(await piazza.connect(piazzaMock.email, piazzaMock.password)).toEqual({ ok: true });
    const out = [
      await run("list_courses"),
      await run("list_files", { course: moodleCourse(101) }),
      await run("read_file", { course: moodleCourse(101), file: "11:/lecture1.pdf" }),
      await run("get_file", { course: moodleCourse(101), file: "11:/lecture1.pdf" }),
      await run("get_file", { course: `piazza:${NET}`, file: "res001" }),
      await run("list_recordings", { course: moodleCourse(102) }),
      await run("list_deadlines"),
      await run("list_files", { course: `piazza:${NET}` }),
      await run("read_file", { course: `piazza:${NET}`, file: "res001" }),
    ].join("\n");
    const secrets = [...(await listConnections()).map((c) => c.token), ...Object.values((await readSession())!.cookies).map((c) => c.value), piazzaMock.password];
    expect(secrets.length).toBeGreaterThan(2);
    for (const s of secrets) expect(out).not.toContain(s);
    expect(out).not.toMatch(/wstoken|token=|piazza_session/i);
  });
});

/* ---------------- Reading files ---------------- */

/** A one-page PDF with one line of text, written by hand (pdfjs rebuilds the missing table). */
const tinyPdf = (line: string) => {
  const stream = `BT /F1 18 Tf 40 700 Td (${line}) Tj ET`;
  return Buffer.from(
    `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n` +
      `3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n` +
      `4 0 obj<</Length ${stream.length}>>stream\n${stream}\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n`,
    "latin1",
  );
};

describe("reading a file's text", () => {
  it("reads PDF pages, slides, Word and plain text", async () => {
    const pdf = await extractText("notes.pdf", tinyPdf("Dijkstra finds shortest paths"));
    expect(pdf.units).toBe(1);
    expect(pdf.text).toContain("[Page 1]");
    expect(pdf.text).toContain("Dijkstra finds shortest paths");

    const pptx = new JSZip();
    pptx.file("ppt/slides/slide1.xml", `<p:sld><p:txBody><a:p><a:r><a:t>Graphs</a:t></a:r></a:p><a:p><a:r><a:t>BFS visits by layers</a:t></a:r></a:p></p:txBody></p:sld>`);
    const slides = await extractText("deck.pptx", await pptx.generateAsync({ type: "uint8array" }));
    expect(slides.text).toContain("[Slide 1]");
    expect(slides.text).toContain("BFS visits by layers");

    const docx = new JSZip();
    docx.file("word/document.xml", `<w:document><w:body><w:p><w:r><w:t>Master theorem</w:t></w:r></w:p></w:body></w:document>`);
    expect((await extractText("sheet.docx", await docx.generateAsync({ type: "uint8array" }))).text).toContain("Master theorem");

    expect((await extractText("readme.md", Buffer.from("\uFEFF# כותרת\n\nשורה", "utf8"))).text).toBe("# כותרת\n\nשורה");
  }, 60_000); // loading the PDF reader for the first time is slow on a busy machine

  it("says so for a damaged file or another type", async () => {
    await expect(extractText("broken.pptx", Buffer.from("not a zip"))).rejects.toThrow(/could not read the text/);
    await expect(extractText("movie.mp4", Buffer.from("x"))).rejects.toThrow(/another type/);
  });
});

/* ---------------- The Claude Desktop bundle ---------------- */

describe("the Claude Desktop bundle", () => {
  it("holds a manifest that names the tools and a launcher that starts `tutorai mcp`", async () => {
    const zip = await JSZip.loadAsync(await buildBundle(describeTools(), { file: "/Users/someone/.local/bin/tutorai", args: [] }, "1.2.3"));
    expect(Object.keys(zip.files).sort()).toEqual(["manifest.json", "server/", "server/index.js"]);
    const manifest = JSON.parse(await zip.file("manifest.json")!.async("string"));
    expect(manifest).toMatchObject({ manifest_version: "0.3", name: "tutorai", version: "1.2.3", author: { name: "TutorAI" }, server: { type: "node", entry_point: "server/index.js", mcp_config: { command: "node", args: ["${__dirname}/server/index.js"] } } });
    expect(manifest.tools.map((t: { name: string }) => t.name)).toEqual([
      ...["list_courses", "list_files", "list_recordings", "get_file", "read_file", "list_deadlines", "list_grades"],
      ...["get_assignment", "list_discussions", "read_discussion", "list_notifications", "review_quiz", "read_course_pages", "search_moodle", "list_calendar", "list_messages", "list_course_staff", "list_group_choices"],
      ...["add_calendar_event", "delete_calendar_event", "choose_group", "send_message", "start_discussion", "reply_in_discussion", "delete_forum_post", "submit_assignment", "remove_submission"],
    ]);
    expect(manifest).toEqual(bundleManifest("1.2.3", describeTools()));
    const launcher = await zip.file("server/index.js")!.async("string");
    expect(launcher).toBe(bundleLauncher({ file: "/Users/someone/.local/bin/tutorai", args: [] }));
    expect(launcher).toContain(`spawn("/Users/someone/.local/bin/tutorai", ["mcp"]`);
  });

  it("the launcher works in Claude Desktop's built-in Node, where stdin and stdout are not real pipes", async () => {
    // The real command behind the launcher, started by a stand-in for Claude Desktop's host.
    const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));
    const launcher = join(env.root, "launcher.cjs");
    writeFileSync(launcher, bundleLauncher({ file: process.execPath, args: ["--import", "tsx", main] }));
    const host = fileURLToPath(new URL("./claude-desktop-host.cjs", import.meta.url));
    const lines = [rpc(0, "initialize", { protocolVersion: PROTOCOL_VERSIONS[0], capabilities: {} }), rpc(1, "tools/list")];
    // Real stdin closed, as in Claude Desktop.
    const child = spawn(process.execPath, [host, launcher, "2"], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, TUTORAI_CONFIG_DIR: env.config, HOST_LINES: JSON.stringify(lines) } });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    await new Promise((r) => child.on("close", r));
    const got = JSON.parse(out) as { why: string; lines: string[] };
    expect(got.why).toBe("answered");
    const messages = got.lines.map((l) => JSON.parse(l));
    expect(messages.map((m) => m.id)).toEqual([0, 1]);
    expect(messages[0].result.serverInfo.name).toBe("tutorai");
    expect(messages[1].result.tools).toHaveLength(27);
  }, 30_000);

  it("quotes an awkward install path safely", () => {
    const launcher = bundleLauncher({ file: `C:\\Users\\O'Neil "x"\\TutorAI\\tutorai.exe`, args: [] });
    expect(() => new Function("require", "process", "console", launcher)).not.toThrow();
    expect(launcher).toContain(JSON.stringify(`C:\\Users\\O'Neil "x"\\TutorAI\\tutorai.exe`));
  });
});

describe("the ChatGPT app's settings file", () => {
  const cmd = { file: "/Users/someone/.local/bin/tutorai", args: [] };
  const theirs = '# my settings\nmodel = "gpt"\n\n[mcp_servers.other]\ncommand = "other"\nargs = [\n  ["nested"],\n  "x",\n]\n\n[mcp_servers.other.env]\nKEY = "1"\n';
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "tutorai-codex-"));
  });
  afterEach(() => {
    chmodSync(dir, 0o700);
    rmSync(dir, { recursive: true, force: true });
    delete process.env.TUTORAI_MCP_CLIENT;
  });

  it("adds TutorAI's table once and removes only it, leaving everything else as it was", () => {
    const added = withTutorai(theirs, cmd);
    expect(added.startsWith(theirs)).toBe(true);
    expect(added.slice(theirs.length)).toBe('\n[mcp_servers.tutorai]\ncommand = "/Users/someone/.local/bin/tutorai"\nargs = ["mcp"]\nenv = { TUTORAI_MCP_CLIENT = "chatgpt" }\nstartup_timeout_sec = 30\n');
    expect(withTutorai(added, cmd)).toBe(added);
    expect(withoutTutorai(added)).toBe(theirs);
    // An older entry of ours, with a sub-table, in the middle of the file.
    const old = theirs.replace("[mcp_servers.other]", '[mcp_servers.tutorai]\ncommand = "old"\n[mcp_servers.tutorai.env]\nA = "1"\n\n[mcp_servers.other]');
    expect(withoutTutorai(old)).toBe(theirs);
    expect(withTutorai("", cmd).startsWith("[mcp_servers.tutorai]\n")).toBe(true);
    expect(withoutTutorai(withTutorai("", cmd))).toBe("");
  });

  it("quotes an awkward Windows path safely", () => {
    const table = withTutorai("", { file: `C:\\Users\\O'Neil "x"\\tutorai.exe`, args: [] });
    expect(table).toContain(`command = ${JSON.stringify(`C:\\Users\\O'Neil "x"\\tutorai.exe`)}`);
  });

  it("connects and disconnects without reading anything else in the folder, like the ChatGPT sign-in", async () => {
    const file = join(dir, "config.toml");
    writeFileSync(join(dir, "auth.json"), "{}");
    chmodSync(join(dir, "auth.json"), 0o000);
    writeFileSync(file, theirs);
    await connectChatgpt(file, cmd);
    expect(await chatgptConnected(file)).toBe(true);
    expect(readdirSync(dir).sort()).toEqual(["auth.json", "config.toml"]);
    await disconnectChatgpt(file);
    expect(readFileSync(file, "utf8")).toBe(theirs);
    expect(await chatgptConnected(file)).toBe(false);
    // No file yet: connecting makes one.
    const fresh = join(dir, "new", "config.toml");
    await connectChatgpt(fresh, cmd);
    expect(await chatgptConnected(fresh)).toBe(true);
  });

  it("turning Claude off leaves ChatGPT on, and taking TutorAI out of ChatGPT turns ChatGPT off", async () => {
    process.env.CODEX_HOME = dir;
    try {
      await saveSettings({ mcpEnabled: true, mcpClaude: false });
      expect(await mcpEnabled()).toBe(false); // Claude's launcher sets no client
      process.env.TUTORAI_MCP_CLIENT = "chatgpt";
      expect(await mcpEnabled()).toBe(false); // not in ChatGPT's file yet
      await connectChatgpt(undefined, cmd);
      expect(await mcpEnabled()).toBe(true);
      await disconnectChatgpt();
      expect(await mcpEnabled()).toBe(false);
      // Connected before ChatGPT could be: Claude stays on.
      delete process.env.TUTORAI_MCP_CLIENT;
      await saveSettings({ mcpEnabled: true, mcpClaude: undefined });
      expect(await mcpEnabled()).toBe(true);
    } finally {
      delete process.env.CODEX_HOME;
    }
  });
});

/* ---------------- Network ---------------- */

describe("the network rule", () => {
  it("nothing in src/mcp makes a request of its own: Moodle and Piazza are reached only through their services", () => {
    const dir = fileURLToPath(new URL("../src/mcp", import.meta.url));
    const names = readdirSync(dir).filter((n) => n.endsWith(".ts"));
    expect(names.length).toBeGreaterThan(4);
    for (const name of names) expect(readFileSync(join(dir, name), "utf8"), name).not.toMatch(/\bfetch\s*\(|Transport\(|node:https?|node:net|XMLHttpRequest|WebSocket/);
  });
});

/* ---------------- The real command ---------------- */

describe("tutorai mcp", () => {
  it("speaks only the protocol on stdout, and stays shut until the student turns it on", async () => {
    await saveSettings({ mcpEnabled: false });
    const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));
    const child = spawn(process.execPath, ["--import", "tsx", main, "mcp"], { env: { ...process.env, TUTORAI_CONFIG_DIR: env.config } });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stdin.write(`${rpc(1, "initialize", { protocolVersion: PROTOCOL_VERSIONS[0], capabilities: {} })}\n${rpc(2, "tools/list")}\n${rpc(3, "tools/call", { name: "list_courses", arguments: {} })}\n`);
    child.stdin.end();
    const code = await new Promise((r) => child.on("close", r));
    expect(code).toBe(0);
    const messages = out.split("\n").filter(Boolean).map((l) => JSON.parse(l));
    expect(messages.map((m) => m.id)).toEqual([1, 2, 3]);
    expect(messages[1].result.tools).toHaveLength(27);
    expect(messages[2].result).toMatchObject({ isError: true });
    expect(messages[2].result.content[0].text).toContain("turned off in TutorAI");
    // Its temporary folder is gone when it exits.
    const dir = join(paths().dir, "mcp");
    expect(existsSync(dir) ? readdirSync(dir).filter((n) => n.startsWith("tmp-")) : []).toEqual([]);
    expect(readFileSync(join(env.config, "settings.json"), "utf8")).toContain('"mcpEnabled": false');
  }, 30_000);
});

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { saveSettings } from "../src/config.ts";
import { DataFolder } from "../src/fs/folder.ts";
import { fileActionLog } from "../src/mcp/actions.ts";
import { ACTIONS_PER_HOUR, POSTS_PER_HOUR } from "../src/mcp/campus-tools.ts";
import { keepFile, mcpEnabled, mcpWriteEnabled, readSubmitFile, submitFolder } from "../src/mcp/index.ts";
import { ToolError, type Tool } from "../src/mcp/protocol.ts";
import { createTools } from "../src/mcp/tools.ts";
import { noHandler } from "../src/moodle/handler/index.ts";
import { allowedUrl } from "../src/moodle/http.ts";
import { createMoodle, type MoodleService } from "../src/moodle/index.ts";
import { paths } from "../src/paths.ts";
import { createPiazza } from "../src/piazza/index.ts";
import { tempEnv } from "./helpers.ts";
import { FAKE_PDF, startMockMoodle, type MockMoodle } from "./mock-moodle.ts";

/* The tools of docs/rfc-mcp-write.md, against the mock Moodle. */

let env: ReturnType<typeof tempEnv>;
let mock: MockMoodle;
let moodle: MoodleService;
let tools: Tool[];
let now: number;

const run = (name: string, args: Record<string, unknown> = {}) => tools.find((t) => t.name === name)!.run(args);
const read = async (name: string, args: Record<string, unknown> = {}) => JSON.parse(await run(name, args));
const refusal = (p: Promise<string>) => p.then((v) => `(no error) ${v}`, (e) => (e instanceof ToolError ? e.message : `unexpected: ${String(e)}`));
const label = () => mock.base.replace(/^https?:\/\//, "");
const course = (id: number) => `moodle:${id}@${label()}`;
const C = () => course(101);
const actionLog = () => (existsSync(join(paths().dir, "mcp", "actions.jsonl")) ? readFileSync(join(paths().dir, "mcp", "actions.jsonl"), "utf8") : "");
const putSubmitFile = (name: string, body: string | Buffer) => {
  mkdirSync(join(env.data, "Claude", "Submit"), { recursive: true });
  writeFileSync(join(env.data, "Claude", "Submit", name), body);
};
const HW = () => mock.courses[0].assignments![0];
const hw = () => `assign:${HW().id}`;

const ACTIONS = ["add_calendar_event", "delete_calendar_event", "choose_group", "send_message", "start_discussion", "reply_in_discussion", "delete_forum_post", "submit_assignment", "remove_submission"];
const READS = ["get_assignment", "list_discussions", "read_discussion", "list_notifications", "review_quiz", "read_course_pages", "search_moodle", "list_calendar", "list_messages", "list_course_staff", "list_group_choices"];

beforeEach(async () => {
  env = tempEnv();
  mock = await startMockMoodle();
  process.env.TUTORAI_TEST = "1";
  process.env.TUTORAI_LOG_STDERR = "0";
  process.env.TUTORAI_MOODLE_ALLOW_LOCAL = "1";
  process.env.TUTORAI_MOODLE_TEST_SITES = JSON.stringify([{ id: "mock", site: mock.base }]);
  process.env.TUTORAI_PIAZZA_ALLOW_LOCAL = "1";
  process.env.TUTORAI_PIAZZA_ORIGIN = "http://127.0.0.1:9";
  const files = new DataFolder(join(env.root, "mcp-tmp"));
  const folder = async () => files;
  moodle = createMoodle({ version: "9.9.9-test", handlerCommand: [], handler: noHandler, folder, sleep: async () => {} });
  now = Date.parse("2026-11-27T10:00:00Z");
  // The first assignment is open, with a brief attached; the course page shows its activity and a group choice.
  const first = mock.courses[0];
  Object.assign(first.assignments![0], { due: now / 1000 + 5 * 86400, cutoff: 0, opens: 0, status: "new", attachments: [{ filename: "brief.pdf", body: FAKE_PDF("brief") }] });
  first.sections[0].modules.push({ id: first.assignments![0].cmid, modname: "assign", name: "תרגיל" }, { id: 18, modname: "choicegroup", name: "בחירת קבוצת תרגול", instance: 801 });
  tools = createTools({
    moodle,
    piazza: createPiazza({ version: "9.9.9-test", folder, sleep: async () => {} }),
    enabled: mcpEnabled,
    files,
    now: () => now,
    keep: async (path, dir, name) => keepFile(await files.absolute(path), dir, name),
    kept: async (fullPath) => existsSync(fullPath),
    extract: async (name) => ({ text: `text of ${name}`, units: 1, sparse: 0 }),
    writeEnabled: mcpWriteEnabled,
    actions: fileActionLog(),
    submitFile: readSubmitFile,
    submitFolder,
  });
  await saveSettings({ mcpEnabled: true });
  const { candidates } = await moodle.resolve("mock");
  const start = await moodle.start(candidates[0].site);
  expect(await moodle.paste(start.pendingId, mock.launchLink(new URL(start.launchUrl).searchParams.get("passport")!))).toEqual({ ok: true });
});

afterEach(async () => {
  await moodle.cleanup();
  await mock.close();
  for (const k of ["TUTORAI_MOODLE_TEST_SITES", "TUTORAI_MOODLE_ALLOW_LOCAL", "TUTORAI_PIAZZA_ORIGIN", "TUTORAI_PIAZZA_ALLOW_LOCAL", "TUTORAI_MCP", "TUTORAI_MCP_WRITE"]) delete process.env[k];
});

describe("the tool list", () => {
  it("has the eleven read tools and the nine actions, and only the actions are not read-only", () => {
    for (const name of READS) expect(tools.find((t) => t.name === name)?.effect ?? "read", name).toBe("read");
    expect(tools.filter((t) => t.effect === "write" || t.effect === "delete").map((t) => t.name).sort()).toEqual([...ACTIONS].sort());
    expect(tools.filter((t) => t.effect === "delete").map((t) => t.name).sort()).toEqual(["delete_calendar_event", "delete_forum_post", "remove_submission"]);
    for (const name of ACTIONS) expect(tools.find((t) => t.name === name)!.description, name).toContain("wait for their yes");
  });

  it("lets the upload address through only on a connected site", () => {
    const site = "https://moodle.example.edu/2027";
    expect(allowedUrl({ site, level: "connected" }, `${site}/webservice/upload.php`)).toBe(true);
    expect(allowedUrl({ site, level: "signin" }, `${site}/webservice/upload.php`)).toBe(false);
    expect(allowedUrl({ site, level: "connected" }, `${site}/webservice/upload.php?token=x`)).toBe(false);
    expect(allowedUrl({ site, level: "connected" }, "https://evil.example/webservice/upload.php")).toBe(false);
  });
});

describe("reading", () => {
  it("an assignment: the brief, its attached file as a course file, and the submission", async () => {
    const list = await read("get_assignment", { course: C() });
    expect(list.assignments[0]).toMatchObject({ assignment: hw(), attachedFiles: 1 });
    const one = await read("get_assignment", { course: C(), assignment: hw() });
    expect(one).toMatchObject({ description: "הנחיות המטלה", attachedFiles: [{ file: `${HW().cmid}:/assignment/brief.pdf`, name: "brief.pdf" }], accepts: { files: true, maxFiles: 1, maxBytes: 1000, fileTypes: [".pdf", ".docx"] }, submission: { status: "nothing handed in", files: [] } });
    // The brief is listed with the course's files and can be read like any of them.
    const files = (await read("list_files", { course: C() })).files as { file: string; readable: boolean }[];
    expect(files.find((f) => f.file === one.attachedFiles[0].file)).toMatchObject({ readable: true, name: "brief.pdf" });
    expect(await run("read_file", { course: C(), file: one.attachedFiles[0].file })).toContain("text of brief.pdf");
    expect(await refusal(run("get_assignment", { course: C(), assignment: "assign:999" }))).toContain("no such assignment");
    expect(await refusal(run("get_assignment", { course: C(), assignment: "999" }))).toContain("not a `assign` id");
  });

  it("forums: announcements first, posts as plain text, the student's own post marked", async () => {
    const { forums } = await read("list_discussions", { course: C() });
    expect(forums.map((f: any) => [f.kind, f.studentsCanStartDiscussions])).toEqual([["announcements", false], ["forum", true]]);
    expect(forums[0].discussions[0]).toMatchObject({ discussion: "discussion:5001", title: "שינוי במועד התרגול", locked: true });
    expect(forums[0].discussions[0].preview).toBe("התרגול עובר ליום שלישי.");
    const d = await read("read_discussion", { course: C(), discussion: "discussion:5002" });
    expect(d.posts.map((p: any) => [p.post, p.byTheStudent ?? false, p.canDelete ?? false])).toEqual([["post:50020", false, false], ["post:50021", true, true], ["post:50022", false, false]]);
    expect(d.posts[1]).toMatchObject({ replyTo: "post:50020", text: "לדעתי כן" });
    // Nothing about other people beyond their names.
    expect(JSON.stringify(d)).not.toMatch(/pic\.jpg|example\.edu|קבוצה סודית|mock\/user/);
    // A discussion of another course is not this course's.
    expect(await refusal(run("read_discussion", { course: C(), discussion: "discussion:5003" }))).toContain("no such discussion");
    expect(await refusal(run("list_discussions", { course: C(), forum: "forum:503" }))).toContain("no such forum");
  });

  it("notifications and messages, as text", async () => {
    const n = await read("list_notifications");
    expect(n.sites[0]).toMatchObject({ unread: 1, notifications: [{ subject: "ניתן ציון למטלה: תרגיל 1", text: "קיבלת ציון 95", read: false, link: `${mock.base}/mod/assign/view.php?id=11` }, { read: true }] });
    const { conversations } = await read("list_messages");
    expect(conversations).toEqual([{ conversation: `conversation:301@${label()}`, with: 'ד"ר רות כהן', unread: 1, last: expect.objectContaining({ fromTheStudent: false, text: "כן, אפשר להגיש באיחור" }) }]);
    const one = await read("list_messages", { conversation: conversations[0].conversation });
    expect(one.messages.map((m: any) => [m.fromTheStudent, m.text])).toEqual([[true, "האם אפשר הארכה?"], [false, "כן, אפשר להגיש באיחור"]]);
    expect(JSON.stringify([n, conversations, one])).not.toMatch(/pic\.jpg|example\.edu/);
    expect(await refusal(run("list_messages", { conversation: "conversation:301@evil.example" }))).toContain("not connected for this id");
  });

  it("a finished quiz attempt, with what was ticked and typed; never one in progress", async () => {
    expect((await read("review_quiz", { course: C() })).quizzes.map((q: any) => q.quiz)).toEqual(["quiz:601", "quiz:602"]);
    const q = await read("review_quiz", { course: C(), quiz: "quiz:601" });
    expect(q).toMatchObject({ bestGrade: 50, attempts: [{ attempt: "attempt:9001", state: "finished" }, { attempt: "attempt:9002", state: "inprogress" }] });
    const r = await read("review_quiz", { course: C(), quiz: "quiz:601", attempt: "attempt:9001" });
    expect(r.questions[0]).toMatchObject({ number: "1", result: "Correct", mark: "1.00", outOf: 1 });
    expect(r.questions[0].text).toContain("[x] שכבת הרשת");
    expect(r.questions[0].text).toContain("[ ] שכבת התעבורה");
    expect(r.questions[0].text).not.toContain("js_pending");
    expect(r.questions[1].text).toContain("[answer: 64]");
    expect(await refusal(run("review_quiz", { course: C(), quiz: "quiz:601", attempt: "attempt:9002" }))).toContain("Only a finished attempt");
    expect(await refusal(run("review_quiz", { course: C(), quiz: "quiz:601", attempt: "attempt:9003" }))).toContain("no such attempt");
    expect(await refusal(run("review_quiz", { course: C(), quiz: "quiz:602", attempt: "attempt:9003" }))).toContain("does not let students review");
    // No call that starts or answers a quiz is ever made.
    expect(mock.requests.some((r) => /mod_quiz_(start|process|save)_attempt/.test(r.body))).toBe(false);
  });

  it("pages, links, search and the calendar", async () => {
    const p = await read("read_course_pages", { course: C() });
    expect(p.pages[0]).toEqual({ name: "סילבוס", text: expect.stringContaining("שכבת התעבורה") });
    expect(p.links).toEqual([{ name: "מאמר רקע", url: "https://example.org/paper", note: "קריאת רשות" }]);
    const s = await read("search_moodle", { query: "ניתוב" });
    expect(s).toMatchObject({ found: 1, results: [{ title: "סילבוס", courseName: "רשתות תקשורת מחשבים", link: `${mock.base}/mod/page/view.php?id=701` }] });
    expect((await read("search_moodle", { query: "ניתוב", course: course(102) })).found).toBe(0);
    mock.campus.events[0].timestart = now / 1000 + 86400;
    const cal = await read("list_calendar");
    expect(cal.events).toEqual([expect.objectContaining({ event: `event:4001@${label()}`, name: "הרצאת אורח", kind: "course", course: C(), minutes: 90 })]);
    expect(cal.events[0].deletable).toBeUndefined();
    expect(await refusal(run("list_calendar", { from: "tomorrow" }))).toContain("not a date");
  });

  it("staff only: no student is ever listed, and a huge course is refused", async () => {
    const { staff } = await read("list_course_staff", { course: C() });
    // 53 teaches and studies: left out with the students.
    expect(staff).toEqual([{ person: "person:50", name: 'ד"ר רות כהן', roles: ["מרצה"] }, { person: "person:51", name: "יואב מתרגל", roles: ["מתרגל"] }]);
    expect(await refusal(run("list_course_staff", { course: course(102) }))).toContain("too many participants");
    // Only ids, names and roles were asked for, a page at a time.
    const asked = mock.requests.filter((r) => r.body.includes("core_enrol_get_enrolled_users")).map((r) => new URLSearchParams(r.body));
    expect(asked.length).toBe(1 + 4);
    for (const a of asked) expect([a.get("options[0][value]"), a.get("options[2][value]")]).toEqual(["id,fullname,roles", "500"]);
  });

  it("group choices, with what is open", async () => {
    const { choices } = await read("list_group_choices", { course: C() });
    expect(choices).toEqual([
      {
        choice: "choice:801",
        name: "בחירת קבוצת תרגול",
        groups: [
          { group: "group:8011", name: "קבוצה א", chosenBy: 5, places: 5, open: false },
          { group: "group:8012", name: "קבוצה ב", chosenBy: 2, places: 5, open: true },
          { group: "group:8013", name: "קבוצה ג", chosenBy: 9, open: true, theStudentsChoice: true },
        ],
      },
    ]);
    expect((await read("list_group_choices", { course: course(102) })).choices).toEqual([]);
  });
});

describe("actions", () => {
  const samples = (): Record<string, Record<string, unknown>> => ({
    add_calendar_event: { name: "חזרה למבחן", start: "2026-11-28T09:00:00+02:00" },
    delete_calendar_event: { event: `event:4001@${label()}` },
    choose_group: { course: C(), choice: "choice:801", group: "group:8012" },
    send_message: { course: C(), person: "person:50", text: "שלום" },
    start_discussion: { course: C(), forum: "forum:502", subject: "שאלה", message: "תוכן" },
    reply_in_discussion: { course: C(), discussion: "discussion:5002", message: "תודה" },
    delete_forum_post: { course: C(), discussion: "discussion:5002", post: "post:50021" },
    submit_assignment: { course: C(), assignment: hw(), file: "hw1.pdf" },
    remove_submission: { course: C(), assignment: hw() },
  });
  const WRITES = /core_calendar_(create|delete)_calendar_events|submit_choicegroup_response|send_instant_messages|mod_forum_(add|delete)|mod_assign_(save|remove)_submission/;
  const wrote = () => mock.requests.some((r) => WRITES.test(r.body) || r.path.endsWith("/upload.php"));

  it("are refused while the student's second switch is off, and nothing is sent to Moodle", async () => {
    putSubmitFile("hw1.pdf", FAKE_PDF("hw"));
    for (const name of ACTIONS) expect(await refusal(run(name, samples()[name])), name).toContain("Actions in Moodle are turned off");
    expect(wrote()).toBe(false);
    expect(actionLog()).toBe("");
    // On in the settings, but turned off for the whole computer.
    await saveSettings({ mcpWrite: true });
    process.env.TUTORAI_MCP_WRITE = "off";
    expect(await refusal(run("send_message", samples().send_message))).toContain("turned off");
    // And reading still works.
    expect((await read("list_course_staff", { course: C() })).staff).toHaveLength(2);
    expect(wrote()).toBe(false);
  });

  it("the calendar: add a personal event, see it, delete it; never someone else's", async () => {
    await saveSettings({ mcpWrite: true });
    const added = await run("add_calendar_event", { name: "חזרה למבחן", start: "2026-11-28T09:00:00+02:00", minutes: 90, description: "פרקים 1-3" });
    const event = /Event id: (event:\d+@\S+)/.exec(added)![1];
    expect(mock.campus.events.at(-1)).toMatchObject({ name: "חזרה למבחן", eventtype: "user", userid: 7, timestart: Date.parse("2026-11-28T07:00:00Z") / 1000, timeduration: 5400 });
    expect((await read("list_calendar")).events.find((e: any) => e.event === event)).toMatchObject({ deletable: true, kind: "user" });
    expect(await refusal(run("delete_calendar_event", { event: `event:4001@${label()}` }))).toContain("Only a personal event");
    expect(mock.campus.events.some((e) => e.id === 4001)).toBe(true);
    expect(await run("delete_calendar_event", { event })).toContain("חזרה למבחן");
    expect(mock.campus.events.some((e) => e.eventtype === "user")).toBe(false);
    expect(await refusal(run("add_calendar_event", { name: "x", start: "2020-01-01T00:00:00Z" }))).toContain("between yesterday");
  });

  it("a group: only an open one the course lists, and the result is read back", async () => {
    await saveSettings({ mcpWrite: true });
    expect(await refusal(run("choose_group", { course: C(), choice: "choice:801", group: "group:8011" }))).toContain("full or closed");
    expect(await refusal(run("choose_group", { course: C(), choice: "choice:801", group: "group:8013" }))).toContain("already in");
    expect(await refusal(run("choose_group", { course: C(), choice: "choice:999", group: "group:8012" }))).toContain("no such group choice");
    expect(await refusal(run("choose_group", { course: course(102), choice: "choice:801", group: "group:8012" }))).toContain("no such group choice");
    expect(await run("choose_group", { course: C(), choice: "choice:801", group: "group:8012" })).toContain("קבוצה ב");
    expect(mock.campus.choices[801].options.map((o) => o.checked)).toEqual([false, true, false]);
  });

  it("a message: to course staff only, as plain text", async () => {
    await saveSettings({ mcpWrite: true });
    // A student, a staff member who is also a student, and a stranger.
    for (const person of ["person:60", "person:53", "person:4242"]) expect(await refusal(run("send_message", { course: C(), person, text: "hi" })), person).toContain("only to the staff");
    // The staff of another course is not this course's staff.
    expect(await refusal(run("send_message", { course: C(), person: "person:1000", text: "hi" }))).toContain("only to the staff");
    expect(await refusal(run("send_message", { course: C(), person: "person:50", text: "x".repeat(2001) }))).toContain("too long");
    expect(mock.campus.sent).toEqual([]);
    expect(await run("send_message", { course: C(), person: "person:50", text: "שלום, אפשר לקבוע שעת קבלה?" })).toContain('Sent to ד"ר רות כהן');
    expect(mock.campus.sent).toEqual([{ to: 50, text: "שלום, אפשר לקבוע שעת קבלה?" }]);
    expect(new URLSearchParams(mock.requests.find((r) => r.body.includes("send_instant_messages"))!.body).get("messages[0][textformat]")).toBe("2");
  });

  it("the forum: post where students may, reply where Moodle allows, delete only the student's own", async () => {
    await saveSettings({ mcpWrite: true });
    expect(await refusal(run("start_discussion", { course: C(), forum: "forum:501", subject: "s", message: "m" }))).toContain("cannot start discussions");
    expect(await refusal(run("start_discussion", { course: C(), forum: "forum:503", subject: "s", message: "m" }))).toContain("no such forum");
    const started = await run("start_discussion", { course: C(), forum: "forum:502", subject: "שאלה על <b>תרגיל</b>", message: "שורה 1\nשורה 2\n\nפסקה <script>x</script>" });
    const made = mock.campus.discussions.at(-1)!;
    expect(started).toContain(`discussion:${made.id}`);
    // The student's text is escaped: it cannot carry markup into the forum.
    expect(made.posts[0]).toMatchObject({ subject: "שאלה על <b>תרגיל</b>", message: "<p>שורה 1<br>שורה 2</p><p>פסקה &lt;script&gt;x&lt;/script&gt;</p>" });
    expect(await refusal(run("reply_in_discussion", { course: C(), discussion: "discussion:5001", message: "m" }))).toContain("does not let the student reply");
    expect(await refusal(run("reply_in_discussion", { course: C(), discussion: "discussion:5003", message: "m" }))).toContain("no such discussion");
    expect(await refusal(run("reply_in_discussion", { course: C(), discussion: "discussion:5002", post: "post:50030", message: "m" }))).toContain("no such post");
    const replied = await run("reply_in_discussion", { course: C(), discussion: "discussion:5002", message: "תודה" });
    const reply = mock.campus.discussions.find((d) => d.id === 5002)!.posts.at(-1)!;
    expect(reply).toMatchObject({ parentid: 50020, subject: "Re: שאלה על תרגיל 2", message: "<p>תודה</p>" });
    expect(replied).toContain(`post:${reply.id}`);
    expect(await refusal(run("delete_forum_post", { course: C(), discussion: "discussion:5002", post: "post:50020" }))).toContain("not written by the student");
    expect(await run("delete_forum_post", { course: C(), discussion: "discussion:5002", post: `post:${reply.id}` })).toContain("Deleted");
    expect(mock.campus.discussions.find((d) => d.id === 5002)!.posts.map((p) => p.id)).toEqual([50020, 50021, 50022]);
  });

  it("an assignment: one file from Claude/Submit, checked before and read back after", async () => {
    await saveSettings({ mcpWrite: true });
    const args = (file: string) => ({ course: C(), assignment: hw(), file });
    expect(await refusal(run("submit_assignment", args("hw1.pdf")))).toContain("There is no file named");
    expect(existsSync(join(env.data, "Claude", "Submit"))).toBe(false);
    // Only a plain name in that one folder: no path reaches another file.
    writeFileSync(join(env.data, "secret.pdf"), "secret");
    putSubmitFile("hw1.pdf", FAKE_PDF("my homework"));
    for (const file of ["../secret.pdf", "/etc/passwd", "..\\secret.pdf", ".hidden.pdf", join(env.data, "secret.pdf")]) expect(await refusal(run("submit_assignment", args(file))), file).toContain("not a path");
    // A link in the folder is not followed to a file elsewhere, and neither is a folder that is itself a link.
    symlinkSync(join(env.data, "secret.pdf"), join(env.data, "Claude", "Submit", "link.pdf"));
    expect(await refusal(run("submit_assignment", args("link.pdf")))).toContain("There is no file named");
    mkdirSync(join(env.root, "elsewhere"));
    writeFileSync(join(env.root, "elsewhere", "hw1.pdf"), "not the student's folder");
    renameSync(join(env.data, "Claude", "Submit"), join(env.data, "Claude", "Submit-real"));
    symlinkSync(join(env.root, "elsewhere"), join(env.data, "Claude", "Submit"));
    expect(await refusal(run("submit_assignment", args("hw1.pdf")))).toContain("There is no file named");
    rmSync(join(env.data, "Claude", "Submit"));
    renameSync(join(env.data, "Claude", "Submit-real"), join(env.data, "Claude", "Submit"));
    putSubmitFile("notes.txt", "x");
    expect(await refusal(run("submit_assignment", args("notes.txt")))).toContain("takes only .pdf, .docx");
    putSubmitFile("big.pdf", Buffer.alloc(1001, 1));
    expect(await refusal(run("submit_assignment", args("big.pdf")))).toContain("larger than this assignment takes");
    putSubmitFile("empty.pdf", "");
    expect(await refusal(run("submit_assignment", args("empty.pdf")))).toContain("is empty");
    expect(await refusal(run("submit_assignment", { ...args("hw1.pdf"), assignment: "assign:999" }))).toContain("no such assignment");
    expect(mock.uploads).toEqual([]);

    const done = await run("submit_assignment", args("hw1.pdf"));
    expect(done).toContain("Handed in to");
    expect(done).toContain("status submitted; files: hw1.pdf");
    expect(mock.uploads).toEqual([expect.objectContaining({ filename: "hw1.pdf" })]);
    expect(HW()).toMatchObject({ status: "submitted", files: ["hw1.pdf"] });
    // The token went in the form body, not in the address.
    const upload = mock.requests.find((r) => r.path.endsWith("/upload.php"))!;
    expect(upload.query).toBe("");
    expect(upload.body).toContain(mock.token);
    expect((await read("get_assignment", { course: C(), assignment: hw() })).submission).toMatchObject({ status: "submitted", files: ["hw1.pdf"] });

    expect(await run("remove_submission", { course: C(), assignment: hw() })).toContain("Removed");
    expect(HW()).toMatchObject({ status: "new", files: [] });
    expect(await refusal(run("remove_submission", { course: C(), assignment: hw() }))).toContain("handed in nothing");
  });

  it("an assignment that must not be touched is not", async () => {
    await saveSettings({ mcpWrite: true });
    putSubmitFile("hw1.pdf", FAKE_PDF("my homework"));
    const args = { course: C(), assignment: hw(), file: "hw1.pdf" };
    const cases: [Record<string, unknown>, string][] = [
      [{ team: true }, "team assignment"],
      [{ cutoff: now / 1000 - 60 }, "stopped taking submissions"],
      [{ opens: now / 1000 + 3600 }, "does not open until"],
      [{ status: "submitted", files: ["old.pdf"], locked: true }, "locked"],
      [{ status: "submitted", files: ["old.pdf"], graded: true }, "already graded"],
    ];
    for (const [change, says] of cases) {
      const before = { ...HW() };
      Object.assign(HW(), change);
      expect(await refusal(run("submit_assignment", args)), says).toContain(says);
      Object.assign(HW(), { team: undefined, locked: undefined, graded: undefined }, before);
    }
    expect(mock.uploads).toEqual([]);
    // Moodle refuses the save: said plainly, and nothing is logged as done.
    Object.assign(HW(), { refuseSave: true });
    expect(await refusal(run("submit_assignment", args))).toContain("Moodle did not allow this");
    expect(actionLog()).toBe("");
    // A separate submit step: a draft, and the student is told it is not handed in.
    Object.assign(HW(), { refuseSave: false, drafts: true });
    expect(await run("submit_assignment", args)).toContain("NOT handed in yet");
    expect(HW().status).toBe("draft");
    expect(mock.requests.some((r) => r.body.includes("submit_for_grading"))).toBe(false);
  });

  it("are counted and logged without their text, and stop at the hourly limits", async () => {
    await saveSettings({ mcpWrite: true });
    const secret = "מילה-סודית-בהודעה";
    for (let i = 0; i < POSTS_PER_HOUR; i++) await run("send_message", { course: C(), person: "person:50", text: `${secret} ${i}` });
    expect(await refusal(run("send_message", { course: C(), person: "person:50", text: "one more" }))).toContain(`${POSTS_PER_HOUR} messages and forum posts an hour`);
    expect(await refusal(run("reply_in_discussion", { course: C(), discussion: "discussion:5002", message: "m" }))).toContain("an hour");
    expect(mock.campus.sent).toHaveLength(POSTS_PER_HOUR);
    // Calls sent together are counted one by one: none slips past the limit.
    now += 3600_000 + 1000;
    const together = await Promise.all(Array.from({ length: POSTS_PER_HOUR + 5 }, (_, i) => refusal(run("send_message", { course: C(), person: "person:51", text: `together ${i}` }))));
    expect(together.filter((r) => r.includes("Sent to")).length).toBe(POSTS_PER_HOUR);
    expect(mock.campus.sent).toHaveLength(POSTS_PER_HOUR * 2);
    now -= 3600_000 + 1000;
    mock.campus.sent.length = POSTS_PER_HOUR;
    writeFileSync(join(paths().dir, "mcp", "actions.jsonl"), actionLog().split("\n").slice(0, POSTS_PER_HOUR).join("\n") + "\n");
    const lines = actionLog().trim().split("\n").map((l) => JSON.parse(l));
    expect(lines).toHaveLength(POSTS_PER_HOUR);
    expect(lines[0]).toEqual({ at: now, tool: "send_message", site: mock.base, target: `${C()} person:50` });
    expect(actionLog()).not.toContain(secret);
    expect(actionLog()).not.toContain(mock.token);
    // Other actions still work, up to the total.
    for (let i = POSTS_PER_HOUR; i < ACTIONS_PER_HOUR; i++) await run("add_calendar_event", { name: `e${i}`, start: "2026-11-28T09:00:00Z" });
    expect(await refusal(run("add_calendar_event", { name: "over", start: "2026-11-28T09:00:00Z" }))).toContain(`${ACTIONS_PER_HOUR} actions in Moodle an hour`);
    // An hour later the count starts again.
    now += 3600_000 + 1000;
    expect(await run("send_message", { course: C(), person: "person:51", text: "שלום" })).toContain("Sent to");
  });

  it("no result, refusal or log line ever carries the token", async () => {
    await saveSettings({ mcpWrite: true });
    putSubmitFile("hw1.pdf", FAKE_PDF("hw"));
    const out: string[] = [];
    const reads: Record<string, Record<string, unknown>> = { get_assignment: { course: C(), assignment: hw() }, list_discussions: { course: C() }, read_discussion: { course: C(), discussion: "discussion:5002" }, review_quiz: { course: C(), quiz: "quiz:601", attempt: "attempt:9001" }, read_course_pages: { course: C() }, search_moodle: { query: "ניתוב" }, list_course_staff: { course: C() }, list_group_choices: { course: C() } };
    for (const name of READS) out.push(await refusal(run(name, reads[name] ?? {})));
    for (const name of ACTIONS) out.push(await refusal(run(name, samples()[name])));
    mock.fault = "expired";
    for (const name of [...READS, ...ACTIONS]) out.push(await refusal(run(name, { ...reads[name], ...samples()[name] })));
    expect(out.join("\n")).not.toContain(mock.token);
    expect(out.join("\n")).not.toContain("unexpected:");
    expect(actionLog()).not.toContain(mock.token);
  });
});

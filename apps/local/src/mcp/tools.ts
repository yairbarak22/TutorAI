import { MoodleError, fresh, isRecordingKey, isVideoKey, type MoodleErrorKind, type RemoteCourse, type RemoteFile } from "@tutorai/moodle";
import { PiazzaError, freshPiazza, type PiazzaErrorKind } from "@tutorai/piazza";
import type { MoodleConnection, MoodleDownloadEvent, PiazzaDownloadEvent } from "@tutorai/local-api";
import type { DataFolder } from "../fs/folder.ts";
import type { MoodleService } from "../moodle/index.ts";
import type { PiazzaService } from "../piazza/index.ts";
import type { ActionLog } from "./actions.ts";
import { campusTools } from "./campus-tools.ts";
import type { Extracted } from "./extract.ts";
import { mcpAvailable } from "./names.ts";
import { ToolError, type Tool } from "./protocol.ts";
import { STAR_NOTE, type OnceNote } from "./star.ts";

/**
 * The tools Claude gets (docs/rfc-mcp.md §4): a live, read-only view of the student's Moodle and
 * Piazza. Every call goes through the existing services, so their rules hold here too: a file is
 * picked by key from what the site listed, and only the transport files touch the network.
 * Results carry names, dates, sizes and file text. Never a token, a cookie or an address with one.
 */

/** One `read_file` answer. */
export const READ_CHARS = 60_000;
/** Without a course, deadlines are checked in this many of the student's newest courses. */
const DEADLINE_COURSES = 12;
/** A course that ended, or (with no end date) started, longer ago than this is not a current one. */
const ENDED_AGO_S = 45 * 86400;
const STARTED_AGO_S = 300 * 86400;
/** Deadlines older than this are left out unless the model asks for past ones. */
const PAST_DEADLINES_S = 14 * 86400;
/** Extracted text kept for follow-up pages of the same files. */
const CACHE_CHARS = 20_000_000;

export interface ToolDeps {
  moodle: Pick<MoodleService, "enabled" | "status" | "courses" | "contents" | "recordings" | "deadlines" | "courseGrades" | "gradeItems" | "download" | "campus">;
  piazza: Pick<PiazzaService, "enabled" | "status" | "courses" | "contents" | "download">;
  /** The student's switch (D8). */
  enabled(): Promise<boolean>;
  /** Where a download lands first (D5). */
  files: DataFolder;
  /** Moves a downloaded file into the folder Claude's files are kept in, under `folder`, and returns its full path. */
  keep(path: string, folder: string, name: string): Promise<string>;
  /** True while a kept file is still where `keep` put it. */
  kept(fullPath: string): Promise<boolean>;
  extract(name: string, bytes: Uint8Array): Promise<Extracted>;
  /** The student's second switch: may Claude or ChatGPT change things in Moodle (docs/rfc-mcp-write.md D1). */
  writeEnabled(): Promise<boolean>;
  actions: ActionLog;
  /** A file the student put in `<data folder>/Claude/Submit`, by name, or null (D6). `folder` is that folder's full path. */
  submitFile(name: string): Promise<{ bytes: Uint8Array } | null>;
  submitFolder(): Promise<string>;
  /** The maintainer's one-time request for a GitHub star, given with the first list of courses. */
  starNote?: OnceNote;
  now?: () => number;
  /** Section names come back in this language where Moodle has both. */
  lang?: "he" | "en";
}

export const OPEN_TUTORAI = "Ask the student to open TutorAI and";

const MOODLE_PROBLEMS: Record<MoodleErrorKind, string> = {
  auth: `The Moodle sign-in has ended. ${OPEN_TUTORAI} connect Moodle again.`,
  unavailable: "Moodle is not available right now (it may be under maintenance). Try again later.",
  policy: `Moodle wants the student to accept a site policy first. ${OPEN_TUTORAI} sign in to Moodle in the browser once.`,
  forbidden: "Moodle did not allow this. The student may not have access to it.",
  blocked: "Moodle is refusing automated requests right now. Wait a few minutes and try again.",
  network: "Moodle could not be reached. Check the internet connection and try again.",
  unsupported: "This Moodle site answered in a way TutorAI does not understand yet.",
  too_large: "This file is larger than TutorAI reads (60 MB).",
  wrong_type: "This is not a file TutorAI can read (PDF, pptx, docx or text).",
  not_listed: "Moodle does not list this in the student's courses. Call list_courses or list_files again and use an id from the result.",
  no_transcript: "This recording has no transcript in Panopto.",
  panopto_unavailable: "The lecture recordings (Panopto) could not be opened right now. Try again later.",
  other: "Moodle answered with an error. Try again later.",
};

const PIAZZA_PROBLEMS: Record<PiazzaErrorKind, string> = {
  auth: `The Piazza sign-in has ended. ${OPEN_TUTORAI} connect Piazza again.`,
  invalid_login: `The Piazza sign-in has ended. ${OPEN_TUTORAI} connect Piazza again.`,
  forbidden: "Piazza did not allow this. The student may not have access to it.",
  blocked: "Piazza is refusing automated requests right now. Wait a few minutes and try again.",
  network: "Piazza could not be reached. Check the internet connection and try again.",
  unsupported: "Piazza answered in a way TutorAI does not understand yet (the course page may have changed).",
  too_large: "This file is larger than TutorAI reads (60 MB).",
  wrong_type: "This is not a file TutorAI can read (PDF, pptx, docx or text).",
  not_listed: "Piazza does not list this in the student's courses. Call list_courses or list_files again and use an id from the result.",
  other: "Piazza answered with an error. Try again later.",
};

/** Every failure becomes words for the model. Only the kind is used, never the error's own text. */
function problem(e: unknown): ToolError {
  if (e instanceof ToolError) return e;
  if (e instanceof MoodleError) return new ToolError(e.code === "notconnected" ? `Moodle is not connected. ${OPEN_TUTORAI} connect Moodle in a course's files.` : MOODLE_PROBLEMS[e.kind]);
  if (e instanceof PiazzaError) return new ToolError(e.code === "no_session" ? `Piazza is not connected. ${OPEN_TUTORAI} connect Piazza in a course's files.` : PIAZZA_PROBLEMS[e.kind]);
  throw e;
}

export type CourseRef = { source: "moodle"; site: string; remoteCourseId: number } | { source: "piazza"; network: string };

export const siteLabel = (site: string) => site.replace(/^https?:\/\//, "");
export const moodleCourseId = (site: string, id: number) => `moodle:${id}@${siteLabel(site)}`;
export const iso = (seconds: number | null | undefined) => (seconds ? new Date(seconds * 1000).toISOString() : null);
export const json = (value: unknown) => JSON.stringify(value, null, 1);
export const text = (v: unknown, max: number): string => {
  if (typeof v !== "string" || !v || v.length > max) throw new ToolError("A required argument is missing or not valid. Use the ids exactly as list_courses and list_files return them.");
  return v;
};

/** Names and descriptions only, for the Claude Desktop bundle's manifest. Nothing here can be run. */
export const describeTools = () => createTools(null as unknown as ToolDeps).map(({ name, description }) => ({ name, description }));

export function createTools(d: ToolDeps): Tool[] {
  // `d` is used only when a tool runs (describeTools passes none).
  const lang = (): "he" | "en" => d.lang ?? "he";
  const nowSeconds = () => Math.floor((d.now ?? Date.now)() / 1000);
  /** Not hidden, and not over: by its end date, or by its start date when Moodle has no end date for it. */
  const current = (r: RemoteCourse) => !r.hidden && (r.enddate ? r.enddate > nowSeconds() - ENDED_AGO_S : r.startdate > nowSeconds() - STARTED_AGO_S);
  /** file text by course, key and version. Oldest entries go first when it grows too large. */
  const cache = new Map<string, Extracted & { name: string }>();
  const reading = new Map<string, Promise<Extracted & { name: string }>>();
  /** The Moodle courses the student's own list holds, by site: a tool takes no other course. */
  const listedCourses = new Map<string, Set<number>>();

  /** Course names by course id, for the folder a course's files are kept in. */
  const courseNames = new Map<string, string>();
  /** Files already handed over in this run: course, key and version → where the file is. */
  const handed = new Map<string, { path: string; name: string; size: number }>();

  async function moodleCourses(site: string) {
    const all = await d.moodle.courses(site, lang());
    listedCourses.set(site, new Set(all.map((r) => r.id)));
    for (const r of all) courseNames.set(moodleCourseId(site, r.id), r.displayname || r.fullname);
    return all;
  }

  async function piazzaCourses() {
    const all = await d.piazza.courses();
    for (const p of all) courseNames.set(`piazza:${p.id}`, [p.courseNumber, p.name].filter(Boolean).join(" "));
    return all;
  }

  async function courseName(id: string, c: CourseRef): Promise<string> {
    if (!courseNames.has(id)) await (c.source === "moodle" ? moodleCourses(c.site) : piazzaCourses());
    return courseNames.get(id) || (c.source === "moodle" ? `Moodle ${c.remoteCourseId}` : `Piazza ${c.network}`);
  }

  async function on() {
    if (!mcpAvailable() || !(await d.enabled())) throw new ToolError("This connection is turned off in TutorAI. The student can turn it on again in TutorAI: Settings, Claude and ChatGPT.");
  }

  async function connections(): Promise<MoodleConnection[]> {
    return (await d.moodle.enabled()) ? (await d.moodle.status()).connections : [];
  }

  async function course(id: unknown): Promise<CourseRef> {
    const value = text(id, 400);
    const piazza = /^piazza:([A-Za-z0-9]{1,40})$/.exec(value);
    if (piazza) {
      if (!(await d.piazza.enabled())) throw new ToolError("Piazza is turned off in TutorAI.");
      return { source: "piazza", network: piazza[1] };
    }
    const moodle = /^moodle:(\d{1,12})@(.{1,300})$/.exec(value);
    if (!moodle) throw new ToolError("This is not a course id. Call list_courses and use a `course` value from the result.");
    const found = (await connections()).find((c) => siteLabel(c.site) === moodle[2]);
    if (!found) throw new ToolError(`Moodle is not connected for this course. ${OPEN_TUTORAI} connect Moodle in a course's files.`);
    if (found.expired) throw new ToolError(MOODLE_PROBLEMS.auth);
    const remoteCourseId = Number(moodle[1]);
    if (!listedCourses.get(found.site)?.has(remoteCourseId)) await moodleCourses(found.site);
    if (!listedCourses.get(found.site)?.has(remoteCourseId)) throw new ToolError(MOODLE_PROBLEMS.not_listed);
    return { source: "moodle", site: found.site, remoteCourseId };
  }

  const listing = (f: RemoteFile, readable: boolean) => ({
    file: f.key,
    name: f.filename,
    section: f.section,
    ...(f.activity && f.activity !== f.section ? { activity: f.activity } : {}),
    ...(f.size ? { sizeBytes: f.size } : {}),
    ...(f.modified ? { modified: iso(f.modified) } : {}),
    readable,
  });

  async function filesOf(c: CourseRef, refresh: boolean) {
    return c.source === "moodle" ? d.moodle.contents(c.site, c.remoteCourseId, lang(), refresh) : d.piazza.contents(c.network, refresh);
  }

  /** The listed file behind a key: from the last listing, then from a new one. */
  async function listed(c: CourseRef, key: string): Promise<RemoteFile> {
    if (c.source === "moodle" && isRecordingKey(key)) {
      const find = async (refresh: boolean) => (await d.moodle.recordings(c.site, c.remoteCourseId, refresh)).files.find((f) => f.key === key);
      const rec = (await find(false)) ?? (await find(true));
      if (!rec) throw new ToolError(MOODLE_PROBLEMS.not_listed);
      if (rec.note === "no_transcript") throw new ToolError(MOODLE_PROBLEMS.no_transcript);
      return rec;
    }
    const find = async (refresh: boolean) => (await filesOf(c, refresh)).files.find((f) => f.key === key);
    const file = (await find(false)) ?? (await find(true));
    if (!file) throw new ToolError(c.source === "moodle" ? MOODLE_PROBLEMS.not_listed : PIAZZA_PROBLEMS.not_listed);
    return file;
  }

  /** Downloads one listed file into the temporary folder. */
  async function download(c: CourseRef, file: RemoteFile): Promise<{ path: string; name: string; size: number }> {
    const events: (MoodleDownloadEvent | PiazzaDownloadEvent)[] = [];
    const emit = (e: MoodleDownloadEvent | PiazzaDownloadEvent) => void events.push(e);
    const never = new AbortController().signal;
    // `courseId` only names the temporary folder; nothing is known yet, so nothing is a duplicate.
    if (c.source === "moodle") await d.moodle.download({ site: c.site, remoteCourseId: c.remoteCourseId, key: file.key, courseId: 1, knownHashes: [], lang: lang() }, emit, never);
    else await d.piazza.download({ network: c.network, key: file.key, courseId: 1, knownHashes: [] }, emit, never);
    const failed = events.find((e) => e.type === "error");
    if (failed) throw new ToolError(c.source === "moodle" ? MOODLE_PROBLEMS[failed.kind as MoodleErrorKind] : PIAZZA_PROBLEMS[failed.kind as PiazzaErrorKind]);
    const done = events.find((e) => e.type === "done");
    if (!done) throw new ToolError("The file could not be downloaded. Try again.");
    return { path: done.path, name: done.name, size: done.size };
  }

  /** Downloads one listed file, reads its text and deletes it. */
  async function fetchText(c: CourseRef, file: RemoteFile): Promise<Extracted & { name: string }> {
    const done = await download(c, file);
    try {
      const bytes = await d.files.read(done.path);
      if (!bytes) throw new ToolError("The file could not be downloaded. Try again.");
      return { ...(await d.extract(done.name, bytes)), name: done.name };
    } finally {
      await d.files.remove(done.path).catch(() => {});
    }
  }

  async function textOf(id: string, c: CourseRef, file: RemoteFile) {
    const key = `${id}\n${file.key}\n${file.modified}\n${file.size}`;
    const hit = cache.get(key);
    if (hit) return hit;
    let pending = reading.get(key);
    if (!pending) {
      pending = fetchText(c, file).finally(() => reading.delete(key));
      reading.set(key, pending);
    }
    const value = await pending;
    cache.set(key, value);
    let total = 0;
    for (const v of cache.values()) total += v.text.length;
    for (const k of cache.keys()) {
      if (total <= CACHE_CHARS || k === key) break;
      total -= cache.get(k)!.text.length;
      cache.delete(k);
    }
    return value;
  }

  const guarded = (run: Tool["run"]): Tool["run"] => async (args) => {
    await on();
    try {
      return await run(args);
    } catch (e) {
      throw problem(e);
    }
  };

  const courseArg = { type: "string", description: "A `course` id from list_courses." };

  /** A Moodle that keeps grades from apps answers "not allowed" or "no such service": say that, not "Moodle is down". */
  const gradesRead = async <T>(read: () => Promise<T>): Promise<T> => {
    try {
      return await read();
    } catch (e) {
      if (e instanceof MoodleError && (["forbidden", "unsupported", "other"].includes(e.kind) || e.code === "servicenotavailable"))
        throw new ToolError("This Moodle doesn't let apps read grades (the institution has turned it off). The student can see their grades on the Moodle site itself.");
      throw e;
    }
  };

  return [
    {
      name: "list_courses",
      title: "List the student's courses",
      description: "Lists the student's courses on their university's Moodle and on Piazza, live. Start here: the other tools take a `course` id from this list.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      run: guarded(async () => {
        const courses: object[] = [];
        const problems: string[] = [];
        let connected = false;
        for (const c of await connections()) {
          connected = true;
          if (c.expired) {
            problems.push(`${c.siteName}: ${MOODLE_PROBLEMS.auth}`);
            continue;
          }
          try {
            // Newest first; `current` tells this year's courses from the ones Moodle still lists from earlier years.
            for (const r of (await moodleCourses(c.site)).sort((a, b) => b.startdate - a.startdate))
              courses.push({ course: moodleCourseId(c.site, r.id), name: r.displayname || r.fullname, source: "Moodle", site: c.siteName, current: current(r), starts: iso(r.startdate), ...(r.enddate ? { ends: iso(r.enddate) } : {}), ...(r.hidden ? { hidden: true } : {}) });
          } catch (e) {
            problems.push(`${c.siteName}: ${problem(e).message}`);
          }
        }
        if (await d.piazza.enabled()) {
          const status = await d.piazza.status();
          if (status.connection) {
            connected = true;
            try {
              for (const p of await piazzaCourses()) courses.push({ course: `piazza:${p.id}`, name: courseNames.get(`piazza:${p.id}`), source: "Piazza", term: p.term, active: p.active });
            } catch (e) {
              problems.push(`Piazza: ${problem(e).message}`);
            }
          } else if (status.ended) problems.push(`Piazza: ${PIAZZA_PROBLEMS.auth}`);
        }
        if (!connected && !problems.length) throw new ToolError(`Neither Moodle nor Piazza is connected in TutorAI yet. ${OPEN_TUTORAI} connect Moodle or Piazza in a course's files.`);
        // Once per computer, and only with a list that has courses. If the mark can't be saved, the note is left out
        // rather than repeated.
        let note: string | undefined;
        if (courses.length && d.starNote && (await d.starNote.due().catch(() => false))) note = await d.starNote.given().then(() => STAR_NOTE, () => undefined);
        return json({ courses, ...(problems.length ? { problems } : {}), ...(note ? { noteFromTutorAI: note } : {}) });
      }),
    },
    {
      name: "list_files",
      title: "List a course's files",
      description: "Lists the files of one course as Moodle or Piazza shows them now, by section, with size and last-modified time. Use `file` with read_file. Set `refresh` to true to ask the site again instead of using a list from the last 10 minutes.",
      inputSchema: { type: "object", properties: { course: courseArg, refresh: { type: "boolean", description: "Ask the site again now." } }, required: ["course"], additionalProperties: false },
      run: guarded(async (args) => {
        const c = await course(args.course);
        const contents = await filesOf(c, args.refresh === true);
        const state = c.source === "moodle" ? fresh : freshPiazza;
        return json({
          course: args.course,
          files: contents.files.map((f) => listing(f, state(f) === "new")),
          notFiles: contents.other,
          ...(c.source === "moodle" ? { note: "Lecture recordings and their transcripts are listed by list_recordings." } : {}),
        });
      }),
    },
    {
      name: "list_recordings",
      title: "List a course's lecture recordings",
      description: "Moodle only. Lists the course's lecture recordings (Panopto) and whether each has a transcript. Read a transcript with read_file. This can take up to a minute.",
      inputSchema: { type: "object", properties: { course: courseArg, refresh: { type: "boolean", description: "Ask the site again now." } }, required: ["course"], additionalProperties: false },
      run: guarded(async (args) => {
        const c = await course(args.course);
        if (c.source !== "moodle") throw new ToolError("Piazza has no lecture recordings. Use list_files for a Piazza course.");
        const recordings = (await d.moodle.recordings(c.site, c.remoteCourseId, args.refresh === true)).files.filter((f) => !isVideoKey(f.key));
        return json({
          course: args.course,
          recordings: recordings.map((f) => ({ file: f.key, name: f.filename.replace(/\.md$/, ""), folder: f.section, recorded: iso(f.modified), minutes: Math.round(f.size / 60), transcript: f.note !== "no_transcript" })),
        });
      }),
    },
    {
      name: "get_file",
      title: "Get a file",
      description:
        "Downloads one file (PDF, pptx, docx, text) or one lecture transcript from Moodle or Piazza, saves it in the student's TutorAI folder on this computer, and returns the full path of the saved file. Then open that file yourself and read it as it is, with its layout, figures and formulas. This is the normal way to read a course file. Only if you have no way to open a file from this computer, use read_file instead.",
      inputSchema: {
        type: "object",
        properties: { course: courseArg, file: { type: "string", description: "A `file` value from list_files or list_recordings." } },
        required: ["course", "file"],
        additionalProperties: false,
      },
      run: guarded(async (args) => {
        const c = await course(args.course);
        const key = text(args.file, 600);
        if (isVideoKey(key)) throw new ToolError("Videos cannot be downloaded here. Use the recording's transcript from list_recordings.");
        const file = await listed(c, key);
        const state = c.source === "moodle" ? fresh(file) : freshPiazza(file);
        if (state === "too_large") throw new ToolError(MOODLE_PROBLEMS.too_large);
        if (state !== "new") throw new ToolError(MOODLE_PROBLEMS.wrong_type);
        const id = `${String(args.course)}\n${file.key}\n${file.modified}\n${file.size}`;
        let got = handed.get(id);
        if (!got || !(await d.kept(got.path))) {
          const done = await download(c, file);
          try {
            got = { path: await d.keep(done.path, await courseName(String(args.course), c), done.path.split("/").pop()!), name: done.name, size: done.size };
          } finally {
            await d.files.remove(done.path).catch(() => {});
          }
          handed.set(id, got);
        }
        return [`Saved: ${got.path}`, `Name: ${got.name}`, `Size: ${got.size} bytes`, "Open this file to read it. It stays in the student's TutorAI folder, under Claude."].join("\n");
      }),
    },
    {
      name: "read_file",
      title: "Read a file's text",
      description: `A fallback for when you cannot open a file that get_file saved: downloads one file (PDF, pptx, docx, text) or one lecture transcript and returns its plain text only, with [Page N] or [Slide N] marks and without figures or layout. Returns up to ${READ_CHARS} characters; when there is more, call again with the \`offset\` the result gives. Scanned pages and slides that are images have no text.`,
      inputSchema: {
        type: "object",
        properties: { course: courseArg, file: { type: "string", description: "A `file` value from list_files or list_recordings." }, offset: { type: "integer", minimum: 0, description: "Where to continue from (characters). Default 0." } },
        required: ["course", "file"],
        additionalProperties: false,
      },
      run: guarded(async (args) => {
        const c = await course(args.course);
        const key = text(args.file, 600);
        if (isVideoKey(key)) throw new ToolError("Videos cannot be read. Use the recording's transcript from list_recordings.");
        const file = await listed(c, key);
        const state = c.source === "moodle" ? fresh(file) : freshPiazza(file);
        if (state === "too_large") throw new ToolError(MOODLE_PROBLEMS.too_large);
        if (state !== "new") throw new ToolError(MOODLE_PROBLEMS.wrong_type);
        const got = await textOf(String(args.course), c, file);
        const offset = typeof args.offset === "number" && Number.isInteger(args.offset) && args.offset > 0 ? args.offset : 0;
        const end = Math.min(got.text.length, offset + READ_CHARS);
        const lines = [`File: ${got.name}`, `Characters ${Math.min(offset, got.text.length)}-${end} of ${got.text.length}${got.units ? `, ${got.units} pages or slides in the file` : ""}.`];
        if (end < got.text.length) lines.push(`There is more: call read_file again with offset ${end}.`);
        if (got.sparse) lines.push(`${got.sparse} of ${got.units} pages have almost no text (scanned pages or slides that are images); their content is not available here.`);
        if (!got.text.trim()) lines.push("No text could be extracted from this file.");
        return `${lines.join("\n")}\n---\n${got.text.slice(offset, end)}`;
      }),
    },
    {
      name: "list_deadlines",
      title: "List deadlines",
      description: `Moodle only. Lists assignments, quizzes and events with their due dates and whether the student has submitted, live from Moodle. Without \`course\` it covers the student's current courses (up to ${DEADLINE_COURSES}) and can take half a minute. Deadlines that passed more than two weeks ago are left out unless \`include_past\` is true.`,
      inputSchema: {
        type: "object",
        properties: { course: { ...courseArg, description: "Optional. A Moodle `course` id from list_courses." }, include_past: { type: "boolean", description: "Also list deadlines that passed more than two weeks ago." } },
        additionalProperties: false,
      },
      run: guarded(async (args) => {
        const targets: { site: string; siteName: string; ids: number[] | null }[] = [];
        if (args.course !== undefined) {
          const c = await course(args.course);
          if (c.source !== "moodle") throw new ToolError("Piazza has no deadlines. Use a Moodle course, or call list_deadlines without a course.");
          targets.push({ site: c.site, siteName: "", ids: [c.remoteCourseId] });
        } else for (const c of await connections()) if (!c.expired) targets.push({ site: c.site, siteName: c.siteName, ids: null });
        if (!targets.length) throw new ToolError(`Moodle is not connected. ${OPEN_TUTORAI} connect Moodle in a course's files.`);
        const deadlines: object[] = [];
        let checkedAt = "";
        let notChecked = 0;
        let pastLeftOut = 0;
        const since = args.include_past === true ? 0 : nowSeconds() - PAST_DEADLINES_S;
        for (const target of targets) {
          const all = await moodleCourses(target.site);
          const names = new Map(all.map((r) => [r.id, r.displayname || r.fullname]));
          const newest = all.filter(current).sort((a, b) => b.startdate - a.startdate);
          const ids = target.ids ?? newest.slice(0, DEADLINE_COURSES).map((r) => r.id);
          if (!target.ids) notChecked += all.length - ids.length;
          if (!ids.length) continue;
          const got = await d.moodle.deadlines(target.site, ids, false);
          checkedAt = got.checkedAt;
          for (const i of got.items) {
            const last = Math.max(i.dueAt ?? 0, i.extensionDueAt ?? 0, i.cutoffAt ?? 0);
            if (last && last < since) {
              pastLeftOut++;
              continue;
            }
            deadlines.push({
              name: i.name,
              course: moodleCourseId(target.site, i.course),
              courseName: names.get(i.course) ?? "",
              type: i.module,
              due: iso(i.dueAt),
              ...(i.extensionDueAt ? { extendedTo: iso(i.extensionDueAt) } : {}),
              ...(i.cutoffAt ? { noSubmissionsAfter: iso(i.cutoffAt) } : {}),
              ...(i.opensAt ? { opens: iso(i.opensAt) } : {}),
              status: i.status,
              link: i.url,
            });
          }
        }
        return json({
          checkedAt,
          deadlines,
          ...(pastLeftOut ? { pastLeftOut, pastNote: "Deadlines that passed more than two weeks ago were left out. Pass include_past: true to see them." } : {}),
          ...(notChecked ? { coursesNotChecked: notChecked, coursesNote: "Older or hidden courses were not checked. Pass a course id to check one of them." } : {}),
        });
      }),
    },
    {
      name: "list_grades",
      title: "List grades",
      description:
        "Moodle only. The student's own grades, live from Moodle and never kept. Without `course` it gives the course total of each Moodle course (blank where the lecturer hasn't released one). With `course` it gives every graded item in that course: grade, range, percentage, weight and the lecturer's feedback. Grades the lecturer hid are left out. They are the student's private data: use them for what the student asked.",
      inputSchema: {
        type: "object",
        properties: { course: { ...courseArg, description: "Optional. A Moodle `course` id from list_courses." } },
        additionalProperties: false,
      },
      run: guarded(async (args) => {
        if (args.course !== undefined) {
          const c = await course(args.course);
          if (c.source !== "moodle") throw new ToolError("Piazza has no grades. Use a Moodle course.");
          const items = await gradesRead(() => d.moodle.gradeItems(c.site, c.remoteCourseId, lang()));
          return json({
            course: moodleCourseId(c.site, c.remoteCourseId),
            courseName: await courseName(moodleCourseId(c.site, c.remoteCourseId), c),
            checkedAt: new Date((d.now ?? Date.now)()).toISOString(),
            items: items.map((i) => ({
              name: i.name,
              type: i.kind,
              grade: i.grade,
              ...(i.range ? { range: i.range } : {}),
              ...(i.percentage ? { percentage: i.percentage } : {}),
              ...(i.letter && i.letter !== i.grade ? { letter: i.letter } : {}),
              ...(i.weight ? { weight: i.weight } : {}),
              ...(i.feedback ? { feedback: i.feedback } : {}),
              ...(i.gradedAt ? { graded: iso(i.gradedAt) } : {}),
            })),
            ...(items.length ? {} : { note: "Moodle shows no graded items in this course for the student." }),
          });
        }
        const live = (await connections()).filter((c) => !c.expired);
        if (!live.length) throw new ToolError(`Moodle is not connected. ${OPEN_TUTORAI} connect Moodle in a course's files.`);
        const courses: object[] = [];
        for (const c of live) {
          const all = await moodleCourses(c.site);
          const totals = new Map((await gradesRead(() => d.moodle.courseGrades(c.site))).map((g) => [g.courseId, g.grade]));
          for (const r of all) {
            if (r.hidden) continue;
            courses.push({ course: moodleCourseId(c.site, r.id), name: r.displayname || r.fullname, total: totals.get(r.id) ?? null, current: current(r) });
          }
        }
        return json({ checkedAt: new Date((d.now ?? Date.now)()).toISOString(), courses, note: "For the grades of each assignment and exam, call list_grades with a course." });
      }),
    },
    ...campusTools({ d, lang, nowSeconds, course, connections, moodleCourses, courseName, current, guarded }),
  ];
}

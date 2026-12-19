import { z } from "zod";
import { isSiteFileUrl } from "./flatten.ts";
import { plain } from "./grades.ts";
import { MAX_KEY_LENGTH, type RawContents, type RemoteFile } from "./schemas.ts";

/**
 * What Claude Desktop and the ChatGPT app read from Moodle beyond files, deadlines and grades, and
 * the answers to the few actions they may take (docs/rfc-mcp-write.md). Pure: TutorAI Local makes
 * the calls. Every schema keeps only what a tool returns: HTML becomes plain text with a length
 * limit; pictures, emails, groups and profile links of other people are dropped when an answer is
 * parsed.
 */

const str = (max: number) => z.string().nullable().optional().transform((v) => (v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max));
const seconds = z.number().nullable().optional().transform((v) => (v && v > 0 ? Math.floor(v) : null));
const flag = z.union([z.boolean(), z.number(), z.string()]).nullable().optional().transform((v) => v === true || v === 1 || v === "1");
const count = z.number().nullable().optional().transform((v) => (typeof v === "number" && v > 0 ? Math.floor(v) : 0));
const list = <T extends z.ZodType>(item: T) => z.array(item).nullable().optional().transform((v): z.infer<T>[] => v ?? []);

/** HTML that other people wrote → plain text of at most `max` characters, without scripts and styles. */
const rich = (max: number) => z.string().nullable().optional().transform((v) => htmlToText(v ?? "", max));

/** Plain text → the HTML Moodle stores for a post: escaped, one paragraph per blank-line block. */
export function textToHtml(text: string): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

const htmlToText = (html: string, max: number) => plain(max).parse(html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ""));

/** A quiz question as Moodle renders it → text that keeps which choice was ticked and what was typed. */
export function questionText(html: string, max = 5000): string {
  const attr = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, "i").exec(tag)?.[1] ?? "";
  const marked = html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<input\b[^>]*>/gi, (tag) => {
      const type = attr(tag, "type").toLowerCase();
      if (type === "radio" || type === "checkbox") return /\bchecked\b/i.test(tag) ? "[x] " : "[ ] ";
      if (type === "text" || type === "number") return ` [answer: ${attr(tag, "value")}] `;
      return "";
    })
    .replace(/<option\b[^>]*\bselected\b[^>]*>/gi, "[x] ")
    .replace(/<option\b[^>]*>/gi, "[ ] ")
    .replace(/<\/(div|option|tr|h[1-6])>/gi, "\n");
  return htmlToText(marked, max);
}

/* ---------------- Assignments ---------------- */

const FileRef = z.object({ filename: str(300), filesize: count, fileurl: z.string().max(2000).nullable().optional(), timemodified: seconds });
type FileRef = z.infer<typeof FileRef>;

/** `mod_assign_get_assignments`, with what the brief and a submission need. */
export const AssignmentDetails = z.object({
  courses: list(
    z.object({
      id: z.number(),
      assignments: list(
        z.object({
          id: z.number(),
          cmid: z.number(),
          course: z.number(),
          name: str(200),
          intro: rich(8000),
          duedate: seconds,
          cutoffdate: seconds,
          allowsubmissionsfromdate: seconds,
          grade: z.number().nullable().optional(),
          nosubmissions: flag,
          submissiondrafts: flag,
          teamsubmission: flag,
          configs: list(z.object({ plugin: z.string(), subtype: z.string(), name: z.string(), value: z.string() })),
          introattachments: list(FileRef),
        }),
      ),
    }),
  ),
});
export type AssignmentDetail = z.infer<typeof AssignmentDetails>["courses"][number]["assignments"][number];

/** What an assignment lets the student hand in. */
export function submissionRules(a: AssignmentDetail) {
  const config = (plugin: string, name: string) => a.configs.find((c) => c.subtype === "assignsubmission" && c.plugin === plugin && c.name === name)?.value ?? "";
  const types = config("file", "filetypeslist").split(/[,;\s]+/).filter(Boolean);
  return {
    files: config("file", "enabled") === "1",
    onlineText: config("onlinetext", "enabled") === "1",
    maxFiles: Number(config("file", "maxfilesubmissions")) || 0,
    maxBytes: Number(config("file", "maxsubmissionsizebytes")) || 0,
    /** Lower-case extensions with the dot, or empty when any type is accepted (or Moodle names a group of types). */
    extensions: types.length && types.every((t) => /^\.[A-Za-z0-9]{1,10}$/.test(t)) ? types.map((t) => t.toLowerCase()) : [],
  };
}

export const assignmentFileKey = (cmid: number, filename: string) => `${cmid}:/assignment/${filename}`;

/** The files lecturers attached to assignments, as course files (docs/rfc-mcp-write.md D12). */
export function assignmentFiles(assignments: AssignmentDetail[], sections: RawContents, site: string): { files: RemoteFile[]; urls: Map<string, string> } {
  const sectionOf = new Map<number, string>();
  for (const s of sections) for (const m of s.modules) sectionOf.set(m.id, s.name);
  const files: RemoteFile[] = [];
  const urls = new Map<string, string>();
  for (const a of assignments) {
    // Only assignments the course page shows the student.
    if (!sectionOf.has(a.cmid)) continue;
    for (const f of a.introattachments) {
      const key = assignmentFileKey(a.cmid, f.filename);
      if (!f.filename || !f.fileurl || !isSiteFileUrl(f.fileurl, site) || key.length > MAX_KEY_LENGTH || urls.has(key)) continue;
      urls.set(key, f.fileurl);
      files.push({ key, cmid: a.cmid, modname: "assign", section: sectionOf.get(a.cmid) ?? "", activity: a.name, filename: f.filename, filepath: "/assignment/", size: f.filesize, modified: f.timemodified ?? 0 });
    }
  }
  return { files, urls };
}

const SubmissionPlugin = z.object({ type: str(40), fileareas: list(z.object({ files: list(FileRef) })), editorfields: list(z.object({ text: rich(4000) })) });
const Submission = z.object({ status: str(40), timemodified: seconds, plugins: list(SubmissionPlugin) }).nullable().optional();
/** `mod_assign_get_submission_status`: the student's own submission, grade and feedback. */
export const SubmissionDetails = z.object({
  lastattempt: z.object({ submission: Submission, teamsubmission: Submission, locked: flag, graded: flag, canedit: flag, gradingstatus: str(40), extensionduedate: seconds }).nullable().optional(),
  feedback: z.object({ gradefordisplay: rich(100), gradeddate: seconds, plugins: list(SubmissionPlugin) }).nullable().optional(),
});
export type SubmissionDetails = z.infer<typeof SubmissionDetails>;

export interface SubmissionInfo {
  /** "new" (nothing handed in), "draft", "submitted", "reopened". */
  status: string;
  modifiedAt: number | null;
  files: string[];
  text: string;
  locked: boolean;
  canEdit: boolean;
  graded: boolean;
  grade: string | null;
  gradedAt: number | null;
  feedback: string;
  feedbackFiles: string[];
  extendedTo: number | null;
}

export function submissionOf(d: SubmissionDetails): SubmissionInfo {
  const sub = d.lastattempt?.teamsubmission ?? d.lastattempt?.submission ?? null;
  const names = (plugins: z.infer<typeof SubmissionPlugin>[]) => plugins.flatMap((p) => p.fileareas.flatMap((a) => a.files.map((f) => f.filename))).filter(Boolean);
  const texts = (plugins: z.infer<typeof SubmissionPlugin>[]) => plugins.flatMap((p) => p.editorfields.map((e) => e.text)).filter(Boolean).join("\n");
  return {
    status: sub?.status || "new",
    modifiedAt: sub?.timemodified ?? null,
    files: names(sub?.plugins ?? []),
    text: texts(sub?.plugins ?? []),
    locked: d.lastattempt?.locked ?? false,
    canEdit: d.lastattempt?.canedit ?? false,
    graded: d.lastattempt?.graded ?? false,
    grade: d.feedback?.gradefordisplay || null,
    gradedAt: d.feedback?.gradeddate ?? null,
    feedback: texts(d.feedback?.plugins ?? []),
    feedbackFiles: names(d.feedback?.plugins ?? []),
    extendedTo: d.lastattempt?.extensionduedate ?? null,
  };
}

/** `mod_assign_save_submission` answers a list of warnings: empty means saved. */
export const Warnings = list(z.object({ warningcode: str(80), message: str(300) }));
export const StatusAnswer = z.object({ status: flag, warnings: Warnings });

/** `webservice/upload.php`: the draft area the file went to. */
export const UploadAnswer = z.array(z.object({ itemid: z.number(), filename: str(300) })).min(1);

/* ---------------- Forums ---------------- */

export const Forums = z.array(z.object({ id: z.number(), course: z.number(), type: str(30), name: str(200), intro: rich(1000), numdiscussions: count, cancreatediscussions: flag }));
export type Forum = z.infer<typeof Forums>[number];

export const Discussions = z.object({
  discussions: list(
    z.object({
      /** The first post's id. */
      id: z.number(),
      discussion: z.number(),
      name: str(300),
      message: rich(1500),
      userfullname: str(100),
      created: seconds,
      timemodified: seconds,
      numreplies: count,
      pinned: flag,
      locked: flag,
      canreply: flag,
    }),
  ),
});
export type Discussion = z.infer<typeof Discussions>["discussions"][number];

const Post = z.object({
  id: z.number(),
  subject: str(300),
  message: rich(6000),
  author: z.object({ id: z.number().nullable().optional(), fullname: str(100) }).nullable().optional(),
  discussionid: z.number(),
  parentid: z.number().nullable().optional(),
  timecreated: seconds,
  isdeleted: flag,
  capabilities: z.object({ reply: flag, delete: flag }).nullable().optional(),
  attachments: list(z.object({ filename: str(300) })),
});
export type Post = z.infer<typeof Post>;
export const Posts = z.object({ posts: list(Post), forumid: z.number().nullable().optional(), courseid: z.number().nullable().optional() });
export type Posts = z.infer<typeof Posts>;
export const NewDiscussion = z.object({ discussionid: z.number() });
export const NewPost = z.object({ postid: z.number() });

/* ---------------- Notifications and messages ---------------- */

export const Notifications = z.object({
  notifications: list(z.object({ id: z.number(), subject: str(300), smallmessage: rich(600), fullmessage: rich(1500), fullmessagehtml: rich(1500), contexturl: str(600), timecreated: seconds, read: flag, component: str(60), eventtype: str(60) })),
  unreadcount: count,
});
export type Notifications = z.infer<typeof Notifications>;

const Member = z.object({ id: z.number(), fullname: str(100) });
const Message = z.object({ id: z.number(), useridfrom: z.number(), text: rich(3000), timecreated: seconds });
export const Conversations = z.object({ conversations: list(z.object({ id: z.number(), name: str(200), unreadcount: count, members: list(Member), messages: list(Message) })) });
export type Conversations = z.infer<typeof Conversations>;
export const ConversationMessages = z.object({ id: z.number(), members: list(Member), messages: list(Message) });
export type ConversationMessages = z.infer<typeof ConversationMessages>;
/** `core_message_send_instant_messages`: one answer per message; `msgid` is -1 when it was refused. */
export const SentMessages = z.array(z.object({ msgid: z.number(), errormessage: str(300) })).min(1);

/* ---------------- Quizzes ---------------- */

export const Quizzes = z.object({ quizzes: list(z.object({ id: z.number(), course: z.number(), name: str(200), intro: rich(1000), timeopen: seconds, timeclose: seconds, grade: z.number().nullable().optional() })) });
export type Quiz = z.infer<typeof Quizzes>["quizzes"][number];
export const Attempts = z.object({ attempts: list(z.object({ id: z.number(), quiz: z.number(), attempt: count, state: str(30), timestart: seconds, timefinish: seconds, sumgrades: z.number().nullable().optional() })) });
export type Attempt = z.infer<typeof Attempts>["attempts"][number];
export const BestGrade = z.object({ hasgrade: flag, grade: z.number().nullable().optional() });
const shownNumber = z.union([z.string(), z.number()]).nullable().optional().transform((v) => (v === null || v === undefined || v === "" ? null : String(v).slice(0, 40)));
export const AttemptReview = z.object({
  grade: shownNumber,
  attempt: z.object({ id: z.number(), quiz: z.number(), state: str(30) }),
  questions: list(z.object({ slot: z.number(), type: str(40), number: shownNumber, html: z.string().nullable().optional().transform((v) => questionText(v ?? "")), status: str(100), mark: shownNumber, maxmark: z.number().nullable().optional() })),
});
export type AttemptReview = z.infer<typeof AttemptReview>;

/* ---------------- Pages, links, search, calendar ---------------- */

export const Pages = z.object({ pages: list(z.object({ id: z.number(), course: z.number(), name: str(200), intro: rich(500), content: rich(20_000) })) });
export const Urls = z.object({ urls: list(z.object({ id: z.number(), course: z.number(), name: str(200), intro: rich(500), externalurl: str(1000) })) });

export const SearchResults = z.object({
  totalcount: count,
  results: list(z.object({ title: rich(300), content: rich(800), areaname: str(60), componentname: str(60), coursefullname: rich(200), timemodified: seconds, docurl: str(600), userfullname: str(100) })),
});
export type SearchResults = z.infer<typeof SearchResults>;

const CalendarEvent = z.object({ id: z.number(), name: str(300), description: rich(1000), eventtype: str(30), courseid: z.number().nullable().optional(), userid: z.number().nullable().optional(), modulename: str(40), timestart: seconds, timeduration: count });
export type CalendarEvent = z.infer<typeof CalendarEvent>;
export const CalendarEvents = z.object({ events: list(CalendarEvent) });
export const OneCalendarEvent = z.object({ event: CalendarEvent });
export const CreatedEvents = z.object({ events: z.array(z.object({ id: z.number() })).min(1) });

/* ---------------- People and groups ---------------- */

export const Participants = z.array(z.object({ id: z.number(), fullname: str(100), roles: list(z.object({ shortname: str(60), name: str(100) })) }));
export type Participant = z.infer<typeof Participants>[number];

const TEACHING_ROLE = /teacher|assistant|instructor|lecturer|tutor|coordinator/i;
/** The course's teaching staff. Anyone with a student role is left out, whatever else they hold. */
export function staffOf(participants: Participant[]): { id: number; name: string; roles: string[] }[] {
  return participants
    .filter((p) => p.roles.some((r) => TEACHING_ROLE.test(r.shortname)) && !p.roles.some((r) => /student|guest/i.test(r.shortname)))
    .map((p) => ({ id: p.id, name: p.fullname, roles: p.roles.map((r) => r.name || r.shortname) }));
}

export const GroupOptions = z.object({ options: list(z.object({ id: z.number(), name: rich(200), maxanswers: count, countanswers: count, checked: flag, disabled: flag })) });
export type GroupOption = z.infer<typeof GroupOptions>["options"][number];

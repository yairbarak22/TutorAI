import { z } from "zod";
import {
  AssignmentDetails,
  AttemptReview,
  Attempts,
  BestGrade,
  CalendarEvents,
  ConversationMessages,
  Conversations,
  CreatedEvents,
  Discussions,
  Forums,
  GroupOptions,
  NewDiscussion,
  NewPost,
  Notifications,
  OneCalendarEvent,
  Pages,
  Participants,
  Posts,
  Quizzes,
  SearchResults,
  SentMessages,
  StatusAnswer,
  SubmissionDetails,
  Urls,
  Warnings,
  type AssignmentDetail,
} from "./campus.ts";
import { AssignmentsAnswer, type RemoteAssignment, SubmissionStatus, TimelineAnswer } from "./deadlines.ts";
import { CourseGradesAnswer, GradeItemsAnswer } from "./grades.ts";
import { LaunchData, LtiList } from "./panopto.ts";
import { type MoodleErrorKind, RawContents, RawCourse, type RemoteCourse, SiteInfo } from "./schemas.ts";

/** The three calls every Moodle client uses, plus the settings that make names single-language. */
export const NEEDED_FUNCTIONS = ["core_webservice_get_site_info", "core_enrol_get_users_courses", "core_course_get_contents"] as const;

export class MoodleError extends Error {
  constructor(
    public kind: MoodleErrorKind,
    /** Moodle's own error code, for the log. Never shown to the student. */
    public code = "",
  ) {
    super(code ? `moodle: ${kind} (${code})` : `moodle: ${kind}`);
  }
}

/** A minimal fetch: the server passes one bound to a site, with its host, path and pacing rules. */
export type MoodleFetch = (url: string, init: { method: "POST"; body: string; headers: Record<string, string>; signal?: AbortSignal }) => Promise<{ status: number; contentType: string; text: string }>;

const AUTH = new Set(["invalidtoken", "wsaccessusersuspended", "wsaccessuserdeleted", "wsaccessuserexpired", "wsaccessusernologin", "wsaccessuserunconfirmed"]);
const POLICY = new Set(["sitepolicynotagreed", "usernotfullysetup", "forcepasswordchangenotice", "passwordisexpired"]);
const FORBIDDEN = new Set(["nopermissions", "requireloginerror", "notingroup", "coursehidden", "errorcoursecontextnotvalid"]);
const UNAVAILABLE = new Set(["sitemaintenance", "upgraderunning", "enablewsdescription", "servicenotavailable"]);

/** Maps a Moodle error code (and message, for the one case that needs it) to a kind. */
export function errorKind(code: string, message = ""): MoodleErrorKind {
  if (AUTH.has(code)) return "auth";
  // An expired token answers "accessexception" with this text once, then "invalidtoken".
  if (code === "accessexception") return /token/i.test(message) ? "auth" : "forbidden";
  if (POLICY.has(code)) return "policy";
  if (FORBIDDEN.has(code)) return "forbidden";
  if (UNAVAILABLE.has(code)) return "unavailable";
  if (code === "invalidrecord" || code === "invalidparameter") return "unsupported";
  return "other";
}

/**
 * Reads a JSON answer from Moodle. Errors come in two shapes: REST `{ exception, errorcode, message }`
 * and, from token.php and pluginfile.php, `{ error, errorcode }`. HTML where JSON was expected is a
 * challenge or sign-in page.
 */
export function parseAnswer(answer: { status: number; contentType: string; text: string }): unknown {
  const text = answer.text.trimStart();
  if (text.startsWith("<")) throw new MoodleError("blocked", `http${answer.status}`);
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new MoodleError(answer.status >= 500 ? "unavailable" : "unsupported", `http${answer.status}`);
  }
  const err = moodleErrorOf(data);
  if (err) throw err;
  return data;
}

/** The error a JSON body describes, in either shape, or null. */
export function moodleErrorOf(data: unknown): MoodleError | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  if (typeof d.exception === "string" || (typeof d.error === "string" && typeof d.errorcode === "string")) {
    // The site writes this string: keep it only when it looks like one of Moodle's codes.
    const code = typeof d.errorcode === "string" && /^[A-Za-z0-9_]{1,64}$/.test(d.errorcode) ? d.errorcode : "unknown";
    const message = typeof d.message === "string" ? d.message : typeof d.error === "string" ? d.error : "";
    return new MoodleError(errorKind(code, message), code);
  }
  return null;
}

function flatten(prefix: string, value: unknown, out: URLSearchParams) {
  if (Array.isArray(value)) value.forEach((v, i) => flatten(`${prefix}[${i}]`, v, out));
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) flatten(`${prefix}[${k}]`, v, out);
  else out.append(prefix, String(value));
}

export interface ClientOptions {
  /** The site key (validated wwwroot). */
  site: string;
  token: string;
  lang: "he" | "en";
  fetch: MoodleFetch;
  signal?: AbortSignal;
}

export class MoodleClient {
  constructor(private o: ClientOptions) {}

  private async call<S extends z.ZodType>(fn: string, params: Record<string, unknown>, schema: S): Promise<z.infer<S>> {
    const body = new URLSearchParams({
      wstoken: this.o.token,
      wsfunction: fn,
      moodlewsrestformat: "json",
      moodlewssettingfilter: "true",
      moodlewssettinglang: this.o.lang,
    });
    for (const [k, v] of Object.entries(params)) flatten(k, v, body);
    const answer = await this.o.fetch(`${this.o.site}/webservice/rest/server.php`, {
      method: "POST",
      body: body.toString(),
      headers: { "content-type": "application/x-www-form-urlencoded" },
      signal: this.o.signal,
    });
    const parsed = schema.safeParse(parseAnswer(answer));
    if (!parsed.success) throw new MoodleError("unsupported", `shape:${fn}`);
    return parsed.data;
  }

  siteInfo(): Promise<SiteInfo> {
    return this.call("core_webservice_get_site_info", {}, SiteInfo);
  }

  async courses(userId: number): Promise<RemoteCourse[]> {
    const raw = await this.call("core_enrol_get_users_courses", { userid: userId, returnusercount: 0 }, z.array(RawCourse));
    return raw.map((c) => ({
      id: c.id,
      shortname: c.shortname,
      fullname: c.fullname,
      displayname: c.displayname || c.fullname || c.shortname,
      startdate: c.startdate,
      enddate: c.enddate,
      hidden: c.hidden,
      lastaccess: c.lastaccess ?? null,
    }));
  }

  contents(courseId: number): Promise<RawContents> {
    return this.call("core_course_get_contents", { courseid: courseId }, RawContents);
  }

  /** The course's external tools (LTI). Used to find its Panopto activities (docs/rfc-panopto.md §6). */
  async ltis(courseId: number): Promise<LtiList["ltis"]> {
    return (await this.call("mod_lti_get_ltis_by_courses", { courseids: [courseId] }, LtiList)).ltis.filter((l) => l.course === courseId);
  }

  /** The signed launch of one tool, as the Moodle app opens it. Reads only; secret: never logged. */
  launchData(toolId: number): Promise<LaunchData> {
    return this.call("mod_lti_get_tool_launch_data", { toolid: toolId }, LaunchData);
  }

  /** One page of the student's timeline: what needs doing, across all courses (docs/rfc-moodle-deadlines.md §6). */
  timeline(from: number, to: number, afterEventId?: number): Promise<TimelineAnswer> {
    return this.call("core_calendar_get_action_events_by_timesort", { timesortfrom: from, timesortto: to, limitnum: 50, ...(afterEventId ? { aftereventid: afterEventId } : {}) }, TimelineAnswer);
  }

  /** The assignments of these courses, with their dates. */
  async assignments(courseIds: number[]): Promise<RemoteAssignment[]> {
    if (!courseIds.length) return [];
    return (await this.call("mod_assign_get_assignments", { courseids: courseIds }, AssignmentsAnswer)).courses.flatMap((c) => c.assignments);
  }

  /** Whether the student handed this assignment in, and any extension. Nothing else is read. */
  submissionStatus(assignId: number): Promise<SubmissionStatus> {
    return this.call("mod_assign_get_submission_status", { assignid: assignId }, SubmissionStatus);
  }

  /** The student's course total in each of their courses (docs/rfc-mcp.md D12). */
  courseGrades(userId: number): Promise<CourseGradesAnswer> {
    return this.call("gradereport_overview_get_course_grades", { userid: userId }, CourseGradesAnswer);
  }

  /** The student's own grade items in one course. `userid` is required: without it Moodle asks for every student's. */
  gradeItems(courseId: number, userId: number): Promise<GradeItemsAnswer> {
    return this.call("gradereport_user_get_grade_items", { courseid: courseId, userid: userId }, GradeItemsAnswer);
  }

  /* ---------- Claude Desktop and ChatGPT: more to read (docs/rfc-mcp-write.md §5) ---------- */

  async assignmentDetails(courseIds: number[]): Promise<AssignmentDetail[]> {
    if (!courseIds.length) return [];
    return (await this.call("mod_assign_get_assignments", { courseids: courseIds }, AssignmentDetails)).courses.flatMap((c) => c.assignments);
  }

  submissionDetails(assignId: number): Promise<SubmissionDetails> {
    return this.call("mod_assign_get_submission_status", { assignid: assignId }, SubmissionDetails);
  }

  forums(courseId: number) {
    return this.call("mod_forum_get_forums_by_courses", { courseids: [courseId] }, Forums);
  }

  async discussions(forumId: number, perPage: number) {
    return (await this.call("mod_forum_get_forum_discussions", { forumid: forumId, sortorder: -1, page: 0, perpage: perPage }, Discussions)).discussions;
  }

  posts(discussionId: number): Promise<Posts> {
    return this.call("mod_forum_get_discussion_posts", { discussionid: discussionId, sortby: "created", sortdirection: "ASC" }, Posts);
  }

  notifications(userId: number, limit: number): Promise<Notifications> {
    return this.call("message_popup_get_popup_notifications", { useridto: userId, newestfirst: 1, limit, offset: 0 }, Notifications);
  }

  conversations(userId: number, limit: number): Promise<Conversations> {
    return this.call("core_message_get_conversations", { userid: userId, limitfrom: 0, limitnum: limit }, Conversations);
  }

  conversationMessages(userId: number, conversationId: number, limit: number): Promise<ConversationMessages> {
    return this.call("core_message_get_conversation_messages", { currentuserid: userId, convid: conversationId, limitfrom: 0, limitnum: limit, newest: 1 }, ConversationMessages);
  }

  async quizzes(courseId: number) {
    return (await this.call("mod_quiz_get_quizzes_by_courses", { courseids: [courseId] }, Quizzes)).quizzes;
  }

  async attempts(quizId: number) {
    return (await this.call("mod_quiz_get_user_attempts", { quizid: quizId, status: "all" }, Attempts)).attempts;
  }

  bestGrade(quizId: number) {
    return this.call("mod_quiz_get_user_best_grade", { quizid: quizId }, BestGrade);
  }

  attemptReview(attemptId: number): Promise<AttemptReview> {
    return this.call("mod_quiz_get_attempt_review", { attemptid: attemptId, page: -1 }, AttemptReview);
  }

  async pages(courseId: number) {
    return (await this.call("mod_page_get_pages_by_courses", { courseids: [courseId] }, Pages)).pages;
  }

  async urls(courseId: number) {
    return (await this.call("mod_url_get_urls_by_courses", { courseids: [courseId] }, Urls)).urls;
  }

  search(query: string, courseIds: number[]): Promise<SearchResults> {
    return this.call("core_search_get_results", { query, ...(courseIds.length ? { filters: { courseids: courseIds } } : {}), page: 0 }, SearchResults);
  }

  async calendar(from: number, to: number, courseIds: number[]) {
    const events = courseIds.length ? { events: { courseids: courseIds } } : {};
    return (await this.call("core_calendar_get_calendar_events", { ...events, options: { userevents: 1, siteevents: 1, timestart: from, timeend: to, ignorehidden: 1 } }, CalendarEvents)).events;
  }

  async calendarEvent(eventId: number) {
    return (await this.call("core_calendar_get_calendar_event_by_id", { eventid: eventId }, OneCalendarEvent)).event;
  }

  /** One page of a course's participants: ids, names and roles only (docs/rfc-mcp-write.md D5). */
  participants(courseId: number, from: number, limit: number) {
    return this.call(
      "core_enrol_get_enrolled_users",
      { courseid: courseId, options: [{ name: "userfields", value: "id,fullname,roles" }, { name: "limitfrom", value: from }, { name: "limitnumber", value: limit }] },
      Participants,
    );
  }

  async groupOptions(choiceId: number, userId: number) {
    return (await this.call("mod_choicegroup_get_choicegroup_options", { choicegroupid: choiceId, userid: userId }, GroupOptions)).options;
  }

  /* ---------- Claude Desktop and ChatGPT: the nine actions (docs/rfc-mcp-write.md §5). Nothing else in TutorAI writes to Moodle. ---------- */

  async createUserEvent(e: { name: string; description: string; start: number; seconds: number }): Promise<number> {
    const answer = await this.call("core_calendar_create_calendar_events", { events: [{ name: e.name, description: e.description, format: 1, timestart: e.start, timeduration: e.seconds, eventtype: "user" }] }, CreatedEvents);
    return answer.events[0].id;
  }

  async deleteEvent(eventId: number): Promise<void> {
    await this.call("core_calendar_delete_calendar_events", { events: [{ eventid: eventId, repeat: 0 }] }, z.unknown());
  }

  /** Both shapes the plugin reads: `responses` for a single choice, `responses_<id>` where several are allowed. */
  async chooseGroup(choiceId: number, optionId: number): Promise<void> {
    await this.call("mod_choicegroup_submit_choicegroup_response", { choicegroupid: choiceId, data: [{ name: "responses", value: optionId }, { name: `responses_${optionId}`, value: "true" }] }, z.unknown());
  }

  /** Plain text (format 2). Throws when Moodle refuses the message. */
  async sendMessage(toUserId: number, text: string): Promise<void> {
    const [sent] = await this.call("core_message_send_instant_messages", { messages: [{ touserid: toUserId, text, textformat: 2 }] }, SentMessages);
    if (sent.msgid <= 0) throw new MoodleError("forbidden", "messagerefused");
  }

  async addDiscussion(forumId: number, subject: string, html: string): Promise<number> {
    return (await this.call("mod_forum_add_discussion", { forumid: forumId, subject, message: html }, NewDiscussion)).discussionid;
  }

  async addPost(parentPostId: number, subject: string, html: string): Promise<number> {
    return (await this.call("mod_forum_add_discussion_post", { postid: parentPostId, subject, message: html }, NewPost)).postid;
  }

  async deletePost(postId: number): Promise<void> {
    if (!(await this.call("mod_forum_delete_post", { postid: postId }, StatusAnswer)).status) throw new MoodleError("forbidden", "postnotdeleted");
  }

  /** Makes the files of an uploaded draft area the student's submission. Replaces the files handed in before. */
  async saveSubmissionFiles(assignId: number, draftItemId: number): Promise<void> {
    const warnings = await this.call("mod_assign_save_submission", { assignmentid: assignId, plugindata: { files_filemanager: draftItemId } }, Warnings);
    if (warnings.length) throw new MoodleError("forbidden", "submissionrefused");
  }

  async removeSubmission(assignId: number, userId: number): Promise<void> {
    if (!(await this.call("mod_assign_remove_submission", { userid: userId, assignid: assignId }, StatusAnswer)).status) throw new MoodleError("forbidden", "submissionnotremoved");
  }
}

/** True when the site offers the calls we need. */
export const hasNeededFunctions = (info: SiteInfo) => {
  const names = new Set(info.functions.map((f) => f.name));
  return NEEDED_FUNCTIONS.every((n) => names.has(n));
};

import {
  MoodleError,
  UploadAnswer,
  parseAnswer,
  staffOf,
  submissionOf,
  type AssignmentDetail,
  type Attempt,
  type AttemptReview,
  type CalendarEvent,
  type ConversationMessages,
  type Conversations,
  type Discussion,
  type Forum,
  type GroupOption,
  type MoodleClient,
  type Notifications,
  type Posts,
  type Quiz,
  type SearchResults,
  type SubmissionInfo,
} from "@tutorai/moodle";
import { log } from "../log.ts";

/**
 * What Claude Desktop and the ChatGPT app read from Moodle beyond files, deadlines and grades, and
 * the nine actions they may take (docs/rfc-mcp-write.md). Used by `tutorai mcp` only: the web app
 * has no route to any of it. Nothing here is cached or stored, and the log gets counts, never text.
 * Callers pass ids they have already checked against the student's own course (D4).
 */

/** Participants read per course when looking for its staff: more than this is "too large" (D5). */
export const MAX_PARTICIPANTS = 2000;
const PARTICIPANT_PAGE = 500;

type Lang = "he" | "en";

export interface MoodleCampus {
  assignments(site: string, courseId: number, lang: Lang): Promise<AssignmentDetail[]>;
  submission(site: string, assignId: number, lang: Lang): Promise<SubmissionInfo>;
  forums(site: string, courseId: number, lang: Lang): Promise<Forum[]>;
  discussions(site: string, forumId: number, limit: number, lang: Lang): Promise<Discussion[]>;
  /** With `me`: the student's own user id, to tell their posts from others'. */
  posts(site: string, discussionId: number, lang: Lang): Promise<Posts & { me: number }>;
  notifications(site: string, limit: number, lang: Lang): Promise<Notifications>;
  conversations(site: string, limit: number): Promise<Conversations & { me: number }>;
  messages(site: string, conversationId: number, limit: number): Promise<ConversationMessages & { me: number }>;
  quizzes(site: string, courseId: number, lang: Lang): Promise<Quiz[]>;
  attempts(site: string, quizId: number): Promise<{ attempts: Attempt[]; best: number | null }>;
  review(site: string, attemptId: number, lang: Lang): Promise<AttemptReview>;
  pages(site: string, courseId: number, lang: Lang): Promise<{ pages: { name: string; intro: string; content: string }[]; links: { name: string; intro: string; url: string }[] }>;
  search(site: string, query: string, courseIds: number[], lang: Lang): Promise<SearchResults>;
  calendar(site: string, from: number, to: number, courseIds: number[], lang: Lang): Promise<(CalendarEvent & { mine: boolean })[]>;
  /** The teaching staff, or `tooLarge` when the course has more participants than are read. */
  staff(site: string, courseId: number, lang: Lang): Promise<{ staff: { id: number; name: string; roles: string[] }[]; tooLarge: boolean }>;
  groupChoices(site: string, courseId: number, lang: Lang): Promise<{ id: number; name: string; options: GroupOption[] }[]>;

  addEvent(site: string, event: { name: string; description: string; start: number; seconds: number }): Promise<number>;
  /** Refuses any event that is not a personal one of the student's. */
  deleteEvent(site: string, eventId: number): Promise<string>;
  chooseGroup(site: string, choiceId: number, optionId: number): Promise<void>;
  sendMessage(site: string, toUserId: number, text: string): Promise<void>;
  addDiscussion(site: string, forumId: number, subject: string, html: string): Promise<number>;
  addPost(site: string, parentPostId: number, subject: string, html: string): Promise<number>;
  deletePost(site: string, postId: number): Promise<void>;
  submitFile(site: string, assignId: number, file: { name: string; bytes: Uint8Array }): Promise<void>;
  removeSubmission(site: string, assignId: number): Promise<void>;
}

export interface CampusAccess {
  client: MoodleClient;
  userId: number;
  /** Runs a call; marks the connection as ended when the site says the token is no longer valid. */
  guard<T>(fn: () => Promise<T>): Promise<T>;
  /** Uploads to the student's draft area and returns Moodle's answer. */
  upload(file: { name: string; bytes: Uint8Array }): Promise<{ status: number; contentType: string; text: string }>;
}

export function createCampus(open: (site: string, lang: Lang) => Promise<CampusAccess>): MoodleCampus {
  const read = async <T>(site: string, lang: Lang, fn: (a: CampusAccess) => Promise<T>): Promise<T> => {
    const access = await open(site, lang);
    return access.guard(() => fn(access));
  };
  const act = async <T>(site: string, what: string, fn: (a: CampusAccess) => Promise<T>): Promise<T> => {
    const value = await read(site, "en", fn);
    log("info", `moodle action: ${what}`);
    return value;
  };

  return {
    assignments: (site, courseId, lang) => read(site, lang, (a) => a.client.assignmentDetails([courseId])),
    submission: (site, assignId, lang) => read(site, lang, async (a) => submissionOf(await a.client.submissionDetails(assignId))),
    forums: (site, courseId, lang) => read(site, lang, async (a) => (await a.client.forums(courseId)).filter((f) => f.course === courseId)),
    discussions: (site, forumId, limit, lang) => read(site, lang, (a) => a.client.discussions(forumId, limit)),
    posts: (site, discussionId, lang) => read(site, lang, async (a) => ({ ...(await a.client.posts(discussionId)), me: a.userId })),
    notifications: (site, limit, lang) => read(site, lang, (a) => a.client.notifications(a.userId, limit)),
    conversations: (site, limit) => read(site, "en", async (a) => ({ ...(await a.client.conversations(a.userId, limit)), me: a.userId })),
    messages: (site, conversationId, limit) => read(site, "en", async (a) => ({ ...(await a.client.conversationMessages(a.userId, conversationId, limit)), me: a.userId })),
    quizzes: (site, courseId, lang) => read(site, lang, async (a) => (await a.client.quizzes(courseId)).filter((q) => q.course === courseId)),
    attempts: (site, quizId) =>
      read(site, "en", async (a) => {
        const attempts = await a.client.attempts(quizId);
        const best = await a.client.bestGrade(quizId).catch(() => null);
        return { attempts, best: best?.hasgrade && typeof best.grade === "number" ? best.grade : null };
      }),
    review: (site, attemptId, lang) => read(site, lang, (a) => a.client.attemptReview(attemptId)),
    pages: (site, courseId, lang) =>
      read(site, lang, async (a) => {
        // A site without one of the two activities answers an error for it: the other still counts.
        const unless = <T>(p: Promise<T[]>) => p.catch((e) => (e instanceof MoodleError && e.kind !== "auth" && e.kind !== "network" ? ([] as T[]) : Promise.reject(e)));
        const pages = await unless(a.client.pages(courseId));
        const urls = await unless(a.client.urls(courseId));
        return {
          pages: pages.filter((p) => p.course === courseId).map((p) => ({ name: p.name, intro: p.intro, content: p.content })),
          links: urls.filter((u) => u.course === courseId && /^https?:\/\//i.test(u.externalurl)).map((u) => ({ name: u.name, intro: u.intro, url: u.externalurl })),
        };
      }),
    search: (site, query, courseIds, lang) => read(site, lang, (a) => a.client.search(query, courseIds)),
    calendar: (site, from, to, courseIds, lang) => read(site, lang, async (a) => (await a.client.calendar(from, to, courseIds)).map((e) => ({ ...e, mine: e.eventtype === "user" && e.userid === a.userId }))),
    staff: (site, courseId, lang) =>
      read(site, lang, async (a) => {
        const all = [];
        for (let from = 0; from < MAX_PARTICIPANTS; from += PARTICIPANT_PAGE) {
          const page = await a.client.participants(courseId, from, PARTICIPANT_PAGE);
          all.push(...page);
          if (page.length < PARTICIPANT_PAGE) return { staff: staffOf(all), tooLarge: false };
        }
        return { staff: [], tooLarge: true };
      }),
    groupChoices: (site, courseId, lang) =>
      read(site, lang, async (a) => {
        const modules = (await a.client.contents(courseId)).filter((s) => s.uservisible).flatMap((s) => s.modules.filter((m) => m.uservisible && m.modname === "choicegroup" && m.instance));
        const out = [];
        for (const m of modules.slice(0, 10)) out.push({ id: m.instance!, name: m.name, options: await a.client.groupOptions(m.instance!, a.userId) });
        return out;
      }),

    addEvent: (site, event) => act(site, "calendar event added", (a) => a.client.createUserEvent(event)),
    deleteEvent: (site, eventId) =>
      act(site, "calendar event deleted", async (a) => {
        const event = await a.client.calendarEvent(eventId);
        if (event.eventtype !== "user" || event.userid !== a.userId) throw new MoodleError("not_listed", "notownevent");
        await a.client.deleteEvent(eventId);
        return event.name;
      }),
    chooseGroup: (site, choiceId, optionId) => act(site, "group chosen", (a) => a.client.chooseGroup(choiceId, optionId)),
    sendMessage: (site, toUserId, text) => act(site, "message sent", (a) => a.client.sendMessage(toUserId, text)),
    addDiscussion: (site, forumId, subject, html) => act(site, "discussion started", (a) => a.client.addDiscussion(forumId, subject, html)),
    addPost: (site, parentPostId, subject, html) => act(site, "forum reply posted", (a) => a.client.addPost(parentPostId, subject, html)),
    deletePost: (site, postId) => act(site, "forum post deleted", (a) => a.client.deletePost(postId)),
    submitFile: (site, assignId, file) =>
      act(site, `assignment file handed in (${file.bytes.length} bytes)`, async (a) => {
        const parsed = UploadAnswer.safeParse(parseAnswer(await a.upload(file)));
        if (!parsed.success) throw new MoodleError("unsupported", "shape:upload");
        await a.client.saveSubmissionFiles(assignId, parsed.data[0].itemid);
      }),
    removeSubmission: (site, assignId) => act(site, "submission removed", (a) => a.client.removeSubmission(assignId, a.userId)),
  };
}

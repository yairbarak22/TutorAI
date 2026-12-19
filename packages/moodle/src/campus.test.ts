import { describe, expect, it } from "vitest";
import { AssignmentDetails, AttemptReview, Participants, Posts, SubmissionDetails, assignmentFiles, questionText, staffOf, submissionOf, submissionRules, textToHtml } from "./campus.ts";

const SITE = "https://moodle.example.edu/2027";

describe("text", () => {
  it("turns the student's plain text into escaped paragraphs", () => {
    expect(textToHtml("a < b & c\nline 2\n\n\n<script>x</script>")).toBe("<p>a &lt; b &amp; c<br>line 2</p><p>&lt;script&gt;x&lt;/script&gt;</p>");
    expect(textToHtml("  \n ")).toBe("");
  });

  it("keeps what was ticked and typed in a quiz question, and drops scripts", () => {
    const text = questionText('<div>2+2?</div><label><input type="radio" checked> 4</label><label><input type="radio"> 5</label><select><option>a</option><option selected>b</option></select><input type="text" value="x y"><input type="hidden" value="sesskey123"><script>secret()</script>');
    expect(text).toContain("[x] 4");
    expect(text).toContain("[ ] 5");
    expect(text).toContain("[x] b");
    expect(text).toContain("[answer: x y]");
    expect(text).not.toMatch(/sesskey123|secret/);
  });

  it("drops scripts and other people's details from forum posts", () => {
    const parsed = Posts.parse({ posts: [{ id: 1, subject: "s", message: "<p>hi</p><style>p{}</style><script>bad()</script>", author: { id: 5, fullname: "A B", urls: { profileimage: "https://x/pic" }, groups: [{ name: "g" }] }, discussionid: 2, parentid: null, timecreated: 10, capabilities: { reply: true, delete: false, edit: true } }], forumid: 3, courseid: 4 });
    expect(parsed.posts[0]).toEqual({ id: 1, subject: "s", message: "hi", author: { id: 5, fullname: "A B" }, discussionid: 2, parentid: null, timecreated: 10, isdeleted: false, capabilities: { reply: true, delete: false }, attachments: [] });
  });
});

describe("assignments", () => {
  const answer = AssignmentDetails.parse({
    courses: [
      {
        id: 9,
        assignments: [
          {
            id: 1,
            cmid: 31,
            course: 9,
            name: "HW 1",
            intro: "<p>Do it</p>",
            duedate: 100,
            teamsubmission: 0,
            configs: [
              { plugin: "file", subtype: "assignsubmission", name: "enabled", value: "1" },
              { plugin: "file", subtype: "assignsubmission", name: "maxsubmissionsizebytes", value: "5000" },
              { plugin: "file", subtype: "assignsubmission", name: "filetypeslist", value: ".PDF, .docx" },
              { plugin: "file", subtype: "assignfeedback", name: "enabled", value: "1" },
            ],
            introattachments: [
              { filename: "brief.pdf", filesize: 12, fileurl: `${SITE}/webservice/pluginfile.php/5/mod_assign/introattachment/0/brief.pdf`, timemodified: 7 },
              { filename: "elsewhere.pdf", filesize: 12, fileurl: "https://files.example.org/x.pdf" },
            ],
          },
          { id: 2, cmid: 99, course: 9, name: "Hidden", introattachments: [{ filename: "h.pdf", fileurl: `${SITE}/webservice/pluginfile.php/5/h.pdf` }], configs: [{ plugin: "file", subtype: "assignsubmission", name: "filetypeslist", value: "document" }] },
        ],
      },
    ],
  });
  const [hw, hidden] = answer.courses[0].assignments;

  it("reads what an assignment takes", () => {
    expect(submissionRules(hw)).toEqual({ files: true, onlineText: false, maxFiles: 0, maxBytes: 5000, extensions: [".pdf", ".docx"] });
    // A named group of types is Moodle's to check, not ours.
    expect(submissionRules(hidden)).toMatchObject({ files: false, extensions: [] });
  });

  it("lists attached files of shown assignments only, and only from the site's own file endpoint", () => {
    const sections = [{ name: "Week 1", uservisible: true, modules: [{ id: 31, name: "HW 1", modname: "assign", uservisible: true, contents: [] }] }];
    const got = assignmentFiles(answer.courses[0].assignments, sections, SITE);
    expect(got.files).toEqual([{ key: "31:/assignment/brief.pdf", cmid: 31, modname: "assign", section: "Week 1", activity: "HW 1", filename: "brief.pdf", filepath: "/assignment/", size: 12, modified: 7 }]);
    expect([...got.urls.keys()]).toEqual(["31:/assignment/brief.pdf"]);
  });

  it("sums up a submission, its grade and feedback", () => {
    expect(submissionOf(SubmissionDetails.parse({ assignmentdata: {} }))).toMatchObject({ status: "new", files: [], graded: false, grade: null, canEdit: false });
    const s = submissionOf(
      SubmissionDetails.parse({
        lastattempt: { submission: { status: "submitted", timemodified: 50, plugins: [{ type: "file", fileareas: [{ area: "submission_files", files: [{ filename: "a.pdf", fileurl: "x" }] }] }] }, locked: false, graded: true, canedit: true },
        feedback: { gradefordisplay: "<span>90&nbsp;/&nbsp;100</span>", gradeddate: 60, plugins: [{ type: "comments", editorfields: [{ text: "<p>Good</p>" }] }, { type: "file", fileareas: [{ files: [{ filename: "marked.pdf" }] }] }] },
      }),
    );
    expect(s).toMatchObject({ status: "submitted", modifiedAt: 50, files: ["a.pdf"], canEdit: true, graded: true, grade: "90 / 100", gradedAt: 60, feedback: "Good", feedbackFiles: ["marked.pdf"] });
  });
});

describe("staff", () => {
  it("keeps teaching roles and never anyone with a student role", () => {
    const people = Participants.parse([
      { id: 1, fullname: "Lecturer", email: "l@example.edu", roles: [{ shortname: "editingteacher", name: "מרצה" }] },
      { id: 2, fullname: "TA", roles: [{ shortname: "instruction_assistant", name: "" }] },
      { id: 3, fullname: "Student", roles: [{ shortname: "student" }] },
      { id: 4, fullname: "Student TA", roles: [{ shortname: "student_site_sec" }, { shortname: "teacher" }] },
      { id: 5, fullname: "No role", roles: [] },
      { id: 6, fullname: "Auditor", roles: [{ shortname: "auditor" }] },
    ]);
    expect(staffOf(people)).toEqual([{ id: 1, name: "Lecturer", roles: ["מרצה"] }, { id: 2, name: "TA", roles: ["instruction_assistant"] }]);
    expect(JSON.stringify(people)).not.toContain("example.edu");
  });
});

describe("quiz review", () => {
  it("parses questions to text", () => {
    const r = AttemptReview.parse({ grade: 7.5, attempt: { id: 1, quiz: 2, state: "finished", userid: 3 }, questions: [{ slot: 1, type: "truefalse", number: 1, html: "<p>Q</p>", status: "Correct", mark: "1.00", maxmark: 1 }] });
    expect(r).toEqual({ grade: "7.5", attempt: { id: 1, quiz: 2, state: "finished" }, questions: [{ slot: 1, type: "truefalse", number: "1", html: "Q", status: "Correct", mark: "1.00", maxmark: 1 }] });
  });
});

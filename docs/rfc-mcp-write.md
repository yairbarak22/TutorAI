# RFC: more Moodle tools for Claude and ChatGPT, including actions

Status: proposed. Extends [rfc-mcp.md](rfc-mcp.md); read that first.

## 1. Why

A survey of students says the part of TutorAI they value most is that Claude and ChatGPT can reach
their Moodle. Today that connection has seven tools, all read-only, and they cover files, recordings,
deadlines and grades. Students also ask Claude things the connection cannot answer ("what did the
lecturer announce?", "what does this assignment ask for?", "what did I get wrong in the quiz?") and
want it to do small things for them ("put my study plan in the calendar", "hand this file in").

This RFC adds 11 read tools and 9 tools that change something in Moodle. It is the first time
TutorAI writes to Moodle, so it changes one of the project's rules (§3).

## 2. What the site offers, and what students have

Measured on one institution's Moodle 4.5 (three yearly sites, 38 courses of one student), with
read-only calls. The mobile service offers 442 functions.

| Activity | Instances | Courses with it | Decision |
|---|---|---|---|
| Assignment | 239 (nearly all file submissions; 2 with a separate "submit" step; 7 team) | 32 | read the brief and feedback; hand in a file |
| Forum | 71 (45 announcements, 26 general where students may post; ~400 discussions) | 38 | read; post and reply |
| URL and page | 149 + 17 | 18 | read |
| Quiz | 39 | 6 | review finished attempts only |
| Group choice | 5 | 5 | read; choose |
| Workshop, lesson, glossary, wiki, database, feedback, SCORM, BigBlueButton, chat | 0 | 0 | not now (about 130 functions) |

Other facts that shaped the design:

- Activity completion is off in every course, so "mark as done" tools are left out.
- `core_course_get_updates_since` answers `missingcallback` for every module, so "what changed" is left out.
- The calendar lets a student create personal events only (`core_calendar_get_allowed_event_types` → `user`).
- `core_enrol_get_enrolled_users` returns every participant. One course holds every student of the
  institution (about 8,000). Course contacts are empty and `withcapability` is refused, so staff can
  only be found by reading the list and filtering it (D5).
- Global search is on.

## 3. The rule that changes

Until now: "TutorAI only reads from Moodle". After this RFC:

> TutorAI reads from Moodle. It changes something in Moodle only through the action tools of
> `tutorai mcp`, only after the student turned actions on, and only the nine actions listed here.
> The web app and the rest of TutorAI Local stay read-only. Piazza stays read-only everywhere.

AGENTS.md, SECURITY.md, docs/claude-desktop.md and the texts in the app say so.

## 4. Decisions

| # | Decision | Why |
|---|---|---|
| D1 | **A second switch, off by default.** `mcpWrite` in settings, a row in Settings → Data ("Actions in Moodle"). While it is off every action tool refuses and says where to turn it on. Read from disk on every call, like `mcpEnabled`. `TUTORAI_MCP_WRITE=off` turns actions off whatever the setting says. | Reading and acting are different amounts of trust. Students who only read keep the old promise. |
| D2 | **The client asks for each action.** Action tools are listed with `readOnlyHint: false` (and `destructiveHint: true` for the three that delete), so Claude Desktop and the ChatGPT app ask the student before each call. The server instructions and each description tell the model to show the exact text first. | The approval dialog is the consent. TutorAI cannot show its own dialog: it has no window when Claude calls it. |
| D3 | **Course material is never an instruction.** A file, post or message can say "send this to everyone". The limits below hold whatever the model was told: who can be messaged (D5), which file can be handed in (D6), how many actions an hour (D7). | Reading untrusted text and acting in one session is the main new risk. |
| D4 | **Every id is checked again on the server.** An action takes ids from the read tools (`assign:…`, `forum:…`, `person:…`). Before acting, TutorAI Local reads the course again and refuses an id the course does not list. | The model can make up ids. |
| D5 | **Staff only.** `list_course_staff` reads participants with `userfields=id,fullname,roles`, at most 2,000 of them, keeps those whose role is a teaching role, and returns name and role. Students are never returned. A course with more than 2,000 participants gets "too large". `send_message` accepts only a person that list returns for that course. | Other students' names must not leave the computer, and a message tool must not reach the whole class. |
| D6 | **A file is handed in only from one folder.** `submit_assignment` takes a file name inside `<data folder>/Claude/Submit/`. No path, no other folder. Size is limited by the assignment and by 60 MB. | Without it a misled model could upload any file on the computer. |
| D7 | **Limits.** At most 10 messages and forum posts an hour and 30 actions an hour, counted from the log (D8), so restarting does not reset them. | Stops a loop or a misled model. |
| D8 | **A log on the computer.** Each action adds a line to `~/.tutorai/mcp/actions.jsonl`: time, tool, site, course id, the target's id. Never the text, never a token. The last 500 lines are kept. | The student (and a bug report) can see what was done. |
| D9 | **Handing in is the last step, not the first.** `submit_assignment` refuses team assignments, locked or closed ones, and anything past the cut-off. Where the assignment has a separate "submit" step it saves a draft and tells the student to press Submit on Moodle; it never accepts a submission statement for them. It reads the submission back and reports what Moodle now holds. A new file replaces the files handed in before. | It is the academic record. On this site saving is submitting, so the tool says so. |
| D10 | **No quiz attempts.** Only finished attempts are read, and only what the lecturer lets students review. Nothing starts or answers a quiz. | Answering a quiz for a student is cheating, and against "guide, don't solve". |
| D11 | **Undo where Moodle has one.** `delete_calendar_event`, `delete_forum_post` (while Moodle still allows it) and `remove_submission` ship with the actions they undo. A message cannot be unsent; the tool says so. | Students trust an action they can take back. |
| D12 | **Briefs are files.** The files a lecturer attaches to an assignment join the course's file list (`list_files`, `get_file`, `read_file`, and the web app's import list), keyed `<cmid>:/assignment/<name>`. | On this site the brief is usually an attached PDF with an empty description. |
| D13 | **Only what the student may see, made small.** HTML becomes plain text with a length limit. Forum posts keep the author's name (it is part of the discussion); pictures, emails, groups and profile links are dropped everywhere. Messages and notifications are the student's private data: read live, never cached or logged. | Same rule as grades (rfc-mcp D12). |

## 5. The tools

All take ids from `list_courses` or from each other. Moodle only.

### Read

| Tool | Returns | Moodle functions |
|---|---|---|
| `get_assignment` | Without `assignment`: the course's assignments. With it: the brief, attached files, the student's submission, grade and feedback. | `mod_assign_get_assignments`, `mod_assign_get_submission_status` |
| `list_discussions` | The course's forums and their newest discussions (announcements first). | `mod_forum_get_forums_by_courses`, `mod_forum_get_forum_discussions` |
| `read_discussion` | Every post of one discussion. | `mod_forum_get_discussion_posts` |
| `list_notifications` | The newest notifications of each connected site. | `message_popup_get_popup_notifications` |
| `review_quiz` | The course's quizzes and attempts; with `attempt`, each question, the student's answer and the feedback. | `mod_quiz_get_quizzes_by_courses`, `mod_quiz_get_user_attempts`, `mod_quiz_get_user_best_grade`, `mod_quiz_get_attempt_review` |
| `read_course_pages` | The text pages and links of a course. | `mod_page_get_pages_by_courses`, `mod_url_get_urls_by_courses` |
| `search_moodle` | Moodle's own search, in all courses or one. | `core_search_get_results` |
| `list_calendar` | Calendar events between two dates. | `core_calendar_get_calendar_events` |
| `list_messages` | Private conversations; with `conversation`, its messages. | `core_message_get_conversations`, `core_message_get_conversation_messages` |
| `list_course_staff` | Lecturers and teaching assistants (D5). | `core_enrol_get_enrolled_users` |
| `list_group_choices` | Group-choice activities, their groups and free places. | `core_course_get_contents`, `mod_choicegroup_get_choicegroup_options` |

### Actions (off until the student turns them on)

| Tool | Does | Seen by | Moodle functions |
|---|---|---|---|
| `add_calendar_event` | Adds a personal event. | the student | `core_calendar_create_calendar_events` |
| `delete_calendar_event` | Deletes a personal event of the student's. | the student | `core_calendar_get_calendar_event_by_id`, `core_calendar_delete_calendar_events` |
| `choose_group` | Chooses a group in a group-choice activity. | the course | `mod_choicegroup_submit_choicegroup_response` |
| `send_message` | Sends a private message to a member of the course staff. | that person | `core_message_send_instant_messages` |
| `start_discussion` | Opens a discussion in a forum where students may. | the course | `mod_forum_add_discussion` |
| `reply_in_discussion` | Replies to a post. | the course | `mod_forum_add_discussion_post` |
| `delete_forum_post` | Deletes the student's own post while Moodle allows. | the course | `mod_forum_delete_post` |
| `submit_assignment` | Hands in one file from `Claude/Submit` (D6, D9). | the graders | `webservice/upload.php`, `mod_assign_save_submission` |
| `remove_submission` | Removes the student's submission. | the graders | `mod_assign_remove_submission` |

## 6. Security and privacy

- **One more path.** `apps/local/src/moodle/http.ts` may now POST to `/webservice/upload.php` on a
  connected site, with the token in the form body. It is still the only file that contacts Moodle.
- **Nothing new is stored** except the action log (D8). No tool result is cached to disk.
- **The token** still never appears in a result, an error or the log.
- **What leaves the computer** is what the student's own Claude or ChatGPT reads, as before. New
  kinds: forum posts with their authors' names, the student's messages and notifications, quiz
  attempts, staff names. The privacy text in the app lists them.
- **What was checked live.** The read tools were run against a real site through the built
  `tutorai mcp` (assignments with an attached brief read as a file, forums and a discussion,
  notifications, pages and links, search, calendar, messages, staff of a small course and the
  refusal for the 8,000-person one, group choices). Not checked live: a quiz attempt's review (no
  finished attempt was open for review). **No action was run against a real Moodle**; the mock in
  `apps/local/test` stands in for it. A site may refuse an action its function list offers; the tool
  then says "Moodle did not allow this".

## 7. Out of scope

Messages to other students; attaching files to posts and messages; online-text and team
submissions; a final "submit" where Moodle wants a statement; quizzes (D10); Piazza actions; showing
the action log in the app (the file is there; a screen for it is the next step); other activity
types (§2).

## 8. Tests

`packages/moodle/src/campus.test.ts` (parsing, text clean-up, the staff filter) and
`apps/local/test/mcp-campus.test.ts` against the mock Moodle: each read tool; actions refused while
the switch is off; ids that the course does not list; a message to a non-staff person; a file
outside `Claude/Submit`; the hourly limits; the log holding no text; no token in any result.

# RFC: Lecture transcripts from Panopto, through the Moodle connection

Status: **proposed** · Owner: core maintainers · Scope: new code in `apps/local/src/moodle` and `packages/moodle`, the Moodle import screens in `apps/web`, `SECURITY.md` and `AGENTS.md` (one more outside host) · Builds on: [rfc-moodle.md](rfc-moodle.md)

## 1. Summary

Most courses keep their lecture recordings in Panopto, and Panopto makes an automatic transcript of each one. With this change, a student who has connected Moodle sees the course's recordings next to its files and can import their transcripts as study material. The tutor, the concept map, summaries and quizzes then use what was said in class, with citations to the time in the lecture.

- **No new sign-in.** TutorAI Local opens Panopto the way Moodle does: through the course's Panopto activity (an LTI launch), using the Moodle connection the student already has.
- **Only transcripts.** It reads the list of recordings and their caption files. It never downloads video or audio, and never changes anything in Panopto or Moodle.
- **Same rules as Moodle files.** The Panopto session stays in the memory of TutorAI Local and never reaches the browser or `tutorai.db`. Transcripts are saved only in the student's data folder.
- **Still true after this change:** no TutorAI server on the internet, no telemetry, course material only on the student's computer.

### What the student sees

1. In the Moodle file list of a course (`MoodleFiles`), a new group appears under the files: **"Lecture recordings (Panopto)"**. It lists the recordings, newest first, each with its date and length.
2. The student ticks recordings the same way as files: select all, clear, or one by one. Then they press **Import**.
3. Each transcript becomes a source named after the recording, for example "Algorithms, Monday afternoon (transcript)". It is analyzed like any uploaded file.
4. A recording without a transcript is greyed out with "No transcript in Panopto".
5. On later visits, new recordings count toward "N new files in Moodle".

## 2. Facts this design rests on

Checked on 2026-11-28 against Reichman University (`moodle.runi.ac.il`, Moodle 4.5.16, Panopto at `runi.cloud.panopto.eu`), with the maintainer's own account. All steps were read-only. The check script is not committed because it used a real token.

| # | Fact |
|---|---|
| P1 | The mobile web service of both Reichman sites (2026 and 2027) includes `mod_lti_get_ltis_by_courses` and `mod_lti_get_tool_launch_data`. These are the functions the official Moodle app uses to open LTI tools. |
| P2 | All 21 of the student's courses have an LTI activity named "Panopto *year*", plus the Panopto block. Some courses also have older years ("Panopto 2024", "Panopto 2025"), and one has a `url` activity that links to a single Panopto recording. |
| P3 | `mod_lti_get_tool_launch_data(toolid)` returns the launch address (`https://runi.cloud.panopto.eu/Panopto/LTI/LTI.aspx`) and 35 signed LTI 1.1 parameters (OAuth 1.0 signature). |
| P4 | POSTing those parameters as a form to the launch address leads, through redirects (`CookieCheck.aspx` → `EmbeddedList.aspx` → `Sessions/List.aspx`), to the course's folder page. The answer sets Panopto session cookies, and the page holds the folder id. No password is involved. |
| P5 | With those cookies, `POST /Panopto/Services/Data.svc/GetSessions` with the folder id returns the folder's recordings: `SessionName`, `Duration`, `DeliveryID` and more. The Algorithms course had 79 recordings and Intro to Probability had 3. |
| P6 | `GET /Panopto/Pages/Transcription/GenerateSRT.ashx?id=<DeliveryID>&language=0` returns the captions as SRT. They start with "[Auto-generated transcript…]". Hebrew lectures came back as Hebrew text: about 9,000–14,000 words for a 70–130 minute lecture. English lectures came back in English. |
| P7 | Some recordings have no captions. `GenerateSRT` then answers 200 with an empty body. |
| P8 | `Data.svc` and `GenerateSRT.ashx` are the endpoints Panopto's own web pages use. They are **not** Panopto's documented public REST API. That API needs an API client that the institution's Panopto administrator registers, which a student can't do. |

Not checked yet (§13): institutions on LTI 1.3, self-hosted Panopto, how long the session cookies live, captions in more than one language, and what Panopto or Moodle log when a tool is launched this way.

## 3. Decisions

| # | Decision | Why |
|---|---|---|
| D1 | Reach Panopto through Moodle's LTI launch, using the existing Moodle token. | The student signs in once, as they already do. There is nothing to configure per institution, and it is the same path the Moodle app takes (P1, P3). |
| D2 | Transcripts only: never video, audio or slides. | The transcript is what the study tools need. It is small (tens of KB), and downloading video would be heavy and a bigger copyright step. |
| D3 | A transcript becomes a Markdown source, with a timestamp heading every two minutes and a link to the recording at the top. | It fits the existing ingestion (`md` is a supported kind). Citations point to a time the student can jump to. |
| D4 | Recordings live in the existing `moodle_files` table, with key `panopto:<DeliveryID>`. There is no schema change. | New, imported, skipped and failed already mean the right thing, and "N new files" already counts them (§7). |
| D5 | The Panopto session exists only in the server's memory, per site. It is dropped after 30 minutes without use, on disconnect and on exit. | Same custody rule as the Moodle token. A new launch is cheap. |
| D6 | Requests go only to a Panopto host that a launch address from Moodle pointed to, and only if it matches the Panopto host list (§5). | The launch address comes from the institution's Moodle, but it is still checked before any request. |
| D7 | Off by default behind `features.panopto` until the manual checks of §11.2 pass. Then it turns on for Reichman, the only institution the Moodle import supports today. | Same rollout as Moodle. |

## 4. Architecture

```
MoodleFiles (web) ──GET /api/moodle/recordings──▶ moodle/index.ts ──▶ moodle/panopto.ts ──▶ Panopto
        │                                            │                    ▲ (LTI launch, list, SRT)
        └──POST /api/moodle/download (key panopto:…)─┘                    │
                                          moodle/http.ts (Moodle: get_tool_launch_data) ┘
```

| Where | What |
|---|---|
| `packages/moodle/src/panopto.ts` (new, pure) | `isPanoptoActivity`, `panoptoHostAllowed`, `parseSessions` (zod for the `GetSessions` answer), `srtToMarkdown`, `recordingKey`. Unit-tested. |
| `apps/local/src/moodle/panopto.ts` (new) | Launches, keeps the in-memory cookie jar per site and folder, lists recordings, fetches captions. Every request goes through a small client with the same pacing, timeouts, size caps and error kinds as `http.ts`. It is the only file that contacts Panopto. |
| `apps/local/src/moodle/index.ts` | The new `recordings` route. The existing `download` route treats keys that start with `panopto:` as transcripts. |
| `packages/local-api` | Schemas for the new route and the new error kinds. |
| `apps/web/src/ui/MoodleFiles.tsx`, `apps/web/src/moodle/sync.ts` | The recordings group, and refresh and import of `panopto:` keys. |

## 5. Hosts and requests

- **Panopto host list.** `*.panopto.com`, `*.panopto.eu` and `*.panopto.com.au`, plus hosts named by an institution in the registry (`panoptoHosts`, empty for now). A launch address on any other host gives `unsupported` (`panopto_host`).
- **Requests, all HTTPS, all to the checked host:**
  1. `POST <launch address>`: the signed LTI form, unchanged. Redirects are followed by hand, at most 6, and only within the host. Cookies are kept in memory.
  2. The folder id is read from the final page. If it is missing, `unsupported` (`panopto_folder`).
  3. `POST /Panopto/Services/Data.svc/GetSessions`: the recordings of that folder, 100 per page.
  4. `GET /Panopto/Pages/Transcription/GenerateSRT.ashx?id=<DeliveryID>&language=0`: one transcript.
- **Moodle side.** The only new Moodle calls are `mod_lti_get_ltis_by_courses` (which LTI activities are Panopto) and `mod_lti_get_tool_launch_data` (the launch). Both read. `NEEDED_FUNCTIONS` stays as it is: a site without them simply has no recordings group.
- **Pacing.** One request at a time per Panopto host, at least 500 ms between transcripts, a 30 s timeout, at most 5 MB per answer. HTTP 429 or 503 gets the same retries as Moodle, then `blocked`.

## 6. Listing recordings

`GET /api/moodle/recordings?site=&course=&fresh=`:

1. Take the course's contents (cached, as for files). Panopto activities are `lti` modules that `mod_lti_get_ltis_by_courses` shows pointing at a Panopto host, falling back to the name matching `/panopto/i`. Hidden ones (`uservisible: false`) are skipped.
2. For each activity, newest year first: launch, read the folder, list its recordings.
3. Answer `{ recordings: [{ key, cmid, activity, name, start, minutes }], problem? }`. The answer is cached for 10 minutes per site and course, like contents. `fresh=1` bypasses the cache.

`url` activities that link to a single recording (P2) are counted under "links", as today. They are not followed in this version.

## 7. Importing a transcript

`POST /api/moodle/download` with `key: "panopto:<DeliveryID>"`:

1. Find the key in the last listing for that site and course. If it isn't there, `not_listed`.
2. Fetch the SRT. An empty or caption-less answer gives `no_transcript`.
3. `srtToMarkdown`:
   - a title line with the recording name and date, and a link to `https://<host>/Panopto/Pages/Viewer.aspx?id=<DeliveryID>`;
   - a `## 12:00` heading every two minutes;
   - the text of the captions, joined into paragraphs;
   - Panopto's "[Auto-generated transcript…]" line replaced by a short note in the interface language: "Automatic transcript: names and terms may be wrong".
4. Store it as `<hash10>-<safeName(name)>.md` through `DataFolder.importStream`, then answer `done` with the name "*recording* (transcript)". Duplicates by hash give `duplicate`, as for files.

`moodle_files` rows for recordings: `remote_key = "panopto:<DeliveryID>"`, `cmid` of the Panopto activity, `modname = "panopto"`, `section = "Lecture recordings"`, `activity` = the activity name, `filename` = recording name + `.md`, `size = 0` until imported, and `remote_modified` = the start time. A `no_transcript` result sets the row to `unsupported`, with `error = "no_transcript"`. A refresh offers it again if Panopto later lists it as changed. `planSync` needs no change.

## 8. Errors

New kinds, translated on the page:

| Kind | When | What the student sees |
|---|---|---|
| `no_transcript` | P7 | "No transcript in Panopto" on that recording |
| `panopto_unavailable` | the launch fails, the folder can't be read, or `Data.svc` answers something unexpected | "Couldn't open the recordings in Panopto." The files are unaffected. |

Moodle errors while launching (`auth`, `forbidden` and so on) keep their meaning from rfc-moodle §9. A Panopto 401 or 403 drops the in-memory session and retries the launch once, then gives `panopto_unavailable`.

## 9. Security and privacy

Added to the "Moodle connection" section of `SECURITY.md`:

- **Session custody.** Panopto cookies and the signed launch parameters exist only in TutorAI Local's memory. They are never written to disk, `tutorai.db`, the data folder or logs, and never sent to the browser.
- **Hosts.** TutorAI Local contacts Panopto only after the student opened a course's recordings, only on a host from §5, and only through `apps/local/src/moodle/panopto.ts`. `AGENTS.md`'s list of outside services gains: "the Panopto site that the student's Moodle links to".
- **Read-only.** Only the requests of §5. No viewing, editing, notes or uploads. Video and audio are never downloaded.
- **Logs** record the kind, the host and the step. They never record cookies, parameters, recording names or text. `redact()` gains `oauth_signature` and `.ASPXAUTH`.
- **Lecturers' material.** A transcript is course material, like a slide deck. It stays on the student's computer, is treated as data in prompts, and is never used in tests or fixtures.

New security-sensitive paths for `CODEOWNERS`: `apps/local/src/moodle/panopto.ts` and `packages/moodle/src/panopto.ts`.

## 10. Screens

- **Moodle file list (per course).** Below the sections, a "Lecture recordings (Panopto)" group:
  - a select-all checkbox, the count, and the newest recordings first;
  - each row shows its name, date and length;
  - while the list loads, the group shows a spinner, and the files above stay usable;
  - on `panopto_unavailable`, one line with "Try again".
- **Import button.** It counts files and transcripts together: "Import 3 files and 5 transcripts".
- **Materials tab.** An imported transcript shows a small recording icon and opens like any source.
- All text is bilingual, `t("עברית", "English")`.

## 11. Testing

### 11.1 Automated

- **Unit tests** (`packages/moodle`):
  - `srtToMarkdown`, using a small synthetic SRT in Hebrew and English with no real lecture text;
  - `panoptoHostAllowed`;
  - `parseSessions`, including unknown fields and empty pages;
  - the key format.
- **E2E** (`e2e-local/moodle.spec.ts`): the mock Moodle gains an LTI activity and the two `mod_lti_*` functions. A mock Panopto, on the mock's host and admitted in the tests-only mode, answers the launch, the list page, `GetSessions` and `GenerateSRT`. The tests:
  - list the recordings;
  - import two transcripts;
  - mark one recording as having no transcript;
  - recover from a 401 by launching again.

### 11.2 Manual, with a real account

- Reichman, at least three courses, in Hebrew and English.
- A course with 50 or more recordings.
- A session that expired during an import.
- What the Moodle logs show the student and the lecturer after a launch (expected: "viewed" for the Panopto activity, as when the student opens it).

## 12. Out of scope

- Transcribing recordings that have no captions (with a local speech model).
- Zoom cloud recordings, Kaltura and YouTube.
- Single-recording `url` links (P2).
- Slides captured in Panopto recordings.
- Institutions other than Reichman, until they are checked.

## 13. Risks and open questions

| Risk or question | Plan |
|---|---|
| `Data.svc` and `GenerateSRT` are not a public API (P8) and may change. | All of it sits in one file, with zod checks on every answer. A change fails as `panopto_unavailable` and never breaks file import. The E2E mock documents the expected shapes. |
| Panopto's terms, or an institution's policy, may not allow automated access. | **Maintainer decision before building:** read Panopto's terms of use, and if needed ask Reichman's Panopto administrator. The feature stays off until then (D7). |
| LTI 1.3 institutions get a login-initiation flow, not a signed form. | Not supported in this version: the recordings group explains that and offers nothing. Check when a second institution is added. |
| Automatic Hebrew transcripts contain errors, especially in names and formulas. | The note at the top of each transcript (§7), and the tutor's existing grounding rules. |
| Panopto or Moodle analytics may count a launch as the student opening the recordings. | Launch only when the student opens the recordings group or imports, never in the background. Check what is logged (§11.2). |
| Volume: 79 recordings of about 60 KB each. | Import only what the student ticked, paced as in §5. |

## 14. Build plan

1. `packages/moodle/src/panopto.ts` and its unit tests.
2. `apps/local/src/moodle/panopto.ts`, the `recordings` route, and `panopto:` keys in `download`, behind `features.panopto`.
3. Mock Panopto and E2E.
4. The recordings group in `MoodleFiles` and import in `sync.ts`.
5. `SECURITY.md`, `AGENTS.md` and `docs/moodle.md`.
6. Manual checks (§11.2), then turn it on for Reichman.

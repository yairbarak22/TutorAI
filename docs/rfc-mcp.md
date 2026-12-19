# RFC: Connect Claude Desktop and the ChatGPT app to the student's Moodle and Piazza

Status: draft. Scope: `apps/local` (a new `tutorai mcp` command and one small change to the Piazza
session), `packages/local-api`, a card on the web app's Home and a row in its Settings.

## 1. What and why

A student who uses Claude Desktop (or Claude Code, or the ChatGPT desktop app, D11) wants the AI to read their course material:
"what's new in Algorithms this week?", "summarise lecture 7", "what do I have to hand in?".
TutorAI Local already holds a read-only connection to the student's Moodle and Piazza. This RFC
exposes that connection to Claude as a local **MCP server**, installed in one click.

Claude gets a **pipe, not a catalogue**: the live list of courses, files, recordings and deadlines,
and any file as it is. Nothing TutorAI analysed (`tutorai.db`) is exposed. Claude does its own
reading.

## 2. Facts

| # | Fact | Source |
|---|---|---|
| M1 | Claude Desktop installs a local MCP server from a `.mcpb` file (a zip with `manifest.json`); it opens the file type itself (`.mcpb`, `.dxt`) and ships its own Node.js for `"type": "node"` servers. | MCPB manifest spec 0.3; Claude Desktop's `Info.plist` |
| M2 | A local MCP server speaks JSON-RPC 2.0 over stdin/stdout, one JSON object per line. Claude Desktop starts the process and keeps it while the app runs. | MCP spec, stdio transport |
| M3 | Every Moodle and Piazza call TutorAI needs (courses, contents, recordings, deadlines, download) already runs in TutorAI Local without the browser. | `apps/local/src/moodle/index.ts`, `apps/local/src/piazza/index.ts` |
| M4 | The text extraction (`packages/core/src/ingest/parsers.ts`) runs in Node, including PDF with `pdfjs-dist/legacy` and its worker loaded in-process. pdfjs prints warnings with `console.log`. | Spike: 110-page PDF, 18,723 characters |
| M6 | A PDF returned inside a tool result (an embedded resource) is not reliably passed to the model by Claude Desktop: reports of it being dropped or refused. A file on disk can be opened by Claude wherever it has file access (Cowork, Claude Code, a filesystem extension). | Public bug reports, December 2026; not in Anthropic's documentation |
| M5 | Piazza changes the `piazza_session` cookie on every response (rfc-piazza P6). Two processes that each keep their own copy can send a stale one. | rfc-piazza.md |
| M7 | Claude Desktop runs a `node` extension in its built-in Node (an Electron utility process) unless the manifest names a Node version: the real stdin is closed, and `process.stdin` / `process.stdout` are stand-ins fed by messages. A child process that inherits stdio there sees its input end at once. | Claude Desktop's log ("Using UtilityProcess for extension") and a failed start of TutorAI 0.2.23's extension, December 2026 |
| M9 | The ChatGPT app for Mac and Windows runs local stdio MCP servers listed in Codex's settings file, `~/.codex/config.toml` (`[mcp_servers.<name>]` with `command`, `args`, `env`), starts them when it opens, and offers their tools in regular ChatGPT chats and in Codex. ChatGPT on the web and on phones takes only remote `https` servers; OpenAI's Secure MCP Tunnel reaches a local one but needs an OpenAI Platform API key and tunnel id per user. Some users report that regular chats don't see local tools (openai/codex#38162, open). | A test on a Mac with ChatGPT 26.1209 (Codex CLI 0.177.4): `list_courses` called from a regular chat and from Codex, December 2026; OpenAI's developer-mode and Secure MCP Tunnel docs |
| M8 | Claude Duet (Anthropic's separate app) cannot use this connection. Its Connections list holds the connectors of the Claude account, and a custom connector is a remote MCP server that Anthropic's cloud contacts over `https`, so it cannot reach a server on the student's computer. Claude Desktop does announce a local extension's tools to the account's device bridge, but Duet's chat did not list or call them. | Anthropic's connector docs; Claude Duet's own settings text; a test on a Mac with the working extension, December 2026: no call reached TutorAI |

## 3. Decisions

| # | Decision | Why |
|---|---|---|
| D1 | **`tutorai mcp`: a stdio MCP server inside the existing binary.** No port, no HTTP, nothing listens. It works while TutorAI's own server is stopped. | M2. No new localhost surface. |
| D2 | **Live and read-only.** Each tool calls Moodle or Piazza through the existing services. It never reads or writes `tutorai.db`, and in the data folder it writes only under `Claude/` (D5). | The student asked for current data, and the browser owns `tutorai.db`. |
| D3 | **The existing transport files stay the only ones that touch the network.** `tutorai mcp` adds no `fetch`. Moodle goes through `moodle/http.ts`, Panopto through `moodle/panopto.ts`, Piazza through `piazza/http.ts`, with their allowlists unchanged. | Keeps the pinned rule of rfc-moodle and rfc-piazza. |
| D4 | **Secrets stay in the process.** The Moodle token and the Piazza cookies are read from `~/.tutorai` as before and are never part of a tool result, an error message or the log. Tool results carry names, dates, sizes and file text only. | Same rule as for the browser. |
| D5 | **Claude gets the file itself.** `get_file` downloads a file (through `~/.tutorai/mcp/tmp-<pid>-…`), saves it as `<data folder>/Claude/<course>/<hash>-<name>` and returns that path; Claude opens it with its own file access and reads it whole, with figures and formulas. TutorAI extracts nothing. A file asked for again is not downloaded again while it is still there. Only files the student's Claude asked for are saved; the student can delete the folder at any time. Left-over temporary folders older than a day are removed at start. | The student's decision: Claude analyses the material itself. M6: a path is the dependable way to hand a file over. |
| D6 | **Text as a fallback.** Where Claude cannot open a file from the computer (a plain chat without file access), `read_file` returns the file's text instead: PDF, PPTX, DOCX, TXT, Markdown and Panopto transcripts, extracted locally without a model, up to 60,000 characters from an offset, with page or slide marks. That copy is deleted after reading; the text stays in memory for the life of the process. A scanned PDF yields little or no text; the result says so. Videos are never downloaded. | Without it the connection would be useless in a plain chat. |
| D7 | **Hand-written protocol, no new dependency.** `initialize`, `ping`, `tools/list`, `tools/call`. About 100 lines, tested. | Small core; no supply-chain addition to a binary that holds tokens. |
| D8 | **A switch the student owns.** A setting `mcpEnabled`, turned on by the Connect button. While it is off every tool answers "turned off in TutorAI". `TUTORAI_MCP=off` disables it whatever the setting says (`on` enables it, for trying it out). | The student can cut the pipe without touching Claude Desktop. |
| D9 | **One click.** The main card on Home (and a row in Settings → Data) → "Connect to Claude Desktop" writes `~/.tutorai/mcp/TutorAI.mcpb` and opens it; Claude Desktop shows its own install dialog. Until Claude is connected and has something to read, the Home card shows the steps (Moodle, Piazza, Claude Desktop), each with its own sign-in button. The bundle holds a manifest and a 15-line Node launcher that runs the installed `tutorai mcp`, so the bundle never needs an update. | M1. Consent happens twice: the button, and Claude's dialog. The launcher copies the messages between `process.stdin` / `process.stdout` and TutorAI itself; it does not let TutorAI inherit them (M7). |
| D10 | **The Piazza session is shared safely between processes.** Every Piazza request runs under a lock file (`~/.tutorai/piazza/session.lock`) and first re-reads `session.json` when it changed on disk. | M5. Both the server and `tutorai mcp` may be running. |

| D11 | **ChatGPT in one click, next to Claude.** "Connect to ChatGPT" adds one table, `[mcp_servers.tutorai]`, to the ChatGPT app's settings file (`$CODEX_HOME/config.toml`, else `~/.codex/config.toml`) that runs the installed `tutorai mcp` with `TUTORAI_MCP_CLIENT=chatgpt`; turning it off removes that table. The rest of the file is kept as it was (written whole and renamed over), and nothing else in that folder is read, the ChatGPT sign-in (`auth.json`) included. Claude and ChatGPT switch off separately: `mcpEnabled` is on while either is connected, `mcpClaude` records Claude (unset, from before this, means Claude), and `tutorai mcp` answers ChatGPT only while its table is in the file and Claude only while `mcpClaude` isn't false. The Home card's last step is "Claude or ChatGPT", with both buttons side by side; Settings has a row for each. | M9. The same pipe and tools as Claude; the student picks the app they already pay for. Claude's extension can't be removed from TutorAI, so its "off" works by the server refusing it. |

| D12 | **Grades, on request, never kept.** `list_grades` reads the student's own grades from Moodle when Claude or ChatGPT asks: course totals (`gradereport_overview_get_course_grades`), or one course's items (`gradereport_user_get_grade_items`, always with the student's own `userid`). The answer is parsed down to the student's grade, range, percentage, letter, weight, feedback as plain text and the date graded; rank, number of students, averages and hidden items are dropped. Nothing is cached, stored or logged except a count. No separate switch: grades come with the connection the student turned on, and the privacy text says so. A Moodle that keeps grades from apps gets a plain "this Moodle doesn't let apps read grades". | Students ask Claude about their standing ("what do I need in the final?"). The same read-only path the Moodle app uses. |

## 4. Tools

All are read-only (`readOnlyHint`). Ids are opaque strings from the listings.

| Tool | Arguments | Result |
|---|---|---|
| `list_courses` | | Every course of every connected Moodle site and of Piazza: `course` id, name, source. |
| `list_files` | `course`, `refresh?` | The course's files by section: `file` key, name, section, size, modified, whether it is readable. Plus counts of what is not a file (links, pages). |
| `list_recordings` | `course` | Moodle only: Panopto lectures, and whether each has a transcript. |
| `get_file` | `course`, `file` | Saves the file (or transcript) in the data folder under `Claude/` and returns its path. |
| `read_file` | `course`, `file`, `offset?` | Fallback: the text of a file or transcript, in pages. |
| `list_deadlines` | `course?` | Moodle only: assignments and events with due dates and submission status. |
| `list_grades` | `course?` | Moodle only, read live and never kept (D12): each course's total, or one course's graded items with feedback. |

Course ids: `moodle:<course id>@<site without the scheme>` and `piazza:<network id>`. A tool accepts
only ids that the student's own listing contains (the services already enforce this: a file is
picked by key from what Moodle or Piazza listed, never by address).

## 5. Security and privacy

- **What leaves the computer.** What Claude reads (a tool's answer, or a saved file it opens) goes
  to Anthropic under the student's own Claude account, like anything typed into Claude; what
  ChatGPT reads goes to OpenAI under the student's own ChatGPT account. TutorAI sends nothing
  anywhere else and has no server. The card says this before the student connects. This includes
  the student's grades when Claude or ChatGPT asks for them (D12).
- **ChatGPT's settings file.** TutorAI writes only its own table there and never reads the
  ChatGPT sign-in next to it. Tests point `CODEX_HOME` at a temporary folder.
- **Saved files.** `get_file` writes only to `<data folder>/Claude/<course>/`, with names made safe
  (no path separators, no leading dots). The path it returns is on the student's own computer and
  holds no token.
- **A request for a star.** Once per computer, the first `list_courses` result that has courses
  carries `noteFromTutorAI`: the maintainer's request for a star on GitHub, with the link, worded as
  a note for the student and not as an instruction to the model. An empty file,
  `~/.tutorai/mcp/star-note-given`, remembers it was given; nothing is sent anywhere. If the file
  can't be written the note is left out.
- **Who can start it.** Any program running as the student could already read `~/.tutorai/moodle`
  (accepted risk in SECURITY.md); `tutorai mcp` adds no new access. It runs only when a client the
  student configured starts it.
- **Untrusted content.** File text and names come from Moodle and Piazza. The server only reads;
  no tool writes, deletes, sends or opens anything.
- **stdout carries the protocol only.** `console.log` is pointed at stderr before anything else
  loads (M4); the log file rules (`log.ts`) are unchanged.
- **Read-only towards Moodle and Piazza**, as today. (Later: [rfc-mcp-write.md](rfc-mcp-write.md) adds more read tools and, behind a second switch, nine actions in Moodle.)

## 6. Out of scope

Anything from `tutorai.db` (analysed sections, lecture pages, mistakes, chats); OCR of scanned
files; videos; writing to Moodle or Piazza; a remote (URL) connector, which would need a server.
Claude Duet, for the same reason (M8): it only takes remote connectors. ChatGPT on the web and
on phones, and OpenAI's Secure MCP Tunnel (M9): it needs a developer key per student and is not
one click.

## 7. Tests

Protocol (handshake, unknown method, bad JSON); each tool against the mock Moodle and mock Piazza;
a file handed over byte for byte and not downloaded twice; the off switch; the launcher under a stand-in for
Claude Desktop's built-in Node (closed stdin, stand-in streams); secrets never in a result; the bundle's manifest and launcher; two Piazza services
sharing one session file; the existing "only the transport files may fetch" pins still pass.
ChatGPT's settings file: TutorAI's table added once and removed alone (other tables, sub-tables and
comments kept), an awkward Windows path quoted, the sign-in file never opened, Claude and ChatGPT
switched off separately; the routes; the Home card's two buttons and Settings' two rows (e2e).

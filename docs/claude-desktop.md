# Connecting Claude Desktop or ChatGPT to your Moodle and Piazza

If you use the **Claude Desktop** app or the **ChatGPT** app on your computer, TutorAI can let it read your courses straight from your university's Moodle and from Piazza. You can then ask things like:

- "What's new in my courses this week?"
- "Summarise lecture 7 of Algorithms and give me five practice questions."
- "What do I have to hand in by Sunday?"

Claude gets the same, current view you would see on Moodle or Piazza yourself. It works in **TutorAI installed on your computer** (not on the website).

## How to connect

**New to TutorAI?** On the first page choose **Connect Moodle and Piazza to Claude or ChatGPT**. It walks you through the same three steps (Moodle, Piazza, then Claude or ChatGPT), each of which you can skip, without setting up an AI model in TutorAI. After that TutorAI opens on a page with your connections and the courses Claude and ChatGPT can see; **Connect an AI** there adds the study app whenever you want it.

**Already using TutorAI?** The card **Your Moodle and Piazza inside Claude and ChatGPT** on the home page shows the steps, each with its own button:

1. **Connect Moodle** and/or **Connect Piazza**, if you haven't yet ([Moodle](moodle.md), [Piazza](piazza.md)). A step you already did is marked as connected.
2. The last step, **Claude or ChatGPT**, has two buttons side by side. Press the one for the app you use, or both (the same buttons are in **Settings → Data**):
   - **Connect to Claude Desktop**: Claude Desktop opens with an install window. Press **Install**.
   - **Connect to ChatGPT**: TutorAI adds itself to the ChatGPT app's settings. Quit the ChatGPT app and open it again.

That's all. In a new chat, ask about your courses. The first time the app uses a TutorAI tool it may ask for your permission.

TutorAI doesn't need to be open: the app starts the connection by itself when it needs it, and always reads the current state of Moodle and Piazza.

### ChatGPT: what to know

- It works in the **ChatGPT app for Mac and Windows** (download it from chatgpt.com/download), in regular chats and in **Codex**. It does not work on chatgpt.com in a browser or on your phone: those can't reach a program on your computer.
- If a regular chat doesn't see TutorAI, try Codex in the same app. OpenAI has an open bug where some computers show local tools only in Codex.

## What Claude and ChatGPT can and cannot do

(Everything below says "Claude"; it is the same for ChatGPT.)

- It can **list** your courses, the files in each course, your lecture recordings and your deadlines (assignments, quizzes, events).
- It can **read your grades** in Moodle when you ask about them: each course's total, or the grades and lecturer's feedback for each assignment and exam in one course. TutorAI reads them from Moodle at that moment and keeps no copy. Grades the lecturer hid, and anything about other students (rank, class average), are not included. If your university doesn't let apps read grades, Claude will say so.
- It can **get a file** (PDF, PowerPoint, Word, text) or a lecture transcript. TutorAI downloads the file as it is into your TutorAI folder, under **Claude**, in a folder named after the course, and Claude opens it from there and reads it whole, with figures and formulas. Videos are not downloaded.
- Where Claude can't open files from your computer (a plain chat without file access), it can ask TutorAI for the file's **text** instead. Scanned pages and slides that are pictures have no text.
- In Moodle it can also **read more**: what an assignment asks for (with the files the lecturer attached), what you handed in and the grader's feedback; the course forums and the lecturer's announcements; your notifications and private messages; a quiz you already finished, question by question, where the lecturer lets students review it; the text pages and links on the course page; Moodle's own search; your calendar; the names of a course's lecturers and teaching assistants (never other students); and group-choice activities.
- It **cannot change anything** on Moodle or Piazza unless you turn on **Actions in Moodle** (below): nothing is submitted, posted or deleted.
- It does not get your Moodle sign-in or your Piazza session. Those stay in TutorAI on your computer.
- It does not read what TutorAI itself prepared (your summaries, flashcards, mistakes, chats). Claude gets the source material only.

## Actions in Moodle (off until you turn it on)

In TutorAI: **Settings → Data → Actions in Moodle → Turn on**. Then Claude can also:

- add a personal event to your Moodle calendar, and delete one of yours;
- choose a group for you in a group-choice activity;
- send a private message to a lecturer or teaching assistant of one of your courses (not to other students);
- start a discussion or reply in a course forum, and delete a post of yours while Moodle still allows it;
- hand in a file to an assignment, and remove what you handed in.

What to know:

- **Claude asks you before each action.** Read what it is about to send before you approve: a message or a post goes out under your name, and a message cannot be unsent.
- **Handing in a file.** Put the file in your TutorAI folder under **Claude → Submit** (Claude can save it there if it can write files). Only a file in that folder can be handed in. On most assignments this is the submission itself; a new file replaces the one you handed in before. Team assignments are not supported. The work has to be yours.
- **It never starts or answers a quiz.**
- **Limits.** At most 10 messages and posts, and 30 actions, an hour.
- **A record.** Each action is noted on your computer in `~/.tutorai/mcp/actions.jsonl` (which action, when, on what; never the text).
- Nothing changes on Piazza, ever.

## A request for a star

TutorAI is free and open source. Once per computer, the first list of your courses that Claude or ChatGPT gets carries a short note from TutorAI's maintainer asking for a star on GitHub, with the link. It is marked as a note from TutorAI, it appears once (an empty file, `~/.tutorai/mcp/star-note-given`, remembers that), and nothing is sent anywhere. The connections page shows the same request with a link.

Turn it off in the same place. Reading keeps working.

## Your privacy

What Claude reads through this connection, your grades included when you ask about them, is sent to Anthropic under **your own Claude account**, and what ChatGPT reads is sent to OpenAI under **your own ChatGPT account**, like anything else you put into a conversation. TutorAI has no server and sends nothing anywhere else. The files Claude asked for stay on your computer, in your TutorAI folder under **Claude**; delete them whenever you like.

## Turning it off

- In TutorAI: **Settings → Data → Claude Desktop → Turn off**. From that moment Claude gets nothing, even if the connection is still installed in Claude Desktop.
- In Claude Desktop: **Settings → Extensions**, and remove TutorAI.
- ChatGPT: **Settings → Data → ChatGPT app → Turn off** in TutorAI takes TutorAI out of the ChatGPT app's settings. Claude and ChatGPT turn off separately.

## If something goes wrong

- **Nothing opened when you pressed Connect.** Install Claude Desktop from claude.ai/download, then press the button again.
- **ChatGPT doesn't see TutorAI.** Quit the ChatGPT app completely and open it again. Still nothing in a regular chat? Try Codex in the same app.
- **Claude says the connection is turned off.** Turn it on in TutorAI's Settings.
- **Claude says a sign-in has ended.** Open TutorAI and connect Moodle or Piazza again.
- **Claude says it can't open the file.** In Claude Desktop, give Claude access to your TutorAI folder (in Cowork, add the folder; in a chat, a file-access extension), or ask it to read the file's text instead.
- **You moved or reinstalled TutorAI.** Press **Install in Claude again** in Settings.

## Other apps

The same connection works in any app that supports local MCP servers. The command is `tutorai mcp` (for Claude Code: `claude mcp add tutorai -- tutorai mcp`; the Codex command line reads the same settings file as the ChatGPT app). It answers only while the switch in TutorAI's Settings is on.

The design is in [rfc-mcp.md](rfc-mcp.md) and [rfc-mcp-write.md](rfc-mcp-write.md).

# Connecting Claude Desktop to your Moodle and Piazza

If you use the **Claude Desktop** app, TutorAI can let Claude read your courses straight from your university's Moodle and from Piazza. You can then ask Claude things like:

- "What's new in my courses this week?"
- "Summarise lecture 7 of Algorithms and give me five practice questions."
- "What do I have to hand in by Sunday?"

Claude gets the same, current view you would see on Moodle or Piazza yourself. It works in **TutorAI installed on your computer** (not on the website).

## How to connect

The card **Your Moodle and Piazza inside Claude** on the home page shows the steps, each with its own button:

1. **Connect Moodle** and/or **Connect Piazza**, if you haven't yet ([Moodle](moodle.md), [Piazza](piazza.md)). A step you already did is marked as connected.
2. Press **Connect to Claude Desktop** (the same button is in **Settings → Data**).
3. Claude Desktop opens with an install window. Press **Install**.

That's all. In a new chat, ask Claude about your courses. The first time Claude uses a TutorAI tool it asks for your permission.

TutorAI doesn't need to be open: Claude Desktop starts the connection by itself when it needs it, and always reads the current state of Moodle and Piazza.

## What Claude can and cannot do

- It can **list** your courses, the files in each course, your lecture recordings and your deadlines (assignments, quizzes, events).
- It can **get a file** (PDF, PowerPoint, Word, text) or a lecture transcript. TutorAI downloads the file as it is into your TutorAI folder, under **Claude**, in a folder named after the course, and Claude opens it from there and reads it whole, with figures and formulas. Videos are not downloaded.
- Where Claude can't open files from your computer (a plain chat without file access), it can ask TutorAI for the file's **text** instead. Scanned pages and slides that are pictures have no text.
- It **cannot change anything** on Moodle or Piazza: nothing is submitted, posted or deleted.
- It does not get your Moodle sign-in or your Piazza session. Those stay in TutorAI on your computer.
- It does not read what TutorAI itself prepared (your summaries, flashcards, mistakes, chats). Claude gets the source material only.

## Your privacy

What Claude reads through this connection is sent to Anthropic under **your own Claude account**, like anything else you put into a conversation with Claude. TutorAI has no server and sends nothing anywhere else. The files Claude asked for stay on your computer, in your TutorAI folder under **Claude**; delete them whenever you like.

## Turning it off

- In TutorAI: **Settings → Data → Claude Desktop → Turn off**. From that moment Claude gets nothing, even if the connection is still installed in Claude Desktop.
- In Claude Desktop: **Settings → Extensions**, and remove TutorAI.

## If something goes wrong

- **Nothing opened when you pressed Connect.** Install Claude Desktop from claude.ai/download, then press the button again.
- **Claude says the connection is turned off.** Turn it on in TutorAI's Settings.
- **Claude says a sign-in has ended.** Open TutorAI and connect Moodle or Piazza again.
- **Claude says it can't open the file.** In Claude Desktop, give Claude access to your TutorAI folder (in Cowork, add the folder; in a chat, a file-access extension), or ask it to read the file's text instead.
- **You moved or reinstalled TutorAI.** Press **Install in Claude again** in Settings.

## Other apps

The same connection works in any app that supports local MCP servers. The command is `tutorai mcp` (for Claude Code: `claude mcp add tutorai -- tutorai mcp`). It answers only while the switch in TutorAI's Settings is on.

The design is in [rfc-mcp.md](rfc-mcp.md).

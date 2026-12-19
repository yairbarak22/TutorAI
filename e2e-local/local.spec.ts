import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

/** TutorAI Local in a real browser: one-time open link, local onboarding, both plans, security. */

const here = dirname(fileURLToPath(import.meta.url));
const state = () => JSON.parse(readFileSync(join(here, ".state.json"), "utf8")) as { config: string; data: string; mock: string; port: number };
const run = () => JSON.parse(readFileSync(join(state().config, "run.json"), "utf8")) as { controlSecret: string; port: number };

async function control(path: string) {
  const r = await fetch(`http://127.0.0.1:${run().port}${path}`, { method: "POST", headers: { authorization: `Bearer ${run().controlSecret}` } });
  expect(r.ok).toBe(true);
  return r.status === 204 ? null : r.json();
}

/** A fresh install: settings, ChatGPT sign-in, Claude sign-in and the data folder all reset. */
async function freshInstall() {
  await control("/control/test-reset");
  const { data } = state();
  for (const f of readdirSync(data)) rmSync(join(data, f), { recursive: true, force: true });
  const claudeState = join(dirname(state().config), "claude-state");
  rmSync(join(claudeState, "logged-in"), { force: true });
}

async function openApp(page: Page) {
  const { code } = (await control("/control/code")) as { code: string };
  await page.goto(`/open?code=${code}`);
}

/** The first-run "close and reopen" explanation appears once TutorAI is set up; dismiss it. */
async function dismissTip(page: Page, timeout = 5000) {
  const got = page.getByRole("dialog", { name: "TutorAI רץ במחשב שלכם" }).getByRole("button", { name: "הבנתי" });
  await got.waitFor({ state: "visible", timeout }).then(() => got.click(), () => {});
}

test.beforeEach(async () => {
  await freshInstall();
});

test("opens from a one-time link; the link can't be reused; data is saved in the folder", async ({ page, browser }) => {
  const { code } = (await control("/control/code")) as { code: string };
  await page.goto(`/open?code=${code}`);
  await expect(page.getByRole("button", { name: /ללמוד עם TutorAI/ })).toBeVisible();

  const other = await browser.newContext({ baseURL: `http://127.0.0.1:${state().port}` });
  const second = await other.newPage();
  await second.goto(`/open?code=${code}`);
  await expect(second.getByText("הקישור הזה כבר לא תקף")).toBeVisible();
  await other.close();

  await page.getByRole("button", { name: /ללמוד עם TutorAI/ }).click();
  // No storage step in the local version: straight to connecting the AI.
  await expect(page.getByRole("heading", { name: "איך לחבר את ה-AI?" })).toBeVisible();
  await page.getByRole("radio", { name: /רק לנסות/ }).click();
  await page.getByRole("button", { name: "כניסה במצב הדגמה" }).click();
  await dismissTip(page);
  await page.getByRole("button", { name: "קורס לדוגמה: הסתברות" }).click();
  await expect(page.getByRole("heading", { name: "הסתברות למדעי המחשב" })).toBeVisible();
  // Saved to the real folder (the database is written ~0.7 s after a change).
  const db = join(state().data, "tutorai.db");
  await expect.poll(() => existsSync(db) && readFileSync(db).includes(Buffer.from("הסתברות למדעי המחשב")), { timeout: 10_000 }).toBe(true);

  await page.reload();
  await expect(page.getByText("הסתברות למדעי המחשב").first()).toBeVisible();
});

test("connects a ChatGPT plan through Sign in with ChatGPT and answers with it", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: /ללמוד עם TutorAI/ }).click();
  await page.getByRole("radio", { name: /מנוי ChatGPT/ }).click();
  const popup = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Continue with ChatGPT" }).click();
  const tab = await popup;
  await expect(tab.getByText("Connected to ChatGPT")).toBeVisible();
  await tab.close().catch(() => {});

  await expect(page.getByRole("dialog")).toContainText("ChatGPT");
  await page.getByRole("button", { name: "הבנתי" }).click();

  // The account's models, starting on the recommended pair; a change is saved in the server's settings.
  const hard = page.getByRole("combobox", { name: "מודל למשימות קשות" });
  await expect(hard).toHaveText(/GPT-6.2 · מומלץ/);
  await expect(page.getByRole("combobox", { name: "מודל למשימות פשוטות" })).toHaveText(/GPT-6.2 mini · מומלץ/);
  await hard.click();
  await page.getByRole("option", { name: /GPT-6.2 mini/ }).click();
  await expect
    .poll(() => JSON.parse(readFileSync(join(state().config, "settings.json"), "utf8")).models?.chatgpt)
    .toEqual({ fast: "gpt-6.2-mini", smart: "gpt-6.2-mini" });

  await page.getByRole("button", { name: "שימוש במנוי ChatGPT" }).click();
  // Connected with a real AI and no courses yet: the courses step comes next.
  await expect(page.getByRole("heading", { name: "מביאים את השיעורים" })).toBeVisible();
  await page.getByRole("button", { name: "דילוג, אוסיף קורסים אחר כך" }).click();
  await dismissTip(page);
  await expect(page.getByText("ערב טוב").or(page.getByText("בוקר טוב")).or(page.getByText("צהריים טובים")).or(page.getByText("לילה טוב")).first()).toBeVisible();

  // A model call from the page goes through the server to the (mock) Responses API.
  const answer = await page.evaluate(async () => {
    const r = await fetch("/api/llm", { method: "POST", headers: { "content-type": "application/json", "x-tutorai": localStorage.getItem("tutorai.localToken") ?? "" }, body: JSON.stringify({ provider: "chatgpt", tier: "smart", prompt: "hi" }) });
    return (await r.text()).trim().split("\n").map((l) => JSON.parse(l)).at(-1);
  });
  expect(answer).toMatchObject({ type: "result", text: "Hello world" });

  await page.goto("/#/settings");
  await expect(page.getByText("מחובר למנוי ChatGPT שלכם.")).toBeVisible();
});

test("connects a Claude plan through the official CLI's own sign-in", async ({ page }) => {
  test.skip(process.platform === "win32", "the fake CLI is a shell script; Windows supports only the native claude.exe");
  await openApp(page);
  await page.getByRole("button", { name: /ללמוד עם TutorAI/ }).click();
  await page.getByRole("radio", { name: /מנוי Claude/ }).click();
  await expect(page.getByText("תנאים של Anthropic")).toBeVisible();
  // One button: the fake CLI is already installed, so it goes straight to sign-in.
  await page.getByRole("button", { name: "התחברות עם מנוי Claude" }).click();
  // The fake CLI "signs in" like `claude auth login`; the card notices by polling and finishes onboarding.
  await expect(page.getByRole("heading", { name: "מביאים את השיעורים" })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "דילוג, אוסיף קורסים אחר כך" }).click();
  await dismissTip(page);

  const answer = await page.evaluate(async () => {
    const r = await fetch("/api/llm", { method: "POST", headers: { "content-type": "application/json", "x-tutorai": localStorage.getItem("tutorai.localToken") ?? "" }, body: JSON.stringify({ provider: "claude-code", tier: "fast", prompt: "hi" }) });
    return (await r.text()).trim().split("\n").map((l) => JSON.parse(l)).at(-1);
  });
  expect(answer).toMatchObject({ type: "result", text: "שלום עולם", model: "plan:claude-haiku-5-5" });

  await page.goto("/#/settings");
  await expect(page.getByText("מחובר למנוי Claude שלכם דרך Claude Code.")).toBeVisible();
});

test("Home: the card walks through the steps and connects Claude Desktop and ChatGPT side by side; Settings turns each off", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: /ללמוד עם TutorAI/ }).click();
  await page.getByRole("radio", { name: /רק לנסות/ }).click();
  await page.getByRole("button", { name: "כניסה במצב הדגמה" }).click();
  await dismissTip(page);
  const settings = () => JSON.parse(readFileSync(join(state().config, "settings.json"), "utf8")) as { mcpEnabled?: boolean; mcpWrite?: boolean };
  const bundle = join(state().config, "mcp", "TutorAI.mcpb");
  const codex = join(dirname(state().config), "codex", "config.toml");
  // The same server serves every browser project: start without an install file from an earlier run,
  // and with a ChatGPT settings file that holds someone else's server, which must survive.
  rmSync(bundle, { force: true });
  mkdirSync(dirname(codex), { recursive: true });
  writeFileSync(codex, 'model = "x"\n\n[mcp_servers.other]\ncommand = "other"\n');

  // Home: the main card says what Claude and ChatGPT will get and where it goes, before the student connects.
  const home = page.getByTestId("claude-desktop-home");
  await expect(home.getByText(/מה שהם קוראים נשלח ל-Anthropic או ל-OpenAI בחשבון שלכם/)).toBeVisible();
  // Nothing is connected yet: the card shows the steps; the last one has both apps' buttons side by side.
  await expect(home.getByTestId("claude-step-moodle").getByRole("button", { name: "חיבור Moodle" })).toBeVisible();
  await expect(home.getByTestId("claude-step-claude").getByRole("button", { name: "חיבור ל-Claude Desktop" })).toBeVisible();
  await expect(home.getByTestId("claude-step-claude").getByRole("button", { name: "חיבור ל-ChatGPT" })).toBeVisible();
  // Piazza from the card: only the sign-in, no course picking.
  await home.getByTestId("claude-step-piazza").getByRole("button", { name: "חיבור Piazza" }).click();
  const piazza = page.getByRole("dialog", { name: "חיבור ל-Piazza" });
  await piazza.getByLabel("אימייל").fill("student@example.edu");
  await piazza.getByLabel("סיסמה").fill("correct horse battery");
  await piazza.getByRole("button", { name: "התחברות" }).click();
  await piazza.getByRole("button", { name: "סיום" }).click();
  await expect(piazza).toHaveCount(0);
  await expect(home.getByTestId("claude-step-piazza").getByText("מחובר", { exact: true })).toBeVisible();
  await home.getByRole("button", { name: "חיבור ל-Claude Desktop" }).click();
  await expect(home.getByText("פעיל", { exact: true })).toBeVisible();
  // Connected, with something to read: the steps give way to a short status line.
  await expect(home.getByTestId("claude-sources").getByText("Piazza מחובר")).toBeVisible();
  await expect(home.getByTestId("claude-sources").getByRole("button", { name: "חיבור Moodle" })).toBeVisible();
  // The switch is on and the install file is written (the test server never opens it).
  expect(settings().mcpEnabled).toBe(true);
  expect(readFileSync(bundle).subarray(0, 2).toString()).toBe("PK");
  // ChatGPT next to it: TutorAI's table is added and the other server stays.
  await home.getByTestId("claude-apps").getByRole("button", { name: "חיבור ל-ChatGPT" }).click();
  await expect(home.getByTestId("claude-sources").getByText("ChatGPT מחובר")).toBeVisible();
  await expect(home.getByTestId("claude-sources").getByText("Claude מחובר")).toBeVisible();
  await expect(home.getByText(/TutorAI נוסף/)).toBeVisible();
  expect(readFileSync(codex, "utf8")).toMatch(/\[mcp_servers\.other\][\s\S]*\[mcp_servers\.tutorai\]\ncommand = /);

  // Settings shows a row for each app, and turns each off on its own.
  await page.goto("/#/settings");
  await page.getByRole("tab", { name: "נתונים וגיבוי" }).click();
  const card = page.getByTestId("claude-desktop");
  const chatgpt = page.getByTestId("chatgpt-desktop");
  await expect(card.getByText(/מה ש-Claude קורא נשלח ל-Anthropic בחשבון ה-Claude שלכם/)).toBeVisible();
  await expect(chatgpt.getByText(/מה ש-ChatGPT קורא נשלח ל-OpenAI בחשבון ה-ChatGPT שלכם/)).toBeVisible();
  // Actions in Moodle: a switch of its own, off until the student turns it on (docs/rfc-mcp-write.md D1).
  const actions = page.getByTestId("mcp-write");
  await expect(actions.getByText(/Claude ו-ChatGPT רק קוראים/)).toBeVisible();
  expect(settings().mcpWrite).toBeUndefined();
  await actions.getByRole("button", { name: "הפעלה" }).click();
  await expect(actions.getByText("פעיל", { exact: true })).toBeVisible();
  expect(settings().mcpWrite).toBe(true);
  await actions.getByRole("button", { name: "כיבוי" }).click();
  await expect(actions.getByRole("button", { name: "הפעלה" })).toBeVisible();
  expect(settings().mcpWrite).toBe(false);
  await card.getByRole("button", { name: "התקנה מחדש ב-Claude" }).click();
  await expect(card.getByText(/Claude Desktop נפתח עם חלון התקנה|לא מצאנו את Claude Desktop/)).toBeVisible();
  await card.getByRole("button", { name: "כיבוי" }).click();
  await expect(card.getByRole("button", { name: "חיבור ל-Claude Desktop" })).toBeVisible();
  // Claude off, ChatGPT still on: the switch stays on for ChatGPT.
  expect(settings().mcpEnabled).toBe(true);
  await chatgpt.getByRole("button", { name: "כיבוי" }).click();
  await expect(chatgpt.getByRole("button", { name: "חיבור ל-ChatGPT" })).toBeVisible();
  expect(settings().mcpEnabled).toBe(false);
  expect(readFileSync(codex, "utf8")).toBe('model = "x"\n\n[mcp_servers.other]\ncommand = "other"\n');
  // With both apps off there is nothing for the switch to act on: the row goes away.
  await expect(page.getByTestId("mcp-write")).toHaveCount(0);
});

test("connect only: Moodle, Piazza and ChatGPT without an AI model, then the connections page, which stays until an AI is connected", async ({ page }) => {
  const codex = join(dirname(state().config), "codex", "config.toml");
  rmSync(codex, { force: true });
  await openApp(page);
  // Two equal paths on the welcome page.
  await expect(page.getByRole("button", { name: /ללמוד עם TutorAI/ })).toBeVisible();
  await page.getByRole("button", { name: /לחבר את Moodle ו-Piazza ל-Claude או ל-ChatGPT/ }).click();

  // Moodle can be skipped.
  await expect(page.getByTestId("connect-step-moodle")).toBeVisible();
  await page.getByRole("button", { name: "דילוג" }).click();
  // Piazza: the sign-in only, no course picking.
  await page.getByTestId("connect-step-piazza").getByRole("button", { name: "התחברות ל-Piazza" }).click();
  const piazza = page.getByRole("dialog", { name: "חיבור ל-Piazza" });
  await piazza.getByLabel("אימייל").fill("student@example.edu");
  await piazza.getByLabel("סיסמה").fill("correct horse battery");
  await piazza.getByRole("button", { name: "התחברות" }).click();
  await piazza.getByRole("button", { name: "סיום" }).click();
  await expect(piazza).toHaveCount(0);
  await expect(page.getByTestId("connect-step-piazza").getByText("Piazza מחובר")).toBeVisible();
  await page.getByRole("button", { name: "המשך" }).click();
  // ChatGPT: TutorAI's table goes into the ChatGPT app's settings file.
  await page.getByTestId("connect-step-apps").getByRole("button", { name: "חיבור ל-ChatGPT" }).click();
  await expect(page.getByTestId("connect-step-apps").getByText("ChatGPT מחובר")).toBeVisible();
  expect(readFileSync(codex, "utf8")).toMatch(/\[mcp_servers\.tutorai\]/);
  await page.getByRole("button", { name: "המשך" }).click();
  await expect(page.getByTestId("connect-step-done")).toBeVisible();
  await page.getByRole("button", { name: "סיום" }).click();

  // The connections page: what is connected, and the course names Claude and ChatGPT can read.
  await dismissTip(page);
  const home = page.getByTestId("connect-home");
  await expect(home.getByTestId("connect-home-courses").getByText("Graph Theory")).toBeVisible();
  await expect(home.getByTestId("connect-home-status").getByRole("button", { name: "חיבור Moodle" })).toBeVisible();
  // With an app connected, the page asks for a star on GitHub: a plain link, opened by the student.
  await expect(home.getByTestId("connect-home-star").getByRole("link", { name: "כוכב ב-GitHub" })).toHaveAttribute("href", "https://github.com/yairbarak22/TutorAI");
  const saved = JSON.parse(readFileSync(join(state().config, "settings.json"), "utf8")) as { connectOnly?: boolean };
  expect(saved.connectOnly).toBe(true);

  // Opened again: still the connections page, not onboarding.
  await openApp(page);
  await expect(page.getByTestId("connect-home")).toBeVisible();
  // Settings from its link, and back.
  await page.getByRole("link", { name: "הגדרות" }).click();
  await expect(page.getByTestId("chatgpt-desktop")).toBeVisible();
  await page.getByRole("link", { name: "חזרה לחיבורים" }).click();
  // Connecting an AI leads to the usual AI step.
  await page.getByRole("button", { name: "חיבור AI" }).click();
  await expect(page.getByRole("heading", { name: "איך לחבר את ה-AI?" })).toBeVisible();
  await page.getByRole("radio", { name: /רק לנסות/ }).click();
  await page.getByRole("button", { name: "כניסה במצב הדגמה" }).click();
  await expect(page.getByTestId("claude-desktop-home")).toBeVisible();
});

test("other websites can't use the local server", async ({ page }) => {
  await openApp(page);
  // A page on another origin (the mock's) tries to read and to act.
  await page.goto(`${state().mock}/jwks`);
  const result = await page.evaluate(async (port) => {
    const out: string[] = [];
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/hello`, { credentials: "include" });
      out.push(`read:${r.status}`);
    } catch {
      out.push("read:blocked");
    }
    try {
      await fetch(`http://127.0.0.1:${port}/api/quit`, { method: "POST", mode: "no-cors", credentials: "include" });
      out.push("quit:sent");
    } catch {
      out.push("quit:blocked");
    }
    return out;
  }, state().port);
  expect(result[0]).toBe("read:blocked");
  // Whatever the browser did with the no-cors POST, the server is still running.
  const r = await fetch(`http://127.0.0.1:${state().port}/index.html`);
  expect(r.ok).toBe(true);
});

test("a tab not opened from the TutorAI icon asks to open it from there", async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: `http://127.0.0.1:${state().port}`, locale: "he-IL" });
  const page = await ctx.newPage();
  await page.goto("/");
  await expect(page.getByText("פתחו את TutorAI מהסמל שלו")).toBeVisible();
  await ctx.close();
});

import { useEffect, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import type { McpStatus } from "@tutorai/local-api";
import { localApi, localServer } from "../platform/local-server.ts";
import { moodleAvailable } from "../platform/moodle.ts";
import { piazzaAvailable } from "../platform/piazza.ts";
import { Alert, Badge, Button, Card, Row, errorMessage } from "./components.tsx";
import { MoodleFlow, liveConnection, useMoodleStatus } from "./Moodle.tsx";
import { usePiazzaStatus } from "./Piazza.tsx";
import type { ProviderId } from "./provider.tsx";
import { t } from "../i18n.tsx";

/**
 * Let Claude Desktop or the ChatGPT app read the student's Moodle and Piazza through TutorAI on
 * this computer (docs/rfc-mcp.md). One button each, side by side: Claude's opens the file that
 * installs the connection in Claude Desktop, which asks the student to confirm; ChatGPT's adds
 * TutorAI to the ChatGPT app's settings file (D11). Shown as the main card on Home and as two rows
 * in Settings → Data; both say where the material goes before the student connects. On Home the
 * card also walks through the steps: there is nothing to read until Moodle or Piazza is connected
 * in TutorAI, so their sign-in buttons come first.
 */

export type App = "claude" | "chatgpt";

export const lead = () =>
  t(
    "Claude או ChatGPT קוראים את הקורסים, הקבצים, תמלולי ההרצאות, המטלות, הציונים, הפורומים וההודעות שלכם, תמיד מעודכן.",
    "Claude or ChatGPT reads your courses, files, lecture transcripts, deadlines, grades, forums and messages, always up to date.",
  );

export const privacy = () =>
  t(
    "קריאה בלבד, אלא אם תפעילו פעולות ב-Moodle בהגדרות. מה שהם קוראים נשלח ל-Anthropic או ל-OpenAI בחשבון שלכם, כמו כל שיחה איתם.",
    "Read-only unless you turn on actions in Moodle in Settings. What they read is sent to Anthropic or OpenAI under your own account, like any conversation with them.",
  );

/** Each Settings row says where its own app sends what it reads. Whether it may also act is the "Actions in Moodle" row. */
const appPrivacy = (app: App) =>
  app === "claude"
    ? t("מה ש-Claude קורא נשלח ל-Anthropic בחשבון ה-Claude שלכם, כמו כל שיחה איתו.", "What Claude reads is sent to Anthropic under your Claude account, like any conversation with it.")
    : t("מה ש-ChatGPT קורא נשלח ל-OpenAI בחשבון ה-ChatGPT שלכם, כמו כל שיחה איתו.", "What ChatGPT reads is sent to OpenAI under your ChatGPT account, like any conversation with it.");

const appName = (app: App) => (app === "claude" ? "Claude" : "ChatGPT");

/**
 * The Claude and ChatGPT (OpenAI) logos, from Simple Icons (CC0 paths; the marks are Anthropic's and
 * OpenAI's trademarks). They only say which app a button connects to: TutorAI isn't affiliated with either.
 */
const CLAUDE_PATH =
  "m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z";
const OPENAI_PATH =
  "M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z";

export const ClaudeMark = ({ size = 24 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
    <path d={CLAUDE_PATH} />
  </svg>
);

export const ChatgptMark = ({ size = 24 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
    <path d={OPENAI_PATH} />
  </svg>
);

const Mark = ({ app, size }: { app: App; size?: number }) => (app === "claude" ? <ClaudeMark size={size} /> : <ChatgptMark size={size} />);

/** What Claude and ChatGPT would read from: the Moodle and Piazza sign-ins TutorAI on this computer holds. */
export function useSources(active: boolean) {
  const moodle = useMoodleStatus(active && moodleAvailable());
  const piazza = usePiazzaStatus(active && piazzaAvailable());
  const list = [
    { id: "moodle" as ProviderId, name: "Moodle", available: moodleAvailable(), loaded: !!moodle.status, connected: !!liveConnection(moodle.status) },
    { id: "piazza" as ProviderId, name: "Piazza", available: piazzaAvailable(), loaded: !!piazza.status, connected: !!piazza.status?.connection },
  ].filter((x) => x.available);
  return {
    list,
    loaded: list.every((x) => x.loaded),
    any: list.some((x) => x.connected),
    reload: () => {
      void moodle.reload();
      void piazza.reload();
    },
  };
}

function noteText(app: App, s: McpStatus): { kind: "success" | "info"; text: string } {
  if (app === "claude")
    return s.claudeDesktop
      ? {
          kind: "success",
          text: t(
            "Claude Desktop נפתח עם חלון התקנה. לחצו שם על Install, ואז שאלו את Claude למשל: \"מה חדש בקורסים שלי השבוע?\"",
            'Claude Desktop is opening an install window. Click Install there, then ask Claude something like: "What\'s new in my courses this week?"',
          ),
        }
      : {
          kind: "info",
          text: t(
            "לא מצאנו את Claude Desktop במחשב הזה. התקינו אותו מ-claude.ai/download, ואז לחצו כאן שוב.",
            "We couldn't find Claude Desktop on this computer. Install it from claude.ai/download, then click here again.",
          ),
        };
  return s.chatgptDesktop
    ? {
        kind: "success",
        text: t(
          "TutorAI נוסף לאפליקציית ChatGPT. סגרו אותה ופתחו מחדש, ואז שאלו למשל: \"מה חדש בקורסים שלי השבוע?\" עובד באפליקציה למחשב, לא באתר ולא בטלפון. אם השיחה הרגילה לא רואה את TutorAI, נסו ב-Codex שבאותה אפליקציה.",
          'TutorAI was added to the ChatGPT app. Quit it and open it again, then ask something like: "What\'s new in my courses this week?" It works in the desktop app, not on the web or your phone. If a regular chat doesn\'t see TutorAI, try Codex in the same app.',
        ),
      }
    : {
        kind: "info",
        text: t(
          "TutorAI נוסף להגדרות של ChatGPT, אבל לא מצאנו את אפליקציית ChatGPT במחשב הזה. התקינו אותה מ-chatgpt.com/download, והחיבור יעבוד בה.",
          "TutorAI was added to ChatGPT's settings, but we couldn't find the ChatGPT app on this computer. Install it from chatgpt.com/download and the connection will work there.",
        ),
      };
}

export function useConnections() {
  const [status, setStatus] = useState<McpStatus | null>(null);
  const [opened, setOpened] = useState<App | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const local = !!localServer();
  useEffect(() => {
    if (local) void localApi.mcp().then(setStatus, () => {});
  }, [local]);
  const run = async (call: () => Promise<McpStatus>, didOpen: App | null) => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await call());
      setOpened(didOpen);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const shown = local && status?.available ? status : null;
  const note = error ? { kind: "error" as const, text: error } : opened && shown?.[opened] ? noteText(opened, shown) : null;
  return {
    status: shown,
    busy,
    on: (app: App) => !!shown?.[app],
    connect: (app: App) => void run(app === "claude" ? localApi.mcpConnect : localApi.mcpChatgptConnect, app),
    turnOff: (app: App) => void run(app === "claude" ? localApi.mcpDisconnect : localApi.mcpChatgptDisconnect, null),
    /** The second switch: may the connected apps change things in Moodle (docs/rfc-mcp-write.md D1). */
    setWrite: (on: boolean) => void run(() => localApi.mcpWrite(on), null),
    /** What happened after the last press, or nothing. */
    note: (only?: App) =>
      note && (!only || error || opened === only) ? (
        <div className="mt-3 text-start">
          <Alert kind={note.kind}>{note.text}</Alert>
        </div>
      ) : null,
  };
}
type Connections = ReturnType<typeof useConnections>;

export function ConnectButton({ c, app, primary }: { c: Connections; app: App; primary: boolean }) {
  return (
    <Button size="sm" variant={primary ? "primary" : "secondary"} disabled={c.busy} onClick={() => c.connect(app)}>
      <Mark app={app} size={14} /> {app === "claude" ? t("חיבור ל-Claude Desktop", "Connect to Claude Desktop") : t("חיבור ל-ChatGPT", "Connect to ChatGPT")}
    </Button>
  );
}

export const OnBadge = ({ app }: { app: App }) => (
  <Badge color="green">
    <Check size={12} strokeWidth={3} /> {t(`${appName(app)} מחובר`, `${appName(app)} connected`)}
  </Badge>
);

function Step({ n, title, desc, done, doneLabel, testId, className = "", children }: { n: number; title: string; desc: string; done: boolean; doneLabel: string; testId: string; className?: string; children: ReactNode }) {
  return (
    <li className={`flex flex-col gap-2 rounded-xl border border-line bg-black/[0.015] p-3.5 ${className}`} data-testid={testId}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-[12px] font-semibold ${done ? "bg-emerald-100 text-emerald-700" : "bg-black/[0.06] text-ink-2"}`}>
          {done ? <Check size={13} strokeWidth={3} /> : n}
        </span>
        <span className="text-[14px] font-semibold">{title}</span>
        {done && <Badge color="green">{doneLabel}</Badge>}
      </div>
      <p className="text-[13px] leading-snug text-muted">{desc}</p>
      <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">{children}</div>
    </li>
  );
}

const sourceStep = (id: ProviderId) =>
  id === "moodle"
    ? t("מתחברים פעם אחת ל-Moodle של המוסד שלכם.", "Sign in once to your institution's Moodle.")
    : t("אם הקורסים שלכם משתמשים ב-Piazza.", "If your courses use Piazza.");

export const APPS: App[] = ["claude", "chatgpt"];

/** Home: the main card. Only in TutorAI on the computer. */
export function ClaudeDesktopHome() {
  const c = useConnections();
  const sources = useSources(!!c.status);
  const [signIn, setSignIn] = useState<ProviderId | null>(null);
  if (!c.status) return null;
  const on = c.on("claude") || c.on("chatgpt");
  // The steps stay until Claude or ChatGPT is connected and has something to read.
  const steps = !on || (sources.loaded && !sources.any);
  const connectLabel = (name: string) => t(`חיבור ${name}`, `Connect ${name}`);
  return (
    <Card className="p-5 sm:p-6" data-testid="claude-desktop-home">
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex shrink-0 gap-1.5" aria-hidden="true">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[#FBEEE9] text-[#D97757]">
            <ClaudeMark size={26} />
          </span>
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[#EDEDED] text-[#1F1F1F]">
            <ChatgptMark size={24} />
          </span>
        </div>
        <div className="min-w-0 flex-1 basis-[260px]">
          <h2 className="flex flex-wrap items-center gap-2 text-[18px] font-semibold tracking-tight">
            {t("Moodle ו-Piazza בתוך Claude ו-ChatGPT", "Your Moodle and Piazza inside Claude and ChatGPT")}
            {on && <Badge color="green">{t("פעיל", "On")}</Badge>}
          </h2>
          <p className="mt-1 max-w-[76ch] text-[13.5px] leading-relaxed text-ink-2">{lead()}</p>
          {!steps && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2" data-testid="claude-sources">
              {sources.list.map((x) =>
                x.connected ? (
                  <Badge key={x.id} color="green">
                    <Check size={12} strokeWidth={3} /> {t(`${x.name} מחובר`, `${x.name} connected`)}
                  </Badge>
                ) : (
                  <Button key={x.id} size="sm" variant="secondary" onClick={() => setSignIn(x.id)}>
                    {connectLabel(x.name)}
                  </Button>
                ),
              )}
              {APPS.filter(c.on).map((app) => (
                <OnBadge key={app} app={app} />
              ))}
            </div>
          )}
        </div>
        {!steps && APPS.some((a) => !c.on(a)) && (
          <div className="flex shrink-0 flex-wrap items-center gap-2" data-testid="claude-apps">
            {APPS.filter((a) => !c.on(a)).map((app) => (
              <ConnectButton key={app} c={c} app={app} primary={false} />
            ))}
          </div>
        )}
      </div>

      {/* The last step is wider: it holds Claude's and ChatGPT's buttons side by side. */}
      {steps && (
        <ol className={`mt-4 grid gap-3 ${sources.list.length === 2 ? "xl:grid-cols-[1fr_1fr_1.55fr] md:grid-cols-2" : sources.list.length === 1 ? "md:grid-cols-[1fr_1.55fr]" : ""}`}>
          {sources.list.map((x, i) => (
            <Step key={x.id} n={i + 1} title={x.name} desc={sourceStep(x.id)} done={x.connected} doneLabel={t("מחובר", "Connected")} testId={`claude-step-${x.id}`}>
              {!x.connected && (
                <Button size="sm" variant={!sources.any && i === 0 ? "primary" : "secondary"} onClick={() => setSignIn(x.id)}>
                  {connectLabel(x.name)}
                </Button>
              )}
            </Step>
          ))}
          <Step
            className={sources.list.length === 2 ? "md:col-span-2 xl:col-span-1" : ""}
            n={sources.list.length + 1}
            title={t("Claude או ChatGPT", "Claude or ChatGPT")}
            desc={t("מחברים בלחיצה אחת את האפליקציה שלכם למחשב, ושואלים אותה על הקורסים.", "Connect your desktop app with one click, then ask it about your courses.")}
            done={on}
            doneLabel={t("פעיל", "On")}
            testId="claude-step-claude"
          >
            {APPS.map((app) => (c.on(app) ? <OnBadge key={app} app={app} /> : <ConnectButton key={app} c={c} app={app} primary={sources.any || sources.list.length === 0} />))}
          </Step>
        </ol>
      )}

      <p className="mt-4 max-w-[70ch] text-[12.5px] leading-relaxed text-muted">{privacy()}</p>
      {c.note()}
      {signIn && (
        <MoodleFlow
          provider={signIn}
          open
          signInFirst
          onClose={() => {
            setSignIn(null);
            sources.reload();
          }}
        />
      )}
    </Card>
  );
}

/** Settings → Data: one row for each app. */
export function ClaudeDesktopRows() {
  const c = useConnections();
  if (!c.status) return null;
  const row = (app: App, title: string, desc: string, again: ReactNode) => (
    <div data-testid={app === "claude" ? "claude-desktop" : "chatgpt-desktop"}>
      <Row
        title={
          <span className="flex flex-wrap items-center gap-2">
            {title} {c.on(app) && <Badge color="green">{t("פעיל", "On")}</Badge>}
          </span>
        }
        desc={desc}
        action={
          c.on(app) ? (
            <>
              {again}
              <Button variant="secondary" size="sm" disabled={c.busy} onClick={() => c.turnOff(app)}>
                {t("כיבוי", "Turn off")}
              </Button>
            </>
          ) : (
            <ConnectButton c={c} app={app} primary={false} />
          )
        }
      >
        {c.note(app)}
      </Row>
    </div>
  );
  return (
    <>
      {row(
        "claude",
        "Claude Desktop",
        `${t("Claude Desktop קורא את הקורסים, הקבצים, תמלולי ההרצאות, המטלות, הציונים, הפורומים וההודעות שלכם, תמיד מעודכן.", "Claude Desktop reads your courses, files, lecture transcripts, deadlines, grades, forums and messages, always up to date.")} ${appPrivacy("claude")}`,
        <Button variant="secondary" size="sm" disabled={c.busy} onClick={() => c.connect("claude")}>
          {t("התקנה מחדש ב-Claude", "Install in Claude again")}
        </Button>,
      )}
      {row(
        "chatgpt",
        t("אפליקציית ChatGPT", "ChatGPT app"),
        `${t(
          "אותו חיבור באפליקציית ChatGPT למחשב (Mac ו-Windows), בשיחה רגילה וב-Codex. לא באתר ולא בטלפון.",
          "The same connection in the ChatGPT desktop app (Mac and Windows), in regular chats and in Codex. Not on the web or your phone.",
        )} ${appPrivacy("chatgpt")}`,
        null,
      )}
      {c.status.enabled && c.status.writeAvailable && (
        <div data-testid="mcp-write">
          <Row
            title={
              <span className="flex flex-wrap items-center gap-2">
                {t("פעולות ב-Moodle", "Actions in Moodle")} {c.status.write && <Badge color="green">{t("פעיל", "On")}</Badge>}
              </span>
            }
            desc={t(
              "כבוי: Claude ו-ChatGPT רק קוראים. פעיל: הם יכולים גם להוסיף אירוע ליומן, לבחור קבוצה, לשלוח הודעה לסגל הקורס, לכתוב בפורום ולהגיש קובץ למטלה מהתיקייה Claude/Submit. לפני כל פעולה האפליקציה מבקשת את אישורכם; קראו מה נשלח לפני שאתם מאשרים.",
              "Off: Claude and ChatGPT only read. On: they can also add a calendar event, choose a group, message course staff, post in a forum and hand in a file to an assignment from the Claude/Submit folder. The app asks for your approval before each action; read what is being sent before you approve.",
            )}
            action={
              <Button variant="secondary" size="sm" disabled={c.busy} onClick={() => c.setWrite(!c.status!.write)}>
                {c.status.write ? t("כיבוי", "Turn off") : t("הפעלה", "Turn on")}
              </Button>
            }
          />
        </div>
      )}
    </>
  );
}

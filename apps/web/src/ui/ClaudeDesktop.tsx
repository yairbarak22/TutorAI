import { useEffect, useState, type ReactNode } from "react";
import { Check, MessageCircle } from "lucide-react";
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

type App = "claude" | "chatgpt";

const lead = () =>
  t(
    "Claude או ChatGPT קוראים את הקורסים, הקבצים, תמלולי ההרצאות והמטלות שלכם, תמיד מעודכן.",
    "Claude or ChatGPT reads your courses, files, lecture transcripts and deadlines, always up to date.",
  );

const privacy = () =>
  t(
    "קריאה בלבד. מה שהם קוראים נשלח ל-Anthropic או ל-OpenAI בחשבון שלכם, כמו כל שיחה איתם.",
    "Read-only. What they read is sent to Anthropic or OpenAI under your own account, like any conversation with them.",
  );

/** Each Settings row says where its own app sends what it reads. */
const appPrivacy = (app: App) =>
  app === "claude"
    ? t("קריאה בלבד. מה ש-Claude קורא נשלח ל-Anthropic בחשבון ה-Claude שלכם, כמו כל שיחה איתו.", "Read-only. What Claude reads is sent to Anthropic under your Claude account, like any conversation with it.")
    : t("קריאה בלבד. מה ש-ChatGPT קורא נשלח ל-OpenAI בחשבון ה-ChatGPT שלכם, כמו כל שיחה איתו.", "Read-only. What ChatGPT reads is sent to OpenAI under your ChatGPT account, like any conversation with it.");

const appName = (app: App) => (app === "claude" ? "Claude" : "ChatGPT");

/** A spark in Claude's colour, drawn here: it marks Claude's button, it is not Anthropic's logo file. */
function ClaudeMark({ size = 24 }: { size?: number }) {
  const rays = Array.from({ length: 12 }, (_, i) => {
    const a = (i * Math.PI) / 6;
    const r = i % 2 ? 8 : 10;
    return <line key={i} x1={12 + 3.4 * Math.cos(a)} y1={12 + 3.4 * Math.sin(a)} x2={12 + r * Math.cos(a)} y2={12 + r * Math.sin(a)} />;
  });
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" aria-hidden="true">
      {rays}
    </svg>
  );
}

/** A plain chat bubble for ChatGPT's button: not OpenAI's logo. */
const ChatgptMark = ({ size = 24 }: { size?: number }) => <MessageCircle size={size} strokeWidth={2.2} aria-hidden="true" />;

const Mark = ({ app, size }: { app: App; size?: number }) => (app === "claude" ? <ClaudeMark size={size} /> : <ChatgptMark size={size} />);

/** What Claude and ChatGPT would read from: the Moodle and Piazza sign-ins TutorAI on this computer holds. */
function useSources(active: boolean) {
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

function useConnections() {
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

function ConnectButton({ c, app, primary }: { c: Connections; app: App; primary: boolean }) {
  return (
    <Button size="sm" variant={primary ? "primary" : "secondary"} disabled={c.busy} onClick={() => c.connect(app)}>
      <Mark app={app} size={14} /> {app === "claude" ? t("חיבור ל-Claude Desktop", "Connect to Claude Desktop") : t("חיבור ל-ChatGPT", "Connect to ChatGPT")}
    </Button>
  );
}

const OnBadge = ({ app }: { app: App }) => (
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

const APPS: App[] = ["claude", "chatgpt"];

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
        `${t("Claude Desktop קורא את הקורסים, הקבצים, תמלולי ההרצאות והמטלות שלכם, תמיד מעודכן.", "Claude Desktop reads your courses, files, lecture transcripts and deadlines, always up to date.")} ${appPrivacy("claude")}`,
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
    </>
  );
}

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
 * Let Claude Desktop read the student's Moodle and Piazza through TutorAI on this computer
 * (docs/rfc-mcp.md). One button: it turns the switch on and opens the file that installs the
 * connection in Claude Desktop, which then asks the student to confirm. Shown as the main card on
 * Home and as a row in Settings → Data; both say where the material goes before the student connects.
 * On Home the card also walks through the steps: Claude has nothing to read until Moodle or Piazza
 * is connected in TutorAI, so their sign-in buttons sit next to Claude's.
 */

const lead = () =>
  t(
    "Claude קורא את הקורסים, הקבצים, תמלולי ההרצאות והמטלות שלכם, תמיד מעודכן.",
    "Claude reads your courses, files, lecture transcripts and deadlines, always up to date.",
  );

const privacy = () =>
  t(
    "קריאה בלבד. מה ש-Claude קורא נשלח ל-Anthropic בחשבון ה-Claude שלכם, כמו כל שיחה איתו.",
    "Read-only. What Claude reads is sent to Anthropic under your Claude account, like any conversation with it.",
  );

/** A spark in Claude's colour, drawn here: it marks the card as Claude's, it is not Anthropic's logo file. */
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

/** What Claude would read from: the Moodle and Piazza sign-ins TutorAI on this computer holds. */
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

function useClaudeDesktop() {
  const [status, setStatus] = useState<McpStatus | null>(null);
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const local = !!localServer();
  useEffect(() => {
    if (local) void localApi.mcp().then(setStatus, () => {});
  }, [local]);
  const run = async (call: () => Promise<McpStatus>, didOpen: boolean) => {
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
  return {
    status: local && status?.available ? status : null,
    busy,
    connect: () => void run(localApi.mcpConnect, true),
    turnOff: () => void run(localApi.mcpDisconnect, false),
    /** What happened after the last press, or nothing. */
    note: (error || (opened && status?.enabled)) && (
      <div className="mt-3 text-start">
        {error ? (
          <Alert kind="error">{error}</Alert>
        ) : (
          <Alert kind={status!.claudeDesktop ? "success" : "info"}>
            {status!.claudeDesktop
              ? t(
                  "Claude Desktop נפתח עם חלון התקנה. לחצו שם על Install, ואז שאלו את Claude למשל: \"מה חדש בקורסים שלי השבוע?\"",
                  'Claude Desktop is opening an install window. Click Install there, then ask Claude something like: "What\'s new in my courses this week?"',
                )
              : t(
                  "לא מצאנו את Claude Desktop במחשב הזה. התקינו אותו מ-claude.ai/download, ואז לחצו כאן שוב.",
                  "We couldn't find Claude Desktop on this computer. Install it from claude.ai/download, then click here again.",
                )}
          </Alert>
        )}
      </div>
    ),
  };
}

function Actions({ c, size, primary = true }: { c: ReturnType<typeof useClaudeDesktop>; size: "sm" | "lg"; primary?: boolean }): ReactNode {
  if (!c.status) return null;
  return c.status.enabled ? (
    <>
      <Button variant="secondary" size="sm" disabled={c.busy} onClick={c.connect}>
        {t("התקנה מחדש ב-Claude", "Install in Claude again")}
      </Button>
      <Button variant="secondary" size="sm" disabled={c.busy} onClick={c.turnOff}>
        {t("כיבוי", "Turn off")}
      </Button>
    </>
  ) : (
    <Button size={size} variant={primary ? "primary" : "secondary"} disabled={c.busy} onClick={c.connect}>
      <ClaudeMark size={size === "lg" ? 16 : 14} /> {t("חיבור ל-Claude Desktop", "Connect to Claude Desktop")}
    </Button>
  );
}

function Step({ n, title, desc, done, doneLabel, testId, children }: { n: number; title: string; desc: string; done: boolean; doneLabel: string; testId: string; children: ReactNode }) {
  return (
    <li className="flex flex-col gap-2 rounded-xl border border-line bg-black/[0.015] p-3.5" data-testid={testId}>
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

/** Home: the main card. Only in TutorAI on the computer. */
export function ClaudeDesktopHome() {
  const c = useClaudeDesktop();
  const sources = useSources(!!c.status);
  const [signIn, setSignIn] = useState<ProviderId | null>(null);
  if (!c.status) return null;
  const on = c.status.enabled;
  // The steps stay until Claude is connected and has something to read.
  const steps = !on || (sources.loaded && !sources.any);
  const connectLabel = (name: string) => t(`חיבור ${name}`, `Connect ${name}`);
  return (
    <Card className="p-5 sm:p-6" data-testid="claude-desktop-home">
      <div className="flex flex-wrap items-start gap-4">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[#D97757]/[0.12] text-[#D97757]">
          <ClaudeMark size={26} />
        </span>
        <div className="min-w-0 flex-1 basis-[260px]">
          <h2 className="flex flex-wrap items-center gap-2 text-[18px] font-semibold tracking-tight">
            {t("Moodle ו-Piazza בתוך Claude", "Your Moodle and Piazza inside Claude")}
            {on && <Badge color="green">{t("פעיל", "On")}</Badge>}
          </h2>
          <p className="mt-1 max-w-[62ch] text-[13.5px] leading-relaxed text-ink-2">{lead()}</p>
          {!steps && sources.loaded && sources.list.length > 0 && (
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
            </div>
          )}
        </div>
        {!steps && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Actions c={c} size="sm" />
          </div>
        )}
      </div>

      {steps && (
        <ol className={`mt-4 grid gap-3 ${sources.list.length === 2 ? "md:grid-cols-3" : sources.list.length === 1 ? "md:grid-cols-2" : ""}`}>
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
            n={sources.list.length + 1}
            title="Claude Desktop"
            desc={t("מתקינים את החיבור ב-Claude Desktop בלחיצה אחת, ושואלים אותו על הקורסים.", "Install the connection in Claude Desktop with one click, then ask it about your courses.")}
            done={on}
            doneLabel={t("פעיל", "On")}
            testId="claude-step-claude"
          >
            <Actions c={c} size="sm" primary={sources.any || sources.list.length === 0} />
          </Step>
        </ol>
      )}

      <p className="mt-4 max-w-[70ch] text-[12.5px] leading-relaxed text-muted">{privacy()}</p>
      {c.note}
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

/** Settings → Data. */
export function ClaudeDesktopRows() {
  const c = useClaudeDesktop();
  if (!c.status) return null;
  return (
    <div data-testid="claude-desktop">
      <Row
        title={
          <span className="flex flex-wrap items-center gap-2">
            Claude Desktop {c.status.enabled && <Badge color="green">{t("פעיל", "On")}</Badge>}
          </span>
        }
        desc={`${lead()} ${privacy()}`}
        action={<Actions c={c} size="sm" />}
      >
        {c.note}
      </Row>
    </div>
  );
}

import { useEffect, useState, type ReactNode } from "react";
import { Sparkles } from "lucide-react";
import type { McpStatus } from "@tutorai/local-api";
import { localApi, localServer } from "../platform/local-server.ts";
import { Alert, Badge, Button, Card, Row, errorMessage } from "./components.tsx";
import { t } from "../i18n.tsx";

/**
 * Let Claude Desktop read the student's Moodle and Piazza through TutorAI on this computer
 * (docs/rfc-mcp.md). One button: it turns the switch on and opens the file that installs the
 * connection in Claude Desktop, which then asks the student to confirm. Shown as the main card on
 * Home and as a row in Settings → Data; both say where the material goes before the student connects.
 */

const what = () =>
  t(
    "Claude יקבל גישה ישירה ל-Moodle ול-Piazza שלכם: קורסים, קבצים, תמלולי הרצאות ומטלות, תמיד מעודכן. קריאה בלבד. מה ש-Claude קורא נשלח ל-Anthropic בחשבון ה-Claude שלכם, כמו כל שיחה איתו.",
    "Claude gets direct access to your Moodle and Piazza: courses, files, lecture transcripts and deadlines, always up to date. Read-only. What Claude reads is sent to Anthropic under your Claude account, like any conversation with it.",
  );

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

function Actions({ c, size }: { c: ReturnType<typeof useClaudeDesktop>; size: "sm" | "lg" }): ReactNode {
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
    <Button size={size} disabled={c.busy} onClick={c.connect}>
      <Sparkles size={size === "lg" ? 16 : 14} /> {t("חיבור ל-Claude Desktop", "Connect to Claude Desktop")}
    </Button>
  );
}

/** Home: the main card. Only in TutorAI on the computer. */
export function ClaudeDesktopHome() {
  const c = useClaudeDesktop();
  if (!c.status) return null;
  return (
    <Card className="p-5 sm:p-6" data-testid="claude-desktop-home">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 flex-1 basis-[320px]">
          <h2 className="flex flex-wrap items-center gap-2 text-[18px] font-semibold tracking-tight">
            {t("Moodle ו-Piazza בתוך Claude", "Your Moodle and Piazza inside Claude")}
            {c.status.enabled && <Badge color="green">{t("פעיל", "On")}</Badge>}
          </h2>
          <p className="mt-1 text-[13.5px] leading-relaxed text-muted">{what()}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Actions c={c} size="lg" />
        </div>
      </div>
      {c.note}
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
        desc={what()}
        action={<Actions c={c} size="sm" />}
      >
        {c.note}
      </Row>
    </div>
  );
}

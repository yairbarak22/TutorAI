import { useEffect, useState, type ReactNode } from "react";
import { Check, GraduationCap, Settings as SettingsIcon, Sparkles, Star } from "lucide-react";
import { localApi } from "../platform/local-server.ts";
import { moodleApi } from "../platform/moodle.ts";
import { piazzaApi } from "../platform/piazza.ts";
import { href } from "../router.ts";
import { Badge, Button, Card, Spinner } from "./components.tsx";
import { APPS, ChatgptMark, ClaudeMark, ConnectButton, OnBadge, lead, privacy, useConnections, useSources, type App } from "./ClaudeDesktop.tsx";
import { LocalStatus } from "./LocalComputer.tsx";
import { useMoodleStatus } from "./Moodle.tsx";
import { usePiazzaStatus } from "./Piazza.tsx";
import { providers, type ProviderId } from "./provider.tsx";
import { OnboardingFrame } from "../views/Onboarding.tsx";
import { switchLanguage, t, useLanguage } from "../i18n.tsx";

/**
 * The "connect only" path: a student who wants Claude or ChatGPT to read their Moodle and Piazza,
 * and nothing else. Onboarding goes welcome → Moodle → Piazza → Claude or ChatGPT → done, each step
 * skippable; after that TutorAI opens on ConnectHome instead of the study app, until the student
 * connects an AI model (Settings `connectOnly`). Only in TutorAI on the computer.
 */

const appTitle = (app: App) => (app === "claude" ? "Claude" : "ChatGPT");

const sourceText = (id: ProviderId) =>
  id === "moodle"
    ? {
        title: t("מתחברים ל-Moodle", "Sign in to Moodle"),
        desc: t("מתחברים פעם אחת ל-Moodle של המוסד שלכם. ההתחברות נשמרת רק במחשב הזה.", "Sign in once to your institution's Moodle. The sign-in is kept only on this computer."),
      }
    : {
        title: t("מתחברים ל-Piazza", "Sign in to Piazza"),
        desc: t("אם הקורסים שלכם משתמשים ב-Piazza. אם לא, דלגו.", "If your courses use Piazza. If not, skip this."),
      };

const connectedLabel = (name: string) => t(`${name} מחובר`, `${name} connected`);

/** Onboarding, after the student chose "connect": one page per step, the welcome page counted as the first dot. */
export function ConnectOnboarding({ onDone, onBack }: { onDone: () => void; onBack: () => void }) {
  const c = useConnections();
  const sources = useSources(true);
  const [index, setIndex] = useState(0);
  const [signIn, setSignIn] = useState<ProviderId | null>(null);
  const [saving, setSaving] = useState(false);
  const pages: Array<ProviderId | "apps" | "done"> = [...sources.list.map((x) => x.id), "apps", "done"];
  const page = pages[Math.min(index, pages.length - 1)];
  const next = () => setIndex((i) => i + 1);
  const back = () => (index === 0 ? onBack() : setIndex((i) => i - 1));
  const finish = async () => {
    setSaving(true);
    await localApi.saveSettings({ connectOnly: true }).catch(() => {});
    onDone();
  };
  const anyApp = APPS.some(c.on);

  return (
    <OnboardingFrame current={index + 1} total={pages.length + 1}>
      {page !== "apps" && page !== "done" && (
        <div className="space-y-5" data-testid={`connect-step-${page}`}>
          <Heading title={sourceText(page).title} desc={sourceText(page).desc} />
          {(() => {
            const s = sources.list.find((x) => x.id === page);
            if (!s?.loaded)
              return (
                <div className="flex justify-center">
                  <Spinner />
                </div>
              );
            return s.connected ? (
              <div className="space-y-4 text-center">
                <Badge color="green">
                  <Check size={12} strokeWidth={3} /> {connectedLabel(s.name)}
                </Badge>
                <Button size="lg" className="w-full" onClick={next}>
                  {t("המשך", "Continue")}
                </Button>
              </div>
            ) : (
              <div className="space-y-2">
                <Button size="lg" className="w-full" onClick={() => setSignIn(s.id)}>
                  {t(`התחברות ל-${s.name}`, `Sign in to ${s.name}`)}
                </Button>
                <Button variant="ghost" className="w-full" onClick={next}>
                  {t("דילוג", "Skip")}
                </Button>
              </div>
            );
          })()}
        </div>
      )}

      {page === "apps" && (
        <div className="space-y-5" data-testid="connect-step-apps">
          <Heading
            title={t("מחברים את Claude או ChatGPT", "Connect Claude or ChatGPT")}
            desc={t("בוחרים את האפליקציה שלכם למחשב. אפשר לחבר את שתיהן.", "Choose your desktop app. You can connect both.")}
          />
          <div className="grid gap-2.5 sm:grid-cols-2">
            {APPS.map((app) => (
              <div key={app} className="flex flex-col items-center gap-3 rounded-xl border border-black/10 bg-white p-4 text-center">
                <AppMark app={app} />
                {c.on(app) ? <OnBadge app={app} /> : <ConnectButton c={c} app={app} primary />}
              </div>
            ))}
          </div>
          {c.note()}
          <p className="text-[12.5px] leading-relaxed text-muted">{privacy()}</p>
          <Button size="lg" variant={anyApp ? "primary" : "ghost"} className="w-full" onClick={next}>
            {anyApp ? t("המשך", "Continue") : t("דילוג", "Skip")}
          </Button>
        </div>
      )}

      {page === "done" && (
        <div className="space-y-5" data-testid="connect-step-done">
          <Heading
            title={anyApp && sources.any ? t("הכול מוכן", "You're all set") : t("כמעט מוכן", "Almost there")}
            desc={
              anyApp && sources.any
                ? t("פתחו את Claude או ChatGPT במחשב ושאלו על הקורסים שלכם.", "Open Claude or ChatGPT on your computer and ask about your courses.")
                : t("את מה שחסר אפשר לחבר גם אחר כך, מהמסך הבא.", "You can connect what's missing later, from the next page.")
            }
          />
          <ul className="space-y-2">
            {sources.list.map((x) => (
              <StatusRow key={x.id} name={x.name} on={x.connected} />
            ))}
            {APPS.map((app) => (
              <StatusRow key={app} name={appTitle(app)} on={c.on(app)} />
            ))}
          </ul>
          <Button size="lg" className="w-full" disabled={saving} onClick={() => void finish()}>
            {t("סיום", "Finish")}
          </Button>
        </div>
      )}

      <div className="mt-4 text-center">
        <button type="button" className="cursor-pointer text-[12.5px] text-muted underline" onClick={back}>
          {t("חזרה", "Back")}
        </button>
      </div>

      {signIn && (
        <SignIn
          id={signIn}
          onClose={() => {
            setSignIn(null);
            sources.reload();
          }}
        />
      )}
    </OnboardingFrame>
  );
}

/** Only the sign-in dialog: the course picker after it needs the study app, which isn't running here. */
function SignIn({ id, onClose }: { id: ProviderId; onClose: () => void }) {
  const { Connect } = providers[id];
  return <Connect open signInOnly onClose={onClose} onConnected={onClose} />;
}

function Heading({ title, desc }: { title: string; desc: string }) {
  return (
    <div className="text-center">
      <h2 className="text-[26px] font-semibold leading-tight tracking-tight">{title}</h2>
      <p className="mt-2 text-[14px] text-muted">{desc}</p>
    </div>
  );
}

function AppMark({ app }: { app: App }) {
  return app === "claude" ? (
    <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[#FBEEE9] text-[#D97757]" aria-hidden="true">
      <ClaudeMark size={26} />
    </span>
  ) : (
    <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[#EDEDED] text-[#1F1F1F]" aria-hidden="true">
      <ChatgptMark size={24} />
    </span>
  );
}

function StatusRow({ name, on }: { name: string; on: boolean }) {
  return (
    <li className="flex items-center justify-between gap-3 rounded-xl border border-black/[0.06] bg-white px-4 py-3 text-[14px]">
      <span className="font-medium">{name}</span>
      {on ? (
        <Badge color="green">
          <Check size={12} strokeWidth={3} /> {t("מחובר", "Connected")}
        </Badge>
      ) : (
        <span className="text-[13px] text-muted">{t("לא מחובר", "Not connected")}</span>
      )}
    </li>
  );
}

/** The page TutorAI opens on after the "connect" path: the connections, the courses they read, and a way into the study app. */
export function ConnectHome({ onAddAI }: { onAddAI: () => void }) {
  const lang = useLanguage();
  const c = useConnections();
  const sources = useSources(true);
  const [signIn, setSignIn] = useState<ProviderId | null>(null);

  return (
    <div className="min-h-screen bg-canvas" data-testid="connect-home">
      <div className="mx-auto max-w-[720px] px-5 pt-8 pb-12">
        <header className="mb-8 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary text-white">
              <GraduationCap size={18} strokeWidth={2.2} />
            </span>
            <h1 className="text-[18px] font-semibold tracking-tight">TutorAI</h1>
          </div>
          <div className="flex items-center gap-3 text-[12.5px]">
            <button type="button" className="cursor-pointer text-muted hover:text-ink" onClick={() => switchLanguage(lang === "he" ? "en" : "he")}>
              {lang === "he" ? "English" : "עברית"}
            </button>
            <a href={href.settings()} className="inline-flex items-center gap-1.5 text-muted hover:text-ink">
              <SettingsIcon size={14} /> {t("הגדרות", "Settings")}
            </a>
          </div>
        </header>

        <Card className="p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <div className="flex shrink-0 gap-1.5">
              <AppMark app="claude" />
              <AppMark app="chatgpt" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[18px] font-semibold tracking-tight">{t("Moodle ו-Piazza בתוך Claude ו-ChatGPT", "Your Moodle and Piazza inside Claude and ChatGPT")}</h2>
              <p className="mt-1 text-[13.5px] leading-relaxed text-ink-2">{lead()}</p>
            </div>
          </div>
          <ul className="mt-4 space-y-2" data-testid="connect-home-status">
            {sources.list.map((x) => (
              <Line key={x.id} name={x.name} on={x.connected} loading={!x.loaded}>
                <Button size="sm" variant="secondary" onClick={() => setSignIn(x.id)}>
                  {t(`חיבור ${x.name}`, `Connect ${x.name}`)}
                </Button>
              </Line>
            ))}
            {APPS.map((app) => (
              <Line key={app} name={appTitle(app)} on={c.on(app)} loading={!c.status}>
                <ConnectButton c={c} app={app} primary={false} />
              </Line>
            ))}
          </ul>
          {c.note()}
          <p className="mt-4 text-[13.5px] font-medium text-ink-2">
            {t("פתחו את Claude או ChatGPT במחשב ושאלו על הקורסים שלכם.", "Open Claude or ChatGPT on your computer and ask about your courses.")}
          </p>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{privacy()}</p>
        </Card>

        <Courses lang={lang} onSignIn={setSignIn} />

        <Card className="mt-4 flex flex-wrap items-center gap-4 p-5 sm:p-6" data-testid="connect-home-add-ai">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-black/[0.05] text-ink-2">
            <Sparkles size={20} />
          </span>
          <div className="min-w-0 flex-1 basis-[240px]">
            <h2 className="text-[15px] font-semibold">{t("רוצים ללמוד גם בתוך TutorAI?", "Want to study inside TutorAI too?")}</h2>
            <p className="mt-0.5 text-[13px] leading-relaxed text-muted">
              {t("סיכומים, מורה פרטי שמצטט את החומר, חידונים ומבחנים לדוגמה. צריך לחבר מודל AI.", "Summaries, a tutor that cites your material, quizzes and practice exams. Needs an AI model.")}
            </p>
          </div>
          <Button variant="secondary" onClick={onAddAI}>
            {t("חיבור AI", "Connect an AI")}
          </Button>
        </Card>
        {/* Asked only once an app is connected: TutorAI has given something before it asks for something. */}
        {APPS.some((app) => c.on(app)) && (
          <Card className="mt-4 flex flex-wrap items-center gap-4 p-5 sm:p-6" data-testid="connect-home-star">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-black/[0.05] text-ink-2">
              <Star size={20} />
            </span>
            <div className="min-w-0 flex-1 basis-[240px]">
              <h2 className="text-[15px] font-semibold">{t("TutorAI חינמי וקוד פתוח", "TutorAI is free and open source")}</h2>
              <p className="mt-0.5 text-[13px] leading-relaxed text-muted">
                {t(
                  "כוכב ב-GitHub עוזר לעוד סטודנטים למצוא אותו. פותחים את העמוד, נכנסים לחשבון GitHub (חינם) ולוחצים על Star למעלה.",
                  "A star on GitHub helps other students find it. Open the page, sign in to GitHub (a free account) and press Star at the top.",
                )}
              </p>
            </div>
            <a href="https://github.com/yairbarak22/TutorAI" target="_blank" rel="noreferrer">
              <Button variant="secondary">{t("כוכב ב-GitHub", "Star on GitHub")}</Button>
            </a>
          </Card>
        )}
        {/* How to close and reopen TutorAI: opens by itself the first time, as in the study app's sidebar. */}
        <div className="mt-6 flex justify-center">
          <div className="w-fit">
            <LocalStatus />
          </div>
        </div>
      </div>

      {signIn && (
        <SignIn
          id={signIn}
          onClose={() => {
            setSignIn(null);
            sources.reload();
          }}
        />
      )}
    </div>
  );
}

function Line({ name, on, loading, children }: { name: string; on: boolean; loading: boolean; children: ReactNode }) {
  return (
    <li className="flex min-h-[52px] items-center justify-between gap-3 rounded-xl border border-black/[0.06] bg-white px-4 py-2 text-[14px]">
      <span className="font-medium">{name}</span>
      {loading ? (
        <Spinner />
      ) : on ? (
        <Badge color="green">
          <Check size={12} strokeWidth={3} /> {t("מחובר", "Connected")}
        </Badge>
      ) : (
        children
      )}
    </li>
  );
}

type RemoteCourse = Awaited<ReturnType<typeof moodleApi.courses>>[number];
type PiazzaCourse = Awaited<ReturnType<typeof piazzaApi.courses>>[number];
type Loaded<T> = { state: "loading" } | { state: "ok"; items: T[] } | { state: "error" } | { state: "none" };

/** The course names Claude and ChatGPT can read: listed from Moodle and Piazza, nothing imported. */
function Courses({ lang, onSignIn }: { lang: "he" | "en"; onSignIn: (id: ProviderId) => void }) {
  const moodle = useMoodleStatus(true);
  const piazza = usePiazzaStatus(true);
  const [moodleCourses, setMoodleCourses] = useState<Loaded<RemoteCourse>>({ state: "loading" });
  const [piazzaCourses, setPiazzaCourses] = useState<Loaded<PiazzaCourse>>({ state: "loading" });

  useEffect(() => {
    if (!moodle.status) return;
    const live = moodle.status.connections.filter((x) => !x.expired);
    if (!live.length) return setMoodleCourses(moodle.status.connections.length ? { state: "error" } : { state: "none" });
    setMoodleCourses({ state: "loading" });
    void Promise.all(live.map((x) => moodleApi.courses(x.site, lang))).then(
      (lists) => setMoodleCourses({ state: "ok", items: lists.flat().filter((x) => !x.hidden) }),
      () => setMoodleCourses({ state: "error" }),
    );
  }, [moodle.status, lang]);

  useEffect(() => {
    if (!piazza.status) return;
    if (!piazza.status.connection) return setPiazzaCourses({ state: "none" });
    setPiazzaCourses({ state: "loading" });
    void piazzaApi.courses().then(
      (items) => setPiazzaCourses({ state: "ok", items }),
      () => setPiazzaCourses({ state: "error" }),
    );
  }, [piazza.status]);

  const groups = [
    { id: "moodle" as ProviderId, name: "Moodle", data: moodleCourses, names: moodleCourses.state === "ok" ? moodleCourses.items.map((x) => x.displayname || x.fullname) : [] },
    { id: "piazza" as ProviderId, name: "Piazza", data: piazzaCourses, names: piazzaCourses.state === "ok" ? piazzaCourses.items.map((x) => x.name) : [] },
  ].filter((g) => g.data.state !== "none" && (g.id === "moodle" ? !!moodle.status : !!piazza.status));

  return (
    <Card className="mt-4 p-5 sm:p-6" data-testid="connect-home-courses">
      <h2 className="text-[15px] font-semibold">{t("הקורסים ש-Claude ו-ChatGPT רואים", "The courses Claude and ChatGPT can see")}</h2>
      {groups.length === 0 ? (
        <p className="mt-2 text-[13px] text-muted">{t("עוד לא חיברתם את Moodle או Piazza.", "You haven't connected Moodle or Piazza yet.")}</p>
      ) : (
        groups.map((g) => (
          <div key={g.id} className="mt-3">
            {groups.length > 1 && <h3 className="mb-1.5 text-[12.5px] font-medium text-muted">{g.name}</h3>}
            {g.data.state === "loading" ? (
              <Spinner />
            ) : g.data.state === "error" ? (
              <div className="flex flex-wrap items-center gap-3 text-[13px] text-ink-2" data-testid={`connect-home-courses-error-${g.id}`}>
                {t(`לא הצלחנו לטעון את הקורסים מ-${g.name}.`, `We couldn't load the courses from ${g.name}.`)}
                <Button size="sm" variant="secondary" onClick={() => onSignIn(g.id)}>
                  {t("התחברות מחדש", "Sign in again")}
                </Button>
              </div>
            ) : g.names.length === 0 ? (
              <p className="text-[13px] text-muted">{t("אין קורסים בחשבון הזה.", "There are no courses in this account.")}</p>
            ) : (
              <ul className="flex flex-wrap gap-1.5">
                {g.names.map((n, i) => (
                  <li key={`${n}-${i}`} className="rounded-lg border border-black/[0.06] bg-white px-2.5 py-1 text-[13px]">
                    {n}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))
      )}
    </Card>
  );
}


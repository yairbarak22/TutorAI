import { existsSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { readJson, writePrivate } from "../../config.ts";
import { log } from "../../log.ts";
import { configDir, moodleHandlerApp, paths } from "../../paths.ts";
import { BUNDLE_ID, installMac, isBundleId, previousHandler, removeMac, type MacHandlerSpec } from "./macos.ts";

/**
 * The temporary handler for `moodlemobile://` links (docs/rfc-moodle.md §6.3). It exists only while
 * a sign-in is pending. When another program (such as the Moodle desktop app) opens those links, ours
 * takes over for the sign-in and hands them back when it is removed.
 * Where it can't be installed, sign-in falls back to copying the link by hand ("manual" mode).
 *
 * v1: macOS. Windows stays manual until its registry handler is verified; Linux is manual.
 */
export interface Handler {
  /** True when TutorAI will open by itself after sign-in. */
  install(): Promise<boolean>;
  remove(): Promise<void>;
  /** Removes a handler an earlier run left behind (if it is still ours) and empties the inbox. */
  cleanup(): Promise<void>;
}

export interface HandlerOptions {
  /** The command that starts this TutorAI, as separate arguments (absolute paths). */
  command: string[];
  cwd?: string;
  platform?: NodeJS.Platform;
  /** macOS: where the app is created. Only this path is ever created or deleted. */
  app?: string;
  /** Tests: stand-ins for the system steps. */
  mac?: {
    /** The bundle id of the program that opens the links now, when it isn't ours. */
    previous(): Promise<string | null>;
    install(spec: MacHandlerSpec): Promise<boolean>;
    remove(app: string, previous?: string | null): Promise<void>;
  };
}

interface Marker {
  platform: "darwin";
  app: string;
  bundleId: string;
  /** The program that opened the links before ours, to hand them back to. */
  previous?: string | null;
}

export const noHandler: Handler = { install: async () => false, remove: async () => {}, cleanup: async () => {} };

export function createHandler(opts: HandlerOptions): Handler {
  const platform = opts.platform ?? process.platform;
  const forcedOff = () => process.env.TUTORAI_MOODLE_HANDLER === "off";
  const app = opts.app ?? moodleHandlerApp();
  const mac = opts.mac ?? { previous: previousHandler, install: installMac, remove: removeMac };
  const marker = () => paths().moodleHandler;

  // Install and remove never overlap: a removal that arrives while the app is being built waits
  // for it and then removes it, so nothing is left registered without a marker.
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.then(fn, fn);
    chain = next.catch(() => {});
    return next;
  };

  const emptyInbox = async () => {
    const inbox = paths().moodleInbox;
    for (const name of await readdir(inbox).catch(() => [] as string[])) await rm(join(inbox, name), { force: true });
  };

  const removeNow = async () => {
    if (platform !== "darwin") return;
    const m = await readJson<Marker>(marker());
    // Ours to remove: what the marker describes, or the app at our own fixed path (a marker can be
    // lost; that path is created by nothing else). The marker is never trusted to name another path.
    // (With the handler switched off, as in unit tests, an unmarked app is left alone: it may belong to a real TutorAI running on this computer.)
    const ours = (m?.platform === "darwin" && m.bundleId === BUNDLE_ID && m.app === app) || (!forcedOff() && existsSync(app));
    if (!ours) return void (await rm(marker(), { force: true }));
    try {
      // Only a plain bundle id that isn't ours is handed the links back.
      const previous = isBundleId(m?.previous) && m.previous !== BUNDLE_ID ? m.previous : null;
      await mac.remove(app, previous);
      await rm(marker(), { force: true });
    } catch (e) {
      // Keep the marker: the next start tries again.
      log("warn", `moodle handler removal: ${(e as Error).message}`);
    }
  };

  return {
    install: () =>
      serial(async () => {
        if (forcedOff() || platform !== "darwin") return false;
        await removeNow();
        try {
          const previous = await mac.previous().catch(() => null);
          // The marker is written first, so a crash in the middle is still cleaned up (and the links
          // handed back) next time.
          await writePrivate(marker(), JSON.stringify({ platform: "darwin", app, bundleId: BUNDLE_ID, previous } satisfies Marker));
          const ok = await mac.install({ app, command: opts.command, cwd: opts.cwd ?? process.cwd(), configDir: configDir(), inbox: paths().moodleInbox });
          if (!ok) await removeNow();
          return ok;
        } catch (e) {
          log("warn", `moodle handler install: ${(e as Error).message}`);
          await removeNow();
          return false;
        }
      }),
    remove: () => serial(removeNow),
    cleanup: () =>
      serial(async () => {
        await removeNow();
        await emptyInbox();
      }),
  };
}

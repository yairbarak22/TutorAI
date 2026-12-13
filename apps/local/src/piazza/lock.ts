import { randomBytes } from "node:crypto";
import { mkdir, open, readFile, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { paths } from "../paths.ts";

/**
 * One Piazza request at a time on this computer, not only in this process (docs/rfc-piazza.md D3,
 * docs/rfc-mcp.md D10). Piazza gives `piazza_session` a new value with every answer, and TutorAI's
 * server and `tutorai mcp` may both be running: each takes this lock, reads the saved session if
 * the other changed it, makes its request and saves the new cookies before letting go.
 *
 * The lock is a file made with "wx" (fails when it exists) holding the owner's pid and a random
 * mark. A lock whose owner is gone, or that is older than any request's headers can take, is taken
 * over. Waiting too long ends in going ahead anyway: a stale cookie is better than a stuck app.
 */

const STALE_MS = 2 * 60_000;
const WAIT_MS = 2.5 * 60_000;
const POLL_MS = 40;

export const sessionLockFile = () => `${paths().piazzaSession}.lock`;

const pidAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

async function stale(file: string): Promise<boolean> {
  const [owner, info] = await Promise.all([readFile(file, "utf8").catch(() => ""), stat(file).catch(() => null)]);
  if (!info) return false; // released meanwhile: just try again
  const pid = Number(owner.split(" ")[0]);
  if (Date.now() - info.mtimeMs > STALE_MS) return true;
  // An empty file is a lock being written right now.
  return owner !== "" && (!Number.isInteger(pid) || pid <= 0 || !pidAlive(pid));
}

export async function withFileLock<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const mark = `${process.pid} ${randomBytes(8).toString("hex")}`;
  const deadline = Date.now() + WAIT_MS;
  let held = false;
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  while (!held) {
    try {
      const h = await open(file, "wx", 0o600);
      await h.writeFile(mark);
      await h.close();
      held = true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") break; // a folder we can't write: go ahead without the lock
      if (await stale(file)) await rm(file, { force: true });
      else if (Date.now() > deadline) break;
      else await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }
  try {
    return await fn();
  } finally {
    if (held && (await readFile(file, "utf8").catch(() => "")) === mark) await rm(file, { force: true });
  }
}

/** What the saved session file looks like now: changes whenever anyone replaces it. Null when there is none. */
export async function sessionStamp(): Promise<string | null> {
  const info = await stat(paths().piazzaSession).catch(() => null);
  return info ? `${info.ino}:${info.mtimeMs}:${info.size}` : null;
}

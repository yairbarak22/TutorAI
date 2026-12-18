import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { excludeFromBackup, launchers, windowsDesktop } from "../src/paths.ts";

describe("windowsDesktop", () => {
  const home = join("C:", "Users", "x");

  it("uses the Desktop folder Windows reports, such as a Hebrew one in OneDrive", () => {
    const real = join(home, "OneDrive", "שולחן העבודה");
    expect(windowsDesktop(home, () => `${real}\r\n`)).toBe(real);
  });

  it("falls back to ~/Desktop when the lookup fails or says nothing", () => {
    expect(windowsDesktop(home, () => { throw new Error("no powershell"); })).toBe(join(home, "Desktop"));
    expect(windowsDesktop(home, () => "  ")).toBe(join(home, "Desktop"));
  });
});

describe.runIf(process.platform === "win32")("launchers on Windows", () => {
  const home = join("C:", "Users", "x");

  it("removes the Desktop shortcut from the real Desktop and from ~/Desktop", () => {
    const real = join(home, "OneDrive", "שולחן העבודה");
    const list = launchers(home, () => real);
    expect(list).toContain(join(real, "TutorAI.lnk"));
    expect(list).toContain(join(home, "Desktop", "TutorAI.lnk"));
  });

  it("lists ~/Desktop once when it is the real Desktop", () => {
    const list = launchers(home, () => join(home, "Desktop"));
    expect(list.filter((p) => p === join(home, "Desktop", "TutorAI.lnk"))).toHaveLength(1);
  });

  it("finds this computer's real Desktop", () => {
    expect(windowsDesktop()).toMatch(/\S/);
  });
});

describe("excludeFromBackup", () => {
  it("asks tmutil to exclude the folder from Time Machine on macOS", async () => {
    const calls: string[][] = [];
    const ok = await excludeFromBackup("/Users/x/.tutorai", "darwin", (file, args, done) => {
      calls.push([file, ...args]);
      done(null);
    });
    expect(ok).toBe(true);
    expect(calls).toEqual([["/usr/bin/tmutil", "addexclusion", "/Users/x/.tutorai"]]);
  });

  it("ignores a failure and does nothing on other systems", async () => {
    expect(await excludeFromBackup("/x", "darwin", (_f, _a, done) => done(new Error("no tmutil")))).toBe(false);
    let ran = false;
    expect(await excludeFromBackup("/x", "win32", () => (ran = true))).toBe(false);
    expect(ran).toBe(false);
  });
});

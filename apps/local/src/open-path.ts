import { execFile } from "node:child_process";
import { dirname } from "node:path";

/** Opens a file with the computer's default app, or shows it in its folder (Finder, Explorer). No shell. */
export function openPath(abs: string, reveal: boolean) {
  if (process.env.TUTORAI_TEST === "1") return; // tests never start another app
  if (process.platform === "darwin") execFile("open", reveal ? ["-R", abs] : [abs]);
  else if (process.platform === "win32") execFile("explorer", reveal ? [`/select,${abs}`] : [abs], { windowsHide: true });
  else execFile("xdg-open", [reveal ? dirname(abs) : abs]);
}

import { detectKind, parseDocx, parsePdf, parsePptx } from "@tutorai/core/parsers";
import { ToolError } from "./protocol.ts";

/**
 * A file's text, extracted on this computer without a model (docs/rfc-mcp.md D6). The same parsers
 * the app uses; PDF pages and slides are marked so Claude can cite them.
 */

export interface Extracted {
  text: string;
  /** Pages or slides, when the file has them. */
  units: number | null;
  /** PDF pages with almost no text (scans, slides that are images). */
  sparse: number;
}

const PARSE_TIMEOUT_MS = 90_000;

type Pdfjs = Parameters<typeof parsePdf>[1]["pdfjs"];
let pdfjs: Promise<Pdfjs> | null = null;
/** Loaded on first use only: pdfjs is large and prints warnings while it loads. */
function loadPdfjs(): Promise<Pdfjs> {
  return (pdfjs ??= (async () => {
    const [lib, worker] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.mjs")]);
    // No worker thread here: pdfjs runs its worker code in this process when it finds it on the global.
    (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
    return lib as unknown as Pdfjs;
  })());
}

const marked = (label: string, units: { page: number | null; text: string }[]) =>
  units.map((u, i) => `[${label} ${u.page ?? i + 1}]\n${u.text}`).join("\n\n");

async function parse(name: string, bytes: Uint8Array): Promise<Extracted> {
  switch (detectKind(name)) {
    case "pdf": {
      // pdfjs refuses a Node Buffer: it gets a plain copy.
      const units = await parsePdf(new Uint8Array(bytes), { pdfjs: await loadPdfjs() });
      return { text: marked("Page", units), units: units.length, sparse: units.filter((u) => u.sparse).length };
    }
    case "pptx": {
      const units = await parsePptx(bytes);
      return { text: marked("Slide", units), units: units.length, sparse: 0 };
    }
    case "docx":
      return { text: (await parseDocx(bytes)).map((u) => u.text).join("\n\n"), units: null, sparse: 0 };
    case "text":
      return { text: Buffer.from(bytes).toString("utf8").replace(/^﻿/, ""), units: null, sparse: 0 };
    default:
      throw new ToolError("TutorAI can read PDF, PowerPoint (pptx), Word (docx) and text files. This file is another type.");
  }
}

export async function extractText(name: string, bytes: Uint8Array): Promise<Extracted> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ToolError("This file took too long to read. It may be damaged or unusually large.")), PARSE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([parse(name, bytes), timeout]);
  } catch (e) {
    if (e instanceof ToolError) throw e;
    throw new ToolError("TutorAI could not read the text of this file. It may be damaged or protected.");
  } finally {
    clearTimeout(timer);
  }
}

import { z } from "zod";

/**
 * The student's own grades, for Claude Desktop and the ChatGPT app (docs/rfc-mcp.md D12). Pure:
 * TutorAI Local makes the calls and hands the result to the tool; nothing here is stored. The
 * schemas keep the student's own grade, its range, weight and the lecturer's feedback as plain
 * text, and drop everything about other students (rank, number of students, course average).
 */

/** Moodle shows "-" (or nothing) where there is no grade yet. */
const shown = z
  .union([z.string(), z.number()])
  .nullable()
  .optional()
  .transform((v) => {
    const s = (v ?? "").toString().replace(/<[^>]*>/g, " ").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim();
    return s && s !== "-" ? s.slice(0, 100) : null;
  });

const seconds = z.number().nullable().optional().transform((v) => (v && v > 0 ? Math.floor(v) : null));

/** HTML feedback as plain text, at most `max` characters. */
export const plain = (max: number) =>
  z
    .string()
    .nullable()
    .optional()
    .transform((v) =>
      (v ?? "")
        .replace(/<br\s*\/?>|<\/p>|<\/li>/gi, "\n")
        .replace(/<[^>]*>/g, "")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#0?39;/g, "'")
        .replace(/[\u0000-\u0009\u000b-\u001f]/g, " ")
        .replace(/[ \t]+/g, " ")
        .replace(/\n\s*\n+/g, "\n")
        .trim()
        .slice(0, max),
    );

/** `gradereport_overview_get_course_grades`: the course total of each of the student's courses. */
export const CourseGradesAnswer = z.object({
  grades: z
    .array(z.object({ courseid: z.number(), grade: shown, rawgrade: shown }))
    .optional()
    .default([]),
});
export type CourseGradesAnswer = z.infer<typeof CourseGradesAnswer>;

/** `gradereport_user_get_grade_items`: every grade item of one course, for this student only. */
export const GradeItemsAnswer = z.object({
  usergrades: z
    .array(
      z.object({
        courseid: z.number(),
        gradeitems: z
          .array(
            z.object({
              id: z.number(),
              itemname: z.string().nullable().optional(),
              itemtype: z.string().nullable().optional(),
              itemmodule: z.string().nullable().optional(),
              cmid: z.number().nullable().optional(),
              gradeformatted: shown,
              rangeformatted: shown,
              percentageformatted: shown,
              lettergradeformatted: shown,
              weightformatted: shown,
              gradedategraded: seconds,
              gradeishidden: z.union([z.boolean(), z.number()]).nullable().optional(),
              feedback: plain(2000),
            }),
          )
          .optional()
          .default([]),
      }),
    )
    .optional()
    .default([]),
});
export type GradeItemsAnswer = z.infer<typeof GradeItemsAnswer>;

export interface GradeItem {
  name: string;
  /** "assign", "quiz", … for an activity; "category" or "course" for a total; "manual" for one the lecturer added. */
  kind: string;
  grade: string | null;
  range: string | null;
  percentage: string | null;
  letter: string | null;
  weight: string | null;
  feedback: string | null;
  /** Unix seconds. */
  gradedAt: number | null;
}

/** One course's items as the tool returns them: hidden ones left out, totals named as such. */
export function gradeItemsOf(answer: GradeItemsAnswer): GradeItem[] {
  return answer.usergrades
    .flatMap((u) => u.gradeitems)
    .filter((i) => !i.gradeishidden)
    .map((i) => {
      const type = i.itemtype ?? "";
      const kind = type === "mod" ? i.itemmodule || "activity" : type || "item";
      const name = (i.itemname ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 200);
      return {
        name: type === "course" ? "Course total" : type === "category" ? `Category total${name ? `: ${name}` : ""}` : name || "Grade item",
        kind,
        grade: i.gradeformatted,
        range: i.rangeformatted,
        percentage: i.percentageformatted,
        letter: i.lettergradeformatted,
        weight: i.weightformatted,
        feedback: i.feedback || null,
        gradedAt: i.gradedategraded,
      };
    });
}

import {
  EncryptedPDFError,
  PDFButton,
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFOptionList,
  PDFRadioGroup,
  PDFSignature,
  PDFTextField,
  StandardFonts,
  concatTransformationMatrix,
  degrees,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  type PDFForm,
} from "pdf-lib";
import { ToolError, type ToolLogic } from "../types";

/**
 * A small three page document, built on the spot, so a first visit can try
 * every operation without having a PDF to hand. Deterministic: fixed dates and
 * no random ids beyond what the writer itself needs.
 */
export async function buildSamplePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const heading = await doc.embedFont(StandardFonts.HelveticaBold);
  const body = await doc.embedFont(StandardFonts.Helvetica);
  const fixed = new Date(Date.UTC(2026, 0, 1));
  doc.setTitle("Sample document");
  doc.setCreationDate(fixed);
  doc.setModificationDate(fixed);
  const pages = [
    ["Page one", "Split, rotate, reorder, or delete this page."],
    ["Page two", "Add a watermark, or place a signature here."],
    ["Page three", "Open a second PDF to try merging."],
  ];
  for (const [title, line] of pages) {
    const page = doc.addPage([612, 792]);
    page.drawRectangle({ x: 0, y: 692, width: 612, height: 100, color: rgb(0.36, 0.29, 0.84) });
    page.drawText(title, { x: 56, y: 728, size: 30, font: heading, color: rgb(1, 1, 1) });
    page.drawText(line, { x: 56, y: 640, size: 14, font: body, color: rgb(0.15, 0.14, 0.13) });
  }
  return doc.save();
}

/**
 * PDF toolbox: merge, split, rotate, reorder, watermark, and fill forms.
 *
 * Everything here is pure bytes in, bytes out. pdf-lib runs identically in
 * Node and in the browser, so the tests exercise the same code path the page
 * does. Page previews need a canvas, so they live in the bespoke panel; this
 * module never renders anything.
 *
 * Page numbers in every public function are 1 based, because that is what a
 * person reads off a page and types into a range box.
 */

/** A page rotation this tool will apply. Quarter turns only, like every viewer. */
export type RotationAngle = 90 | 180 | 270;

/** Where a watermark sits on the page. */
export type WatermarkPosition = "center" | "diagonal" | "bottom";

export interface WatermarkOptions {
  text: string;
  /** 0 is invisible, 1 is fully opaque. */
  opacity?: number;
  fontSize?: number;
  /** Degrees counterclockwise. Defaults to 45 for the diagonal position, else 0. */
  angle?: number;
  /** #rgb or #rrggbb. */
  color?: string;
  position?: WatermarkPosition;
}

export interface SplitPart {
  /** File name suffix, e.g. "pages-1-3" or "page-7". */
  suffix: string;
  /** The 1 based page numbers this part contains. */
  pages: number[];
  bytes: Uint8Array;
}

export type FormFieldType =
  "text" | "checkbox" | "dropdown" | "radio" | "option list" | "button" | "signature" | "unknown";

export interface FormFieldInfo {
  name: string;
  type: FormFieldType;
  /** Current value, when the field has one. Checkboxes read "true" or "false". */
  value?: string;
  /** Selectable choices for dropdowns, radio groups, and option lists. */
  options?: string[];
}

export interface PageSizeSummary {
  /** Human label, e.g. "612 x 792 pt (Letter)". */
  label: string;
  count: number;
}

export interface PdfInfo {
  pageCount: number;
  pageSizes: PageSizeSummary[];
  title?: string;
  author?: string;
  subject?: string;
  creator?: string;
  producer?: string;
  formFieldCount: number;
  byteLength: number;
}

/* ------------------------------------------------------------------ */
/* loading                                                             */
/* ------------------------------------------------------------------ */

/**
 * Parse PDF bytes, turning pdf-lib's failures into actionable ToolErrors.
 *
 * Every operation goes through here so the encrypted branch and the not a PDF
 * branch are reported the same way no matter which button was pressed.
 */
export async function loadPdf(bytes: Uint8Array): Promise<PDFDocument> {
  if (!(bytes instanceof Uint8Array)) {
    throw new ToolError(
      "not-bytes",
      "This operation needs the raw bytes of a PDF file.",
      "Drop a .pdf file onto the input instead of typing text.",
    );
  }
  if (bytes.length === 0) {
    throw new ToolError(
      "empty-input",
      "That file is empty, so there is nothing to read.",
      "Pick a PDF file that has actual content in it.",
    );
  }
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e) {
    if (e instanceof EncryptedPDFError) {
      throw new ToolError(
        "encrypted-pdf",
        "This PDF is password protected, so its pages cannot be read.",
        "Open it in a viewer that has the password, save an unprotected copy, then load that copy here. This tool cannot remove a password it does not have.",
      );
    }
    const detail = e instanceof Error ? e.message : String(e);
    throw new ToolError(
      "invalid-pdf",
      `That file could not be parsed as a PDF. ${detail}`,
      "Check that the file really is a PDF and that it downloaded completely, then try again.",
    );
  }
}

/* ------------------------------------------------------------------ */
/* page ranges                                                         */
/* ------------------------------------------------------------------ */

function resolveToken(token: string, pageCount: number, segment: string): number {
  const lower = token.trim().toLowerCase();
  if (lower === "end" || lower === "last") return pageCount;
  if (!/^\d+$/.test(lower)) {
    throw new ToolError(
      "invalid-range",
      `"${segment}" is not a page range.`,
      "Use page numbers, ranges like 4-9, and the word end, separated by commas. For example 1-3,7,9-end.",
    );
  }
  const n = Number(lower);
  if (n < 1) {
    throw new ToolError(
      "page-out-of-range",
      `Page ${n} does not exist: pages are numbered from 1.`,
      `Use a page number between 1 and ${pageCount}.`,
    );
  }
  if (n > pageCount) {
    throw new ToolError(
      "page-out-of-range",
      `Page ${n} does not exist: this PDF has ${pageCount} ${pageCount === 1 ? "page" : "pages"}.`,
      `Use a page number between 1 and ${pageCount}.`,
    );
  }
  return n;
}

/**
 * Parse a range spec like "1-3,7,9-end" into one group of 1 based page numbers
 * per comma separated segment. Split makes one file per group, which is why the
 * grouping is preserved instead of being flattened into a single list.
 */
export function parsePageRanges(spec: string, pageCount: number): number[][] {
  if (!Number.isInteger(pageCount) || pageCount < 1) {
    throw new ToolError(
      "no-pages",
      "That PDF reports no pages, so no range can be applied to it.",
      "Load a PDF that has at least one page.",
    );
  }
  const trimmed = (spec ?? "").trim();
  if (trimmed === "") {
    throw new ToolError(
      "empty-range",
      "No page range was given.",
      "Type something like 1-3,7,9-end. The word end means the last page.",
    );
  }

  const groups: number[][] = [];
  for (const raw of trimmed.split(",")) {
    const segment = raw.trim();
    if (segment === "") {
      throw new ToolError(
        "invalid-range",
        "That range has an empty section, so one of the commas has nothing after it.",
        "Remove the extra comma. A valid range looks like 1-3,7,9-end.",
      );
    }
    const dash = segment.indexOf("-");
    if (dash === -1) {
      groups.push([resolveToken(segment, pageCount, segment)]);
      continue;
    }
    const start = resolveToken(segment.slice(0, dash), pageCount, segment);
    const stop = resolveToken(segment.slice(dash + 1), pageCount, segment);
    if (start > stop) {
      throw new ToolError(
        "reversed-range",
        `"${segment}" runs backwards: page ${start} comes after page ${stop}.`,
        `Write it as ${stop}-${start} instead.`,
      );
    }
    const group: number[] = [];
    for (let n = start; n <= stop; n += 1) group.push(n);
    groups.push(group);
  }
  return groups;
}

/** Validate a plain list of 1 based page numbers, keeping the caller's order. */
function checkPages(pages: number[], pageCount: number, label: string): number[] {
  if (!Array.isArray(pages) || pages.length === 0) {
    throw new ToolError(
      "no-pages-selected",
      `No pages were selected for ${label}.`,
      `Choose at least one page between 1 and ${pageCount}.`,
    );
  }
  for (const n of pages) {
    if (!Number.isInteger(n) || n < 1 || n > pageCount) {
      throw new ToolError(
        "page-out-of-range",
        `Page ${n} does not exist: this PDF has ${pageCount} ${pageCount === 1 ? "page" : "pages"}.`,
        `Use whole page numbers between 1 and ${pageCount}.`,
      );
    }
  }
  return pages;
}

/* ------------------------------------------------------------------ */
/* merge                                                               */
/* ------------------------------------------------------------------ */

/** Concatenate documents in the order given, keeping every page. */
export async function mergePdfs(docs: Uint8Array[]): Promise<Uint8Array> {
  if (!Array.isArray(docs) || docs.length === 0) {
    throw new ToolError(
      "no-documents",
      "No PDF files were given to merge.",
      "Add at least two PDF files, then drag them into the order you want.",
    );
  }
  const out = await PDFDocument.create();
  for (const bytes of docs) {
    const source = await loadPdf(bytes);
    const copied = await out.copyPages(source, source.getPageIndices());
    for (const page of copied) out.addPage(page);
  }
  if (out.getPageCount() === 0) {
    throw new ToolError(
      "no-pages",
      "Every file in the list has zero pages, so the merge produced nothing.",
      "Check the files you added: at least one of them needs a page.",
    );
  }
  return out.save();
}

/* ------------------------------------------------------------------ */
/* split                                                               */
/* ------------------------------------------------------------------ */

function suffixFor(pages: number[]): string {
  const first = pages[0]!;
  const last = pages[pages.length - 1]!;
  return first === last ? `page-${first}` : `pages-${first}-${last}`;
}

/**
 * Cut one document into several, one output per comma separated range.
 * "1-3,7,9-end" on a 12 page file yields three PDFs.
 */
export async function splitPdf(doc: Uint8Array, ranges: string): Promise<SplitPart[]> {
  const source = await loadPdf(doc);
  const groups = parsePageRanges(ranges, source.getPageCount());
  const parts: SplitPart[] = [];
  for (const pages of groups) {
    const out = await PDFDocument.create();
    const copied = await out.copyPages(
      source,
      pages.map((n) => n - 1),
    );
    for (const page of copied) out.addPage(page);
    parts.push({ suffix: suffixFor(pages), pages, bytes: await out.save() });
  }
  return parts;
}

/** Pull one range out as a single document, which is the common "extract" case. */
export async function extractPages(doc: Uint8Array, ranges: string): Promise<Uint8Array> {
  const source = await loadPdf(doc);
  const groups = parsePageRanges(ranges, source.getPageCount());
  const flat = groups.flat();
  const out = await PDFDocument.create();
  const copied = await out.copyPages(
    source,
    flat.map((n) => n - 1),
  );
  for (const page of copied) out.addPage(page);
  return out.save();
}

/* ------------------------------------------------------------------ */
/* rotate                                                              */
/* ------------------------------------------------------------------ */

/**
 * Turn pages by a quarter, half, or three quarter turn. The rotation is added
 * to whatever the page already had, because "rotate 90" means one more quarter
 * turn from where the reader is looking, not "set the angle to 90".
 */
export async function rotatePages(
  doc: Uint8Array,
  pages: number[] | "all",
  angle: RotationAngle,
): Promise<Uint8Array> {
  if (angle !== 90 && angle !== 180 && angle !== 270) {
    throw new ToolError(
      "invalid-rotation",
      `${String(angle)} is not a rotation this tool can apply.`,
      "Pick 90, 180, or 270 degrees. PDF viewers only honor quarter turns.",
    );
  }
  const source = await loadPdf(doc);
  const pageCount = source.getPageCount();
  const targets =
    pages === "all"
      ? Array.from({ length: pageCount }, (_, i) => i + 1)
      : checkPages(pages, pageCount, "rotation");

  for (const n of new Set(targets)) {
    const page = source.getPage(n - 1);
    const current = page.getRotation().angle;
    page.setRotation(degrees((((current + angle) % 360) + 360) % 360));
  }
  return source.save();
}

/* ------------------------------------------------------------------ */
/* reorder and delete                                                  */
/* ------------------------------------------------------------------ */

/**
 * Rewrite the page order. The list is the finished document: pages you leave
 * out are deleted, so [3,1] on a five page file gives a two page file.
 *
 * Pages are moved inside the same document rather than copied into a new one,
 * which keeps the AcroForm, and therefore any form fields, intact.
 */
export async function reorderPages(doc: Uint8Array, order: number[]): Promise<Uint8Array> {
  const source = await loadPdf(doc);
  const pageCount = source.getPageCount();
  checkPages(order, pageCount, "the new order");

  const seen = new Set<number>();
  for (const n of order) {
    if (seen.has(n)) {
      throw new ToolError(
        "duplicate-page",
        `Page ${n} is listed more than once.`,
        "List each page at most once. Leaving a page out of the list deletes it.",
      );
    }
    seen.add(n);
  }

  const pages = source.getPages();
  const picked = order.map((n) => pages[n - 1]!);
  for (let i = pageCount - 1; i >= 0; i -= 1) source.removePage(i);
  picked.forEach((page, i) => source.insertPage(i, page));
  return source.save();
}

/** Convenience wrapper: keep the current order, drop the listed pages. */
export async function deletePages(doc: Uint8Array, pages: number[]): Promise<Uint8Array> {
  const source = await loadPdf(doc);
  const pageCount = source.getPageCount();
  checkPages(pages, pageCount, "deletion");
  const drop = new Set(pages);
  const keep: number[] = [];
  for (let n = 1; n <= pageCount; n += 1) if (!drop.has(n)) keep.push(n);
  if (keep.length === 0) {
    throw new ToolError(
      "deletes-everything",
      "That would delete every page, and a PDF with no pages is not a valid file.",
      "Leave at least one page in the document.",
    );
  }
  return reorderPages(doc, keep);
}

/* ------------------------------------------------------------------ */
/* watermark                                                           */
/* ------------------------------------------------------------------ */

const WATERMARK_POSITIONS: WatermarkPosition[] = ["center", "diagonal", "bottom"];

/** Expand #rgb or #rrggbb into three 0 to 1 channels. */
function parseColor(raw: string): { r: number; g: number; b: number } {
  const body = raw.trim().replace(/^#/, "");
  const full = /^[0-9a-fA-F]{3}$/.test(body)
    ? body
        .split("")
        .map((c) => c + c)
        .join("")
    : body;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    throw new ToolError(
      "invalid-color",
      `"${raw}" is not a hex color.`,
      "Use a value like #ff0000 or #f00.",
    );
  }
  return {
    r: parseInt(full.slice(0, 2), 16) / 255,
    g: parseInt(full.slice(2, 4), 16) / 255,
    b: parseInt(full.slice(4, 6), 16) / 255,
  };
}

/** Where the rotated text box should be centered on a page of this size. */
function anchorFor(
  position: WatermarkPosition,
  width: number,
  height: number,
  textHeight: number,
): { cx: number; cy: number } {
  if (position === "bottom") {
    return { cx: width / 2, cy: Math.min(height / 2, 36 + textHeight / 2) };
  }
  return { cx: width / 2, cy: height / 2 };
}

/**
 * Stamp the same text across every page.
 *
 * The text is placed by its own center, so rotating it does not swing it off
 * the page: pdf-lib rotates around the drawing origin, and the origin is
 * offset here to compensate.
 */
export async function watermarkPdf(
  doc: Uint8Array,
  options: WatermarkOptions,
): Promise<Uint8Array> {
  const text = (options?.text ?? "").trim();
  if (text === "") {
    throw new ToolError(
      "empty-watermark",
      "The watermark has no text, so there would be nothing to stamp.",
      "Type the words you want across the pages, such as DRAFT or CONFIDENTIAL.",
    );
  }

  const position = options.position ?? "diagonal";
  if (!WATERMARK_POSITIONS.includes(position)) {
    throw new ToolError(
      "invalid-position",
      `"${String(position)}" is not a watermark position.`,
      "Choose center, diagonal, or bottom.",
    );
  }

  const opacity = options.opacity ?? 0.2;
  if (!Number.isFinite(opacity) || opacity <= 0 || opacity > 1) {
    throw new ToolError(
      "invalid-opacity",
      `An opacity of ${String(options.opacity)} cannot be drawn.`,
      "Use a value above 0 and up to 1. Around 0.2 reads as a watermark without hiding the text under it.",
    );
  }

  const fontSize = options.fontSize ?? 48;
  if (!Number.isFinite(fontSize) || fontSize <= 0 || fontSize > 500) {
    throw new ToolError(
      "invalid-font-size",
      `A font size of ${String(options.fontSize)} cannot be drawn.`,
      "Use a size between 1 and 500 points.",
    );
  }

  const angle = options.angle ?? (position === "diagonal" ? 45 : 0);
  if (!Number.isFinite(angle)) {
    throw new ToolError(
      "invalid-angle",
      `An angle of ${String(options.angle)} is not a number of degrees.`,
      "Use a number between -180 and 180. 45 is the usual diagonal stamp.",
    );
  }

  const color = parseColor(options.color ?? "#ff0000");

  const source = await loadPdf(doc);
  const font = await source.embedFont(StandardFonts.Helvetica);
  const textWidth = font.widthOfTextAtSize(text, fontSize);
  const textHeight = font.heightAtSize(fontSize);
  const radians = (angle * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);

  for (const page of source.getPages()) {
    const { width, height } = page.getSize();
    const { cx, cy } = anchorFor(position, width, height, textHeight);
    page.drawText(text, {
      x: cx - (textWidth / 2) * cos + (textHeight / 2) * sin,
      y: cy - (textWidth / 2) * sin - (textHeight / 2) * cos,
      size: fontSize,
      font,
      color: rgb(color.r, color.g, color.b),
      opacity,
      rotate: degrees(angle),
    });
  }
  return source.save();
}

/* ------------------------------------------------------------------ */
/* forms                                                               */
/* ------------------------------------------------------------------ */

/** Values a checkbox reads as ticked. Anything else unticks it. */
const TRUTHY = new Set(["true", "yes", "on", "1", "x", "checked"]);

function describeField(field: unknown): FormFieldInfo {
  if (field instanceof PDFTextField) {
    return { name: field.getName(), type: "text", value: field.getText() ?? "" };
  }
  if (field instanceof PDFCheckBox) {
    return { name: field.getName(), type: "checkbox", value: String(field.isChecked()) };
  }
  if (field instanceof PDFDropdown) {
    return {
      name: field.getName(),
      type: "dropdown",
      value: field.getSelected()[0] ?? "",
      options: field.getOptions(),
    };
  }
  if (field instanceof PDFRadioGroup) {
    return {
      name: field.getName(),
      type: "radio",
      value: field.getSelected() ?? "",
      options: field.getOptions(),
    };
  }
  if (field instanceof PDFOptionList) {
    return {
      name: field.getName(),
      type: "option list",
      value: field.getSelected().join(", "),
      options: field.getOptions(),
    };
  }
  if (field instanceof PDFButton) {
    return { name: field.getName(), type: "button" };
  }
  if (field instanceof PDFSignature) {
    return { name: field.getName(), type: "signature" };
  }
  const named = field as { getName?: () => string };
  return { name: named.getName?.() ?? "unnamed field", type: "unknown" };
}

/** Every interactive field in the document, with its current value. */
export async function listFormFields(doc: Uint8Array): Promise<FormFieldInfo[]> {
  const source = await loadPdf(doc);
  return source.getForm().getFields().map(describeField);
}

/** Match a choice case insensitively so typing "red" finds the option "Red". */
function matchOption(value: string, options: string[]): string | undefined {
  const exact = options.find((o) => o === value);
  if (exact !== undefined) return exact;
  const lower = value.toLowerCase();
  return options.find((o) => o.toLowerCase() === lower);
}

function findField(form: PDFForm, name: string) {
  const field = form.getFields().find((f) => f.getName() === name);
  if (!field) {
    const available = form
      .getFields()
      .map((f) => f.getName())
      .join(", ");
    throw new ToolError(
      "unknown-field",
      `This PDF has no form field called "${name}".`,
      available
        ? `The fields in this document are: ${available}.`
        : "This document has no interactive form fields at all.",
    );
  }
  return field;
}

/**
 * Write values into the form. Text fields take the string as typed, checkboxes
 * read true, yes, on, 1, x, or checked as ticked, and dropdowns, radio groups,
 * and option lists select a matching choice.
 *
 * Flattening bakes the values into the page so nobody can edit them back out,
 * at the cost of the form no longer being fillable.
 */
export async function fillForm(
  doc: Uint8Array,
  values: Record<string, string>,
  options: { flatten?: boolean } = {},
): Promise<Uint8Array> {
  const source = await loadPdf(doc);
  const form = source.getForm();
  const entries = Object.entries(values ?? {});
  if (entries.length === 0) {
    throw new ToolError(
      "no-values",
      "No field values were given, so the form would come back unchanged.",
      "Fill in at least one of the fields listed above, then run it again.",
    );
  }

  for (const [name, raw] of entries) {
    const value = raw ?? "";
    const field = findField(form, name);

    if (field instanceof PDFTextField) {
      field.setText(value);
      continue;
    }
    if (field instanceof PDFCheckBox) {
      if (TRUTHY.has(value.trim().toLowerCase())) field.check();
      else field.uncheck();
      continue;
    }
    if (field instanceof PDFDropdown || field instanceof PDFRadioGroup) {
      if (value.trim() === "") continue;
      const choices = field.getOptions();
      const choice = matchOption(value.trim(), choices);
      if (choice === undefined) {
        throw new ToolError(
          "invalid-option",
          `"${value}" is not one of the choices for the field "${name}".`,
          `Pick one of: ${choices.join(", ")}.`,
        );
      }
      field.select(choice);
      continue;
    }
    if (field instanceof PDFOptionList) {
      if (value.trim() === "") continue;
      const choices = field.getOptions();
      const wanted = value
        .split(",")
        .map((v) => v.trim())
        .filter((v) => v !== "");
      const resolved: string[] = [];
      for (const one of wanted) {
        const choice = matchOption(one, choices);
        if (choice === undefined) {
          throw new ToolError(
            "invalid-option",
            `"${one}" is not one of the choices for the field "${name}".`,
            `Pick one or more of: ${choices.join(", ")}.`,
          );
        }
        resolved.push(choice);
      }
      field.select(resolved);
      continue;
    }

    throw new ToolError(
      "unsupported-field",
      `The field "${name}" is a ${describeField(field).type} field, which cannot be filled in with text.`,
      "Leave this field alone. Buttons and signature fields need a PDF viewer, not a text value.",
    );
  }

  if (options.flatten) form.flatten();
  return source.save();
}

/* ------------------------------------------------------------------ */
/* info                                                                */
/* ------------------------------------------------------------------ */

/** Common paper sizes in points, so a size readout says something recognizable. */
const PAPER: { name: string; w: number; h: number }[] = [
  { name: "Letter", w: 612, h: 792 },
  { name: "Legal", w: 612, h: 1008 },
  { name: "Tabloid", w: 792, h: 1224 },
  { name: "A3", w: 841.89, h: 1190.55 },
  { name: "A4", w: 595.28, h: 841.89 },
  { name: "A5", w: 419.53, h: 595.28 },
  { name: "A6", w: 297.64, h: 419.53 },
];

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

function paperName(width: number, height: number): string {
  for (const paper of PAPER) {
    const portrait = Math.abs(width - paper.w) < 1.5 && Math.abs(height - paper.h) < 1.5;
    const landscape = Math.abs(width - paper.h) < 1.5 && Math.abs(height - paper.w) < 1.5;
    if (portrait) return paper.name;
    if (landscape) return `${paper.name} landscape`;
  }
  return "";
}

/** Read what is inside the document without changing a byte of it. */
export async function getPdfInfo(doc: Uint8Array): Promise<PdfInfo> {
  const source = await loadPdf(doc);
  const counts = new Map<string, number>();
  for (const page of source.getPages()) {
    const { width, height } = page.getSize();
    const name = paperName(width, height);
    const label = `${round(width)} x ${round(height)} pt${name ? ` (${name})` : ""}`;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }

  let formFieldCount: number;
  try {
    formFieldCount = source.getForm().getFields().length;
  } catch {
    // A malformed AcroForm should not stop the rest of the report.
    formFieldCount = 0;
  }

  const info: PdfInfo = {
    pageCount: source.getPageCount(),
    pageSizes: [...counts].map(([label, count]) => ({ label, count })),
    formFieldCount,
    byteLength: doc.length,
  };
  const title = source.getTitle();
  const author = source.getAuthor();
  const subject = source.getSubject();
  const creator = source.getCreator();
  const producer = source.getProducer();
  if (title) info.title = title;
  if (author) info.author = author;
  if (subject) info.subject = subject;
  if (creator) info.creator = creator;
  if (producer) info.producer = producer;
  return info;
}

/* ------------------------------------------------------------------ */
/* signing: a visual signature flattened into a page                   */
/* ------------------------------------------------------------------ */

/**
 * A quarter turn a PDF page can carry in its /Rotate entry. Unlike
 * `RotationAngle` above, which is a turn to apply, 0 is a legal value here:
 * it is the rotation most pages already have.
 */
export type PageRotation = 0 | 90 | 180 | 270;

/**
 * A rectangle measured on a rendered preview of a page: origin at the top
 * left of the picture the reader is looking at, y growing downward, in
 * whatever unit the preview is laid out in (CSS pixels, for the panel).
 */
export interface ViewRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * A page's size the way pdf-lib reports it: the unrotated MediaBox, in
 * points. `originX` and `originY` carry a MediaBox whose lower left corner
 * is not at 0,0, which is rare but legal and shifts every drawing on the page.
 */
export interface PdfPageSize {
  width: number;
  height: number;
  originX?: number;
  originY?: number;
}

/** A rectangle in PDF user space: origin at the lower left, y growing upward. */
export interface PdfRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Arguments for pdf-lib's `drawImage`. `x` and `y` are the anchor the image is
 * rotated around, which for a rotated page is a corner of the target rectangle
 * rather than its lower left.
 */
export interface SignaturePlacement extends PdfRect {
  rotate: PageRotation;
}

export interface PageGeometry {
  /** Unrotated MediaBox width in points. */
  width: number;
  /** Unrotated MediaBox height in points. */
  height: number;
  rotation: PageRotation;
  originX: number;
  originY: number;
  /** Width of the page as a reader sees it, after the rotation is applied. */
  displayWidth: number;
  /** Height of the page as a reader sees it, after the rotation is applied. */
  displayHeight: number;
}

function normalizeRotation(angle: number): PageRotation {
  const turned = (((Math.round(angle) % 360) + 360) % 360) as PageRotation;
  if (turned !== 0 && turned !== 90 && turned !== 180 && turned !== 270) {
    throw new ToolError(
      "invalid-page-rotation",
      `This page reports a rotation of ${angle} degrees, which is not a quarter turn.`,
      "PDF viewers only honor 0, 90, 180, and 270. Open the file in a viewer, save a copy, and the rotation will usually be normalized.",
    );
  }
  return turned;
}

/**
 * What a page is, before anything is drawn on it: its unrotated box, the
 * quarter turn a viewer will apply to it, and the size that turn makes it
 * look. The panel needs all of this to line a preview up with the real page,
 * and reading it here keeps the panel out of pdf-lib's object model.
 */
export async function getPageGeometry(doc: Uint8Array, pageNumber: number): Promise<PageGeometry> {
  const source = await loadPdf(doc);
  const pageCount = source.getPageCount();
  checkPages([pageNumber], pageCount, "the signature");
  const page = source.getPage(pageNumber - 1);
  const box = page.getMediaBox();
  const rotation = normalizeRotation(page.getRotation().angle);
  const quarter = rotation === 90 || rotation === 270;
  return {
    width: box.width,
    height: box.height,
    rotation,
    originX: box.x,
    originY: box.y,
    displayWidth: quarter ? box.height : box.width,
    displayHeight: quarter ? box.width : box.height,
  };
}

function checkPlacementInputs(view: ViewRect, viewportScale: number) {
  if (!Number.isFinite(viewportScale) || viewportScale <= 0) {
    throw new ToolError(
      "invalid-scale",
      `A preview scale of ${String(viewportScale)} cannot be mapped back to the page.`,
      "The scale is preview size divided by page size in points, so it has to be a positive number.",
    );
  }
  if (
    !Number.isFinite(view?.x) ||
    !Number.isFinite(view?.y) ||
    !Number.isFinite(view?.width) ||
    !Number.isFinite(view?.height) ||
    view.width <= 0 ||
    view.height <= 0
  ) {
    throw new ToolError(
      "empty-signature-box",
      "The signature box has no size, so there is nowhere to put the signature.",
      "Drag a box on the page preview, or drag a corner handle until it has some width and height.",
    );
  }
}

/**
 * Turn a rectangle drawn on a page preview into the same rectangle in PDF
 * user space.
 *
 * Two coordinate systems have to be reconciled. A preview has its origin at
 * the top left and y grows downward; PDF user space has its origin at the
 * lower left of the MediaBox and y grows upward. On top of that, a page with
 * a /Rotate entry is shown turned, so the preview's axes are not the page's
 * axes at all.
 *
 * The inverses below are pdfjs's own viewport transform read backwards, with
 * `s` the preview scale, `W` and `H` the unrotated page size, and (u, v) the
 * point in user space:
 *
 *   rotate 0    u = x / s          v = H - y / s
 *   rotate 90   u = y / s          v = x / s
 *   rotate 180  u = W - x / s      v = y / s
 *   rotate 270  u = W - y / s      v = H - x / s
 *
 * Because every rotation is a quarter turn, an axis aligned box stays axis
 * aligned, so mapping two opposite corners and taking the extremes is exact
 * rather than an approximation.
 */
export function viewRectToPdfRect(
  view: ViewRect,
  pageSize: PdfPageSize,
  viewportScale: number,
  rotation: number,
): PdfRect {
  checkPlacementInputs(view, viewportScale);
  const turn = normalizeRotation(rotation);
  const s = viewportScale;
  const W = pageSize.width;
  const H = pageSize.height;

  const toUser = (xv: number, yv: number): { u: number; v: number } => {
    if (turn === 0) return { u: xv / s, v: H - yv / s };
    if (turn === 90) return { u: yv / s, v: xv / s };
    if (turn === 180) return { u: W - xv / s, v: yv / s };
    return { u: W - yv / s, v: H - xv / s };
  };

  const a = toUser(view.x, view.y);
  const b = toUser(view.x + view.width, view.y + view.height);
  return {
    x: Math.min(a.u, b.u) + (pageSize.originX ?? 0),
    y: Math.min(a.v, b.v) + (pageSize.originY ?? 0),
    width: Math.abs(a.u - b.u),
    height: Math.abs(a.v - b.v),
  };
}

/**
 * Everything `page.drawImage` needs to land a signature inside the box the
 * user dragged, on a page that may be rotated.
 *
 * A rotated page is displayed turned, so an image drawn straight into user
 * space comes out sideways to the reader. The fix is to pre-rotate it by the
 * page's own rotation: pdf-lib's `rotate` is counterclockwise (its operator
 * stream emits the matrix cos, sin, -sin, cos), and the viewer's /Rotate is
 * clockwise, so the two cancel and the signature reads upright.
 *
 * pdf-lib rotates about the point it is told to draw at, not about the
 * image's center: `drawImage` emits translate, then rotate, then scale, so
 * the unit square lands with its own lower left corner on (x, y). For a
 * quarter turn that corner is no longer the lower left of the target
 * rectangle, and the width and height arguments swap, which is what the
 * table below encodes.
 *
 *   rotate 0    anchor (x, y)          size w x h
 *   rotate 90   anchor (x + w, y)      size h x w
 *   rotate 180  anchor (x + w, y + h)  size w x h
 *   rotate 270  anchor (x, y + h)      size h x w
 */
export function signaturePlacement(
  view: ViewRect,
  pageSize: PdfPageSize,
  viewportScale: number,
  rotation: number,
): SignaturePlacement {
  const turn = normalizeRotation(rotation);
  const rect = viewRectToPdfRect(view, pageSize, viewportScale, turn);
  const { x, y, width: w, height: h } = rect;
  if (turn === 90) return { x: x + w, y, width: h, height: w, rotate: 90 };
  if (turn === 180) return { x: x + w, y: y + h, width: w, height: h, rotate: 180 };
  if (turn === 270) return { x, y: y + h, width: h, height: w, rotate: 270 };
  return { x, y, width: w, height: h, rotate: 0 };
}

/** PNG and JPEG are the two formats a PDF can carry an image in directly. */
export type SignatureImageType = "png" | "jpeg";

/** Sniff a signature image by its magic bytes rather than trusting a name. */
export function signatureImageType(bytes: Uint8Array): SignatureImageType {
  if (
    bytes.length > 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "png";
  }
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpeg";
  }
  throw new ToolError(
    "unsupported-image",
    "That signature image is neither a PNG nor a JPEG, and those are the only two kinds of picture a PDF can carry.",
    "Export the signature as a PNG, which also keeps the transparent background, or as a JPEG. SVG, WebP, HEIC, and AVIF have to be converted first.",
  );
}

export interface SignatureOptions {
  /** 1 based page number the signature goes on. */
  page: number;
  /** PNG or JPEG bytes. PNG keeps transparency, which is what ink wants. */
  image: Uint8Array;
  /** The box the user dragged, in the coordinates of the page preview. */
  rect: ViewRect;
  /** Preview size divided by displayed page size in points. */
  viewportScale: number;
  /** 0 to 1. Below 1 the page shows through the signature. */
  opacity?: number;
}

/**
 * Draw a signature image onto one page and hand back the whole document.
 *
 * This is a visual signature: a picture painted into the page content, the
 * digital equivalent of signing a printout and scanning it. It is not a
 * cryptographic signature, it carries no certificate, and nothing about it
 * proves who applied it or that the rest of the file is unchanged. The page
 * copy says so too, because a tool that blurs that line is lying about what
 * a reader is getting.
 *
 * Once applied it is part of the page content, so it cannot be selected or
 * deleted in a viewer the way an annotation can.
 */
export async function signPdf(doc: Uint8Array, options: SignatureOptions): Promise<Uint8Array> {
  const image = options?.image;
  if (!(image instanceof Uint8Array) || image.length === 0) {
    throw new ToolError(
      "no-signature",
      "There is no signature to place yet.",
      "Draw one, type your name, or upload a picture of your signature first.",
    );
  }
  const kind = signatureImageType(image);

  const opacity = options.opacity ?? 1;
  if (!Number.isFinite(opacity) || opacity <= 0 || opacity > 1) {
    throw new ToolError(
      "invalid-opacity",
      `An opacity of ${String(options.opacity)} cannot be drawn.`,
      "Use a value above 0 and up to 1. A signature usually wants the full 1.",
    );
  }

  const source = await loadPdf(doc);
  const pageCount = source.getPageCount();
  checkPages([options.page], pageCount, "the signature");
  const page = source.getPage(options.page - 1);
  const box = page.getMediaBox();
  const rotation = normalizeRotation(page.getRotation().angle);

  const placement = signaturePlacement(
    options.rect,
    { width: box.width, height: box.height, originX: box.x, originY: box.y },
    options.viewportScale,
    rotation,
  );

  let embedded;
  try {
    embedded = kind === "png" ? await source.embedPng(image) : await source.embedJpg(image);
  } catch (e) {
    throw new ToolError(
      "bad-signature-image",
      `That signature image could not be read. ${e instanceof Error ? e.message : String(e)}`,
      "Re-export it as a plain PNG or JPEG. Some editors write PNG variants that PDF cannot carry, such as 16 bit or interlaced files.",
    );
  }

  page.drawImage(embedded, {
    x: placement.x,
    y: placement.y,
    width: placement.width,
    height: placement.height,
    rotate: degrees(placement.rotate),
    opacity,
  });
  return source.save();
}

/* ------------------------------------------------------------------ */
/* TIFF input                                                          */
/* ------------------------------------------------------------------ */

/**
 * Largest single TIFF page that will be decoded. The decoder holds a page as
 * four bytes a pixel, so this is about 400 MB at the limit, which a tab can
 * still find. A 600 dpi A3 scan is 70 megapixels.
 */
const MAX_TIFF_PIXELS = 100_000_000;
/** PDF's own ceiling on a page side, in points (200 inches). */
const MAX_PAGE_SIDE = 14400;
/** Used when a TIFF does not say how big a pixel is: one pixel, one point. */
const DEFAULT_DPI = 72;

/**
 * The compression schemes the decoder turns into pixels correctly. Given
 * anything else it logs and hands back a blank buffer, which would come out
 * as a solid black page, so everything off this list is refused by name.
 */
const TIFF_COMPRESSIONS = new Map<number, string>([
  [1, "none"],
  [2, "CCITT RLE"],
  [3, "CCITT Group 3 fax"],
  [4, "CCITT Group 4 fax"],
  [5, "LZW"],
  [6, "old style JPEG"],
  [7, "JPEG"],
  [8, "Deflate"],
  [32946, "Deflate"],
  [32773, "PackBits"],
  [32809, "ThunderScan"],
]);

const TIFF_COMPRESSION_NAMES = new Map<number, string>([
  [34712, "JPEG 2000"],
  [34887, "LERC"],
  [34925, "LZMA"],
  [50000, "Zstandard"],
  [50001, "WebP"],
  [50002, "JPEG XL"],
]);

/**
 * Orientation tag to what has to happen for the picture to read upright:
 * a mirror across the vertical axis first, then a clockwise turn.
 */
const TIFF_ORIENTATIONS: Record<number, { mirror: boolean; turn: 0 | 90 | 180 | 270 }> = {
  1: { mirror: false, turn: 0 },
  2: { mirror: true, turn: 0 },
  3: { mirror: false, turn: 180 },
  4: { mirror: true, turn: 180 },
  5: { mirror: true, turn: 270 },
  6: { mirror: false, turn: 90 },
  7: { mirror: true, turn: 90 },
  8: { mirror: false, turn: 270 },
};

/**
 * True for TIFF bytes, classic or BigTIFF, in either byte order. Sniffed from
 * the header because browsers often report no type at all for a .tif file.
 */
export function isTiff(bytes: unknown): boolean {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4) return false;
  const [a, b, c, d] = bytes;
  const little = a === 0x49 && b === 0x49 && (c === 0x2a || c === 0x2b) && d === 0;
  const big = a === 0x4d && b === 0x4d && c === 0 && (d === 0x2a || d === 0x2b);
  return little || big;
}

/** First number of a TIFF tag, whichever of the decoder's shapes it is in. */
function tiffNumber(value: unknown): number | undefined {
  let v = value;
  if (Array.isArray(v)) v = v[0];
  if (Array.isArray(v)) {
    const [num, den] = v as unknown[];
    if (typeof num !== "number" || typeof den !== "number" || den === 0) return undefined;
    return num / den;
  }
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/**
 * Page size in points for a TIFF frame, from its resolution tags.
 *
 * The two axes are read separately: fax pages are routinely 204 by 98 dpi, and
 * one shared scale would print them squashed to half height. A frame with no
 * usable resolution is laid out at one pixel to the point.
 */
export function tiffPageSize(
  width: number,
  height: number,
  xResolution?: number,
  yResolution?: number,
  unit?: number,
): { width: number; height: number } {
  const usable = (n: number | undefined): n is number =>
    typeof n === "number" && Number.isFinite(n) && n > 0;
  // Unit 3 is centimeters. Unit 1 is "no absolute unit": the numbers then only
  // carry the pixel shape, so the page keeps 72 across and takes the ratio.
  const perInch = unit === 3 ? 2.54 : 1;
  let xDpi = usable(xResolution) ? xResolution * perInch : undefined;
  let yDpi = usable(yResolution) ? yResolution * perInch : undefined;
  if (unit === 1 && xDpi !== undefined && yDpi !== undefined) {
    yDpi = (DEFAULT_DPI * yDpi) / xDpi;
    xDpi = DEFAULT_DPI;
  } else if (unit === 1) {
    xDpi = undefined;
    yDpi = undefined;
  }
  xDpi ??= yDpi ?? DEFAULT_DPI;
  yDpi ??= xDpi;
  let w = (width / xDpi) * 72;
  let h = (height / yDpi) * 72;
  const over = Math.max(w, h) / MAX_PAGE_SIDE;
  if (over > 1) {
    w /= over;
    h /= over;
  }
  return { width: Math.max(w, 1), height: Math.max(h, 1) };
}

/** What a decoded frame is stored as inside the PDF. */
export interface PackedImage {
  /** DeviceGray at 1 or 8 bits, or DeviceRGB at 8. */
  colorSpace: "DeviceGray" | "DeviceRGB";
  bitsPerComponent: 1 | 8;
  /** Rows top to bottom. 1 bit rows are padded to a whole byte. */
  data: Uint8Array;
}

/**
 * Reduce RGBA pixels to the smallest thing a PDF can show them as.
 *
 * Transparency is flattened onto white, since a page is paper. A scan that is
 * only black and white is packed at one bit a pixel and a gray one at one
 * byte, which is the difference between a 1 MB and a 26 MB page before
 * compression even starts.
 */
export function packPixels(rgba: Uint8Array, width: number, height: number): PackedImage {
  const count = width * height;
  let gray = true;
  let bilevel = true;
  for (let i = 0, p = 0; i < count; i++, p += 4) {
    const a = rgba[p + 3]!;
    if (a !== 255) {
      // Composite onto white, in place: the buffer is ours to spend.
      rgba[p] = Math.round((rgba[p]! * a + 255 * (255 - a)) / 255);
      rgba[p + 1] = Math.round((rgba[p + 1]! * a + 255 * (255 - a)) / 255);
      rgba[p + 2] = Math.round((rgba[p + 2]! * a + 255 * (255 - a)) / 255);
    }
    const r = rgba[p]!;
    if (gray) {
      if (r !== rgba[p + 1] || r !== rgba[p + 2]) {
        gray = false;
        bilevel = false;
      } else if (bilevel && r !== 0 && r !== 255) {
        bilevel = false;
      }
    }
  }

  if (bilevel) {
    const stride = Math.ceil(width / 8);
    const data = new Uint8Array(stride * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        // A set bit is white under the default DeviceGray decode.
        if (rgba[(y * width + x) * 4] !== 0) data[y * stride + (x >> 3)]! |= 0x80 >> (x & 7);
      }
    }
    return { colorSpace: "DeviceGray", bitsPerComponent: 1, data };
  }
  if (gray) {
    const data = new Uint8Array(count);
    for (let i = 0, p = 0; i < count; i++, p += 4) data[i] = rgba[p]!;
    return { colorSpace: "DeviceGray", bitsPerComponent: 8, data };
  }
  const data = new Uint8Array(count * 3);
  for (let i = 0, p = 0, o = 0; i < count; i++, p += 4, o += 3) {
    data[o] = rgba[p]!;
    data[o + 1] = rgba[p + 1]!;
    data[o + 2] = rgba[p + 2]!;
  }
  return { colorSpace: "DeviceRGB", bitsPerComponent: 8, data };
}

/**
 * Turn a TIFF into a PDF with one page per frame, so a scan or a fax can go
 * through every other operation here like any document.
 *
 * Each page is the size the TIFF says the paper was, taken from its resolution
 * tags, and is turned upright if the file carries an orientation. The pixels
 * are stored losslessly. The decoder loads on the first TIFF, not with the
 * rest of the toolbox.
 */
export async function tiffToPdf(bytes: Uint8Array): Promise<Uint8Array> {
  if (!(bytes instanceof Uint8Array)) {
    throw new ToolError(
      "not-bytes",
      "This operation needs the raw bytes of a TIFF file.",
      "Drop a .tif or .tiff file onto the input instead of typing text.",
    );
  }
  if (bytes.length === 0) {
    throw new ToolError(
      "empty-input",
      "That file is empty, so there is nothing to read.",
      "Pick a TIFF file that has actual content in it.",
    );
  }
  if (!isTiff(bytes)) {
    throw new ToolError(
      "not-a-tiff",
      "That file does not start the way a TIFF does, whatever its name says.",
      "Check that it really is a .tif or .tiff file. Other pictures, such as PNG or JPEG, have to be turned into a PDF elsewhere first.",
    );
  }
  if (bytes[2] === 0x2b || bytes[3] === 0x2b) {
    throw new ToolError(
      "bigtiff-unsupported",
      "This is a BigTIFF, the 64 bit variant used for files past 4 GB, and it cannot be read here.",
      "Re-save it as a classic TIFF from the program that made it, then load that copy.",
    );
  }

  const { default: UTIF } = await import("utif2");
  // An exact ArrayBuffer: the decoder reads offsets from the start of what it
  // is handed, and `bytes` may be a view into the middle of a larger buffer.
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;

  const corrupt = (detail: string) =>
    new ToolError(
      "invalid-tiff",
      `That TIFF could not be read. ${detail}`,
      "The file may be cut short or damaged. Export it again from the scanner or the program that made it.",
    );

  let directories: Awaited<ReturnType<typeof UTIF.decode>>;
  try {
    directories = UTIF.decode(buffer);
  } catch (e) {
    throw corrupt(e instanceof Error ? e.message : String(e));
  }
  // A directory without a width is metadata, not a picture. Reduced copies
  // (bit 0) and transparency masks (bit 2) ride along with a real page and
  // are not pages themselves.
  const pictures = directories.filter((ifd) => tiffNumber(ifd.t256) !== undefined);
  const full = pictures.filter((ifd) => ((tiffNumber(ifd.t254) ?? 0) & 0b101) === 0);
  const frames = full.length > 0 ? full : pictures;
  if (frames.length === 0) throw corrupt("No image was found inside it.");

  const out = await PDFDocument.create();
  for (const [index, ifd] of frames.entries()) {
    const label = frames.length > 1 ? `Page ${index + 1} of this TIFF` : "This TIFF";
    const width = tiffNumber(ifd.t256) ?? 0;
    const height = tiffNumber(ifd.t257) ?? 0;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
      throw corrupt(`${label} claims a size of ${width} by ${height} pixels.`);
    }
    if (width * height > MAX_TIFF_PIXELS) {
      throw new ToolError(
        "tiff-too-large",
        `${label} is ${width} by ${height} pixels, which is more than a browser tab can hold while it is decoded.`,
        `Scale it down or re-scan at a lower resolution. The limit is ${MAX_TIFF_PIXELS / 1_000_000} megapixels a page.`,
      );
    }
    const compression = tiffNumber(ifd.t259) ?? 1;
    if (!TIFF_COMPRESSIONS.has(compression)) {
      const name = TIFF_COMPRESSION_NAMES.get(compression);
      throw new ToolError(
        "unsupported-tiff",
        `${label} is compressed with ${name ?? "a scheme"} (TIFF compression ${compression}) that cannot be decoded here.`,
        "Re-save it with LZW, Deflate, or no compression, which every TIFF program offers, then load that copy.",
      );
    }

    let rgba: Uint8Array;
    try {
      UTIF.decodeImage(buffer, ifd);
      rgba = UTIF.toRGBA8(ifd);
    } catch (e) {
      throw corrupt(`${label} failed to decode: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (ifd.width !== width || ifd.height !== height || rgba.length !== width * height * 4) {
      throw corrupt(`${label} did not decode to the size it claims.`);
    }
    // Let the decoded frame go before the next one is read.
    (ifd as { data?: Uint8Array }).data = undefined;

    const packed = packPixels(rgba, width, height);
    const stream = out.context.flateStream(packed.data, {
      Type: "XObject",
      Subtype: "Image",
      Width: width,
      Height: height,
      ColorSpace: packed.colorSpace,
      BitsPerComponent: packed.bitsPerComponent,
    });
    const size = tiffPageSize(
      width,
      height,
      tiffNumber(ifd.t282),
      tiffNumber(ifd.t283),
      tiffNumber(ifd.t296),
    );
    const page = out.addPage([size.width, size.height]);
    const name = page.node.newXObject("Im", out.context.register(stream));
    const orientation = TIFF_ORIENTATIONS[tiffNumber(ifd.t274) ?? 1] ?? TIFF_ORIENTATIONS[1]!;
    page.pushOperators(
      pushGraphicsState(),
      // An image fills the unit square, so this matrix is its placement. The
      // mirrored orientations flip it left to right inside the same box.
      orientation.mirror
        ? concatTransformationMatrix(-size.width, 0, 0, size.height, size.width, 0)
        : concatTransformationMatrix(size.width, 0, 0, size.height, 0, 0),
      drawObject(name),
      popGraphicsState(),
    );
    if (orientation.turn !== 0) page.setRotation(degrees(orientation.turn));
  }
  return out.save();
}

/* ------------------------------------------------------------------ */
/* generic shell fallback                                              */
/* ------------------------------------------------------------------ */

const USAGE = [
  "PDF Toolbox works on PDF files, not on typed text.",
  "",
  "Drop a .pdf file onto the input, or pick one, and this panel will report",
  "what is inside it. A .tif or .tiff scan works too: it is turned into a PDF",
  "first, one page per frame. The toolbox on the page can then merge several PDFs,",
  "split or extract page ranges like 1-3,7,9-end, rotate pages by a quarter",
  "turn, reorder or delete pages, stamp a text watermark across every page,",
  "fill in interactive form fields, and place a signature on a page.",
  "",
  "That signature is a picture, drawn or typed or uploaded, flattened into",
  "the page. It is not a cryptographic signature and proves nothing about",
  "who applied it.",
  "",
  "Everything runs in this tab: your files and inputs never leave your device.",
].join("\n");

function humanBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let value = n / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** Format a PdfInfo as the plain text rows the generic shell renders. */
export function formatPdfInfo(info: PdfInfo): string {
  const rows: string[] = [`Pages: ${info.pageCount}`, `File size: ${humanBytes(info.byteLength)}`];
  for (const size of info.pageSizes) {
    rows.push(`Page size: ${size.label} (${size.count} ${size.count === 1 ? "page" : "pages"})`);
  }
  if (info.title) rows.push(`Title: ${info.title}`);
  if (info.author) rows.push(`Author: ${info.author}`);
  if (info.subject) rows.push(`Subject: ${info.subject}`);
  if (info.creator) rows.push(`Creator: ${info.creator}`);
  if (info.producer) rows.push(`Producer: ${info.producer}`);
  rows.push(`Form fields: ${info.formFieldCount}`);
  return rows.join("\n");
}

/**
 * Generic entry point. Bytes are reported on, a TIFF as the PDF it becomes;
 * text gets an explanation of what this tool actually takes, because a PDF
 * cannot be typed in.
 */
export async function run(input: Uint8Array | string): Promise<string> {
  if (typeof input === "string") return USAGE;
  if (isTiff(input)) {
    const info = formatPdfInfo(await getPdfInfo(await tiffToPdf(input)));
    return `Source: TIFF image, converted to PDF\n${info}`;
  }
  return formatPdfInfo(await getPdfInfo(input));
}

export default { run } satisfies ToolLogic<Uint8Array | string, string>;

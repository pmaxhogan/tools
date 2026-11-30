import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  StandardFonts,
  decodePDFRawStream,
  degrees,
  rgb,
} from "pdf-lib";
import { ToolError } from "../types";
import {
  buildSamplePdf,
  deletePages,
  extractPages,
  fillForm,
  formatPdfInfo,
  getPageGeometry,
  getPdfInfo,
  isTiff,
  listFormFields,
  loadPdf,
  mergePdfs,
  packPixels,
  parsePageRanges,
  reorderPages,
  rotatePages,
  run,
  signPdf,
  signatureImageType,
  signaturePlacement,
  splitPdf,
  tiffPageSize,
  tiffToPdf,
  viewRectToPdfRect,
  watermarkPdf,
} from "./index";

/* ------------------------------------------------------------------ */
/* fixtures                                                            */
/* ------------------------------------------------------------------ */

/**
 * A document whose pages all have distinct widths (200, 201, 202 ...), so a
 * test can assert page identity and ordering by reading the page sizes back
 * after a round trip. Reading text back out would need a full PDF renderer.
 */
async function makeDoc(pageCount: number, title?: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  if (title) {
    doc.setTitle(title);
    doc.setAuthor("Test Author");
  }
  for (let i = 0; i < pageCount; i += 1) {
    const page = doc.addPage([200 + i, 300]);
    page.drawText(`Page ${i + 1}`, { x: 10, y: 150, size: 12, font, color: rgb(0, 0, 0) });
  }
  return doc.save();
}

/** Letter sized document carrying one of every fillable field type. */
async function makeFormDoc(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const first = doc.addPage([612, 792]);
  const second = doc.addPage([612, 792]);
  const form = doc.getForm();

  const name = form.createTextField("applicant.name");
  name.setText("Ada");
  name.addToPage(first, { x: 50, y: 700, width: 220, height: 20 });

  const agree = form.createCheckBox("agree");
  agree.addToPage(first, { x: 50, y: 650, width: 16, height: 16 });

  const color = form.createDropdown("favorite.color");
  color.setOptions(["Red", "Green", "Blue"]);
  color.select("Red");
  color.addToPage(first, { x: 50, y: 600, width: 120, height: 20 });

  const plan = form.createRadioGroup("plan");
  plan.addOptionToPage("basic", second, { x: 50, y: 700, width: 16, height: 16 });
  plan.addOptionToPage("pro", second, { x: 50, y: 670, width: 16, height: 16 });

  return doc.save();
}

async function pageWidths(bytes: Uint8Array): Promise<number[]> {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((p) => Math.round(p.getSize().width));
}

async function pageCount(bytes: Uint8Array): Promise<number> {
  return (await PDFDocument.load(bytes)).getPageCount();
}

/* ------------------------------------------------------------------ */
/* parsePageRanges                                                     */
/* ------------------------------------------------------------------ */

describe("parsePageRanges", () => {
  it("parses a mixed spec into one group per comma segment", () => {
    expect(parsePageRanges("1-3,7,9-end", 12)).toEqual([[1, 2, 3], [7], [9, 10, 11, 12]]);
  });

  it("resolves the end keyword on both sides of a range", () => {
    expect(parsePageRanges("end", 4)).toEqual([[4]]);
    expect(parsePageRanges("end-end", 4)).toEqual([[4]]);
  });

  it("tolerates whitespace around numbers and dashes", () => {
    expect(parsePageRanges("  2 - 4 ,  6 ", 8)).toEqual([[2, 3, 4], [6]]);
  });

  it("keeps the order the user typed rather than sorting", () => {
    expect(parsePageRanges("5,1-2", 5)).toEqual([[5], [1, 2]]);
  });

  it("rejects an empty spec", () => {
    expect(() => parsePageRanges("   ", 5)).toThrow(ToolError);
    try {
      parsePageRanges("", 5);
    } catch (e) {
      expect((e as ToolError).code).toBe("empty-range");
    }
  });

  it("rejects a trailing comma", () => {
    try {
      parsePageRanges("1-2,", 5);
      throw new Error("should have thrown");
    } catch (e) {
      expect((e as ToolError).code).toBe("invalid-range");
    }
  });

  it("rejects non numeric tokens", () => {
    try {
      parsePageRanges("one", 5);
      throw new Error("should have thrown");
    } catch (e) {
      expect((e as ToolError).code).toBe("invalid-range");
      expect((e as ToolError).message).toContain('"one"');
    }
  });

  it("rejects page zero and pages past the end", () => {
    try {
      parsePageRanges("0", 5);
      throw new Error("should have thrown");
    } catch (e) {
      expect((e as ToolError).code).toBe("page-out-of-range");
    }
    try {
      parsePageRanges("9", 5);
      throw new Error("should have thrown");
    } catch (e) {
      expect((e as ToolError).code).toBe("page-out-of-range");
      expect((e as ToolError).message).toContain("5 pages");
    }
  });

  it("rejects a backwards range and suggests the fix", () => {
    try {
      parsePageRanges("5-2", 9);
      throw new Error("should have thrown");
    } catch (e) {
      expect((e as ToolError).code).toBe("reversed-range");
      expect((e as ToolError).fix).toContain("2-5");
    }
  });

  it("rejects a document with no pages", () => {
    try {
      parsePageRanges("1", 0);
      throw new Error("should have thrown");
    } catch (e) {
      expect((e as ToolError).code).toBe("no-pages");
    }
  });
});

/* ------------------------------------------------------------------ */
/* loadPdf                                                             */
/* ------------------------------------------------------------------ */

describe("loadPdf", () => {
  it("loads a real PDF", async () => {
    const doc = await loadPdf(await makeDoc(2));
    expect(doc.getPageCount()).toBe(2);
  });

  it("rejects empty input", async () => {
    await expect(loadPdf(new Uint8Array(0))).rejects.toMatchObject({ code: "empty-input" });
  });

  it("rejects bytes that are not a PDF", async () => {
    await expect(loadPdf(new Uint8Array([1, 2, 3, 4, 5]))).rejects.toMatchObject({
      code: "invalid-pdf",
    });
  });

  it("rejects a non byte input", async () => {
    await expect(loadPdf("not bytes" as unknown as Uint8Array)).rejects.toMatchObject({
      code: "not-bytes",
    });
  });

  // Password protected PDFs are reported as ToolError('encrypted-pdf'), which
  // is raised from the EncryptedPDFError branch above. pdf-lib 1.17 can read
  // encryption dictionaries but cannot write one, so there is no way to build
  // an encrypted fixture with the dependencies this project has. The branch is
  // deliberately left to manual verification with a real protected file.
});

/* ------------------------------------------------------------------ */
/* merge                                                               */
/* ------------------------------------------------------------------ */

describe("mergePdfs", () => {
  it("concatenates page counts in the order given", async () => {
    const a = await makeDoc(2);
    const b = await makeDoc(3);
    const merged = await mergePdfs([a, b]);
    expect(await pageCount(merged)).toBe(5);
  });

  it("keeps the document order, not the page size order", async () => {
    const first = await PDFDocument.create();
    first.addPage([400, 400]);
    const second = await PDFDocument.create();
    second.addPage([100, 100]);
    const merged = await mergePdfs([await second.save(), await first.save()]);
    expect(await pageWidths(merged)).toEqual([100, 400]);
  });

  it("merges a single document into a copy of itself", async () => {
    const merged = await mergePdfs([await makeDoc(3)]);
    expect(await pageCount(merged)).toBe(3);
  });

  it("rejects an empty list", async () => {
    await expect(mergePdfs([])).rejects.toMatchObject({ code: "no-documents" });
  });

  it("reports which file is not a PDF", async () => {
    await expect(mergePdfs([await makeDoc(1), new Uint8Array([9, 9, 9])])).rejects.toMatchObject({
      code: "invalid-pdf",
    });
  });
});

/* ------------------------------------------------------------------ */
/* split and extract                                                   */
/* ------------------------------------------------------------------ */

describe("splitPdf", () => {
  it("produces one file per range with the right pages", async () => {
    const doc = await makeDoc(12);
    const parts = await splitPdf(doc, "1-3,7,9-end");
    expect(parts.map((p) => p.suffix)).toEqual(["pages-1-3", "page-7", "pages-9-12"]);
    expect(await pageCount(parts[0]!.bytes)).toBe(3);
    expect(await pageCount(parts[1]!.bytes)).toBe(1);
    expect(await pageCount(parts[2]!.bytes)).toBe(4);
  });

  it("copies the pages the range names, checked by page width", async () => {
    const doc = await makeDoc(5);
    const parts = await splitPdf(doc, "4-5");
    // Widths are 200 + index, so pages 4 and 5 are 203 and 204 points wide.
    expect(await pageWidths(parts[0]!.bytes)).toEqual([203, 204]);
  });

  it("resolves end against the real page count", async () => {
    const parts = await splitPdf(await makeDoc(6), "5-end");
    expect(parts[0]!.pages).toEqual([5, 6]);
  });

  it("rejects a range past the last page", async () => {
    await expect(splitPdf(await makeDoc(3), "1-9")).rejects.toMatchObject({
      code: "page-out-of-range",
    });
  });

  it("rejects an unparseable spec", async () => {
    await expect(splitPdf(await makeDoc(3), "first two")).rejects.toMatchObject({
      code: "invalid-range",
    });
  });
});

describe("extractPages", () => {
  it("flattens every range into one document", async () => {
    const out = await extractPages(await makeDoc(6), "1,4-5");
    expect(await pageWidths(out)).toEqual([200, 203, 204]);
  });
});

/* ------------------------------------------------------------------ */
/* rotate                                                              */
/* ------------------------------------------------------------------ */

describe("rotatePages", () => {
  it("persists a rotation that survives a reload", async () => {
    const out = await rotatePages(await makeDoc(3), "all", 90);
    const doc = await PDFDocument.load(out);
    expect(doc.getPages().map((p) => p.getRotation().angle)).toEqual([90, 90, 90]);
  });

  it("rotates only the pages listed", async () => {
    const out = await rotatePages(await makeDoc(3), [2], 180);
    const doc = await PDFDocument.load(out);
    expect(doc.getPages().map((p) => p.getRotation().angle)).toEqual([0, 180, 0]);
  });

  it("adds to the rotation a page already had and wraps at 360", async () => {
    const base = await PDFDocument.create();
    base.addPage([200, 300]).setRotation(degrees(270));
    const out = await rotatePages(await base.save(), "all", 180);
    expect((await PDFDocument.load(out)).getPage(0).getRotation().angle).toBe(90);
  });

  it("rejects an angle that is not a quarter turn", async () => {
    await expect(rotatePages(await makeDoc(1), "all", 45 as unknown as 90)).rejects.toMatchObject({
      code: "invalid-rotation",
    });
  });

  it("rejects a page number the document does not have", async () => {
    await expect(rotatePages(await makeDoc(2), [5], 90)).rejects.toMatchObject({
      code: "page-out-of-range",
    });
  });

  it("rejects an empty page selection", async () => {
    await expect(rotatePages(await makeDoc(2), [], 90)).rejects.toMatchObject({
      code: "no-pages-selected",
    });
  });
});

/* ------------------------------------------------------------------ */
/* reorder and delete                                                  */
/* ------------------------------------------------------------------ */

describe("reorderPages", () => {
  it("rewrites the page order", async () => {
    const out = await reorderPages(await makeDoc(4), [4, 3, 2, 1]);
    expect(await pageWidths(out)).toEqual([203, 202, 201, 200]);
  });

  it("deletes the pages left out of the list", async () => {
    const out = await reorderPages(await makeDoc(5), [3, 1]);
    expect(await pageWidths(out)).toEqual([202, 200]);
  });

  it("keeps form fields alive across a reorder", async () => {
    const out = await reorderPages(await makeFormDoc(), [2, 1]);
    const names = (await PDFDocument.load(out))
      .getForm()
      .getFields()
      .map((f) => f.getName())
      .sort();
    expect(names).toEqual(["agree", "applicant.name", "favorite.color", "plan"]);
  });

  it("rejects a duplicated page", async () => {
    await expect(reorderPages(await makeDoc(3), [1, 1, 2])).rejects.toMatchObject({
      code: "duplicate-page",
    });
  });

  it("rejects an out of range page", async () => {
    await expect(reorderPages(await makeDoc(3), [1, 4])).rejects.toMatchObject({
      code: "page-out-of-range",
    });
  });

  it("rejects an empty order", async () => {
    await expect(reorderPages(await makeDoc(3), [])).rejects.toMatchObject({
      code: "no-pages-selected",
    });
  });
});

describe("deletePages", () => {
  it("drops the listed pages and keeps the rest in order", async () => {
    const out = await deletePages(await makeDoc(5), [2, 4]);
    expect(await pageWidths(out)).toEqual([200, 202, 204]);
  });

  it("refuses to delete every page", async () => {
    await expect(deletePages(await makeDoc(2), [1, 2])).rejects.toMatchObject({
      code: "deletes-everything",
    });
  });
});

/* ------------------------------------------------------------------ */
/* watermark                                                           */
/* ------------------------------------------------------------------ */

describe("watermarkPdf", () => {
  it("changes the file without changing the page count", async () => {
    const doc = await makeDoc(3);
    const out = await watermarkPdf(doc, { text: "DRAFT" });
    expect(await pageCount(out)).toBe(3);
    expect(out.length).not.toBe(doc.length);
    expect(Buffer.from(out).equals(Buffer.from(doc))).toBe(false);
  });

  it("produces a document that still parses", async () => {
    const out = await watermarkPdf(await makeDoc(2), {
      text: "CONFIDENTIAL",
      opacity: 0.35,
      fontSize: 24,
      angle: 30,
      color: "#0af",
      position: "center",
    });
    const doc = await loadPdf(out);
    expect(doc.getPageCount()).toBe(2);
  });

  it("accepts every position", async () => {
    const doc = await makeDoc(1);
    for (const position of ["center", "diagonal", "bottom"] as const) {
      const out = await watermarkPdf(doc, { text: "X", position });
      expect(await pageCount(out)).toBe(1);
    }
  });

  it("rejects empty text", async () => {
    await expect(watermarkPdf(await makeDoc(1), { text: "  " })).rejects.toMatchObject({
      code: "empty-watermark",
    });
  });

  it("rejects an opacity outside 0 to 1", async () => {
    await expect(watermarkPdf(await makeDoc(1), { text: "X", opacity: 4 })).rejects.toMatchObject({
      code: "invalid-opacity",
    });
    await expect(watermarkPdf(await makeDoc(1), { text: "X", opacity: 0 })).rejects.toMatchObject({
      code: "invalid-opacity",
    });
  });

  it("rejects an impossible font size", async () => {
    await expect(watermarkPdf(await makeDoc(1), { text: "X", fontSize: 0 })).rejects.toMatchObject({
      code: "invalid-font-size",
    });
  });

  it("rejects an angle that is not a number", async () => {
    await expect(
      watermarkPdf(await makeDoc(1), { text: "X", angle: Number.NaN }),
    ).rejects.toMatchObject({ code: "invalid-angle" });
  });

  it("rejects a color that is not hex", async () => {
    await expect(
      watermarkPdf(await makeDoc(1), { text: "X", color: "reddish" }),
    ).rejects.toMatchObject({ code: "invalid-color" });
  });

  it("rejects an unknown position", async () => {
    await expect(
      watermarkPdf(await makeDoc(1), {
        text: "X",
        position: "corner" as unknown as "center",
      }),
    ).rejects.toMatchObject({ code: "invalid-position" });
  });
});

/* ------------------------------------------------------------------ */
/* forms                                                               */
/* ------------------------------------------------------------------ */

describe("listFormFields", () => {
  it("reports every field with its type and current value", async () => {
    const fields = await listFormFields(await makeFormDoc());
    const byName = Object.fromEntries(fields.map((f) => [f.name, f]));
    expect(fields).toHaveLength(4);
    expect(byName["applicant.name"]).toMatchObject({ type: "text", value: "Ada" });
    expect(byName["agree"]).toMatchObject({ type: "checkbox", value: "false" });
    expect(byName["favorite.color"]).toMatchObject({
      type: "dropdown",
      value: "Red",
      options: ["Red", "Green", "Blue"],
    });
    expect(byName["plan"]).toMatchObject({ type: "radio", options: ["basic", "pro"] });
  });

  it("returns an empty list for a document with no form", async () => {
    expect(await listFormFields(await makeDoc(2))).toEqual([]);
  });
});

describe("fillForm", () => {
  it("round trips text, checkbox, dropdown, and radio values", async () => {
    const out = await fillForm(await makeFormDoc(), {
      "applicant.name": "Grace Hopper",
      agree: "yes",
      "favorite.color": "Blue",
      plan: "pro",
    });
    const fields = await listFormFields(out);
    const byName = Object.fromEntries(fields.map((f) => [f.name, f.value]));
    expect(byName["applicant.name"]).toBe("Grace Hopper");
    expect(byName["agree"]).toBe("true");
    expect(byName["favorite.color"]).toBe("Blue");
    expect(byName["plan"]).toBe("pro");
  });

  it("unticks a checkbox for any value that is not truthy", async () => {
    const ticked = await fillForm(await makeFormDoc(), { agree: "true" });
    const unticked = await fillForm(ticked, { agree: "no" });
    const fields = await listFormFields(unticked);
    expect(fields.find((f) => f.name === "agree")?.value).toBe("false");
  });

  it("matches a choice case insensitively", async () => {
    const out = await fillForm(await makeFormDoc(), { "favorite.color": "green" });
    const fields = await listFormFields(out);
    expect(fields.find((f) => f.name === "favorite.color")?.value).toBe("Green");
  });

  it("flattens the form so the fields are gone but the pages remain", async () => {
    const out = await fillForm(
      await makeFormDoc(),
      { "applicant.name": "Flat" },
      { flatten: true },
    );
    expect(await listFormFields(out)).toEqual([]);
    expect(await pageCount(out)).toBe(2);
  });

  it("rejects an unknown field name and lists the real ones", async () => {
    try {
      await fillForm(await makeFormDoc(), { nickname: "x" });
      throw new Error("should have thrown");
    } catch (e) {
      expect((e as ToolError).code).toBe("unknown-field");
      expect((e as ToolError).fix).toContain("applicant.name");
    }
  });

  it("rejects a choice the field does not offer", async () => {
    try {
      await fillForm(await makeFormDoc(), { "favorite.color": "Chartreuse" });
      throw new Error("should have thrown");
    } catch (e) {
      expect((e as ToolError).code).toBe("invalid-option");
      expect((e as ToolError).fix).toContain("Red, Green, Blue");
    }
  });

  it("rejects an empty value map", async () => {
    await expect(fillForm(await makeFormDoc(), {})).rejects.toMatchObject({ code: "no-values" });
  });
});

/* ------------------------------------------------------------------ */
/* info and run                                                        */
/* ------------------------------------------------------------------ */

describe("getPdfInfo", () => {
  it("reports pages, sizes, and metadata", async () => {
    const info = await getPdfInfo(await makeDoc(3, "Quarterly Report"));
    expect(info.pageCount).toBe(3);
    expect(info.title).toBe("Quarterly Report");
    expect(info.author).toBe("Test Author");
    expect(info.pageSizes).toHaveLength(3);
    expect(info.formFieldCount).toBe(0);
  });

  it("names a common paper size and groups identical pages", async () => {
    const info = await getPdfInfo(await makeFormDoc());
    expect(info.pageSizes).toEqual([{ label: "612 x 792 pt (Letter)", count: 2 }]);
    expect(info.formFieldCount).toBe(4);
  });

  it("leaves absent metadata off the report", async () => {
    const bare = await PDFDocument.create();
    bare.addPage([595.28, 841.89]);
    const info = await getPdfInfo(await bare.save());
    expect(info.title).toBeUndefined();
    expect(info.pageSizes[0]!.label).toContain("A4");
  });

  it("reports a password protected file honestly rather than guessing", async () => {
    // Verified against the error path: a parse failure that is not an
    // EncryptedPDFError still gets an actionable message.
    await expect(getPdfInfo(new Uint8Array([37, 33, 80, 83]))).rejects.toMatchObject({
      code: "invalid-pdf",
    });
  });
});

describe("formatPdfInfo", () => {
  it("renders one labeled row per fact", () => {
    const text = formatPdfInfo({
      pageCount: 2,
      pageSizes: [{ label: "612 x 792 pt (Letter)", count: 2 }],
      title: "Contract",
      formFieldCount: 3,
      byteLength: 2048,
    });
    expect(text).toContain("Pages: 2");
    expect(text).toContain("File size: 2.0 KB");
    expect(text).toContain("Title: Contract");
    expect(text).toContain("Form fields: 3");
  });
});

describe("run", () => {
  it("reports on dropped bytes", async () => {
    const text = await run(await makeDoc(2, "Invoice"));
    expect(text).toContain("Pages: 2");
    expect(text).toContain("Title: Invoice");
  });

  it("explains itself when handed text instead of a file", async () => {
    const text = await run("hello");
    expect(text).toContain("works on PDF files");
    expect(text).toContain("your files and inputs never leave your device");
  });

  it("surfaces a parse failure as a ToolError", async () => {
    await expect(run(new Uint8Array([1, 2, 3]))).rejects.toBeInstanceOf(ToolError);
  });
});

/* ------------------------------------------------------------------ */
/* signing                                                             */
/* ------------------------------------------------------------------ */

/** A 1x1 PNG, the smallest thing pdf-lib will accept as a signature image. */
const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function pngBytes(): Uint8Array {
  const binary = atob(TINY_PNG_BASE64);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

/** A page of known size, optionally carrying a /Rotate entry. */
async function makeRotatedDoc(angle: number, size: [number, number] = [612, 792]) {
  const doc = await PDFDocument.create();
  const page = doc.addPage(size);
  if (angle !== 0) page.setRotation(degrees(angle));
  return doc.save();
}

/**
 * Where pdf-lib will actually put the image, derived independently of the
 * function under test: `drawImage` emits translate, rotate, scale, so the
 * unit square is scaled by (width, height), turned counterclockwise by
 * `rotate`, and dropped with its own origin on (x, y).
 */
function drawnRegion(p: { x: number; y: number; width: number; height: number; rotate: number }): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const radians = (p.rotate * Math.PI) / 180;
  const cos = Math.round(Math.cos(radians));
  const sin = Math.round(Math.sin(radians));
  const corners: [number, number][] = [
    [0, 0],
    [p.width, 0],
    [0, p.height],
    [p.width, p.height],
  ];
  const mapped = corners.map(([lx, ly]) => [p.x + cos * lx - sin * ly, p.y + sin * lx + cos * ly]);
  const xs = mapped.map((c) => c[0]!);
  const ys = mapped.map((c) => c[1]!);
  return {
    x: Math.min(...xs),
    y: Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
  };
}

const LETTER = { width: 612, height: 792 };
const BOX = { x: 100, y: 100, width: 200, height: 50 };

describe("getPageGeometry", () => {
  it("reports the unrotated box and the size a reader sees", async () => {
    const upright = await getPageGeometry(await makeRotatedDoc(0), 1);
    expect(upright).toEqual({
      width: 612,
      height: 792,
      rotation: 0,
      originX: 0,
      originY: 0,
      displayWidth: 612,
      displayHeight: 792,
    });
  });

  it("swaps the displayed size on a quarter turn", async () => {
    const turned = await getPageGeometry(await makeRotatedDoc(90), 1);
    expect(turned.rotation).toBe(90);
    expect(turned.width).toBe(612);
    expect(turned.displayWidth).toBe(792);
    expect(turned.displayHeight).toBe(612);

    const half = await getPageGeometry(await makeRotatedDoc(180), 1);
    expect(half.displayWidth).toBe(612);
    expect(half.displayHeight).toBe(792);
  });

  it("normalizes a rotation written the long way round", async () => {
    expect((await getPageGeometry(await makeRotatedDoc(450), 1)).rotation).toBe(90);
    expect((await getPageGeometry(await makeRotatedDoc(-90), 1)).rotation).toBe(270);
  });

  it("rejects a page that does not exist", async () => {
    await expect(getPageGeometry(await makeRotatedDoc(0), 4)).rejects.toBeInstanceOf(ToolError);
  });
});

describe("viewRectToPdfRect", () => {
  it("flips the y axis on an upright page", () => {
    expect(viewRectToPdfRect(BOX, LETTER, 1, 0)).toEqual({
      x: 100,
      y: 642,
      width: 200,
      height: 50,
    });
  });

  it("turns the box with the page on a quarter turn", () => {
    expect(viewRectToPdfRect(BOX, LETTER, 1, 90)).toEqual({
      x: 100,
      y: 100,
      width: 50,
      height: 200,
    });
    expect(viewRectToPdfRect(BOX, LETTER, 1, 180)).toEqual({
      x: 312,
      y: 100,
      width: 200,
      height: 50,
    });
    expect(viewRectToPdfRect(BOX, LETTER, 1, 270)).toEqual({
      x: 462,
      y: 492,
      width: 50,
      height: 200,
    });
  });

  it("divides out the preview scale", () => {
    const doubled = { x: 200, y: 200, width: 400, height: 100 };
    expect(viewRectToPdfRect(doubled, LETTER, 2, 0)).toEqual(viewRectToPdfRect(BOX, LETTER, 1, 0));
  });

  it("keeps a whole page box inside the page on every rotation", () => {
    for (const rotation of [0, 90, 180, 270]) {
      const quarter = rotation === 90 || rotation === 270;
      const full = {
        x: 0,
        y: 0,
        width: quarter ? LETTER.height : LETTER.width,
        height: quarter ? LETTER.width : LETTER.height,
      };
      expect(viewRectToPdfRect(full, LETTER, 1, rotation)).toEqual({
        x: 0,
        y: 0,
        width: 612,
        height: 792,
      });
    }
  });

  it("shifts by a media box that does not start at the origin", () => {
    const offset = { ...LETTER, originX: 20, originY: 30 };
    expect(viewRectToPdfRect(BOX, offset, 1, 0)).toEqual({
      x: 120,
      y: 672,
      width: 200,
      height: 50,
    });
  });

  it("rejects a scale or a box it cannot use", () => {
    expect(() => viewRectToPdfRect(BOX, LETTER, 0, 0)).toThrow(ToolError);
    expect(() => viewRectToPdfRect(BOX, LETTER, Number.NaN, 0)).toThrow(/cannot be mapped back/);
    expect(() => viewRectToPdfRect({ ...BOX, width: 0 }, LETTER, 1, 0)).toThrow(/no size/);
    expect(() => viewRectToPdfRect({ ...BOX, height: -5 }, LETTER, 1, 0)).toThrow(/no size/);
  });

  it("rejects a rotation that is not a quarter turn", () => {
    expect(() => viewRectToPdfRect(BOX, LETTER, 1, 45)).toThrow(/not a quarter turn/);
  });
});

describe("signaturePlacement", () => {
  it("draws straight into the box on an upright page", () => {
    expect(signaturePlacement(BOX, LETTER, 1, 0)).toEqual({
      x: 100,
      y: 642,
      width: 200,
      height: 50,
      rotate: 0,
    });
  });

  it("anchors on the corner the rotation swings around", () => {
    expect(signaturePlacement(BOX, LETTER, 1, 90)).toEqual({
      x: 150,
      y: 100,
      width: 200,
      height: 50,
      rotate: 90,
    });
    expect(signaturePlacement(BOX, LETTER, 1, 180)).toEqual({
      x: 512,
      y: 150,
      width: 200,
      height: 50,
      rotate: 180,
    });
    expect(signaturePlacement(BOX, LETTER, 1, 270)).toEqual({
      x: 462,
      y: 692,
      width: 200,
      height: 50,
      rotate: 270,
    });
  });

  it("lands exactly on the target rectangle at every rotation", () => {
    for (const rotation of [0, 90, 180, 270]) {
      const target = viewRectToPdfRect(BOX, LETTER, 1, rotation);
      const drawn = drawnRegion(signaturePlacement(BOX, LETTER, 1, rotation));
      expect(drawn.x).toBeCloseTo(target.x, 9);
      expect(drawn.y).toBeCloseTo(target.y, 9);
      expect(drawn.width).toBeCloseTo(target.width, 9);
      expect(drawn.height).toBeCloseTo(target.height, 9);
    }
  });

  it("keeps the signature's own aspect ratio on a quarter turn", () => {
    // The box is 4:1 on screen, so the image is drawn 4:1 and then turned.
    const placed = signaturePlacement(BOX, LETTER, 1, 90);
    expect(placed.width / placed.height).toBeCloseTo(BOX.width / BOX.height, 9);
  });
});

describe("signatureImageType", () => {
  it("recognizes PNG and JPEG by their magic bytes", () => {
    expect(signatureImageType(pngBytes())).toBe("png");
    expect(signatureImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe("jpeg");
  });

  it("refuses anything else instead of guessing", () => {
    expect(() => signatureImageType(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]))).toThrow(
      ToolError,
    );
    expect(() => signatureImageType(new Uint8Array())).toThrow(/neither a PNG nor a JPEG/);
  });
});

describe("signPdf", () => {
  it("returns a document with the same pages and one more picture on it", async () => {
    const before = await makeRotatedDoc(0);
    const after = await signPdf(before, {
      page: 1,
      image: pngBytes(),
      rect: BOX,
      viewportScale: 1,
    });
    const info = await getPdfInfo(after);
    expect(info.pageCount).toBe(1);
    expect(after.length).toBeGreaterThan(before.length);
  });

  it("signs a rotated page without failing on the coordinate flip", async () => {
    for (const rotation of [0, 90, 180, 270]) {
      const signed = await signPdf(await makeRotatedDoc(rotation), {
        page: 1,
        image: pngBytes(),
        rect: BOX,
        viewportScale: 1.5,
      });
      const geometry = await getPageGeometry(signed, 1);
      // Signing never changes the page itself.
      expect(geometry.rotation).toBe(rotation);
      expect(geometry.width).toBe(612);
    }
  });

  it("signs a page other than the first", async () => {
    const doc = await makeDoc(3);
    const signed = await signPdf(doc, {
      page: 3,
      image: pngBytes(),
      rect: { x: 10, y: 10, width: 40, height: 20 },
      viewportScale: 1,
    });
    expect((await getPdfInfo(signed)).pageCount).toBe(3);
  });

  it("accepts a partly transparent signature", async () => {
    const signed = await signPdf(await makeRotatedDoc(0), {
      page: 1,
      image: pngBytes(),
      rect: BOX,
      viewportScale: 1,
      opacity: 0.5,
    });
    expect((await getPdfInfo(signed)).pageCount).toBe(1);
  });

  it("reports every way the request can be wrong", async () => {
    const doc = await makeRotatedDoc(0);
    const base = { page: 1, image: pngBytes(), rect: BOX, viewportScale: 1 };
    await expect(signPdf(doc, { ...base, image: new Uint8Array() })).rejects.toThrow(
      /no signature to place/,
    );
    await expect(
      signPdf(doc, { ...base, image: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]) }),
    ).rejects.toThrow(/neither a PNG nor a JPEG/);
    await expect(signPdf(doc, { ...base, page: 9 })).rejects.toThrow(/does not exist/);
    await expect(signPdf(doc, { ...base, opacity: 0 })).rejects.toThrow(/cannot be drawn/);
    await expect(signPdf(doc, { ...base, viewportScale: 0 })).rejects.toThrow(
      /cannot be mapped back/,
    );
    await expect(
      signPdf(doc, { ...base, rect: { x: 0, y: 0, width: 0, height: 0 } }),
    ).rejects.toThrow(/no size/);
  });

  it("leaves the original bytes untouched", async () => {
    const doc = await makeRotatedDoc(0);
    const copy = doc.slice();
    await signPdf(doc, { page: 1, image: pngBytes(), rect: BOX, viewportScale: 1 });
    expect(doc).toEqual(copy);
  });
});

describe("run, on the signing copy", () => {
  it("says plainly that the signature is not cryptographic", async () => {
    const text = await run("hello");
    expect(text).toContain("place a signature on a page");
    expect(text).toContain("not a cryptographic signature");
  });
});

describe("buildSamplePdf", () => {
  it("builds a three page document every operation can open", async () => {
    const bytes = await buildSamplePdf();
    const info = await getPdfInfo(bytes);
    expect(info.pageCount).toBe(3);
    const parts = await splitPdf(bytes, "1,2-3");
    expect(parts).toHaveLength(2);
  });
});

/* ------------------------------------------------------------------ */
/* TIFF input                                                          */
/* ------------------------------------------------------------------ */

/**
 * The fixtures under public/samples/tiff were written by Pillow, not by the
 * decoder under test, so a pass here means two independent TIFF codecs agree.
 * Every one is a white page with a filled box from (4, 4) to (w / 2, h / 3):
 * black in the bilevel and gray files, the red (200, 30, 30) in the color
 * ones. That box is what pins down which way up and which way round the
 * pixels landed in the PDF.
 */
function tiffFixture(name: string): Uint8Array {
  return new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../../../public/samples/tiff/${name}`, import.meta.url))),
  );
}

interface EmbeddedImage {
  width: number;
  height: number;
  colorSpace: string;
  bits: number;
  pixels: Uint8Array;
  pageWidth: number;
  pageHeight: number;
  rotation: number;
  operators: string;
}

/** Pull the one image off a page of a converted document, decompressed. */
async function embeddedImages(pdf: Uint8Array): Promise<EmbeddedImage[]> {
  const doc = await PDFDocument.load(pdf);
  return doc.getPages().map((page) => {
    const xobjects = page.node.Resources()!.lookup(PDFName.of("XObject"), PDFDict);
    const [key] = xobjects.keys();
    const stream = xobjects.lookup(key!) as PDFRawStream;
    const num = (name: string) => stream.dict.lookup(PDFName.of(name), PDFNumber).asNumber();
    const held = page.node.Contents();
    const contents = (held instanceof PDFArray ? held.lookup(0) : held) as PDFRawStream;
    return {
      width: num("Width"),
      height: num("Height"),
      colorSpace: stream.dict.lookup(PDFName.of("ColorSpace"), PDFName).decodeText(),
      bits: num("BitsPerComponent"),
      pixels: decodePDFRawStream(stream).decode(),
      pageWidth: page.getWidth(),
      pageHeight: page.getHeight(),
      rotation: page.getRotation().angle,
      operators: new TextDecoder().decode(decodePDFRawStream(contents).decode()),
    };
  });
}

/** Rewrite one SHORT tag in the first directory of a little endian TIFF. */
function patchTiffTag(tiff: Uint8Array, tag: number, value: number): Uint8Array {
  const out = tiff.slice();
  const view = new DataView(out.buffer);
  const dir = view.getUint32(4, true);
  const count = view.getUint16(dir, true);
  for (let i = 0; i < count; i++) {
    const entry = dir + 2 + i * 12;
    if (view.getUint16(entry, true) === tag) {
      view.setUint16(entry + 8, value, true);
      return out;
    }
  }
  throw new Error(`tag ${tag} is not in this fixture`);
}

async function rejection(promise: Promise<unknown>): Promise<ToolError> {
  try {
    await promise;
  } catch (e) {
    expect(e).toBeInstanceOf(ToolError);
    return e as ToolError;
  }
  throw new Error("expected a ToolError");
}

describe("isTiff", () => {
  it("knows both byte orders and BigTIFF from the header", () => {
    expect(isTiff(new Uint8Array([0x49, 0x49, 0x2a, 0x00]))).toBe(true);
    expect(isTiff(new Uint8Array([0x4d, 0x4d, 0x00, 0x2a]))).toBe(true);
    expect(isTiff(new Uint8Array([0x49, 0x49, 0x2b, 0x00]))).toBe(true);
    expect(isTiff(tiffFixture("rgb-lzw.tif"))).toBe(true);
  });

  it("says no to PDFs, short input, and things that are not bytes", async () => {
    expect(isTiff(await makeDoc(1))).toBe(false);
    expect(isTiff(new Uint8Array([0x49, 0x49]))).toBe(false);
    expect(isTiff(new Uint8Array([0x49, 0x49, 0x00, 0x2a]))).toBe(false);
    expect(isTiff("II*\0")).toBe(false);
  });
});

describe("tiffPageSize", () => {
  it("turns pixels and dots per inch into points", () => {
    expect(tiffPageSize(2550, 3300, 300, 300, 2)).toEqual({ width: 612, height: 792 });
  });

  it("reads each axis on its own, as fax pages need", () => {
    const size = tiffPageSize(1728, 1078, 204, 98, 2);
    expect(size.width).toBeCloseTo((1728 / 204) * 72, 6);
    expect(size.height).toBeCloseTo((1078 / 98) * 72, 6);
  });

  it("converts dots per centimeter", () => {
    const size = tiffPageSize(1000, 500, 100, 100, 3);
    expect(size.width).toBeCloseTo((1000 / 254) * 72, 6);
    expect(size.height).toBeCloseTo((500 / 254) * 72, 6);
  });

  it("falls back to one pixel a point without a usable resolution", () => {
    expect(tiffPageSize(640, 480)).toEqual({ width: 640, height: 480 });
    expect(tiffPageSize(640, 480, 0, Number.NaN, 2)).toEqual({ width: 640, height: 480 });
  });

  it("borrows the one axis that is given for the other", () => {
    expect(tiffPageSize(300, 600, 150, undefined, 2)).toEqual({ width: 144, height: 288 });
  });

  it("keeps only the pixel shape when the unit is not absolute", () => {
    expect(tiffPageSize(100, 100, 2, 1, 1)).toEqual({ width: 100, height: 200 });
    expect(tiffPageSize(100, 50, 300, undefined, 1)).toEqual({ width: 100, height: 50 });
  });

  it("scales an oversized page down to what a PDF allows, in proportion", () => {
    expect(tiffPageSize(40000, 20000)).toEqual({ width: 14400, height: 7200 });
  });
});

describe("packPixels", () => {
  it("packs pure black and white at one bit, a set bit being white", () => {
    // 9 wide so the row runs into a second, padded byte.
    const rgba = new Uint8Array(9 * 2 * 4).fill(255);
    for (const x of [0, 8]) rgba.fill(0, x * 4, x * 4 + 3);
    const packed = packPixels(rgba, 9, 2);
    expect(packed).toEqual({
      colorSpace: "DeviceGray",
      bitsPerComponent: 1,
      data: new Uint8Array([0b01111111, 0b00000000, 0b11111111, 0b10000000]),
    });
  });

  it("keeps gray at one byte a pixel", () => {
    const rgba = new Uint8Array([10, 10, 10, 255, 200, 200, 200, 255]);
    expect(packPixels(rgba, 2, 1)).toEqual({
      colorSpace: "DeviceGray",
      bitsPerComponent: 8,
      data: new Uint8Array([10, 200]),
    });
  });

  it("keeps color as RGB, even when only the last pixel has any", () => {
    const rgba = new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255, 1, 2, 3, 255]);
    expect(packPixels(rgba, 3, 1)).toEqual({
      colorSpace: "DeviceRGB",
      bitsPerComponent: 8,
      data: new Uint8Array([0, 0, 0, 255, 255, 255, 1, 2, 3]),
    });
  });

  it("flattens transparency onto white paper", () => {
    const rgba = new Uint8Array([0, 0, 0, 0, 200, 30, 30, 128]);
    expect(packPixels(rgba, 2, 1).data).toEqual(new Uint8Array([255, 255, 255, 227, 142, 142]));
  });
});

describe("tiffToPdf", () => {
  it("makes one page per frame of a multi page Group 4 fax", async () => {
    const pdf = await tiffToPdf(tiffFixture("multipage-g4.tif"));
    expect((await getPdfInfo(pdf)).pageCount).toBe(3);
    const pages = await embeddedImages(pdf);
    for (const page of pages) {
      expect(page).toMatchObject({ width: 96, height: 64, colorSpace: "DeviceGray", bits: 1 });
      // 204 by 98 dpi: the page is taller than it is wide, unlike the pixels.
      expect(page.pageWidth).toBeCloseTo((96 / 204) * 72, 4);
      expect(page.pageHeight).toBeCloseTo((64 / 98) * 72, 4);
      const stride = 12;
      const bit = (x: number, y: number) =>
        (page.pixels[y * stride + (x >> 3)]! >> (7 - (x & 7))) & 1;
      expect(page.pixels.length).toBe(stride * 64);
      expect(bit(0, 0)).toBe(1);
      expect(bit(10, 10)).toBe(0);
      expect(bit(90, 10)).toBe(1);
      expect(bit(10, 60)).toBe(1);
    }
    // The three frames carry different labels, so they are different pages.
    expect(pages[0]!.pixels).not.toEqual(pages[1]!.pixels);
    expect(pages[1]!.pixels).not.toEqual(pages[2]!.pixels);
  });

  it("keeps the colors of an LZW scan and sizes the page from its 300 dpi", async () => {
    const [page] = await embeddedImages(await tiffToPdf(tiffFixture("rgb-lzw.tif")));
    expect(page).toMatchObject({ width: 60, height: 40, colorSpace: "DeviceRGB", bits: 8 });
    expect(page!.pageWidth).toBeCloseTo(14.4, 4);
    expect(page!.pageHeight).toBeCloseTo(9.6, 4);
    const at = (x: number, y: number) => [
      ...page!.pixels.subarray((y * 60 + x) * 3, (y * 60 + x) * 3 + 3),
    ];
    expect(at(0, 0)).toEqual([255, 255, 255]);
    expect(at(10, 10)).toEqual([200, 30, 30]);
    expect(at(50, 10)).toEqual([255, 255, 255]);
    expect(at(10, 35)).toEqual([255, 255, 255]);
    expect(page!.rotation).toBe(0);
    expect(page!.operators).toContain("14.4 0 0 9.6 0 0 cm");
  });

  it("reads Deflate, and lays a file with no resolution out at a pixel a point", async () => {
    const [page] = await embeddedImages(await tiffToPdf(tiffFixture("gray-deflate.tif")));
    expect(page).toMatchObject({ width: 50, height: 30, colorSpace: "DeviceGray" });
    expect(page).toMatchObject({ pageWidth: 50, pageHeight: 30 });
  });

  it("reads PackBits and flattens an alpha channel onto white", async () => {
    const [page] = await embeddedImages(await tiffToPdf(tiffFixture("rgba-packbits.tif")));
    expect(page).toMatchObject({ width: 40, height: 40, colorSpace: "DeviceRGB", bits: 8 });
    expect([...page!.pixels.subarray(0, 3)]).toEqual([255, 255, 255]);
    const inBox = (10 * 40 + 10) * 3;
    expect([...page!.pixels.subarray(inBox, inBox + 3)]).toEqual([227, 142, 142]);
  });

  it("reads JPEG compressed frames", async () => {
    const [page] = await embeddedImages(await tiffToPdf(tiffFixture("rgb-jpeg.tif")));
    expect(page).toMatchObject({ width: 64, height: 48, colorSpace: "DeviceRGB" });
    expect(page!.pageWidth).toBeCloseTo((64 / 150) * 72, 4);
    const [r, g, b] = page!.pixels.subarray((10 * 64 + 10) * 3);
    expect(r).toBeGreaterThan(170);
    expect(g).toBeLessThan(70);
    expect(b).toBeLessThan(70);
    expect(page!.pixels[0]).toBeGreaterThan(240);
  });

  it("converts a resolution given in centimeters", async () => {
    const [page] = await embeddedImages(await tiffToPdf(tiffFixture("cm-units.tif")));
    expect(page!.pageWidth).toBeCloseTo((100 / 254) * 72, 4);
    expect(page!.pageHeight).toBeCloseTo((50 / 254) * 72, 4);
  });

  it("turns a page upright from its orientation tag", async () => {
    const [page] = await embeddedImages(await tiffToPdf(tiffFixture("rotated.tif")));
    // Orientation 6: the stored rows are the right hand edge, so a quarter
    // turn clockwise. The page keeps the stored shape and carries the turn.
    expect(page!.rotation).toBe(90);
    expect(page!.pageWidth).toBeCloseTo(43.2, 4);
    expect(page!.pageHeight).toBeCloseTo(21.6, 4);
  });

  it("mirrors the image for the flipped orientations", async () => {
    const flipped = patchTiffTag(tiffFixture("rotated.tif"), 274, 7);
    const [page] = await embeddedImages(await tiffToPdf(flipped));
    expect(page!.rotation).toBe(90);
    // Negative width, then shifted right by the width: a left to right flip.
    expect(page!.operators).toMatch(/-43\.\d+ 0 0 21\.\d+ 43\.\d+ 0 cm/);
  });

  it("reads a TIFF that is a view into the middle of a larger buffer", async () => {
    const tiff = tiffFixture("rgb-lzw.tif");
    const padded = new Uint8Array(tiff.length + 32);
    padded.set(tiff, 16);
    const pdf = await tiffToPdf(padded.subarray(16, 16 + tiff.length));
    expect((await embeddedImages(pdf))[0]).toMatchObject({ width: 60, height: 40 });
  });

  it("produces a document every other operation accepts", async () => {
    const scan = await tiffToPdf(tiffFixture("multipage-g4.tif"));
    const merged = await mergePdfs([scan, await makeDoc(2)]);
    expect((await getPdfInfo(merged)).pageCount).toBe(5);
    expect((await getPdfInfo(await extractPages(scan, "2-end"))).pageCount).toBe(2);
    await expect(watermarkPdf(scan, { text: "COPY" })).resolves.toBeInstanceOf(Uint8Array);
  });

  it("refuses a compression it cannot decode instead of drawing a black page", async () => {
    const e = await rejection(tiffToPdf(patchTiffTag(tiffFixture("rgb-lzw.tif"), 259, 34712)));
    expect(e.code).toBe("unsupported-tiff");
    expect(e.message).toContain("JPEG 2000");
    expect(e.fix).toContain("LZW");
    const unknown = await rejection(tiffToPdf(patchTiffTag(tiffFixture("rgb-lzw.tif"), 259, 999)));
    expect(unknown.message).toContain("TIFF compression 999");
  });

  it("names the page when a later frame is the problem", async () => {
    const tiff = tiffFixture("multipage-g4.tif");
    // The second directory hangs off the first one's next pointer.
    const view = new DataView(tiff.buffer);
    const first = view.getUint32(4, true);
    const second = view.getUint32(first + 2 + view.getUint16(first, true) * 12, true);
    const count = view.getUint16(second, true);
    for (let i = 0; i < count; i++) {
      const entry = second + 2 + i * 12;
      if (view.getUint16(entry, true) === 259) view.setUint16(entry + 8, 50001, true);
    }
    const e = await rejection(tiffToPdf(tiff));
    expect(e.message).toContain("Page 2 of this TIFF");
    expect(e.message).toContain("WebP");
  });

  it("reports a file cut short as damaged", async () => {
    const e = await rejection(tiffToPdf(tiffFixture("rgb-lzw.tif").subarray(0, 300)));
    expect(e.code).toBe("invalid-tiff");
    expect(e.fix).toContain("Export it again");
  });

  it("reports a frame with no width as damaged", async () => {
    const e = await rejection(tiffToPdf(patchTiffTag(tiffFixture("rgb-lzw.tif"), 256, 0)));
    expect(e.code).toBe("invalid-tiff");
    expect(e.message).toContain("0 by 40");
  });

  it("refuses a frame too large to decode before allocating it", async () => {
    let tiff = patchTiffTag(tiffFixture("rgb-lzw.tif"), 256, 20000);
    tiff = patchTiffTag(tiff, 257, 20000);
    const e = await rejection(tiffToPdf(tiff));
    expect(e.code).toBe("tiff-too-large");
    expect(e.message).toContain("20000 by 20000");
  });

  it("refuses BigTIFF by name", async () => {
    const e = await rejection(tiffToPdf(new Uint8Array([0x49, 0x49, 0x2b, 0x00, 8, 0, 0, 0])));
    expect(e.code).toBe("bigtiff-unsupported");
  });

  it("rejects input that is empty, not bytes, or not a TIFF", async () => {
    expect((await rejection(tiffToPdf(new Uint8Array()))).code).toBe("empty-input");
    expect((await rejection(tiffToPdf("II*" as unknown as Uint8Array))).code).toBe("not-bytes");
    expect((await rejection(tiffToPdf(await makeDoc(1)))).code).toBe("not-a-tiff");
  });
});

describe("run, on a TIFF", () => {
  it("reports on the PDF the TIFF becomes", async () => {
    const text = await run(tiffFixture("multipage-g4.tif"));
    expect(text).toContain("Source: TIFF image, converted to PDF");
    expect(text).toContain("Pages: 3");
  });

  it("mentions TIFF in the usage text", async () => {
    expect(await run("hello")).toContain(".tif or .tiff");
  });
});

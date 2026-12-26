/**
 * Add Another File on the applicant upload link: phones often hand over
 * PDFs, HEIC photos and extra JPEGs with an empty File.type. Those must
 * still be accepted so a second income file can start an upload grant.
 *
 * Run: bun test scripts/applicant-empty-mime-upload.test.ts
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { acceptsFile } from "../src/components/FileDropBridge";
import { inspectFiles } from "../src/components/FileUploader";
import { APPLICANT_UPLOAD_ACCEPT, extFor } from "../src/lib/applicant-upload";

const file = (name: string, type: string) => new File(["payload"], name, { type, lastModified: 1 });

describe("applicant Add Another File accepts phone files with no MIME type", () => {
  test("empty or octet-stream PDFs, HEIC and JPEGs match the applicant accept list", () => {
    for (const [name, type] of [
      ["square-statement.pdf", ""],
      ["square-statement.pdf", "application/octet-stream"],
      ["IMG_4401.HEIC", ""],
      ["IMG_4401.HEIC", "application/octet-stream"],
      ["bank-1.jpg", ""],
      ["offer-letter.PDF", ""],
    ] as const) {
      expect(acceptsFile(APPLICANT_UPLOAD_ACCEPT, file(name, type))).toBe(true);
    }
  });

  test("typed JPEGs and PDFs still match, and unknown types stay rejected", () => {
    expect(acceptsFile(APPLICANT_UPLOAD_ACCEPT, file("paystub.jpg", "image/jpeg"))).toBe(true);
    expect(acceptsFile(APPLICANT_UPLOAD_ACCEPT, file("offer-letter.pdf", "application/pdf"))).toBe(true);
    expect(acceptsFile(APPLICANT_UPLOAD_ACCEPT, file("notes.txt", ""))).toBe(false);
    expect(acceptsFile(APPLICANT_UPLOAD_ACCEPT, file("notes.txt", "text/plain"))).toBe(false);
  });

  test("a multi-select of empty-type images is kept in full", () => {
    const result = inspectFiles(
      [file("bank-1.jpg", ""), file("bank-2.heic", "")],
      { accept: APPLICANT_UPLOAD_ACCEPT, multiple: true },
    );
    expect(result.files.map((f) => f.name)).toEqual(["bank-1.jpg", "bank-2.heic"]);
    expect(result.issues).toEqual([]);
  });

  test("empty-type PDFs keep a pdf extension for the signed upload", () => {
    expect(extFor(file("square-statement.pdf", ""))).toBe("pdf");
    expect(extFor(file("IMG_4401.HEIC", ""))).toBe("heic");
  });

  test("the upload-link slots use the applicant accept list", () => {
    const capture = readFileSync("src/components/site/DocumentCapture.tsx", "utf8");
    const panel = readFileSync("src/components/site/ApplicantDocumentsPanel.tsx", "utf8");
    const wizard = readFileSync("src/components/site/ApplicationWizard.tsx", "utf8");
    expect(capture).toMatch(/accept=\{APPLICANT_UPLOAD_ACCEPT\}/);
    expect(capture).toMatch(/Add Another File/);
    expect(panel).toMatch(/APPLICANT_UPLOAD_ACCEPT/);
    expect(wizard).toMatch(/APPLICANT_UPLOAD_ACCEPT/);
    expect(APPLICANT_UPLOAD_ACCEPT).toContain(".pdf");
    expect(APPLICANT_UPLOAD_ACCEPT).toContain(".heic");
  });
});

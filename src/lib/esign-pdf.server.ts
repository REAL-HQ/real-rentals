// Deterministic server-side PDF for completed eSign documents.
// Same inputs -> same bytes (fixed metadata dates, standard fonts).
import { PDFDocument, StandardFonts, rgb, degrees, type PDFFont, type PDFPage } from "pdf-lib";
import { isStructured, parseLayout, initialsOf, type Block } from "@/lib/agreement-layout";
import type { Adoption, Mark } from "@/lib/signature-adoption";

// Draw an adopted mark (cursive text or drawn strokes) inside a box whose
// bottom-left is (x, y). Shared by the signature line, Initial cells, and
// standalone documents stamped onto an uploaded PDF.
export async function createMarkDrawer(pdf: PDFDocument) {
  const cache: Record<string, PDFFont> = {};
  let fk = false;
  const font = async (style: string) => {
    if (cache[style]) return cache[style];
    if (!fk) { const fontkit = (await import("@pdf-lib/fontkit")).default; pdf.registerFontkit(fontkit as any); fk = true; }
    const { SIGNATURE_FONT_B64 } = await import("@/lib/signature-fonts.server");
    const b64 = (SIGNATURE_FONT_B64 as Record<string, string>)[style] ?? SIGNATURE_FONT_B64.script1;
    const bin = atob(b64); const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    cache[style] = await pdf.embedFont(bytes, { subset: true });
    return cache[style];
  };
  const ink = rgb(0.05, 0.1, 0.35);
  return async (page: PDFPage, m: Mark, x: number, y: number, w: number, h: number) => {
    if (m.method === "typed") {
      const f = await font(m.style);
      const t = clean(m.text);
      let size = h * 0.95;
      while (size > 6 && f.widthOfTextAtSize(t, size) > w) size -= 0.5;
      page.drawText(t, { x, y: y + h * 0.18, size, font: f, color: ink });
      return;
    }
    // Drawn: fit the strokes' box (aspect = width/height of the pad) into w x h.
    const bw = Math.min(w, h * m.aspect), bh = bw / m.aspect;
    const ox = x, oy = y + (h - bh) / 2;
    for (const s of m.strokes) {
      if (s.length === 1) { page.drawCircle({ x: ox + s[0][0] * bw, y: oy + (1 - s[0][1]) * bh, size: 0.7, color: ink }); continue; }
      for (let i = 1; i < s.length; i++)
        page.drawLine({ start: { x: ox + s[i - 1][0] * bw, y: oy + (1 - s[i - 1][1]) * bh }, end: { x: ox + s[i][0] * bw, y: oy + (1 - s[i][1]) * bh }, thickness: Math.max(0.8, bh / 30), color: ink, lineCap: 1 as any });
    }
  };
}

export function describeMark(m: Mark): string {
  return m.method === "typed" ? `Typed, cursive ${m.style.replace("script", "style ")}` : `Drawn (${m.strokes.length} stroke${m.strokes.length === 1 ? "" : "s"})`;
}

export type CompletedDocInput = {
  id: string;
  title: string;
  body: string;
  bodySha256: string;
  signerName: string;
  signerEmail: string | null;
  signedAt: string;
  createdAt: string | null;
  sentAt: string | null;
  viewedAt: string | null;
  ip: string | null;
  userAgent: string | null;
  authMethod: string;
  companySignerName: string;
  companySignerTitle: string | null;
  /** Adopted signature/initials; absent for agreements signed before this existed. */
  adoption?: Adoption | null;
  adoptionSha256?: string | null;
  /** Who signs: "Renter" (default, rental agreements) or "Owner" (owner agreements). */
  signerRole?: SignerRole;
};

export type SignerRole = "Renter" | "Owner";

const W = 612, H = 792, M = 60;

// Standard fonts are WinAnsi only; replace anything outside it.
function clean(s: string): string {
  return s
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\t/g, "    ")
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, "?");
}

function wrap(text: string, font: PDFFont, size: number, max: number): string[] {
  const out: string[] = [];
  for (const para of clean(text).split("\n")) {
    if (!para.trim()) { out.push(""); continue; }
    let line = "";
    for (const word of para.split(/ +/)) {
      const t = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(t, size) <= max) { line = t; continue; }
      if (line) out.push(line);
      let w = word;
      while (font.widthOfTextAtSize(w, size) > max) {
        let i = w.length;
        while (i > 1 && font.widthOfTextAtSize(w.slice(0, i), size) > max) i--;
        out.push(w.slice(0, i));
        w = w.slice(i);
      }
      line = w;
    }
    out.push(line);
  }
  return out;
}

function fmt(ts: string | null): string {
  if (!ts) return "-";
  return new Date(ts).toUTCString().replace("GMT", "UTC");
}

export async function renderCompletedPdf(d: CompletedDocInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const fixed = new Date(d.signedAt);
  pdf.setTitle(clean(d.title));
  pdf.setAuthor("REAL RENTALS");
  pdf.setProducer("REAL RENTALS eSign");
  pdf.setCreator("REAL RENTALS eSign");
  pdf.setCreationDate(fixed);
  pdf.setModificationDate(fixed);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.07, 0.07, 0.08), muted = rgb(0.45, 0.45, 0.5);

  let page: PDFPage = pdf.addPage([W, H]);
  let y = H - M;
  const footer = (p: PDFPage) =>
    p.drawText(clean(`Document ${d.id}`), { x: M, y: 30, size: 8, font, color: muted });
  footer(page);
  const ensure = (h: number) => {
    if (y - h < M) { page = pdf.addPage([W, H]); footer(page); y = H - M; }
  };
  const write = (t: string, size = 10.5, f = font, color = ink, lh = 1.45) => {
    for (const l of wrap(t, f, size, W - 2 * M)) {
      ensure(size * lh);
      page.drawText(l, { x: M, y: y - size, size, font: f, color });
      y -= size * lh;
    }
  };

  if (isStructured(d.body)) {
    // Designed agreement: signatures and initials sit where the reviewed
    // document placed them; no second signature block is appended.
    pdf.removePage(0);
    await layoutStructured(pdf, {
      title: d.title, body: d.body, footerText: `Document ${d.id}`,
      companySignerName: d.companySignerName, companySignerTitle: d.companySignerTitle,
      ...(d.signerRole && d.signerRole !== "Renter" ? { signerRole: d.signerRole } : {}),
      signed: { signerName: d.signerName, signedAt: d.signedAt, sentAt: d.sentAt, initials: initialsOf(d.signerName), adoption: d.adoption ?? null },
    });
  } else {
  write(d.title, 16, bold);
  y -= 8;
  write(d.body);
  y -= 18;
  ensure(140);
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1, color: ink });
  y -= 16;
  write("SIGNATURES", 11, bold);
  y -= 4;
  write(`Renter: /s/ ${d.signerName}`, 12, bold);
  if (d.adoption) {
    ensure(40);
    await (await createMarkDrawer(pdf))(page, d.adoption.signature, M, y - 34, 240, 30);
    y -= 38;
  }
  write(`Signed electronically ${fmt(d.signedAt)}`, 9.5, font, muted);
  y -= 6;
  write(`Company: /s/ ${d.companySignerName}`, 12, bold);
  if (d.companySignerTitle) write(d.companySignerTitle, 10.5);
  if (d.companySignerName.trim().toUpperCase() !== "REAL RENTALS") write("REAL RENTALS", 10.5);
  write("Pre-applied company countersignature", 9.5, font, muted);
  }

  // Certificate of completion
  page = pdf.addPage([W, H]); footer(page); y = H - M;
  write("Certificate of Completion", 18, bold);
  y -= 6;
  const rows: [string, string][] = [
    ["Document ID", d.id],
    ["Document title", d.title],
    ["Created", fmt(d.createdAt)],
    ["Sent", fmt(d.sentAt)],
    ["Viewed", fmt(d.viewedAt)],
    ["Signed", fmt(d.signedAt)],
    ["Signer name", d.signerName],
    ["Signer email", d.signerEmail ?? "-"],
    ["IP address", d.ip ?? "-"],
    ["Browser", d.userAgent ?? "-"],
    ["Authentication", d.authMethod === "portal" ? `Signed-in ${(d.signerRole ?? "Renter").toLowerCase()} portal session` : "Single-use emailed signing link"],
    ["Signature method", d.adoption ? `${describeMark(d.adoption.signature)}; legal name typed; explicit consent checkbox` : "Typed legal name with explicit consent checkbox"],
    ...(d.adoption ? ([
      ["Initials", describeMark(d.adoption.initials)],
      ["Acknowledgments", `${d.adoption.acks.filter(Boolean).length} of ${d.adoption.acks.length} initialed individually by the ${(d.signerRole ?? "Renter").toLowerCase()}`],
      ["Signature evidence SHA-256", d.adoptionSha256 ?? "-"],
    ] as [string, string][]) : []),
    ["Company signer", `${d.companySignerName}${d.companySignerTitle ? `, ${d.companySignerTitle}` : ""}`],
    ["Agreement text SHA-256", d.bodySha256],
  ];
  for (const [k, v] of rows) {
    ensure(30);
    page.drawText(k, { x: M, y: y - 9, size: 9, font: bold, color: muted });
    y -= 13;
    write(v, 10);
    y -= 4;
  }
  y -= 10;
  write(
    "The SHA-256 of this complete PDF file is recorded with the eSign record and can be used to verify the archived file has not changed.",
    8.5, font, muted,
  );
  return pdf.save({ useObjectStreams: false });
}

export type PreviewDocInput = {
  title: string;
  body: string;
  fingerprint: string;
  templateLabel: string;
  companySignerName: string;
  companySignerTitle: string | null;
  generatedAt: string;
  signerRole?: SignerRole;
  /** Staff read-only view of a sent document: footer text. Default is the preview footer. */
  footerText?: string;
  /** Watermark on every page. Default "PREVIEW - NOT SENT"; null for none. */
  watermark?: string | null;
};

/**
 * Pre-send preview of the exact agreement text a send would freeze.
 * Title and body are laid out with the same fonts, sizes, margins and wrapping
 * as renderCompletedPdf, so pages break identically; the signature block is
 * shown unsigned and every page carries a PREVIEW watermark.
 */
export async function renderPreviewPdf(d: PreviewDocInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const fixed = new Date(d.generatedAt);
  pdf.setTitle(clean(`PREVIEW - ${d.title}`));
  pdf.setAuthor("REAL RENTALS");
  pdf.setProducer("REAL RENTALS eSign");
  pdf.setCreator("REAL RENTALS eSign");
  pdf.setCreationDate(fixed);
  pdf.setModificationDate(fixed);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.07, 0.07, 0.08), muted = rgb(0.45, 0.45, 0.5), wm = rgb(0.82, 0.19, 0.13);

  const pages: PDFPage[] = [];
  const footerText = d.footerText ?? `PREVIEW - NOT SENT - ${d.templateLabel} - Fingerprint ${d.fingerprint.slice(0, 16)}`;
  const watermark = d.watermark === undefined ? "PREVIEW - NOT SENT" : d.watermark;
  const footer = (p: PDFPage) =>
    p.drawText(clean(footerText), { x: M, y: 30, size: 8, font, color: muted });
  const newPage = () => { const p = pdf.addPage([W, H]); pages.push(p); footer(p); return p; };
  let page: PDFPage = newPage();
  let y = H - M;
  const ensure = (h: number) => {
    if (y - h < M) { page = newPage(); y = H - M; }
  };
  const write = (t: string, size = 10.5, f = font, color = ink, lh = 1.45) => {
    for (const l of wrap(t, f, size, W - 2 * M)) {
      ensure(size * lh);
      page.drawText(l, { x: M, y: y - size, size, font: f, color });
      y -= size * lh;
    }
  };
  const field = (label: string) => {
    ensure(40);
    y -= 22;
    page.drawLine({ start: { x: M, y }, end: { x: M + 260, y }, thickness: 0.8, color: ink });
    y -= 12;
    page.drawText(clean(label), { x: M, y, size: 9, font, color: muted });
    y -= 6;
  };

  if (isStructured(d.body)) {
    pdf.removePage(0); pages.length = 0;
    const laid = await layoutStructured(pdf, {
      title: d.title, body: d.body,
      footerText,
      companySignerName: d.companySignerName, companySignerTitle: d.companySignerTitle, signed: null,
      ...(d.signerRole && d.signerRole !== "Renter" ? { signerRole: d.signerRole } : {}),
    });
    if (watermark) for (const p of laid) {
      p.drawText(watermark, { x: 120, y: 360, size: 46, font: bold, color: wm, opacity: 0.12, rotate: degrees(35) });
    }
    return pdf.save({ useObjectStreams: false });
  }

  // Identical to the completed document from here to the signature block.
  write(d.title, 16, bold);
  y -= 8;
  write(d.body);
  y -= 18;
  ensure(140);
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1, color: ink });
  y -= 16;
  write("SIGNATURES", 11, bold);
  y -= 4;
  write("Renter: (unsigned)", 12, bold);
  field("Renter signature - typed legal name with consent checkbox");
  field("Date signed");
  y -= 6;
  write(`Company: ${d.companySignerName}`, 12, bold);
  if (d.companySignerTitle) write(d.companySignerTitle, 10.5);
  write("Company countersignature is applied when the agreement is sent", 9.5, font, muted);

  if (watermark) for (const p of pages) {
    p.drawText(watermark, { x: 120, y: 360, size: 46, font: bold, color: wm, opacity: 0.12, rotate: degrees(35) });
  }
  return pdf.save({ useObjectStreams: false });
}

/** WinAnsi-safe text. Shared with standalone stamping so names survive the PDF. */
export function pdfSafeText(s: string): string {
  return clean(s);
}

/**
 * The same Certificate of Completion renderCompletedPdf appends, drawn onto
 * an existing PDF (a third-party original). Rental agreements keep calling
 * renderCompletedPdf, so their bytes do not change.
 */
export async function appendCertificateOfCompletion(
  pdf: PDFDocument,
  d: CompletedDocInput & { originalSha256?: string | null; note?: string | null },
): Promise<void> {
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.07, 0.07, 0.08), muted = rgb(0.45, 0.45, 0.5);
  let page: PDFPage = pdf.addPage([W, H]);
  let y = H - M;
  const footer = (p: PDFPage) =>
    p.drawText(clean(`Document ${d.id}`), { x: M, y: 30, size: 8, font, color: muted });
  footer(page);
  const ensure = (h: number) => {
    if (y - h < M) { page = pdf.addPage([W, H]); footer(page); y = H - M; }
  };
  const write = (t: string, size = 10.5, f = font, color = ink, lh = 1.45) => {
    for (const l of wrap(t, f, size, W - 2 * M)) {
      ensure(size * lh);
      page.drawText(l, { x: M, y: y - size, size, font: f, color });
      y -= size * lh;
    }
  };
  write("Certificate of Completion", 18, bold);
  y -= 6;
  const rows: [string, string][] = [
    ["Document ID", d.id],
    ["Document title", d.title],
    ["Created", fmt(d.createdAt)],
    ["Sent", fmt(d.sentAt)],
    ["Viewed", fmt(d.viewedAt)],
    ["Signed", fmt(d.signedAt)],
    ["Signer name", d.signerName],
    ["Signer email", d.signerEmail ?? "-"],
    ["IP address", d.ip ?? "-"],
    ["Browser", d.userAgent ?? "-"],
    ["Authentication", d.authMethod === "portal" ? "Signed-in renter portal session" : "Single-use emailed signing link"],
    ["Signature method", d.adoption ? `${describeMark(d.adoption.signature)}; legal name typed; explicit consent checkbox` : "Typed legal name with explicit consent checkbox"],
    ...(d.adoption ? ([
      ["Initials", d.adoption.initials ? describeMark(d.adoption.initials) : "Not required"],
      ["Acknowledgments", `${d.adoption.acks.filter(Boolean).length} of ${d.adoption.acks.length} initialed individually by the renter`],
      ["Signature evidence SHA-256", d.adoptionSha256 ?? "-"],
    ] as [string, string][]) : []),
    ["Company signer", `${d.companySignerName}${d.companySignerTitle ? `, ${d.companySignerTitle}` : ""}`],
    ["Agreement text SHA-256", d.bodySha256],
    ...(d.originalSha256 ? ([["Original PDF SHA-256", d.originalSha256]] as [string, string][]) : []),
  ];
  for (const [k, v] of rows) {
    ensure(30);
    page.drawText(k, { x: M, y: y - 9, size: 9, font: bold, color: muted });
    y -= 13;
    write(v, 10);
    y -= 4;
  }
  if (d.note) {
    y -= 6;
    write(d.note, 9, font, muted);
  }
  y -= 10;
  write(
    "The SHA-256 of this complete PDF file is recorded with the eSign record and can be used to verify the archived file has not changed.",
    8.5, font, muted,
  );
}

export async function sha256Hex(bytes: Uint8Array | string): Promise<string> {
  const buf = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  const d = await crypto.subtle.digest("SHA-256", buf as BufferSource);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------------------------------------------------------------- designed layout
// One layout routine for preview AND the signed copy, so the signed PDF has
// exactly the structure reviewed before sending. Only the signature/initial
// values differ (blank in preview, filled once signed).

export type SignedValues = {
  signerName: string;
  signedAt: string;
  sentAt: string | null;
  initials: string;
  adoption?: Adoption | null;
};

type LayoutOpts = {
  title: string;
  body: string;
  footerText: string;
  companySignerName: string;
  companySignerTitle: string | null;
  signed: SignedValues | null;
  /** Signature block role word; absent = "Renter" (rental output unchanged). */
  signerRole?: SignerRole;
  /**
   * Admin Documents templates (signed as standalone documents): draw a blank
   * signer block and record where the signature, printed name and date go,
   * so the standalone stamper fills exactly those boxes. Absent = unchanged.
   */
  docSig?: DocSigBlock;
};

export type DocSigBox = { type: "signature" | "name" | "date"; page: number; x: number; y: number; w: number; h: number };
export type DocSigBlock = {
  /** Signer role word, e.g. "Renter", "Owner", "Additional Driver". */
  roleLabel: string;
  /** Printed under the company line, e.g. "Version 1.0". */
  versionLabel: string;
  /** Filled by layoutStructured: the boxes the signer's marks are stamped into. */
  boxes: DocSigBox[];
};

const SM = 48; // designed-layout margin

export async function layoutStructured(pdf: PDFDocument, o: LayoutOpts): Promise<PDFPage[]> {
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ital = await pdf.embedFont(StandardFonts.HelveticaOblique);
  const ink = rgb(0.07, 0.07, 0.08), muted = rgb(0.42, 0.42, 0.46), red = rgb(0.80, 0.11, 0.11);
  const grid = rgb(0.25, 0.25, 0.27), shade = rgb(0.93, 0.93, 0.94), dark = rgb(0.22, 0.22, 0.24), white = rgb(1, 1, 1);
  const CW = W - 2 * SM;
  const BS = 9; // body size
  const pages: PDFPage[] = [];
  const newPage = () => {
    const p = pdf.addPage([W, H]);
    pages.push(p);
    p.drawText(clean(o.footerText), { x: SM, y: 26, size: 7.5, font, color: muted });
    return p;
  };
  let page = newPage();
  let y = H - SM;
  const fresh = () => y >= H - SM - 0.5;
  const ensure = (h: number) => { if (y - h < SM) { page = newPage(); y = H - SM; } };
  const text = (t: string, x: number, max: number, size: number, f: PDFFont, color = ink, lh = 1.4) => {
    for (const l of wrap(t, f, size, max)) {
      ensure(size * lh);
      page.drawText(l, { x, y: y - size, size, font: f, color });
      y -= size * lh;
    }
  };
  // Paragraph with an optional bold lead-in, wrapped as one flow.
  const rich = (lead: string | undefined, t: string, x: number, max: number, size: number, f: PDFFont) => {
    const words: { w: string; f: PDFFont }[] = [
      ...(lead ? clean(lead).split(/ +/).map((w) => ({ w, f: bold })) : []),
      ...clean(t).split(/ +/).filter(Boolean).map((w) => ({ w, f })),
    ];
    const space = font.widthOfTextAtSize(" ", size);
    let line: typeof words = [], width = 0;
    const flush = () => {
      ensure(size * 1.4);
      let cx = x;
      for (const it of line) { page.drawText(it.w, { x: cx, y: y - size, size, font: it.f, color: ink }); cx += it.f.widthOfTextAtSize(it.w, size) + space; }
      y -= size * 1.4; line = []; width = 0;
    };
    for (const it of words) {
      const ww = it.f.widthOfTextAtSize(it.w, size);
      if (line.length && width + space + ww > max) flush();
      width += (line.length ? space : 0) + ww; line.push(it);
    }
    if (line.length) flush();
  };
  const cellLines = (t: string, f: PDFFont, size: number, w: number) => (t ? wrap(t, f, size, w) : [""]);
  // Word-wrapped lines for a boxed block, with an optional bold lead-in.
  const boxLines = (lead: string | undefined, t: string, max: number, size: number) => {
    const words: { w: string; f: PDFFont }[] = [
      ...(lead ? clean(lead).split(/ +/).filter(Boolean).map((w) => ({ w, f: bold })) : []),
      ...clean(t).split(/ +/).filter(Boolean).map((w) => ({ w, f: font })),
    ];
    const space = font.widthOfTextAtSize(" ", size);
    const lines: (typeof words)[] = [];
    let line: typeof words = [], width = 0;
    for (const it of words) {
      const ww = it.f.widthOfTextAtSize(it.w, size);
      if (line.length && width + space + ww > max) { lines.push(line); line = []; width = 0; }
      width += (line.length ? space : 0) + ww; line.push(it);
    }
    if (line.length) lines.push(line);
    return lines;
  };

  const drawTable = (b: Extract<Block, { k: "table" }>) => {
    const c1 = Math.round(CW * b.frac), c2 = CW - c1, pad = 3.5, size = 8.5, lh = size * 1.32;
    const ack = b.rows.some((r) => r.initial);
    const header = () => {
      if (!b.header) return;
      const h = lh + pad * 2;
      ensure(h + lh * 2);
      page.drawRectangle({ x: SM, y: y - h, width: CW, height: h, color: dark, borderColor: grid, borderWidth: 0.6 });
      page.drawText(clean(b.header[0]), { x: SM + pad, y: y - pad - size, size, font: bold, color: white });
      page.drawText(clean(b.header[1]), { x: SM + c1 + pad, y: y - pad - size, size, font: b.header[1] && ack ? ital : bold, color: white });
      y -= h;
    };
    header();
    b.rows.forEach((r, i) => {
      const lf = b.header ? font : bold;
      const L = cellLines(r.cells[0], lf, size, c1 - pad * 2);
      const R = cellLines(r.cells[1], font, size, c2 - pad * 2);
      const minH = ack ? 26 : lh + pad * 2;
      const h = Math.max(minH, Math.max(L.length, R.length) * lh + pad * 2);
      if (y - h < SM) { page = newPage(); y = H - SM; header(); }
      const top = y;
      const fill = !b.header ? shade : ack ? white : i % 2 ? rgb(0.975, 0.975, 0.98) : white;
      page.drawRectangle({ x: SM, y: top - h, width: c1, height: h, color: b.header ? fill : shade, borderColor: grid, borderWidth: 0.6 });
      page.drawRectangle({ x: SM + c1, y: top - h, width: c2, height: h, color: fill, borderColor: grid, borderWidth: 0.6 });
      L.forEach((l, j) => page.drawText(l, { x: SM + pad, y: top - pad - size - j * lh, size, font: lf, color: ink }));
      R.forEach((l, j) => page.drawText(l, { x: SM + c1 + pad, y: top - pad - size - j * lh, size, font, color: ink }));
      if (r.initial && o.signed) {
        const idx = ackIdx;
        if (adoption) {
          const pg = page, cx = SM + pad, cy = top - h + 3, cw = c1 - pad * 2, ch = h - 6;
          if (adoption.acks[idx]) pending.push(() => drawMark(pg, adoption.initials, cx, cy, cw, Math.min(ch, 22)));
        } else {
          const it = clean(`/s/ ${o.signed.initials}`);
          page.drawText(it, { x: SM + pad + 2, y: top - h / 2 - 4, size: 10, font: bold, color: ink });
        }
      }
      if (r.initial) ackIdx++;
      y = top - h;
    });
    y -= 4;
  };

  // Documents template block: blank signer lines with recorded boxes, then the
  // company countersignature applied at send. Only runs when o.docSig is set.
  const drawDocSig = (d: DocSigBlock) => {
    const colA = Math.round(CW * 0.6), gap = 18, colB = CW - colA - gap;
    const xB = SM + colA + gap;
    ensure(4 * 42 + 40);
    const pageNo = pages.indexOf(page) + 1;
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const lineAt = (x: number, w: number, label: string) => {
      page.drawLine({ start: { x, y }, end: { x: x + w, y }, thickness: 0.7, color: ink });
      page.drawText(clean(label), { x: x + 2, y: y - 9, size: 7, font, color: muted });
    };
    y -= 32;
    lineAt(SM, colA, `${d.roleLabel} Signature`);
    d.boxes.push({ type: "signature", page: pageNo, x: r2(SM + 2), y: r2(y + 1), w: r2(Math.min(colA - 4, 260)), h: 28 });
    lineAt(xB, colB, "Date");
    d.boxes.push({ type: "date", page: pageNo, x: r2(xB + 2), y: r2(y + 2), w: r2(colB - 4), h: 14 });
    y -= 14;
    y -= 26;
    lineAt(SM, colA, `${d.roleLabel} Printed Name`);
    d.boxes.push({ type: "name", page: pageNo, x: r2(SM + 2), y: r2(y + 2), w: r2(colA - 4), h: 14 });
    page.drawText(clean(d.versionLabel), { x: xB + 2, y: y + 4, size: 9, font, color: ink });
    lineAt(xB, colB, "Document Version");
    y -= 14;
    y -= 26;
    page.drawText(clean(`/s/ ${o.companySignerName}`).slice(0, 90), { x: SM + 2, y: y + 4, size: 11, font: bold, color: ink });
    lineAt(SM, colA, "REAL RENTALS Representative Signature");
    page.drawText(clean(o.companySignerTitle ?? ""), { x: xB + 2, y: y + 4, size: 9, font, color: ink });
    lineAt(xB, colB, "Title");
    y -= 14;
    y -= 6;
    text(
      `The ${d.roleLabel.toLowerCase()} signs electronically. The signature, printed name and date are placed in the lines above when they sign, and the Certificate of Completion records the signer's name, email, date, IP address, browser and signature method. The REAL RENTALS countersignature is applied when this document is sent.`,
      SM, CW, 7.5, ital, muted,
    );
    y -= 6;
  };

  const drawSig = (agreementNumber: string) => {
    if (o.docSig) { drawDocSig(o.docSig); return; }
    const s = o.signed;
    const role = o.signerRole ?? "Renter";
    const fmtT = (ts: string | null) => (ts ? new Date(ts).toUTCString().replace("GMT", "UTC") : "");
    const colA = Math.round(CW * 0.6), gap = 18, colB = CW - colA - gap;
    const rows: [[string, string, boolean], [string, string, boolean]][] = [
      [[s ? `/s/ ${s.signerName}` : "", `${role} Signature`, true], [s ? fmtT(s.signedAt) : "", "Date & Time", false]],
      [[s ? s.signerName : "", `${role} Printed Name`, false], [agreementNumber, "Agreement Number", false]],
      [[s ? `/s/ ${o.companySignerName}` : "", "REAL RENTALS Representative Signature", true], [s ? fmtT(s.sentAt) : "", "Date & Time", false]],
      [[o.companySignerName, "Representative Printed Name", false], [o.companySignerTitle ?? "", "Title", false]],
    ];
    ensure(rows.length * 40 + 30);
    for (const pair of rows) {
      y -= 24;
      pair.forEach(([v0, label, isSig], i) => {
        let val = v0;
        const x = i ? SM + colA + gap : SM, w = i ? colB : colA;
        if (isSig && label === `${role} Signature` && adoption) {
          const pg = page, yy = y;
          pending.push(() => drawMark(pg, adoption.signature, x + 2, yy + 1, Math.min(w - 4, 260), 24));
          val = "";
        }
        if (val) page.drawText(clean(val).slice(0, 90), { x: x + 2, y: y + 4, size: isSig ? 11 : 9, font: isSig ? bold : font, color: ink });
        page.drawLine({ start: { x, y }, end: { x: x + w, y }, thickness: 0.7, color: ink });
        page.drawText(clean(label), { x: x + 2, y: y - 9, size: 7, font, color: muted });
      });
      y -= 14;
    }
    y -= 4;
    text(
      role !== "Renter"
        ? s
          ? `${role} adopted this signature${s.adoption ? ` (${describeMark(s.adoption.signature)})` : ""}, typed their legal name and gave explicit consent. Company countersignature pre-applied when the agreement was sent.`
          : `PREVIEW - ${role.toLowerCase()} signature and date are applied when the ${role.toLowerCase()} signs electronically. Company countersignature is applied when the agreement is sent.`
        : s
        ? s.adoption
          ? `Renter adopted this signature (${describeMark(s.adoption.signature)}) and initials, initialed each acknowledgment individually, typed their legal name and gave explicit consent. Company countersignature pre-applied when the agreement was sent.`
          : "Renter signed electronically by typed legal name with explicit consent; initials above are the renter's electronic initials. Company countersignature pre-applied when the agreement was sent."
        : "PREVIEW - renter signature, initials and date are applied when the renter signs electronically. Company countersignature is applied when the agreement is sent.",
      SM, CW, 7.5, ital, muted,
    );
    y -= 6;
  };

  const blocks = parseLayout(o.body);
  let sigDone = false;
  const drawMark = await createMarkDrawer(pdf);
  const adoption = o.signed?.adoption ?? null;
  let ackIdx = 0;
  const pending: (() => Promise<void>)[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    switch (b.k) {
      case "gap": y -= 4; break;
      case "page": if (!fresh()) { page = newPage(); y = H - SM; } break;
      case "title": text(b.t, SM, CW, 20, bold); break;
      case "subtitle": text(b.t, SM, CW, 10, font, muted); y -= 4; break;
      case "h2": {
        if (!fresh()) y -= 8;
        ensure(60);
        page.drawRectangle({ x: SM, y: y - 13, width: 2.6, height: 14, color: red });
        page.drawText(clean(b.t), { x: SM + 9, y: y - 11, size: 11.5, font: bold, color: ink });
        y -= 20;
        break;
      }
      case "h3": y -= 4; ensure(40); text(b.t, SM, CW, 9.5, bold); y -= 2; break;
      case "note": text(b.t, SM, CW, 8.5, ital, muted); y -= 2; break;
      case "quote": text(b.t, SM + 20, CW - 40, BS, ital); break;
      case "bullet": {
        ensure(BS * 1.4);
        page.drawCircle({ x: SM + 9, y: y - BS * 0.62, size: 1.3, color: ink });
        text(b.t, SM + 16, CW - 16, BS, font);
        break;
      }
      case "p": rich(b.lead, b.t, SM, CW, BS, font); y -= 2; break;
      case "notice":
      case "highlight": {
        // A boxed block, kept on one page. Statutory notices print at 10.5 pt
        // (Florida s. 627.7263 requires at least 10-point type).
        const notice = b.k === "notice";
        const size = notice ? 10.5 : 9.5, pad = 8, lh = size * 1.4;
        const lines = boxLines(b.lead, b.t, CW - pad * 2, size);
        const h = lines.length * lh + pad * 2;
        if (!fresh()) y -= 4;
        ensure(h + 4);
        page.drawRectangle({
          x: SM, y: y - h, width: CW, height: h, borderWidth: 0.9,
          color: notice ? rgb(0.992, 0.894, 0.902) : rgb(0.906, 0.965, 0.918),
          borderColor: notice ? rgb(0.784, 0.063, 0.180) : rgb(0.118, 0.478, 0.196),
        });
        lines.forEach((line, j) => {
          let cx = SM + pad;
          for (const it of line) {
            page.drawText(it.w, { x: cx, y: y - pad - size - j * lh + 1, size, font: it.f, color: ink });
            cx += it.f.widthOfTextAtSize(it.w, size) + font.widthOfTextAtSize(" ", size);
          }
        });
        y -= h + 6;
        break;
      }
      case "table": drawTable(b); break;
      case "sig": drawSig(b.agreementNumber); sigDone = true; break;
    }
  }
  if (!sigDone) drawSig("");
  for (const f of pending) await f();
  void o.title;
  return pages;
}

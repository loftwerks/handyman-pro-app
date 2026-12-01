/**
 * Invoice / receipt PDF generation (Phase 2).
 *
 * HAND-ROLLED, dependency-free PDF writer — deliberate choice, not a
 * shortcut. The preferred library (pdfkit) was evaluated first: its
 * runtime tree is ~20 tarballs (fontkit, linebreak, png-js, crypto-js,
 * jpeg-exif, brotli, restructure, unicode-trie, unicode-properties, …),
 * and this VM cannot run `pnpm add` (EPERM lockfile failure), so every
 * one of those would have to be vendored flat into node_modules by hand
 * and the lockfile drift documented. For an invoice that needs only
 * Helvetica text, rules and a table, that is a large, fragile surface
 * for zero functional gain. This writer emits plain PDF 1.4 with
 * uncompressed content streams (text stays greppable in the bytes, which
 * the tests rely on), standard 14 fonts only, and no images. If a later
 * phase needs logos, embedded fonts or images, that is the point to
 * vendor pdfkit properly — see the notes file.
 *
 * No email provider exists, so the PDF is generated and referenced by
 * the delivery queue (invoiceDeliveries.pdfReference); nothing here
 * sends email.
 */

export interface InvoicePdfBusiness {
  name?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
}

export interface InvoicePdfClient {
  name: string;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  zipCode?: string | null;
}

export interface InvoicePdfItem {
  description: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

export interface InvoicePdfInput {
  invoiceNumber: string;
  issuedAt: Date | string;
  dueDate?: Date | string | null;
  business: InvoicePdfBusiness;
  client: InvoicePdfClient;
  items: InvoicePdfItem[];
  subtotal: string | number;
  taxRate: string | number;
  taxAmount: string | number;
  total: string | number;
  /** Amount already paid against this invoice (0 if none). */
  amountPaid?: string | number;
  /** Stripe payment-link URL when one exists; otherwise a placeholder line. */
  paymentUrl?: string | null;
  notes?: string | null;
}

export interface ReceiptPdfInput {
  receiptNumber: string;
  issuedAt: Date | string;
  invoiceNumber: string;
  clientName: string;
  amount: string | number;
  method: string;
  invoiceTotal: string | number;
  balanceDue: string | number;
}

// ---------------------------------------------------------------------------
// Minimal PDF 1.4 writer (ASCII only, uncompressed streams, Helvetica).
// ---------------------------------------------------------------------------

/**
 * Phase 10B: PdfDoc + helpers are exported for the bid-packet PDF
 * (server/bidForms.ts) — same hand-rolled writer, no new dependency.
 */
export const PDF_PAGE_W = 612;
export const PDF_PAGE_H = 792;
export const PDF_MARGIN = 48;
const PAGE_W = PDF_PAGE_W;
const PAGE_H = PDF_PAGE_H;
const MARGIN = PDF_MARGIN;

function escapePdfText(value: string): string {
  return value
    .replace(/[^\x20-\x7E]/g, "?")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

export function formatMoney(value: string | number): string {
  const n = typeof value === "string" ? parseFloat(value) : value;
  const safe = Number.isNaN(n) ? 0 : n;
  return `$${safe.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatDate(value: Date | string | null | undefined): string {
  if (!value) return "—";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
}

/** Greedy word wrap to a max character count per line. */
export function wrapText(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length > maxChars && current) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [""];
}

export class PdfDoc {
  private pages: string[][] = [[]];
  private y = PAGE_H - MARGIN;

  /** Current baseline y (points from bottom). */
  get cursorY(): number {
    return this.y;
  }

  private ops(): string[] {
    return this.pages[this.pages.length - 1];
  }

  /** Start a new page; returns the fresh top y. */
  newPage(): number {
    this.pages.push([]);
    this.y = PAGE_H - MARGIN;
    return this.y;
  }

  /** Ensure at least `needed` points of vertical room, else new page. */
  ensureRoom(needed: number): void {
    if (this.y - needed < MARGIN) this.newPage();
  }

  text(x: number, y: number, size: number, bold: boolean, value: string): void {
    this.ops().push(
      `BT /${bold ? "F2" : "F1"} ${size} Tf ${x.toFixed(1)} ${y.toFixed(1)} Td (${escapePdfText(value)}) Tj ET`,
    );
  }

  /** One line of text at the cursor, advancing by `leading`. */
  line(x: number, size: number, bold: boolean, value: string, leading = 15): void {
    this.text(x, this.y, size, bold, value);
    this.y -= leading;
  }

  /** Wrapped paragraph at x, advancing past all lines. */
  paragraph(x: number, size: number, bold: boolean, value: string, maxChars: number, leading = 14): void {
    for (const part of wrapText(value, maxChars)) {
      this.ensureRoom(leading + 4);
      this.line(x, size, bold, part, leading);
    }
  }

  rule(y?: number): void {
    const at = y ?? this.y;
    this.ops().push(`0.5 w 0.4 0.4 0.4 RG ${MARGIN} ${at.toFixed(1)} m ${PAGE_W - MARGIN} ${at.toFixed(1)} l S`);
  }

  move(dy: number): void {
    this.y -= dy;
  }

  toBuffer(): Buffer {
    // Object ids: 1 catalog, 2 pages, 3 Helvetica, 4 Helvetica-Bold,
    // then per page: page object + content object.
    const pageCount = this.pages.length;
    const pageObjIds: number[] = [];
    const contentObjIds: number[] = [];
    for (let i = 0; i < pageCount; i++) {
      pageObjIds.push(5 + i * 2);
      contentObjIds.push(6 + i * 2);
    }
    const totalObjects = 4 + pageCount * 2;

    const objects: string[] = [];
    objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
    objects[2] =
      `<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageCount} >>`;
    objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
    objects[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>";
    for (let i = 0; i < pageCount; i++) {
      objects[pageObjIds[i]] =
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
        `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjIds[i]} 0 R >>`;
      const stream = this.pages[i].join("\n");
      objects[contentObjIds[i]] =
        `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`;
    }

    let out = "%PDF-1.4\n";
    const offsets: number[] = [0];
    for (let id = 1; id <= totalObjects; id++) {
      offsets[id] = Buffer.byteLength(out, "latin1");
      out += `${id} 0 obj\n${objects[id]}\nendobj\n`;
    }
    const xrefPos = Buffer.byteLength(out, "latin1");
    out += `xref\n0 ${totalObjects + 1}\n0000000000 65535 f \n`;
    for (let id = 1; id <= totalObjects; id++) {
      out += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
    }
    out += `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
    return Buffer.from(out, "latin1");
  }
}

function clientAddressLines(client: InvoicePdfClient): string[] {
  const lines: string[] = [client.name];
  if (client.address) lines.push(client.address);
  const cityLine = [client.city, client.state, client.zipCode].filter(Boolean).join(", ");
  if (cityLine) lines.push(cityLine);
  if (client.email) lines.push(client.email);
  return lines;
}

// ---------------------------------------------------------------------------
// Invoice PDF
// ---------------------------------------------------------------------------

export function generateInvoicePdf(input: InvoicePdfInput): Buffer {
  const doc = new PdfDoc();
  const businessName = input.business.name || "HandyPro";
  const amountPaid = parseFloat(String(input.amountPaid ?? "0")) || 0;
  const total = parseFloat(String(input.total)) || 0;
  const balanceDue = Math.max(0, Math.round((total - amountPaid) * 100) / 100);

  // Header: business block left, INVOICE title right.
  doc.line(MARGIN, 18, true, businessName, 22);
  if (input.business.address) doc.paragraph(MARGIN, 10, false, input.business.address, 60, 13);
  if (input.business.phone) doc.line(MARGIN, 10, false, input.business.phone, 13);
  if (input.business.email) doc.line(MARGIN, 10, false, input.business.email, 13);
  doc.text(430, PAGE_H - MARGIN - 4, 22, true, "INVOICE");
  doc.text(430, PAGE_H - MARGIN - 26, 11, false, input.invoiceNumber);
  doc.move(10);
  doc.rule();
  doc.move(18);

  // Bill-to + dates.
  doc.line(MARGIN, 11, true, "Bill To", 15);
  for (const lineText of clientAddressLines(input.client)) {
    doc.line(MARGIN, 10, false, lineText, 13);
  }
  const metaY = doc.cursorY + (clientAddressLines(input.client).length + 1) * 13 + 2;
  doc.text(360, metaY, 10, true, "Invoice Date:");
  doc.text(450, metaY, 10, false, formatDate(input.issuedAt));
  doc.text(360, metaY - 14, 10, true, "Due Date:");
  doc.text(450, metaY - 14, 10, false, formatDate(input.dueDate));
  doc.text(360, metaY - 28, 10, true, "Balance Due:");
  doc.text(450, metaY - 28, 10, true, formatMoney(balanceDue));
  doc.move(24);

  // Items table.
  const drawTableHeader = () => {
    doc.line(MARGIN, 10, true, "Description", 14);
    doc.text(380, doc.cursorY + 14, 10, true, "Qty");
    doc.text(425, doc.cursorY + 14, 10, true, "Unit Price");
    doc.text(505, doc.cursorY + 14, 10, true, "Amount");
    doc.rule(doc.cursorY + 4);
    doc.move(6);
  };
  doc.ensureRoom(60);
  drawTableHeader();
  const items = input.items.length > 0 ? input.items : [];
  if (items.length === 0) {
    doc.line(MARGIN, 10, false, "No line items.", 14);
  }
  for (const item of items) {
    const descLines = wrapText(item.description, 58);
    const rowHeight = descLines.length * 13 + 4;
    doc.ensureRoom(rowHeight + 6);
    const rowTop = doc.cursorY;
    descLines.forEach((part, idx) => {
      doc.text(MARGIN, rowTop - idx * 13, 10, false, part);
    });
    doc.text(380, rowTop, 10, false, String(item.quantity));
    doc.text(425, rowTop, 10, false, formatMoney(item.unitPrice));
    doc.text(505, rowTop, 10, false, formatMoney(item.total));
    doc.move(rowHeight);
  }
  doc.move(4);
  doc.rule();
  doc.move(16);

  // Totals.
  const totalRow = (label: string, value: string, bold = false, size = 11) => {
    doc.text(400, doc.cursorY, size, bold, label);
    doc.text(505, doc.cursorY, size, bold, value);
    doc.move(16);
  };
  totalRow("Subtotal", formatMoney(input.subtotal));
  if (parseFloat(String(input.taxAmount)) > 0) {
    totalRow(`Tax (${input.taxRate}%)`, formatMoney(input.taxAmount));
  }
  totalRow("Total", formatMoney(input.total), true, 13);
  if (amountPaid > 0) {
    totalRow("Amount Paid", formatMoney(amountPaid));
    totalRow("Balance Due", formatMoney(balanceDue), true, 13);
  }
  doc.move(10);

  // Payment link: real URL when a Stripe session exists, honest placeholder otherwise.
  doc.line(MARGIN, 11, true, "Payment", 15);
  if (input.paymentUrl) {
    doc.paragraph(MARGIN, 10, false, `Pay online: ${input.paymentUrl}`, 95, 13);
  } else {
    doc.paragraph(
      MARGIN,
      10,
      false,
      "Online payment link not yet available for this invoice. Please contact the business to arrange payment.",
      95,
      13,
    );
  }
  doc.move(8);

  if (input.notes) {
    doc.line(MARGIN, 11, true, "Notes", 15);
    doc.paragraph(MARGIN, 10, false, input.notes, 95, 13);
    doc.move(8);
  }

  doc.move(12);
  doc.line(MARGIN, 10, false, "Thank you for your business.", 13);

  return doc.toBuffer();
}

// ---------------------------------------------------------------------------
// Receipt PDF
// ---------------------------------------------------------------------------

export function generateReceiptPdf(input: ReceiptPdfInput): Buffer {
  const doc = new PdfDoc();
  doc.line(MARGIN, 18, true, "Payment Receipt", 24);
  doc.text(430, PAGE_H - MARGIN - 4, 14, true, input.receiptNumber);
  doc.move(8);
  doc.rule();
  doc.move(18);

  const row = (label: string, value: string) => {
    doc.text(MARGIN, doc.cursorY, 11, true, label);
    doc.text(200, doc.cursorY, 11, false, value);
    doc.move(18);
  };
  row("Receipt:", input.receiptNumber);
  row("Date:", formatDate(input.issuedAt));
  row("Invoice:", input.invoiceNumber);
  row("Received from:", input.clientName);
  row("Payment method:", input.method);
  row("Amount received:", formatMoney(input.amount));
  row("Invoice total:", formatMoney(input.invoiceTotal));
  row("Balance due:", formatMoney(input.balanceDue));
  doc.move(12);
  doc.line(MARGIN, 10, false, "Thank you for your payment.", 13);

  return doc.toBuffer();
}

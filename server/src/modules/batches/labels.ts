import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import type { Writable } from "node:stream";

export interface LabelItem {
  url: string;
  seq: number;
}

export interface LabelSheetOptions {
  appName: string;
  productName: string;
  batchNumber: string;
}

const MM = 72 / 25.4;
const PAGE = { width: 210 * MM, height: 297 * MM }; // A4
const MARGIN = 10 * MM;
const COLS = 5;
const ROWS = 7;

/** Draws a QR code as vector squares, which is fast and prints sharply at any size. */
function drawQr(doc: PDFKit.PDFDocument, text: string, x: number, y: number, size: number) {
  const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
  const n = qr.modules.size;
  const quiet = 2;
  const cell = size / (n + quiet * 2);
  doc.save().fillColor("black");
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.modules.get(r, c)) doc.rect(x + (c + quiet) * cell, y + (r + quiet) * cell, cell, cell);
    }
  }
  doc.fill().restore();
}

/** Streams an A4 sheet of 35 cut-out labels per page. */
export function writeLabelSheet(out: Writable, items: LabelItem[], opts: LabelSheetOptions) {
  const doc = new PDFDocument({ size: [PAGE.width, PAGE.height], margin: 0, autoFirstPage: false });
  doc.info.Title = `${opts.productName} - batch ${opts.batchNumber}`;
  doc.info.Creator = opts.appName;
  doc.pipe(out);

  const cellW = (PAGE.width - MARGIN * 2) / COLS;
  const cellH = (PAGE.height - MARGIN * 2) / ROWS;
  const qrSize = Math.min(cellW, cellH) - 12 * MM;

  items.forEach((item, i) => {
    const slot = i % (COLS * ROWS);
    if (slot === 0) doc.addPage();
    const col = slot % COLS;
    const row = Math.floor(slot / COLS);
    const x = MARGIN + col * cellW;
    const y = MARGIN + row * cellH;
    doc.save().lineWidth(0.3).strokeColor("#bbbbbb").dash(2, { space: 2 }).rect(x, y, cellW, cellH).stroke().restore();
    drawQr(doc, item.url, x + (cellW - qrSize) / 2, y + 3 * MM, qrSize);
    doc
      .fontSize(6.5)
      .fillColor("#111111")
      .text(`Scan to verify · ${opts.appName}`, x, y + qrSize + 4 * MM, { width: cellW, align: "center" })
      .fillColor("#555555")
      .text(`${opts.batchNumber} · #${item.seq}`, { width: cellW, align: "center" });
  });
  if (items.length === 0) doc.addPage().text("No units in this batch.");
  doc.end();
}

/* =====================================================================================
   JAISWAL & ASSOCIATES — Branded PDF Builder (pure vanilla JS, no external library)
   Tax & GST Consultancy • GT Road, Padav Gopiganj, beside INDUSIND Bank • 9140000950
   ===================================================================================== */
/* JNA_LOGO_B64 hata diya — ab J&A vector monogram draw hota hai (transparent background) */
const JNA_BRAND = {
  name: "JAISWAL & ASSOCIATES",
  tag: "Tax & GST Consultancy",
  mobile: "9140000950",
  address: "GT Road, Padav, Gopiganj, Dist. Bhadohi (UP) — Beside INDUSIND Bank",
  shortAddr: "GT Road, Padav Gopiganj, beside INDUSIND Bank"
};

/* ---------- PDF writer ---------- */
class JnaPdf {
  constructor(opts) {
    this.W = (opts && opts.width) || 595.28;   // A4 portrait
    this.H = (opts && opts.height) || 841.89;
    this.cur = [];
    this.images = [];   // {name,w,h,data}
    this.pages = [];    // [{content:[ops]}]
  }
  n(v) { return String(Math.round(v * 1000) / 1000); }
  op(s) { this.cur.push(s); }
  setFill(r, g, b) { this.op(`${this.n(r)} ${this.n(g)} ${this.n(b)} rg`); }
  setStroke(r, g, b) { this.op(`${this.n(r)} ${this.n(g)} ${this.n(b)} RG`); }
  setLineWidth(w) { this.op(`${this.n(w)} w`); }
  rect(x, y, w, h, mode) { this.op(`${this.n(x)} ${this.n(y)} ${this.n(w)} ${this.n(h)} re ${mode || 'F'}`); }
  line(x1, y1, x2, y2) { this.op(`${this.n(x1)} ${this.n(y1)} m ${this.n(x2)} ${this.n(y2)} l S`); }
  roundRect(x, y, w, h, r, mode) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    const k = 0.5523 * r;
    this.op(`${this.n(x + r)} ${this.n(y)} m`);
    this.op(`${this.n(x + w - r)} ${this.n(y)} l`);
    this.op(`${this.n(x + w - r + k)} ${this.n(y)} ${this.n(x + w)} ${this.n(y + r - k)} ${this.n(x + w)} ${this.n(y + r)} c`);
    this.op(`${this.n(x + w)} ${this.n(y + h - r)} l`);
    this.op(`${this.n(x + w)} ${this.n(y + h - r + k)} ${this.n(x + w - r + k)} ${this.n(y + h)} ${this.n(x + w - r)} ${this.n(y + h)} c`);
    this.op(`${this.n(x + r)} ${this.n(y + h)} l`);
    this.op(`${this.n(x + r - k)} ${this.n(y + h)} ${this.n(x)} ${this.n(y + h - r + k)} ${this.n(x)} ${this.n(y + h - r)} c`);
    this.op(`${this.n(x)} ${this.n(y + r)} l`);
    this.op(`${this.n(x)} ${this.n(y + r - k)} ${this.n(x + r - k)} ${this.n(y)} ${this.n(x + r)} ${this.n(y)} c`);
    this.op(mode || 'F');
  }
  qr(x, y, sizePt, text) {
    if (typeof generateQrMatrix !== "function") return false;
    const mat = generateQrMatrix(text);
    if (!mat) return false;
    const quiet = 2;
    const total = mat.size + quiet * 2;
    const cell = sizePt / total;
    this.setFill(1, 1, 1);
    this.rect(x, y, sizePt, sizePt, "F");
    this.setFill(0.05, 0.08, 0.16);
    for (let r = 0; r < mat.size; r++) {
      let c = 0;
      while (c < mat.size) {
        if (!mat.modules[r * mat.size + c]) { c++; continue; }
        let run = 1;
        while (c + run < mat.size && mat.modules[r * mat.size + c + run]) run++;
        const px = x + (c + quiet) * cell;
        const py = y + sizePt - (r + quiet + 1) * cell;
        this.rect(px, py, run * cell + 0.05, cell + 0.05, "F");
        c += run;
      }
    }
    return true;
  }
  clean(s) {
    return String(s === null || s === undefined ? "" : s)
      .replace(/[\u0080-\u009F]/g, "")
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2013\u2014]/g, "-")
      .replace(/\u20B9/g, "Rs.")
      .replace(/[\u2022\u00B7\u25CF\u25AA]/g, "-")
      .replace(/\u00A0/g, " ")
      .replace(/[^\u0000-\u00FF]/g, "");
  }
  esc(s) { return this.clean(s).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)"); }
  textWidth(str, size, bold) {
    const s = this.clean(str);
    const T = bold
      ? { " ": 278, "!": 333, '"': 474, "#": 556, "$": 556, "%": 889, "&": 722, "'": 238, "(": 333, ")": 333, "*": 389, "+": 584, ",": 278, "-": 333, ".": 278, "/": 278, ":": 333, ";": 333, "<": 584, "=": 584, ">": 584, "?": 611, "@": 975, "[": 333, "]": 333, "^": 584, "_": 556, "`": 333, "{": 389, "|": 280, "}": 389, "~": 584 }
      : { " ": 278, "!": 278, '"': 355, "#": 556, "$": 556, "%": 889, "&": 667, "'": 191, "(": 333, ")": 333, "*": 389, "+": 584, ",": 278, "-": 333, ".": 278, "/": 278, ":": 278, ";": 278, "<": 584, "=": 584, ">": 584, "?": 556, "@": 1015, "[": 278, "]": 278, "^": 469, "_": 556, "`": 333, "{": 334, "|": 260, "}": 334, "~": 584 };
    let total = 0;
    for (const ch of s) {
      if (ch >= "0" && ch <= "9") total += 556;
      else if (T[ch] !== undefined) total += T[ch];
      else if (ch >= "A" && ch <= "Z") total += bold ? 722 : 667;
      else if (ch >= "a" && ch <= "z") total += bold ? 556 : 500;
      else total += 556;
    }
    return total * size / 1000;
  }
  text(str, x, y, size, opts) {
    opts = opts || {};
    const bold = !!opts.bold;
    const s = this.esc(str);
    if (!s) return;
    let xx = x;
    if (opts.align === "center") xx = x - this.textWidth(str, size, bold) / 2;
    else if (opts.align === "right") xx = x - this.textWidth(str, size, bold);
    if (opts.color) this.setFill(opts.color[0], opts.color[1], opts.color[2]);
    if (opts.spacing) this.op(`${this.n(opts.spacing)} Tc`);
    this.op(`BT /${bold ? "F2" : "F1"} ${this.n(size)} Tf ${this.n(xx)} ${this.n(y)} Td (${s}) Tj ET`);
    if (opts.spacing) this.op(`0 Tc`);
  }
  textLines(lines, x, y, size, opts) {
    opts = opts || {};
    const lh = opts.lineHeight || size * 1.32;
    (lines || []).forEach((l, i) => this.text(l, x, y - i * lh, size, opts));
    return lines.length ? y - (lines.length - 1) * lh : y;
  }
  wrap(str, maxW, size, bold) {
    const words = this.clean(str).split(/\s+/).filter(Boolean);
    const lines = []; let curLine = "";
    words.forEach(w => {
      const t = curLine ? curLine + " " + w : w;
      if (this.textWidth(t, size, bold) > maxW && curLine) { lines.push(curLine); curLine = w; }
      else curLine = t;
    });
    if (curLine) lines.push(curLine);
    return lines;
  }
  /* commit current ops as a page, start a new (white) page */
  newPage(blank) {
    this.finish();
    this.cur = blank ? [] : ["q 1 1 1 rg 0 0 " + this.n(this.W) + " " + this.n(this.H) + " re f Q"];
  }
  /* commit whatever is being drawn as a page */
  finish() {
    if (this.cur.length) { this.pages.push({ content: this.cur.slice() }); this.cur = []; }
  }
  drawImage(img, x, y, w, h) {
    this.op(`q ${this.n(w)} 0 0 ${this.n(h)} ${this.n(x)} ${this.n(y)} cm /${img.name} Do Q`);
  }
  addJpeg(dataB64, w, h, name) {
    const bin = atob(dataB64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const img = { name: name || ("Im" + (this.images.length + 1)), w, h, data: bytes };
    this.images.push(img);
    return img;
  }
  /* run fn while drawing into an existing committed page (for footers / stamps) */
  drawOnPage(index, fn) {
    const saved = this.cur;
    this.cur = this.pages[index].content;
    fn();
    this.cur = saved;
  }
  build(meta) {
    this.finish();
    // Single-byte WinAnsi / Latin-1 encoder matching /WinAnsiEncoding (prevents UTF-8 mojibake for \u00A1-\u00FF)
    const enc = {
      encode(str) {
        const s = String(str || "");
        const out = new Uint8Array(s.length);
        for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xFF;
        return out;
      }
    };
    const streams = this.pages.map(p => enc.encode(p.content.join("\n")));
    const NIMG = this.images.length;
    const firstPageObj = 5 + NIMG;
    const pageObjNums = [], contentObjNums = [];
    let n = 4 + NIMG;
    this.pages.forEach(() => { n++; pageObjNums.push(n); n++; contentObjNums.push(n); });

    const objs = [];
    objs[1] = enc.encode(`<< /Type /Catalog /Pages 2 0 R >>`);
    objs[2] = enc.encode(`<< /Type /Pages /Kids [${pageObjNums.map(p => p + " 0 R").join(" ")}] /Count ${pageObjNums.length} >>`);
    objs[3] = enc.encode("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    objs[4] = enc.encode("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    this.images.forEach((img, k) => {
      const head = enc.encode(`<< /Type /XObject /Subtype /Image /Width ${img.w} /Height ${img.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.data.length} >>\nstream\n`);
      const tail = enc.encode("\nendstream");
      const body = new Uint8Array(head.length + img.data.length + tail.length);
      body.set(head, 0); body.set(img.data, head.length); body.set(tail, head.length + img.data.length);
      objs[5 + k] = body;
    });
    const xobj = this.images.map((img, k) => `/${img.name} ${5 + k} 0 R`).join(" ");
    this.pages.forEach((p, k) => {
      const stream = streams[k];
      objs[pageObjNums[k]] = enc.encode(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.n(this.W)} ${this.n(this.H)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << ${xobj} >> >> /Contents ${contentObjNums[k]} 0 R >>`);
      const cHead = enc.encode(`<< /Length ${stream.length} >>\nstream\n`);
      const cTail = enc.encode("\nendstream");
      const cb = new Uint8Array(cHead.length + stream.length + cTail.length);
      cb.set(cHead, 0); cb.set(stream, cHead.length); cb.set(cTail, cHead.length + stream.length);
      objs[contentObjNums[k]] = cb;
    });

    const maxObj = objs.length - 1;
    const infoNum = maxObj + 1;
    const parts = [];
    const header = enc.encode("%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n");
    parts.push(header);
    let total = header.length;
    const offsets = [];
    for (let k = 1; k <= maxObj; k++) {
      offsets[k] = total;
      const h = enc.encode(`${k} 0 obj\n`), t = enc.encode("\nendobj\n");
      const body = objs[k] || enc.encode("null");
      parts.push(h, body, t);
      total += h.length + body.length + t.length;
    }
    offsets[infoNum] = total;
    const info = enc.encode(`<< /Title (${this.esc((meta && meta.title) || "Jaiswal & Associates")}) /Author (${this.esc(JNA_BRAND.name)}) /Creator (Jaiswal & Associates GST Web App) /Producer (JNA PDF Engine 1.0) /CreationDate (D:${(meta && meta.date) || new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14)}) >>`);
    const ih = enc.encode(`${infoNum} 0 obj\n`), it = enc.encode("\nendobj\n");
    parts.push(ih, info, it);
    total += ih.length + info.length + it.length;

    const xrefPos = total;
    let xref = `xref\n0 ${infoNum + 1}\n0000000000 65535 f \n`;
    for (let k = 1; k <= infoNum; k++) xref += String(offsets[k] || 0).padStart(10, "0") + " 00000 n \n";
    xref += `trailer\n<< /Size ${infoNum + 1} /Root 1 0 R /Info ${infoNum} 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
    parts.push(enc.encode(xref));

    let len = 0; parts.forEach(p => len += p.length);
    const out = new Uint8Array(len);
    let pos = 0; parts.forEach(ch => { out.set(ch, pos); pos += ch.length; });
    return out;
  }
}

/* =====================================================================================
   REPORT: Etsy Order-Wise Sales & GST Reconciliation (branded)
   opts = { client, firm, gstin, orders[], fees{}, rcmBase, rcm18, monthsLabel, fileName }
   ===================================================================================== */

function buildFeeReceiptPdf(item) {
  const doc = new JnaPdf(); const W=doc.W, H=doc.H, M=36, CW=W-2*M;
  const NAVY=[0.08,0.16,0.29], BLUE=[0.16,0.35,0.62], GOLD=[0.82,0.64,0.31], SOFT=[0.94,0.96,0.98], LINE=[0.82,0.86,0.91], MUTED=[0.38,0.43,0.51];
  doc.newPage();
  doc.setFill(...NAVY); doc.rect(0,H-112,W,112,'F');
  doc.setStroke(...GOLD); doc.setLineWidth(1.6); doc.roundRect(M+1,H-80,58,58,29,'S'); doc.setLineWidth(.7); doc.roundRect(M+5.5,H-75.5,49,49,24.5,'S');
  doc.text('J&A',M+30,H-57.5,19,{bold:true,color:[1,1,1],align:'center'});
  const tx=M+80;
  doc.text(JNA_BRAND.name,tx,H-38,16,{bold:true,color:[1,1,1]});
  doc.text(JNA_BRAND.tag,tx,H-53,8.4,{color:[.8,.85,.93]});
  doc.text('Mob: '+JNA_BRAND.mobile,tx,H-68,8.4,{color:[.8,.85,.93]});
  doc.text('GT Road, Padav Gopiganj',W-M,H-38,8.4,{align:'right',bold:true,color:[1,1,1]});
  doc.text('Beside INDUSIND Bank',W-M,H-53,8,{align:'right',color:[.87,.91,.96]});
  doc.text('Dist. Bhadohi, Uttar Pradesh',W-M,H-68,7.5,{align:'right',color:[.7,.78,.89]});
  doc.setFill(...SOFT); doc.rect(M,H-147,CW,24,'F'); doc.setStroke(...LINE); doc.setLineWidth(.6); doc.rect(M,H-147,CW,24,'S'); doc.setFill(...BLUE); doc.rect(M,H-147,3,24,'F');
  doc.text('FEE PAYMENT RECEIPT',M+12,H-137,10,{bold:true,color:NAVY,spacing:.25});
  doc.text(String(item.date||''),W-M-10,H-137,8.5,{align:'right',bold:true,color:BLUE});
  let y=H-181;
  doc.setFill(...SOFT); doc.roundRect(M,y-94,CW,104,8,'F');
  doc.text('RECEIPT NO.',M+16,y-10,7.2,{bold:true,color:MUTED,spacing:.4}); doc.text(item.receiptNo||'-',M+16,y-27,12,{bold:true,color:NAVY});
  doc.text('CLIENT',M+16,y-48,7.2,{bold:true,color:MUTED,spacing:.4}); doc.text(item.client||'-',M+16,y-65,11,{bold:true,color:NAVY});
  doc.text('FIRM / BUSINESS',W-M-16,y-48,7.2,{bold:true,color:MUTED,spacing:.4,align:'right'}); doc.text(item.firm||'-',W-M-16,y-65,9,{bold:true,color:NAVY,align:'right'});
  y-=128;
  const rows=[['Payment Date',item.date||'-'],['Fee / Service Period',(item.remarks||((item.months||'')+' Month')).trim()||'-'],['Payment Mode',item.mode||'-'],['Paid Till (PT Date)',item.newPtDate||'-']];
  rows.forEach((r,i)=>{doc.setStroke(...LINE);doc.setLineWidth(.45);doc.line(M,y-6,W-M,y-6);doc.text(r[0].toUpperCase(),M+8,y-23,7.1,{bold:true,color:MUTED,spacing:.3});doc.text(r[1],W-M-8,y-23,9.4,{bold:true,color:NAVY,align:'right'});y-=39;});
  doc.setFill(...NAVY); doc.roundRect(M,y-51,CW,38,7,'F'); doc.text('AMOUNT RECEIVED',M+14,y-37,8.3,{bold:true,color:[1,1,1],spacing:.3}); doc.text('Rs. '+Number(item.amount||0).toLocaleString('en-IN'),W-M-14,y-39,15,{bold:true,color:[1,1,1],align:'right'});
  y-=96; doc.text('Payment received with thanks.',W/2,y,9.5,{align:'center',bold:true,color:BLUE});
  doc.setStroke(...LINE); doc.setLineWidth(.6); doc.line(M,44,W-M,44);
  doc.text('Computer generated fee payment receipt.',M,33,7,{color:MUTED});
  doc.text(JNA_BRAND.name+'  |  '+JNA_BRAND.mobile+'  |  '+JNA_BRAND.shortAddr,W/2,22,6.5,{align:'center',color:MUTED});
  return new Blob([doc.build({title:'Fee Payment Receipt '+(item.receiptNo||'')})],{type:'application/pdf'});
}

function buildEtsyPdfReport(opts) {
  const doc = new JnaPdf();
  const W = doc.W, H = doc.H;
  const M = 34;
  const CW = W - M * 2;

  const NAVY = [0.07, 0.15, 0.36], BLUE = [0.13, 0.42, 0.68], GOLD = [0.76, 0.60, 0.22];
  const INK = [0.13, 0.16, 0.22], MUTED = [0.42, 0.47, 0.55], LINE = [0.85, 0.88, 0.92];
  const SOFT = [0.955, 0.968, 0.984], SOFT2 = [0.976, 0.980, 0.988];
  const GREEN = [0.05, 0.42, 0.30], AMBER = [0.62, 0.42, 0.02], ROSE = [0.62, 0.13, 0.20];

  // Logo ab vector J&A monogram hai (header() me) — transparent background
  const orders = (opts.orders || []).slice();
  const fees = opts.fees || {};
  const money = v => {
    const num = Number(v || 0);
    return (num < 0 ? "-" : "") + Math.abs(num).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };
  const taxableOf = o => Math.max(0, (o.gross || 0) - (o.refund || 0) - ((o.buyerTax || 0) - (o.taxRefund || 0)));

  const totals = orders.reduce((a, o) => {
    a.gross += o.gross || 0; a.refund += o.refund || 0; a.buyerTax += o.buyerTax || 0;
    a.tcs += o.tcs || 0; a.tds += o.tds || 0; a.taxable += taxableOf(o);
    return a;
  }, { gross: 0, refund: 0, buyerTax: 0, tcs: 0, tds: 0, taxable: 0 });

  /* ---- page furniture ---- */
  function header() {
    doc.setFill(...NAVY); doc.rect(0, H - 86, W, 86, "F");
    doc.setFill(...GOLD); doc.rect(0, H - 89.5, W, 3.5, "F");

    // J&A monogram — vector draw, transparent background (koi white box / JPEG nahi)
    const lw = 62;
    doc.setStroke(...GOLD); doc.setLineWidth(1.6);
    doc.roundRect(M + 1, H - 75, 58, 58, 29, "S");
    doc.setLineWidth(0.7);
    doc.roundRect(M + 5.5, H - 70.5, 49, 49, 24.5, "S");
    doc.text("J&A", M + 30, H - 52.5, 19, { bold: true, color: [1, 1, 1], align: "center" });

    const tx = M + lw + 18;
    doc.text(JNA_BRAND.name, tx, H - 33, 16, { bold: true, color: [1, 1, 1] });
    doc.text(JNA_BRAND.tag, tx, H - 47, 8.4, { color: [0.80, 0.85, 0.93] });
    doc.text(`Mob: ${JNA_BRAND.mobile}`, tx, H - 62, 8.4, { color: [0.80, 0.85, 0.93] });
    doc.text("Tax & GST Consultant  |  GST Practitioner", tx, H - 74, 7, { color: [0.60, 0.69, 0.82] });

    doc.text("OFFICE", W - M, H - 27, 6.8, { align: "right", color: GOLD, spacing: 0.7, bold: true });
    doc.text("GT Road, Padav Gopiganj", W - M, H - 42, 9, { align: "right", color: [1, 1, 1], bold: true });
    doc.text("Beside INDUSIND Bank", W - M, H - 55, 8.2, { align: "right", color: [0.87, 0.91, 0.96] });
    doc.text("Dist. Bhadohi, Uttar Pradesh", W - M, H - 67, 7.8, { align: "right", color: [0.70, 0.78, 0.89] });

    // title strip
    doc.setFill(...SOFT); doc.rect(M, H - 118, CW, 24, "F");
    doc.setStroke(...LINE); doc.setLineWidth(0.6);
    doc.line(M, H - 118, M + CW, H - 118);
    doc.line(M, H - 94, M + CW, H - 94);
    doc.setFill(...BLUE); doc.rect(M, H - 118, 3, 24, "F");
    doc.text(opts.reportTitle || "ETSY ORDER-WISE SALES & GST RECONCILIATION", M + 12, H - 108, 9.4, { bold: true, color: NAVY, spacing: 0.2 });
    doc.text(opts.monthsLabel || "", W - M - 10, H - 108, 8.2, { align: "right", color: BLUE, bold: true });
    return H - 118;
  }

  function footer(pageNo, totalPages) {
    doc.setStroke(...LINE); doc.setLineWidth(0.6);
    doc.line(M, 44, M + CW, 44);
    doc.text("Computer generated statement of Etsy sales reconciliation for GST return purposes.", M, 34, 6.8, { color: MUTED });
    doc.text(`${JNA_BRAND.name}  •  ${JNA_BRAND.mobile}  •  ${JNA_BRAND.shortAddr}`, W / 2, 24, 6.6, { align: "center", color: MUTED });
    doc.text(`Page ${pageNo} of ${totalPages}`, W - M, 34, 7.4, { align: "right", color: NAVY, bold: true });
  }

  /* ---- page 1 ---- */
  doc.newPage();
  let y = header();

  // Client strip
  y -= 16;
  const cardH = 50;
  doc.setFill(...SOFT2); doc.roundRect(M, y - cardH, CW, cardH, 6, "F");
  doc.setStroke(...LINE); doc.setLineWidth(0.6); doc.roundRect(M, y - cardH, CW, cardH, 6, "S");
  doc.setFill(...BLUE); doc.rect(M, y - cardH, 3, cardH, "F");
  doc.text("CLIENT / GSTIN DETAILS", M + 12, y - 13, 6.8, { bold: true, color: MUTED, spacing: 0.5 });
  doc.text(String(opts.client || "-").toUpperCase(), M + 12, y - 28, 11.5, { bold: true, color: NAVY });
  doc.text(`Firm: ${opts.firm || "-"}`, M + 12, y - 40, 8, { color: INK });
  const rx = M + CW - 12;
  doc.text("GSTIN", rx, y - 13, 6.8, { align: "right", bold: true, color: MUTED, spacing: 0.5 });
  doc.text(opts.gstin || "-", rx, y - 28, 9.6, { align: "right", bold: true, color: INK });
  doc.text(`Period: ${opts.monthsLabel || "-"}`, rx, y - 40, 7.2, { align: "right", color: MUTED });
  y -= cardH + 14;

  // KPI tiles
  const tiles = [
    { label: opts.orderNoTitle ? "TOTAL INVOICES" : "TOTAL ORDERS", value: String(orders.length), sub: opts.orderNoTitle ? "billed in this month" : "orders in statement", rgb: NAVY, bg: [0.94, 0.96, 0.99] },
    { label: opts.orderNoTitle ? "INVOICE VALUE" : "GROSS SALES", value: "Rs. " + money(totals.gross), sub: opts.orderNoTitle ? "taxable + GST" : "buyer paid (incl. tax)", rgb: BLUE, bg: [0.93, 0.96, 1.0] },
    { label: opts.orderNoTitle ? "GST ON INVOICES" : "BUYER SALES TAX", value: "Rs. " + money(totals.buyerTax), sub: opts.orderNoTitle ? "as per invoice rate" : "collected by Etsy", rgb: AMBER, bg: [1.0, 0.98, 0.92] },
    { label: "NET TAXABLE TURNOVER", value: "Rs. " + money(totals.taxable), sub: "GSTR-1 taxable value", rgb: GREEN, bg: [0.93, 0.99, 0.96] }
  ];
  const gap = 8, tw = (CW - gap * 3) / 4, th = 46;
  tiles.forEach((t, i) => {
    const x = M + i * (tw + gap);
    doc.setFill(...t.bg); doc.roundRect(x, y - th, tw, th, 5, "F");
    doc.setFill(...t.rgb); doc.rect(x, y - th, tw, 2.6, "F");
    doc.text(t.label, x + 8, y - 13, 6.2, { bold: true, color: t.rgb, spacing: 0.35 });
    doc.text(t.value, x + 8, y - 28, t.value.length > 16 ? 9 : 11, { bold: true, color: t.rgb });
    doc.text(t.sub, x + 8, y - 39, 6.2, { color: MUTED });
  });
  y -= th + 12;

  // Deduction strip
  doc.setFill(1, 1, 1); doc.roundRect(M, y - 28, CW, 26, 5, "F");
  doc.setStroke(...LINE); doc.setLineWidth(0.6); doc.roundRect(M, y - 28, CW, 26, 5, "S");
  const cells = [
    ["REFUNDS", "Rs. " + money(totals.refund), ROSE],
    ["TCS 0.5% (NET)", "Rs. " + money(totals.tcs), MUTED],
    ["TDS 0.1% (NET)", "Rs. " + money(totals.tds), MUTED],
    ["HSN CODE", "5703", NAVY]
  ];
  const cw4 = CW / 4;
  cells.forEach((c, i) => {
    const x = M + i * cw4;
    if (i) { doc.setStroke(...LINE); doc.setLineWidth(0.5); doc.line(x, y - 26, x, y - 6); }
    doc.text(c[0], x + 10, y - 11, 6.4, { bold: true, color: MUTED, spacing: 0.3 });
    doc.text(c[1], x + 10, y - 22, 8.8, { bold: true, color: c[2] });
  });
  y -= 44;

  /* ---- table ---- */
  const cols = [
    { key: "#", w: 22, right: false, title: "#" },
    { key: "date", w: 60, right: false, title: opts.dateTitle || "DATE" },
    { key: "orderNo", w: 92, right: false, title: opts.orderNoTitle || "ORDER NO." },
    { key: "gross", w: 76, right: true, title: "GROSS" },
    { key: "refund", w: 62, right: true, title: "REFUND" },
    { key: "buyerTax", w: 70, right: true, title: "BUYER TAX" },
    { key: "tcs", w: 60, right: true, title: "TCS" },
    { key: "tds", w: 58, right: true, title: "TDS" },
    { key: "taxable", w: 78, right: true, title: "NET TAXABLE" }
  ];
  const scaleW = CW / cols.reduce((a, c) => a + c.w, 0);
  cols.forEach(c => c.w *= scaleW);

  doc.text((opts.orderNoTitle ? "INVOICE-WISE DETAILS" : "ORDER-WISE DETAILS"), M, y, 8.4, { bold: true, color: NAVY, spacing: 0.4 });
  doc.text("Amounts in Rs.", M + CW, y, 6.8, { align: "right", color: MUTED });
  y -= 8;

  function tableHead(yy) {
    doc.setFill(...NAVY); doc.rect(M, yy - 18, CW, 18, "F");
    let x = M;
    cols.forEach(c => {
      doc.text(c.title, c.right ? x + c.w - 6 : x + 6, yy - 12.6, 6.7,
        { bold: true, color: [1, 1, 1], align: c.right ? "right" : "left", spacing: 0.3 });
      x += c.w;
    });
    return yy - 18;
  }
  y = tableHead(y);

  const rowH = 15.5;
  const BOTTOM = 60;
  let shade = false;

  function nextPageWithTable() {
    doc.newPage();
    let yy = header();
    yy -= 12;
    doc.text((opts.orderNoTitle ? "INVOICE-WISE DETAILS (CONTINUED)" : "ORDER-WISE DETAILS (CONTINUED)"), M, yy, 8.4, { bold: true, color: NAVY, spacing: 0.4 });
    doc.text("Amounts in Rs.", M + CW, yy, 6.8, { align: "right", color: MUTED });
    yy -= 8;
    return tableHead(yy);
  }

  orders.forEach((o, idx) => {
    if (y - rowH < BOTTOM) y = nextPageWithTable();
    const vals = {
      "#": String(idx + 1), date: o.date || "-", orderNo: String(o.orderNo || "-"),
      gross: money(o.gross), refund: money(o.refund), buyerTax: money(o.buyerTax),
      tcs: money(o.tcs), tds: money(o.tds), taxable: money(taxableOf(o))
    };
    if (shade) { doc.setFill(...SOFT2); doc.rect(M, y - rowH, CW, rowH, "F"); }
    let x = M;
    cols.forEach((c, ci) => {
      const colr = c.key === "taxable" ? GREEN : c.key === "refund" ? ROSE : c.key === "orderNo" ? BLUE : INK;
      doc.text(vals[c.key], c.right ? x + c.w - 6 : x + 6, y - 10.9, c.key === "orderNo" ? 7.1 : 7.5,
        { align: c.right ? "right" : "left", color: colr, bold: c.key === "taxable" || c.key === "gross" });
      x += c.w;
      if (ci < cols.length - 1) { doc.setStroke(0.93, 0.95, 0.97); doc.setLineWidth(0.4); doc.line(x, y - rowH + 2, x, y - 2); }
    });
    doc.setStroke(...LINE); doc.setLineWidth(0.4); doc.line(M, y - rowH, M + CW, y - rowH);
    y -= rowH;
    shade = !shade;
  });

  if (y - 20 < BOTTOM) y = nextPageWithTable();
  doc.setFill(0.89, 0.93, 0.985); doc.rect(M, y - 20, CW, 20, "F");
  doc.setStroke(...NAVY); doc.setLineWidth(0.9); doc.line(M, y, M + CW, y);
  let gx = M;
  cols.forEach(c => {
    let v = "";
    if (c.key === "#") v = "GRAND TOTAL";
    else if (c.key === "gross") v = money(totals.gross);
    else if (c.key === "refund") v = money(totals.refund);
    else if (c.key === "buyerTax") v = money(totals.buyerTax);
    else if (c.key === "tcs") v = money(totals.tcs);
    else if (c.key === "tds") v = money(totals.tds);
    else if (c.key === "taxable") v = money(totals.taxable);
    if (v) doc.text(v, c.right ? gx + c.w - 6 : gx + 6, y - 13.6, 7.8, { bold: true, color: NAVY, align: c.right ? "right" : "left" });
    gx += c.w;
  });
  y -= 44;

  /* ---- RCM block ---- */
  const feeRows = [
    ["Etsy Ads / Marketing Fees", fees.ads],
    ["Transaction Fees", fees.transaction],
    ["Payment Processing Fees", fees.processing],
    ["Regulatory Operating Fees", fees.regulatory],
    ["Listing Fees", fees.listing],
    ["Other Etsy Fees", fees.other]
  ].filter(r => r[1] && ((r[1].charged || 0) !== 0 || (r[1].credits || 0) !== 0));

  const needH = 62 + (feeRows.length ? 20 + feeRows.length * 12.5 : 0) + 92;
  if (y - needH < BOTTOM) {
    doc.newPage();
    y = header() - 8;
  }

  doc.text("ETSY FEES & REVERSE CHARGE (RCM) SUMMARY", M, y, 9.6, { bold: true, color: NAVY, spacing: 0.3 });
  y -= 12;
  doc.setFill(1.0, 0.975, 0.935); doc.roundRect(M, y - 38, CW, 36, 5, "F");
  doc.setStroke(0.94, 0.82, 0.64); doc.setLineWidth(0.6); doc.roundRect(M, y - 38, CW, 36, 5, "S");
  doc.setFill(...AMBER); doc.rect(M, y - 38, 3, 36, "F");
  doc.text("ETSY FEES — RCM BASE (GST charged to you by Etsy)", M + 12, y - 12, 6.8, { bold: true, color: AMBER, spacing: 0.3 });
  doc.text("Rs. " + money(opts.rcmBase || 0), M + 12, y - 29, 12, { bold: true, color: INK });
  doc.text("18% IGST PAYABLE UNDER RCM", M + CW - 12, y - 12, 6.8, { align: "right", bold: true, color: ROSE, spacing: 0.3 });
  doc.text("Rs. " + money(opts.rcm18 || 0), M + CW - 12, y - 29, 12, { align: "right", bold: true, color: ROSE });
  y -= 48;

  const note = "GSTR-3B: Table 3.1(d) me import of service ke roop me Rs. " + money(opts.rcm18 || 0) +
    " IGST pay karein aur wahi raqam Table 4A(2) me ITC claim karein. GSTR-1: is statement ka Net Taxable Turnover Rs. " +
    money(totals.taxable) + " B2CS / Table 12 me declare hota hai (HSN 5703).";
  const noteLines = doc.wrap(note, CW - 12, 7.2);
  doc.textLines(noteLines, M + 6, y, 7.2, { color: MUTED, lineHeight: 9.4 });
  y -= noteLines.length * 9.4 + 8;

  if (feeRows.length) {
    doc.setFill(...SOFT); doc.rect(M, y - 14, CW, 14, "F");
    doc.text("FEE HEAD", M + 8, y - 9.6, 6.6, { bold: true, color: NAVY, spacing: 0.3 });
    doc.text("CHARGED (Rs.)", M + CW * 0.60, y - 9.6, 6.6, { bold: true, color: NAVY, align: "right", spacing: 0.3 });
    doc.text("CREDITED (Rs.)", M + CW - 8, y - 9.6, 6.6, { bold: true, color: NAVY, align: "right", spacing: 0.3 });
    y -= 14;
    feeRows.forEach((r, i) => {
      if (i % 2 === 0) { doc.setFill(...SOFT2); doc.rect(M, y - 12.5, CW, 12.5, "F"); }
      doc.text(r[0], M + 8, y - 8.8, 7.3, { color: INK });
      doc.text(money(r[1].charged || 0), M + CW * 0.60, y - 8.8, 7.3, { align: "right", color: INK });
      doc.text(money(r[1].credits || 0), M + CW - 8, y - 8.8, 7.3, { align: "right", color: MUTED });
      doc.setStroke(...LINE); doc.setLineWidth(0.4); doc.line(M, y - 12.5, M + CW, y - 12.5);
      y -= 12.5;
    });
    y -= 10;
  }

  /* ---- signature ---- */
  if (y - 78 < BOTTOM) { doc.newPage(); y = header() - 10; }
  doc.setStroke(...LINE); doc.setLineWidth(0.6); doc.line(M, y - 4, M + CW, y - 4);
  doc.text("PREPARED BY", M, y - 18, 6.8, { color: MUTED, spacing: 0.4 });
  doc.text(JNA_BRAND.name, M, y - 32, 9.4, { bold: true, color: NAVY });
  doc.text(JNA_BRAND.tag, M, y - 43, 7.4, { color: MUTED });
  doc.text(JNA_BRAND.shortAddr, M, y - 53, 7.4, { color: MUTED });
  doc.text("Mob: " + JNA_BRAND.mobile, M, y - 63, 7.4, { color: MUTED });

  doc.text("FOR " + JNA_BRAND.name, W - M, y - 18, 7.6, { align: "right", bold: true, color: NAVY });
  doc.setStroke(...NAVY); doc.setLineWidth(0.7); doc.line(W - M - 135, y - 50, W - M, y - 50);
  doc.text("Authorised Signatory", W - M, y - 62, 7.4, { align: "right", color: MUTED });
  doc.text("(Tax & GST Consultant)", W - M, y - 72, 7, { align: "right", color: MUTED });

  /* ---- stamp footers with exact page counts ---- */
  doc.finish();
  const total = doc.pages.length;
  doc.pages.forEach((p, i) => doc.drawOnPage(i, () => footer(i + 1, total)));

  const bytes = doc.build({ title: "Etsy Order-Wise Sales & GST Statement — " + (opts.client || "") });
  return new Blob([bytes], { type: "application/pdf" });
}

/* =====================================================================================
   OFFLINE PURE-JS QR CODE GENERATOR (ISO/IEC 18004, Byte Mode, Level M, Versions 1–10)
   100% offline — zero CDN / API dependency. Used for Dynamic UPI QR Fee Bills & Previews.
   ===================================================================================== */
const _QR_GF_EXP = new Uint8Array(512);
const _QR_GF_LOG = new Uint8Array(256);
(function initQrGf() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    _QR_GF_EXP[i] = x;
    _QR_GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) _QR_GF_EXP[i] = _QR_GF_EXP[i - 255];
})();

function _qrGfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return _QR_GF_EXP[_QR_GF_LOG[a] + _QR_GF_LOG[b]];
}

function _qrRsGenPoly(ecLen) {
  let poly = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = _QR_GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= _qrGfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function _qrRsEncode(data, ecLen) {
  const gen = _qrRsGenPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < ecLen - 1; j++) rem[j] = rem[j + 1];
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) rem[j] ^= _qrGfMul(gen[j + 1], factor);
    }
  }
  return rem;
}

// Level M specifications for Versions 1..10: [dataCodewords, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data, alignCenters]
const _QR_VER_M = [
  null,
  [16,  10, 1, 16, 0,  0, []],
  [28,  16, 1, 28, 0,  0, [6, 18]],
  [44,  26, 1, 44, 0,  0, [6, 22]],
  [64,  18, 2, 32, 0,  0, [6, 26]],
  [86,  24, 2, 43, 0,  0, [6, 30]],
  [108, 16, 4, 27, 0,  0, [6, 34]],
  [124, 18, 4, 31, 0,  0, [6, 22, 38]],
  [154, 22, 2, 38, 2, 39, [6, 24, 42]],
  [182, 22, 3, 36, 2, 37, [6, 26, 46]],
  [216, 26, 4, 43, 1, 44, [6, 28, 50]]
];

function _qrBitLen(n) {
  let b = 0;
  while (n > 0) { b++; n >>>= 1; }
  return b;
}

function _qrFormatBitsM(mask) {
  const data = (0 << 3) | (mask & 7); // EC Level M = 00
  let d = data << 10;
  while (_qrBitLen(d) >= 11) d ^= 0x537 << (_qrBitLen(d) - 11);
  return ((data << 10) | d) ^ 0x5412;
}

function _qrVersionBits(ver) {
  let d = ver << 12;
  while (_qrBitLen(d) >= 13) d ^= 0x1f25 << (_qrBitLen(d) - 13);
  return (ver << 12) | d;
}

function generateQrMatrix(text) {
  const str = String(text || "");
  if (!str) return null;
  const bytes = typeof TextEncoder !== "undefined"
    ? new TextEncoder().encode(str)
    : Uint8Array.from(unescape(encodeURIComponent(str)), c => c.charCodeAt(0));

  // Pick smallest version 1..10 at Level M that fits byte-mode header + payload
  let ver = 0;
  for (let v = 1; v <= 10; v++) {
    const capBits = _QR_VER_M[v][0] * 8;
    const countBits = v >= 10 ? 16 : 8;
    if (4 + countBits + bytes.length * 8 <= capBits) { ver = v; break; }
  }
  if (!ver) return null;

  const spec = _QR_VER_M[ver];
  const dataCw = spec[0], ecLen = spec[1], g1B = spec[2], g1D = spec[3], g2B = spec[4], g2D = spec[5], align = spec[6];
  const countBits = ver >= 10 ? 16 : 8;

  // Build data bit stream
  const bits = [];
  const pushBits = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, countBits);
  for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);
  const maxBits = dataCw * 8;
  const termLen = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < termLen; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const cw = new Uint8Array(dataCw);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i + b];
    cw[byteIdx++] = v;
  }
  const padBytes = [0xec, 0x11];
  let padI = 0;
  while (byteIdx < dataCw) cw[byteIdx++] = padBytes[padI++ & 1];

  // Split into RS blocks & interleave data + EC codewords
  const dataBlocks = [];
  const ecBlocks = [];
  let off = 0;
  for (let b = 0; b < g1B; b++) {
    const blk = cw.subarray(off, off + g1D);
    off += g1D;
    dataBlocks.push(blk);
    ecBlocks.push(_qrRsEncode(blk, ecLen));
  }
  for (let b = 0; b < g2B; b++) {
    const blk = cw.subarray(off, off + g2D);
    off += g2D;
    dataBlocks.push(blk);
    ecBlocks.push(_qrRsEncode(blk, ecLen));
  }
  const finalBytes = [];
  const maxD = Math.max(g1D, g2D);
  for (let i = 0; i < maxD; i++) {
    for (let b = 0; b < dataBlocks.length; b++) {
      if (i < dataBlocks[b].length) finalBytes.push(dataBlocks[b][i]);
    }
  }
  for (let i = 0; i < ecLen; i++) {
    for (let b = 0; b < ecBlocks.length; b++) finalBytes.push(ecBlocks[b][i]);
  }

  const size = ver * 4 + 17;
  const base = new Uint8Array(size * size);
  const isFunc = new Uint8Array(size * size);
  const setFn = (r, c, dark) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    base[r * size + c] = dark ? 1 : 0;
    isFunc[r * size + c] = 1;
  };

  // Finder patterns + separators
  const drawFinder = (tr, tc) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = tr + dr, c = tc + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
        setFn(r, c, dist !== 2 && dist !== 4);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFn(6, i, (i & 1) === 0);
    setFn(i, 6, (i & 1) === 0);
  }

  // Alignment patterns (V2+)
  for (let i = 0; i < align.length; i++) {
    for (let j = 0; j < align.length; j++) {
      const ar = align[i], ac = align[j];
      if ((ar <= 8 && ac <= 8) || (ar <= 8 && ac >= size - 9) || (ar >= size - 9 && ac <= 8)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          setFn(ar + dr, ac + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }

  // Reserve format info cells & dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) { setFn(8, i, 0); setFn(i, 8, 0); }
  }
  for (let i = size - 8; i < size; i++) {
    setFn(8, i, 0);
    setFn(i, 8, 0);
  }
  setFn(4 * ver + 9, 8, 1);

  // Version info (V7+)
  if (ver >= 7) {
    const vBits = _qrVersionBits(ver);
    for (let i = 0; i < 18; i++) {
      const dark = ((vBits >>> i) & 1) === 1;
      const a = Math.floor(i / 3), b = size - 11 + (i % 3);
      setFn(a, b, dark);
      setFn(b, a, dark);
    }
  }

  // Place data bits in standard upward/downward zigzag
  let bitCursor = 0;
  const totalDataBits = finalBytes.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = (((right + 1) & 2) === 0);
    for (let vert = 0; vert < size; vert++) {
      const r = upward ? (size - 1 - vert) : vert;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (isFunc[r * size + c]) continue;
        let dark = 0;
        if (bitCursor < totalDataBits) {
          dark = (finalBytes[bitCursor >>> 3] >>> (7 - (bitCursor & 7))) & 1;
          bitCursor++;
        }
        base[r * size + c] = dark;
      }
    }
  }

  // Format placement helper
  const applyFormat = (mod, mask) => {
    const f = _qrFormatBitsM(mask);
    for (let i = 0; i <= 5; i++) mod[i * size + 8] = (f >>> i) & 1;
    mod[7 * size + 8] = (f >>> 6) & 1;
    mod[8 * size + 8] = (f >>> 7) & 1;
    mod[8 * size + 7] = (f >>> 8) & 1;
    for (let i = 9; i < 15; i++) mod[8 * size + (14 - i)] = (f >>> i) & 1;
    for (let i = 0; i < 8; i++) mod[8 * size + (size - 1 - i)] = (f >>> i) & 1;
    for (let i = 8; i < 15; i++) mod[(size - 15 + i) * size + 8] = (f >>> i) & 1;
  };

  // Mask evaluator (ISO penalty rules 1–4)
  const maskBit = (m, r, c) => {
    switch (m) {
      case 0: return ((r + c) % 2) === 0;
      case 1: return (r % 2) === 0;
      case 2: return (c % 3) === 0;
      case 3: return ((r + c) % 3) === 0;
      case 4: return ((Math.floor(r / 2) + Math.floor(c / 3)) % 2) === 0;
      case 5: return ((r * c) % 2 + (r * c) % 3) === 0;
      case 6: return ((((r * c) % 2) + ((r * c) % 3)) % 2) === 0;
      default: return ((((r + c) % 2) + ((r * c) % 3)) % 2) === 0;
    }
  };

  const penalty = (mod) => {
    let score = 0;
    // Rule 1: horizontal & vertical runs
    for (let r = 0; r < size; r++) {
      let runC = 1, runR = 1;
      for (let i = 1; i < size; i++) {
        if (mod[r * size + i] === mod[r * size + i - 1]) runC++;
        else { if (runC >= 5) score += 3 + (runC - 5); runC = 1; }
        if (mod[i * size + r] === mod[(i - 1) * size + r]) runR++;
        else { if (runR >= 5) score += 3 + (runR - 5); runR = 1; }
      }
      if (runC >= 5) score += 3 + (runC - 5);
      if (runR >= 5) score += 3 + (runR - 5);
    }
    // Rule 2: 2x2 blocks
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = mod[r * size + c];
        if (v === mod[r * size + c + 1] && v === mod[(r + 1) * size + c] && v === mod[(r + 1) * size + c + 1]) score += 3;
      }
    }
    // Rule 4: dark balance
    let darkCount = 0;
    for (let i = 0; i < mod.length; i++) darkCount += mod[i];
    const pct = Math.abs((darkCount * 100) / mod.length - 50);
    score += Math.floor(pct / 5) * 10;
    return score;
  };

  let bestMask = 0, bestScore = Infinity, bestMod = null;
  for (let m = 0; m < 8; m++) {
    const mod = new Uint8Array(base);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r * size + c] && maskBit(m, r, c)) mod[r * size + c] ^= 1;
      }
    }
    applyFormat(mod, m);
    const sc = penalty(mod);
    if (sc < bestScore) { bestScore = sc; bestMask = m; bestMod = mod; }
  }
  return { size, version: ver, mask: bestMask, modules: bestMod };
}

function buildUpiUri(opts) {
  const pa = String((opts && opts.upiId) || "").trim().replace(/\s+/g, "").replace(/[^a-zA-Z0-9._@-]/g, "");
  if (!pa || !pa.includes("@")) return "";
  const pn = String((opts && opts.payeeName) || JNA_BRAND.name).trim().slice(0, 45);
  const amtNum = Number((opts && opts.amount) || 0);
  const tn = String((opts && opts.note) || "GST Consultancy Fee").replace(/[^\w\s.\-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 50);
  const params = [
    "pa=" + pa,
    "pn=" + encodeURIComponent(pn)
  ];
  if (amtNum > 0) params.push("am=" + amtNum.toFixed(2));
  params.push("cu=INR");
  if (tn) params.push("tn=" + encodeURIComponent(tn));
  return "upi://pay?" + params.join("&");
}

function renderQrSvg(text, pxSize) {
  const mat = generateQrMatrix(text);
  if (!mat) return "";
  const px = Number(pxSize) || 168;
  const quiet = 2;
  const total = mat.size + quiet * 2;
  let paths = "";
  for (let r = 0; r < mat.size; r++) {
    let c = 0;
    while (c < mat.size) {
      if (!mat.modules[r * mat.size + c]) { c++; continue; }
      let run = 1;
      while (c + run < mat.size && mat.modules[r * mat.size + c + run]) run++;
      paths += `M${c + quiet},${r + quiet}h${run}v1h-${run}z`;
      c += run;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="UPI QR Code"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${paths}" fill="#0f172a"/></svg>`;
}

if (typeof window !== "undefined") {
  window.generateQrMatrix = generateQrMatrix;
  window.buildUpiUri = buildUpiUri;
  window.renderQrSvg = renderQrSvg;
}

/* =====================================================================================
   REPORT: Branded Fee Bill / Payment Reminder PDF with Dynamic Scannable UPI QR Code
   opts = { client, firm, gstin, mobile, ptDate, amount, rows: [[label, val]], upiId, payeeName, billDate, billNo, note }
   ===================================================================================== */
function buildFeeBillPdf(opts) {
  const doc = new JnaPdf();
  const W = doc.W, H = doc.H, M = 36, CW = W - 2 * M;
  const NAVY = [0.07, 0.15, 0.36], BLUE = [0.16, 0.35, 0.62], GOLD = [0.82, 0.64, 0.31];
  const SOFT = [0.94, 0.96, 0.99], LINE = [0.82, 0.86, 0.91], MUTED = [0.38, 0.43, 0.51];
  const GREEN = [0.05, 0.48, 0.30];

  doc.newPage();

  // Royal Navy Blue Header matching J&A Theme (#12265C)
  doc.setFill(...NAVY); doc.rect(0, H - 112, W, 112, "F");
  doc.setStroke(...GOLD); doc.setLineWidth(1.6); doc.roundRect(M + 1, H - 80, 58, 58, 29, "S");
  doc.setLineWidth(0.7); doc.roundRect(M + 5.5, H - 75.5, 49, 49, 24.5, "S");
  doc.text("J&A", M + 30, H - 57.5, 19, { bold: true, color: [1, 1, 1], align: "center" });
  const tx = M + 80;
  doc.text(JNA_BRAND.name, tx, H - 38, 16, { bold: true, color: [1, 1, 1] });
  doc.text(JNA_BRAND.tag, tx, H - 53, 8.4, { color: [0.8, 0.85, 0.93] });
  doc.text("Mob: " + JNA_BRAND.mobile, tx, H - 68, 8.4, { color: [0.8, 0.85, 0.93] });
  doc.text("GT Road, Padav Gopiganj", W - M, H - 38, 8.4, { align: "right", bold: true, color: [1, 1, 1] });
  doc.text("Beside INDUSIND Bank", W - M, H - 53, 8, { align: "right", color: [0.87, 0.91, 0.96] });
  doc.text("Dist. Bhadohi, Uttar Pradesh", W - M, H - 68, 7.5, { align: "right", color: [0.7, 0.78, 0.89] });

  // Title ribbon
  doc.setFill(...SOFT); doc.rect(M, H - 147, CW, 24, "F");
  doc.setStroke(...LINE); doc.setLineWidth(0.6); doc.rect(M, H - 147, CW, 24, "S");
  doc.setFill(...NAVY); doc.rect(M, H - 147, 3.5, 24, "F");
  doc.text("GST CONSULTANCY FEE BILL / PAYMENT REQUEST", M + 12, H - 137, 9.8, { bold: true, color: NAVY, spacing: 0.25 });
  doc.text(String(opts.billDate || ""), W - M - 10, H - 137, 8.5, { align: "right", bold: true, color: BLUE });

  // Client Details Box
  let y = H - 172;
  doc.setFill(...SOFT); doc.roundRect(M, y - 92, CW, 96, 8, "F");
  doc.setStroke(...LINE); doc.setLineWidth(0.5); doc.roundRect(M, y - 92, CW, 96, 8, "S");
  doc.text("BILL TO (CLIENT)", M + 14, y - 14, 7, { bold: true, color: MUTED, spacing: 0.35 });
  doc.text(String(opts.client || "-"), M + 14, y - 30, 12, { bold: true, color: NAVY });
  doc.text(String(opts.firm || "-"), M + 14, y - 46, 9.2, { bold: true, color: BLUE });
  doc.text("GSTIN: " + String(opts.gstin || "-") + "   |   Mob: " + String(opts.mobile || "-"), M + 14, y - 64, 8, { color: MUTED });
  doc.text("Paid Till (PT Date): " + String(opts.ptDate || "-"), M + 14, y - 79, 8.2, { bold: true, color: NAVY });

  if (opts.billNo) {
    doc.text("REF NO.", W - M - 14, y - 14, 7, { bold: true, color: MUTED, align: "right", spacing: 0.35 });
    doc.text(String(opts.billNo), W - M - 14, y - 30, 10, { bold: true, color: NAVY, align: "right" });
  }

  // Fee Breakdown Table
  y -= 114;
  doc.setFill(...NAVY); doc.rect(M, y - 22, CW, 22, "F");
  doc.text("PARTICULARS / FEE BREAKDOWN", M + 12, y - 14, 7.6, { bold: true, color: [1, 1, 1], spacing: 0.3 });
  doc.text("AMOUNT / STATUS", W - M - 12, y - 14, 7.6, { bold: true, color: [1, 1, 1], align: "right", spacing: 0.3 });
  y -= 24;

  const rows = Array.isArray(opts.rows) && opts.rows.length
    ? opts.rows
    : [["GST Consultancy Fee Pending", "Rs. " + Number(opts.amount || 0).toLocaleString("en-IN")]];
  rows.forEach((r, idx) => {
    const rowH = 26;
    if (idx % 2 === 1) { doc.setFill(0.98, 0.99, 1); doc.rect(M, y - rowH, CW, rowH, "F"); }
    doc.setStroke(...LINE); doc.setLineWidth(0.4); doc.line(M, y - rowH, W - M, y - rowH);
    doc.text(String(r[0] || ""), M + 12, y - 16, 8.6, { color: NAVY });
    doc.text(String(r[1] || ""), W - M - 12, y - 16, 8.8, { bold: true, color: NAVY, align: "right" });
    y -= rowH;
  });

  // Total Payable Highlight Bar
  y -= 10;
  const amt = Math.max(0, Number(opts.amount || 0));
  doc.setFill(...NAVY); doc.roundRect(M, y - 40, CW, 40, 7, "F");
  doc.text("TOTAL AMOUNT PAYABLE", M + 16, y - 24, 9, { bold: true, color: [1, 1, 1], spacing: 0.35 });
  doc.text("Rs. " + amt.toLocaleString("en-IN"), W - M - 16, y - 25, 16, { bold: true, color: [1, 1, 1], align: "right" });
  y -= 58;

  // Dynamic UPI QR Payment Box (100% Offline Vector QR)
  const upiUri = buildUpiUri({
    upiId: opts.upiId,
    payeeName: opts.payeeName || JNA_BRAND.name,
    amount: amt,
    note: opts.note || ("GST Fee " + String(opts.client || "").replace(/\*/g, "").trim())
  });

  if (upiUri) {
    const boxH = 178;
    doc.setFill(0.96, 0.99, 0.97);
    doc.roundRect(M, y - boxH, CW, boxH, 10, "F");
    doc.setStroke(0.65, 0.85, 0.74); doc.setLineWidth(1.0);
    doc.roundRect(M, y - boxH, CW, boxH, 10, "S");

    // Left instructions column
    const lx = M + 18;
    doc.text("SCAN & PAY INSTANTLY VIA UPI", lx, y - 26, 10.5, { bold: true, color: GREEN, spacing: 0.3 });
    doc.text("Exact payable amount is pre-filled in this QR code.", lx, y - 44, 8.4, { color: MUTED });
    doc.text("Payee Name:  " + String(opts.payeeName || JNA_BRAND.name), lx, y - 68, 8.8, { bold: true, color: NAVY });
    doc.text("UPI ID:  " + String(opts.upiId || ""), lx, y - 86, 9.2, { bold: true, color: BLUE });
    doc.text("Amount Locked:  Rs. " + amt.toLocaleString("en-IN"), lx, y - 104, 9.6, { bold: true, color: GREEN });
    doc.text("Supported Apps: PhonePe | Google Pay | Paytm | BHIM", lx, y - 130, 8, { color: MUTED });
    doc.text("Payment ke baad screenshot WhatsApp par bhej dein.", lx, y - 148, 8.2, { bold: true, color: NAVY });

    // Right QR vector box
    const qrSize = 144;
    const qrX = W - M - qrSize - 16;
    const qrY = y - boxH + 17;
    doc.setStroke(...LINE); doc.setLineWidth(0.8);
    doc.rect(qrX - 3, qrY - 3, qrSize + 6, qrSize + 6, "S");
    doc.qr(qrX, qrY, qrSize, upiUri);
    y -= (boxH + 18);
  } else {
    doc.setFill(...SOFT); doc.roundRect(M, y - 54, CW, 54, 8, "F");
    doc.text("Please clear the pending GST consultancy fee at your earliest convenience.", W / 2, y - 24, 9, { align: "center", bold: true, color: NAVY });
    doc.text("For UPI / Bank details, contact " + JNA_BRAND.mobile + ".", W / 2, y - 40, 8.2, { align: "center", color: MUTED });
    y -= 72;
  }

  // Footer
  doc.setStroke(...LINE); doc.setLineWidth(0.6); doc.line(M, 44, W - M, 44);
  doc.text("Computer generated GST Consultancy Fee Bill.", M, 33, 7, { color: MUTED });
  doc.text(JNA_BRAND.name + "  |  " + JNA_BRAND.mobile + "  |  " + JNA_BRAND.shortAddr, W / 2, 22, 6.5, { align: "center", color: MUTED });

  return new Blob([doc.build({ title: "GST Fee Bill — " + (opts.client || "") })], { type: "application/pdf" });
}



const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const GS_PATH = path.join(__dirname, "..", "APPS_SCRIPT_AppSync.gs");

function createGasContext(initialProps = {}, sheetMap = {}, opts = {}) {
  const propsStore = { ...initialProps };
  let currentIstMonth = opts.currentIstMonth || "2026-11";
  const createdTriggers = [];

  function makeRange(sheetObj, row1, col1, numRows, numCols) {
    return {
      getDisplayValue() {
        const val = (sheetObj.rows[row1 - 1] && sheetObj.rows[row1 - 1][col1 - 1]);
        return val === undefined || val === null ? "" : String(val);
      },
      getValue() {
        const val = (sheetObj.rows[row1 - 1] && sheetObj.rows[row1 - 1][col1 - 1]);
        return val === undefined ? "" : val;
      },
      setFormula(f) { return this.setValue(f); },
      getDisplayValues() {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const row = [];
          for (let c = 0; c < numCols; c++) {
            const val = (sheetObj.rows[row1 - 1 + r] && sheetObj.rows[row1 - 1 + r][col1 - 1 + c]);
            row.push(val === undefined || val === null ? "" : String(val));
          }
          out.push(row);
        }
        return out;
      },
      getValues() {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const row = [];
          for (let c = 0; c < numCols; c++) {
            const val = (sheetObj.rows[row1 - 1 + r] && sheetObj.rows[row1 - 1 + r][col1 - 1 + c]);
            row.push(val === undefined ? "" : val);
          }
          out.push(row);
        }
        return out;
      },
      setValues(vals) {
        for (let r = 0; r < vals.length; r++) {
          const idx = row1 - 1 + r;
          if (!sheetObj.rows[idx]) sheetObj.rows[idx] = [];
          for (let c = 0; c < vals[r].length; c++) {
            sheetObj.rows[idx][col1 - 1 + c] = vals[r][c];
          }
        }
        return this;
      },
      setValue(v) { return this.setValues([[v]]); },
      clearContent() {
        for (let r = 0; r < numRows; r++) {
          const idx = row1 - 1 + r;
          if (!sheetObj.rows[idx]) continue;
          for (let c = 0; c < numCols; c++) sheetObj.rows[idx][col1 - 1 + c] = "";
        }
        return this;
      },
      setFontWeight() { return this; },
      setBackground() { return this; },
      setFontColor() { return this; },
      setNumberFormat() { return this; },
      getDataValidations() { return []; },
      insertCheckboxes() { return this; },
      getFormula() { return ""; },
      getFormulas() { return [[]]; }
    };
  }

  function makeSheet(name, initialRows = [[]]) {
    const sheetObj = { name, rows: initialRows.map(r => [...r]), hidden: false };
    return {
      _raw: sheetObj,
      getName: () => name,
      getLastRow: () => sheetObj.rows.length,
      getLastColumn: () => sheetObj.rows.reduce((m, r) => Math.max(m, r.length), 0),
      getMaxColumns: () => 40,
      insertColumnsAfter() {},
      getRange: (r, c, nr = 1, nc = 1) => makeRange(sheetObj, r, c, nr, nc),
      getDataRange: () => makeRange(sheetObj, 1, 1, Math.max(1, sheetObj.rows.length), Math.max(1, sheetObj.rows.reduce((m, r) => Math.max(m, r.length), 0))),
      hideSheet() { sheetObj.hidden = true; },
      setFrozenRows() {}
    };
  }

  const sheets = {};
  for (const [name, rows] of Object.entries(sheetMap)) {
    sheets[name] = makeSheet(name, rows);
  }

  const ss = {
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => { sheets[name] = makeSheet(name, []); return sheets[name]; },
    getSpreadsheetTimeZone: () => "Asia/Kolkata"
  };

  const ctx = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Error,
    decodeURIComponent,
    encodeURIComponent,
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => Object.prototype.hasOwnProperty.call(propsStore, k) ? propsStore[k] : null,
        setProperty: (k, v) => { propsStore[k] = String(v); },
        deleteProperty: (k) => { delete propsStore[k]; }
      })
    },
    LockService: {
      getScriptLock: () => ({ waitLock() {}, releaseLock() {} })
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      flush() {},
      DataValidationCriteria: { CHECKBOX: "CHECKBOX" }
    },
    ContentService: {
      MimeType: { JSON: "application/json" },
      createTextOutput: (txt) => ({
        _txt: txt,
        setMimeType() { return this; },
        getContent() { return this._txt; }
      })
    },
    Session: { getScriptTimeZone: () => "Asia/Kolkata" },
    Utilities: {
      formatDate: (_d, _tz, fmt) => fmt === "yyyy-MM" ? currentIstMonth : "20261127-000000"
    },
    Logger: { log() {} },
    ScriptApp: {
      getProjectTriggers: () => createdTriggers.slice(),
      deleteTrigger: (t) => {
        const idx = createdTriggers.indexOf(t);
        if (idx > -1) createdTriggers.splice(idx, 1);
      },
      newTrigger: (fn) => ({
        timeBased: () => ({
          everyHours: (hrs) => ({
            create: () => {
              const t = { getHandlerFunction: () => fn, hours: hrs };
              createdTriggers.push(t);
              return t;
            }
          })
        })
      })
    },
    DriveApp: {
      getFolderById: () => ({ getName: () => "Clients", getFolders: () => ({ hasNext: () => false }), getFiles: () => ({ hasNext: () => false }) })
    },
    _props: propsStore,
    _sheets: sheets,
    _triggers: createdTriggers,
    _setIstMonth: (ym) => { currentIstMonth = ym; }
  };

  const src = fs.readFileSync(GS_PATH, "utf8");
  vm.createContext(ctx);
  vm.runInContext(src, ctx, { filename: "APPS_SCRIPT_AppSync.gs" });
  return ctx;
}

test("APPS_SCRIPT: enforces SYNC_SECRET when configured and defaults APP_PIN to empty", () => {
  const ctxOpen = createGasContext({}, { "PAID CLINTS": [["Sr. No.", "Client", "ID", "GST No."]], "Apne": [["Sr. No.", "Client"]] });
  const openRes = JSON.parse(ctxOpen.doGet({ parameter: {} }).getContent());
  assert.equal(openRes.status, "ok");
  assert.equal(openRes.hasSyncSecret, false);
  assert.equal(openRes.appPin, "", "APP_PIN must default to empty, never '123456'");

  const ctxAuth = createGasContext(
    { SYNC_SECRET: "super-secret-xyz" },
    { "PAID CLINTS": [["Sr. No.", "Client", "ID", "GST No."]], "Apne": [["Sr. No.", "Client"]] }
  );
  const deniedGet = JSON.parse(ctxAuth.doGet({ parameter: {} }).getContent());
  assert.equal(deniedGet.status, "error");
  assert.equal(deniedGet.code, "unauthorized");

  const okGet = JSON.parse(ctxAuth.doGet({ parameter: { syncSecret: "super-secret-xyz" } }).getContent());
  assert.equal(okGet.status, "ok");
  assert.equal(okGet.hasSyncSecret, true);

  const deniedPost = JSON.parse(ctxAuth.doPost({ postData: { contents: JSON.stringify({ action: "savePin", pin: "556677" }) } }).getContent());
  assert.equal(deniedPost.status, "error");
  assert.equal(deniedPost.code, "unauthorized");

  const okPost = JSON.parse(ctxAuth.doPost({ postData: { contents: JSON.stringify({ syncSecret: "super-secret-xyz", action: "savePin", pin: "556677" }) } }).getContent());
  assert.equal(okPost.status, "ok");
  assert.equal(ctxAuth._props.APP_PIN, "556677");
});

test("APPS_SCRIPT: doGet blocks state-mutating actions while allowing read-only sync actions", () => {
  const ctx = createGasContext({});
  assert.equal(ctx.isSafeGetAction_("getAllRov"), true);
  assert.equal(ctx.isSafeGetAction_("getEtsyMasterUrl"), true);
  assert.equal(ctx.isSafeGetAction_("listGstr1Json"), true);
  assert.equal(ctx.isSafeGetAction_("readGstr1Json"), true);
  assert.equal(ctx.isSafeGetAction_("saveClients"), false);
  assert.equal(ctx.isSafeGetAction_("saveFeeData"), false);
  assert.equal(ctx.isSafeGetAction_("sendDeviceOtp"), false);
  assert.equal(ctx.isSafeGetAction_("verifyDeviceOtp"), false);

  const blocked = JSON.parse(ctx.doGet({
    parameter: { payload: encodeURIComponent(JSON.stringify({ action: "saveFeeData", ledger: [] })) }
  }).getContent());
  assert.equal(blocked.status, "error");
  assert.equal(blocked.code, "method_not_allowed");
});

test("APPS_SCRIPT: getTabCols tracks GSTR2B_Status in maxCol", () => {
  const ctx = createGasContext({}, {
    "PAID CLINTS": [["Sr. No.", "Client", "ID", "GST No.", "GSTR2B_IGST", "GSTR2B_Status"]]
  });
  const cols = ctx.getTabCols(ctx._sheets["PAID CLINTS"]);
  assert.equal(cols.gstr2bIgst, 5);
  assert.equal(cols.gstr2bStatus, 6);
  assert.ok(cols.maxCol >= 23);
});

test("APPS_SCRIPT: saveFeeData merges stale revisions and honors deleted receipt tombstones", () => {
  const ctx = createGasContext({});
  const ss = ctx.SpreadsheetApp.getActiveSpreadsheet();

  const r1 = ctx.saveFeeData(ss, {
    baseRevision: 0,
    ledger: [
      { receiptNo: "RCP-1", clientKey: "C1", client: "ALPHA", amount: 500, date: "01/11/2026" },
      { receiptNo: "RCP-2", clientKey: "C2", client: "BETA", amount: 800, date: "02/11/2026" }
    ],
    profiles: { C1: { activeDueMon: 0 }, C2: { activeDueMon: 0 } },
    customFees: { C1: 500 },
    rates: { apne: 0 }
  });
  assert.equal(r1.status, "ok");
  assert.equal(r1.revision, 1);
  assert.equal(r1.merged, false);

  // Device B deletes RCP-1 on baseRevision=1 -> revision 2
  const r2 = ctx.saveFeeData(ss, {
    baseRevision: 1,
    deletedReceipts: ["RCP-1"],
    ledger: [{ receiptNo: "RCP-2", clientKey: "C2", client: "BETA", amount: 800, date: "02/11/2026" }],
    profiles: { C1: { activeDueMon: 1 }, C2: { activeDueMon: 0 } },
    customFees: { C1: 500 },
    rates: { apne: 0 }
  });
  assert.equal(r2.revision, 2);
  assert.deepEqual(Array.from(r2.deletedReceipts), ["RCP-1"]);

  // Device A syncs stale revision=0 still carrying RCP-1 plus a new RCP-3 -> merged without resurrecting RCP-1!
  const r3 = ctx.saveFeeData(ss, {
    baseRevision: 0,
    ledger: [
      { receiptNo: "RCP-1", clientKey: "C1", client: "ALPHA", amount: 500, date: "01/11/2026" },
      { receiptNo: "RCP-3", clientKey: "C3", client: "GAMMA", amount: 1200, date: "03/11/2026" }
    ],
    profiles: { C3: { activeDueMon: 0 } },
    customFees: { C3: 1200 },
    rates: { apne: 0 }
  });
  assert.equal(r3.status, "ok");
  assert.equal(r3.merged, true);
  assert.equal(r3.revision, 3);
  const savedNos = Array.from(ctx.readFeeData(ss).ledger.map(x => String(x.receiptNo))).sort();
  assert.deepStrictEqual(savedNos, ["RCP-2", "RCP-3"]);
});

test("APPS_SCRIPT: saveFeeData merge me profiles ke activeMonthPayments/manualActiveMonths DONO devices ke jodte hain (silent overwrite nahi)", () => {
  const ctx = createGasContext({});
  const ss = ctx.SpreadsheetApp.getActiveSpreadsheet();

  // Device A: client C1 ke liye Aug26 ka payment save kiya -> revision 1
  const r1 = ctx.saveFeeData(ss, {
    baseRevision: 0,
    ledger: [{ receiptNo: "RCP-A", clientKey: "C1", client: "ALPHA", amount: 300, date: "05/08/2026", saleMonthTag: "Aug26" }],
    profiles: {
      C1: {
        sixMonthPaid: true, activePaidMon: 1, activeDueMon: 1,
        activeMonthPayments: { Aug26: { date: "2026-08-05", amount: 300 } },
        manualActiveMonths: ["Aug26"]
      }
    },
    customFees: {},
    rates: { apne: 0 }
  });
  assert.equal(r1.status, "ok");
  assert.equal(r1.revision, 1);

  // Device B (stale baseRevision=0, Aug26 ke baare me anjaan): Sep26 ka payment push karta hai
  const r2 = ctx.saveFeeData(ss, {
    baseRevision: 0,
    ledger: [{ receiptNo: "RCP-B", clientKey: "C1", client: "ALPHA", amount: 300, date: "06/09/2026", saleMonthTag: "Sep26" }],
    profiles: {
      C1: {
        sixMonthPaid: true, activePaidMon: 1, activeDueMon: 0,
        activeMonthPayments: { Sep26: { date: "2026-09-06", amount: 300 } },
        manualActiveMonths: ["Sep26"]
      }
    },
    customFees: {},
    rates: { apne: 0 }
  });
  assert.equal(r2.status, "ok");
  assert.equal(r2.merged, true, "stale revision hone par merge hona chahiye");

  // Merge ke baad C1 ke payments me Aug26 (device A) AUR Sep26 (device B) DONO hone chahiye —
  // pehle incoming device B ka profile wholesale overwrite karta tha aur Aug26 chupchaap mit jata tha.
  const merged = ctx.readFeeData(ss).profiles["C1"];
  const pays = merged.activeMonthPayments || {};
  assert.ok(pays.Aug26 && pays.Aug26.date === "2026-08-05", `Aug26 payment record nahi khona chahiye — mila: ${JSON.stringify(pays)}`);
  assert.ok(pays.Sep26 && pays.Sep26.date === "2026-09-06", `Sep26 payment record bhi hona chahiye — mila: ${JSON.stringify(pays)}`);
  const manual = Array.isArray(merged.manualActiveMonths) ? merged.manualActiveMonths.slice().sort() : [];
  assert.deepStrictEqual(manual, ["Aug26", "Sep26"], "manualActiveMonths union hona chahiye");
});

test("APPS_SCRIPT: doGet decodes GSTR2B_Status failure flags (2B_FAILED / TCS_FAILED / NOT_GENERATED)", () => {
  const ctx = createGasContext({}, {
    "PAID CLINTS": [
      ["Sr. No.", "Client", "ID", "GST No.", "Portal_Period", "ECom_Gross", "GSTR2B_Status"],
      ["56", "SIMARAN ANSARI", "C56", "09FVVPA8695C1ZV", "2026-27 / 11", 787849, "2B_FAILED"],
      ["55", "SANDEEP GUPTA", "C55", "09ABCPG1111A1Z1", "2026-27 / 11", 0, "NOT_GENERATED|TCS_FAILED"]
    ]
  });
  const out = JSON.parse(ctx.doGet({ parameter: {} }).getContent());
  assert.equal(out.status, "ok");
  assert.equal(out.clients.length, 2);

  const c56 = out.clients.find(c => c.client === "SIMARAN ANSARI");
  assert.equal(c56.portalData.gstr2bStatus, "2B_FAILED");
  assert.equal(c56.portalData.gstr2bNotGenerated, false);
  assert.equal(Boolean(c56.portalData.missing && c56.portalData.missing.gstr2b), true);
  assert.equal(Boolean(c56.portalData.missing && c56.portalData.missing.tcs), false);
  assert.match(c56.portalData.partialNote, /GSTR-2B/);

  const c55 = out.clients.find(c => c.client === "SANDEEP GUPTA");
  assert.equal(c55.portalData.gstr2bStatus, "NOT_GENERATED|TCS_FAILED");
  assert.equal(c55.portalData.gstr2bNotGenerated, true);
  assert.equal(Boolean(c55.portalData.missing && c55.portalData.missing.gstr2b), false);
  assert.equal(Boolean(c55.portalData.missing && c55.portalData.missing.tcs), true);
  assert.match(c55.portalData.partialNote, /TCS/);
});

test("APPS_SCRIPT (v6.3.25): Fast Smart Sync dataVer + clientVer notModified short-circuit + doPost auto-bump", () => {
  const ctx = createGasContext({}, {
    "PAID CLINTS": [
      ["Sr. No.", "Client", "Firm", "GST No.", "Filed"],
      ["1", "TEST CLIENT", "TEST FIRM", "09ABCDE1234F1Z5", "Pending"]
    ]
  });

  // 1. Initial doGet returns dataVer + clients
  const first = JSON.parse(ctx.doGet({ parameter: {} }).getContent());
  assert.equal(first.status, "ok");
  assert.ok(first.dataVer, "doGet must return dataVer");
  assert.equal(first.clients.length, 1);

  // 2. Subsequent doGet with matching clientVer returns instant notModified: true without clients array
  const fast = JSON.parse(ctx.doGet({ parameter: { clientVer: first.dataVer } }).getContent());
  assert.equal(fast.status, "ok");
  assert.equal(fast.notModified, true);
  assert.equal(fast.dataVer, first.dataVer);
  assert.equal(fast.clients, undefined, "notModified fast response must omit heavy clients array");

  // 3. Explicit force=1 bypasses notModified even if clientVer matches
  const forced = JSON.parse(ctx.doGet({ parameter: { clientVer: first.dataVer, force: "1" } }).getContent());
  assert.equal(forced.status, "ok");
  assert.equal(forced.notModified, undefined);
  assert.equal(forced.clients.length, 1);

  // 4. Write action via doPost auto-bumps dataVer so next clientVer check gets fresh data
  const postRes = JSON.parse(ctx.doPost({
    postData: { contents: JSON.stringify({ action: "update", category: "PAID CLINTS", sheetSr: "1", client: "TEST CLIENT", firm: "TEST FIRM", gstin: "09ABCDE1234F1Z5", filed: true }) }
  }).getContent());
  assert.equal(postRes.status, "ok");
  assert.ok(postRes.dataVer && postRes.dataVer !== first.dataVer, "doPost write must bump dataVer");

  const afterWrite = JSON.parse(ctx.doGet({ parameter: { clientVer: first.dataVer } }).getContent());
  assert.equal(afterWrite.status, "ok");
  assert.equal(afterWrite.notModified, undefined, "stale clientVer after write must fetch fresh payload");
  assert.equal(afterWrite.dataVer, postRes.dataVer);
  assert.equal(afterWrite.clients[0].filed, true);
});

test("APPS_SCRIPT: Automatic Monthly Filing Status Reset unticks PAID CLINTS & Apne on month change without wiping current-month ticks", () => {
  const ctx = createGasContext({}, {
    "PAID CLINTS": [
      ["Sr No.", "CLIENT", "ID", "GST NO.", "FIRM", "MOB. NO.", "R DATE", "FILLING STATUS"],
      [1, "TAHSEEN ANSARI", "Z1", "09GGLPA9149F1Z2", "ZARA RUGS", "8115394848", "2026-04-01", true],
      [2, "BUSARA BANO", "B2", "09EMJPB3234G1Z8", "BUSARA CARPETS", "8604479012", "2026-04-02", false],
      ["", "", "", "", "", "", "", ""] // trailing blank row must stay blank
    ],
    "Apne": [
      ["Sr No.", "NAME", "ID", "GST NO.", "FIRM", "MOB. NO.", "R DATE", "FILLING STATUS"],
      [1, "RESHAMA BEGUM", "R1", "09IYHPB1900B1ZZ", "ASIAN HOME DECOR", "9721768510", "2026-01-01", true]
    ]
  }, { currentIstMonth: "2026-11" });

  // 1. First deploy mid-month (Nov 2026) locks current month WITHOUT clearing existing Nov ticks
  const nov1 = JSON.parse(ctx.doGet({ parameter: {} }).getContent());
  assert.equal(nov1.status, "ok");
  assert.equal(nov1.filingStatusMonth, "2026-11");
  assert.equal(ctx._props.FILING_STATUS_MONTH, "2026-11");
  assert.equal(nov1.clients.find(c => c.client === "TAHSEEN ANSARI").filed, true);
  assert.equal(nov1.clients.find(c => c.client === "RESHAMA BEGUM").filed, true);

  // 2. Same-month trigger run & fast clientVer sync preserve ticks
  const novTrig = ctx.resetMonthlyFilingStatus();
  assert.equal(novTrig.reset, false);
  const novFast = JSON.parse(ctx.doGet({ parameter: { clientVer: nov1.dataVer } }).getContent());
  assert.equal(novFast.notModified, true);

  // 3. Month rolls over to Dec 2026 (2026-12) -> stale clientVer MUST auto-untick and return fresh data!
  ctx._setIstMonth("2026-12");
  const dec1 = JSON.parse(ctx.doGet({ parameter: { clientVer: nov1.dataVer } }).getContent());
  assert.equal(dec1.status, "ok");
  assert.equal(dec1.notModified, undefined, "month rollover must invalidate clientVer cache");
  assert.ok(dec1.dataVer !== nov1.dataVer, "month rollover must bump dataVer");
  assert.equal(dec1.filingStatusMonth, "2026-12");
  assert.equal(ctx._props.FILING_STATUS_MONTH, "2026-12");
  assert.equal(dec1.clients.find(c => c.client === "TAHSEEN ANSARI").filed, false);
  assert.equal(dec1.clients.find(c => c.client === "BUSARA BANO").filed, false);
  assert.equal(dec1.clients.find(c => c.client === "RESHAMA BEGUM").filed, false);
  // Trailing blank row in PAID CLINTS must stay empty string, NOT turned into false
  assert.equal(ctx._sheets["PAID CLINTS"]._raw.rows[3][7], "");

  // 4. User files and ticks TAHSEEN ANSARI in Dec 2026 -> stays ticked throughout Dec 2026
  const decPost = JSON.parse(ctx.doPost({
    postData: { contents: JSON.stringify({ action: "update", category: "PAID CLINTS", sheetSr: "1", client: "TAHSEEN ANSARI", firm: "ZARA RUGS", gstin: "09GGLPA9149F1Z2", filed: true }) }
  }).getContent());
  assert.equal(decPost.status, "ok");
  assert.equal(ctx.resetMonthlyFilingStatus().reset, false);
  assert.equal(ctx._sheets["PAID CLINTS"]._raw.rows[1][7], true);

  // 5. Next month (Jan 2027) arrives and first action is a doPost ticking BUSARA BANO ->
  // old Dec tick (TAHSEEN) gets unticked FIRST, and new Jan tick (BUSARA) stays true!
  ctx._setIstMonth("2027-01");
  const janPost = JSON.parse(ctx.doPost({
    postData: { contents: JSON.stringify({ action: "update", category: "PAID CLINTS", sheetSr: "2", client: "BUSARA BANO", firm: "BUSARA CARPETS", gstin: "09EMJPB3234G1Z8", filed: true }) }
  }).getContent());
  assert.equal(janPost.status, "ok");
  assert.equal(ctx._props.FILING_STATUS_MONTH, "2027-01");
  assert.equal(ctx._sheets["PAID CLINTS"]._raw.rows[1][7], false, "Previous month tick must be cleared before applying new month edit");
  assert.equal(ctx._sheets["PAID CLINTS"]._raw.rows[2][7], true, "New month tick applied via doPost must stay ticked");

  // 6. Installing trigger creates single deduplicated hourly trigger
  ctx.installMonthlyFilingResetTrigger();
  ctx.installMonthlyFilingResetTrigger();
  assert.equal(ctx._triggers.length, 1);
  assert.equal(ctx._triggers[0].getHandlerFunction(), "resetMonthlyFilingStatus");
  assert.equal(ctx._triggers[0].hours, 1);
});


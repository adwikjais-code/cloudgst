# Bug Check Report — 8 December 2026 (v1.29.5 / web v6.3.65)

> Poora code review kiya gaya: `server.js`, `web/js/*.js` (11 modules), `web/index.html`,
> `APPS_SCRIPT_AppSync.gs`, `scripts/build-web.js`, `test/` — plus static analysis (jshint),
> cross-file scope check, aur **asli executable regression tests** (sirf claim nahi).
> Tests: `npm test` **226/226 pass** (215 purane + 11 naye).

## Kaise check kiya
1. **Static analysis** — jshint (sab files), syntax check, cross-file const/let redeclaration check
   (11 scripts ek shared scope me chalte hain — `node --check` combined bundle par).
2. **Logic review** — GSTR-1 JSON builder + validation (GSTN schema), fee module date math,
   multi-device Sheet sync (FEE_REVISION merge), Apps Script backend auth + saveFeeData, bridge server routes.
3. **Domain checks** — B2CL threshold (Notification 12/2024: Aug-2024 se ₹1 Lakh — code sahi hai),
   GSTIN check-digit algorithm, state code master, GSTN JSON shapes (b2b/cdnr/cdnur/exp).
4. **Asli tests likhe** — `test/bugcheck_2026_12_08.test.js` (10 tests) + `test/apps_script.test.js` (1 test)
   jo bug-fix se PEHLE fail aur AB pass hote hain.

---

## 🔴 5 asli bug mile — sab fix + test ho gaye

### Bug 1: Multi-rate credit/debit notes par jhootha "Note number do baar aaya hai" error
`validateGstr1Json` ka `noteDupNt` sirf note number dekhta tha — ek hi note ke do rates
(jaise 5% + 12%) wali rows par **false duplicate error** aa jata tha, aur builder to unhe
sahi se merge karta hi tha (validation aur builder me contradiction). Do suppliers ka same
note number bhi galti se duplicate mana jata tha (invoices me yeh allow hai, notes me nahi tha).
**Fix:** `noteDupNt` ab invoice-wale `noteDup` jaisa rate+supplier-aware hai —
same note + same rate hi asli duplicate; multi-rate merge allowed; CDNR/CDNUR cross-table dup ab bhi pakadta hai.
**Test:** 4 tests (multi-rate pass, same-rate dup fail, alag-supplier pass, cross-table dup fail) ✅

### Bug 2: CDNUR (unregistered notes) ka JSON galat banta tha
- `nt_dt` **raw** jaata tha (CDNR me `toGstPortalDateStr` se normalize hota tha) — "31/10/2026"
  type karne par JSON me waise hi jaata aur portal reject karta; baaki tables me flexible dates chalti thin.
- Multi-rate CDNUR note par builder **duplicate `cdnur[]` entries** banata tha (CDNR merge karta hai).
- `nt_num` par `cleanGstDocNum` bhi nahi lagta tha (16-char/charset guard missing).
**Fix:** CDNUR ab CDNR jaisa — date normalize, doc-num clean, same-note multi-rate merge (1 entry, kai `itms`).
**Test:** 3 tests ✅

### Bug 3: B2CL credit note ka POS hardcoded "96" tha — aur UI me POS field tha hi nahi
CDNUR add form me POS input na hone ke kaaran har note `pos: "96"` (Other Territory) ke saath
banta tha. Export notes ke liye 96 theek hai, par **B2CL note me buyer ka state code** chahiye —
validation har B2CL note par error deti thi ("buyer ka state chahiye") jabki user theek kar hi nahi sakta tha.
Saath hi `GST_VALID_STATE_CODES` me official code **"96" tha hi nahi** (97 tha).
**Fix:** CDNUR form me naya **POS (State Code)** field (default 96), B2CL me add-se-pehle validation,
validation me 96 ko B2CL ke liye explicitly reject, aur state-code master me "96" add.
**Test:** 2 tests ✅

### Bug 4: `addMonthsToPtDate` — PT Date ka din bhool jata tha (day drift)
"15-Jun-2026" PT + 6 mahine = **"30-Dec-2026"** ban jata tha (asli din 15 chhoot jata tha).
`parsed.d` tha hi nahi use — aur Feb wala special-case mathematically no-op tha (min(30,28)=28),
jo batata hai ki `parsed.d` galti se drop hua tha.
**Fix:** `Math.min(Math.min(parsed.d || 30, 30), lastDayOfNewMonth)` — 30-style convention
(30/31 wale dates) **bilkul waise hi** chalte hain; sirf 1–29 wale din ab preserve hote hain; Feb month-end (28/29).
**Test:** 1 test (7 cases) ✅

### Bug 5: Fee sync — multi-device merge me payment records chupchaap mit jate the
`saveFeeData` ka FEE_REVISION merge **ledger** ke liye union+tombstones se theek tha, par
**profiles** ke liye per-key last-writer-wins tha: Device B ka stale push, Device A ke
`activeMonthPayments` (mahine ke payment records) overwrite kar deta tha — README ke
"merge cleanly without silently overwriting" wale wade ke khilaaf.
**Fix:** profile ab field-wise merge hota hai — scalars incoming jeetta hai, par
`activeMonthPayments` (per month) aur `manualActiveMonths` **dono devices ke jodte hain**.
**Test:** 1 test ✅ (Aug26 + Sep26 dono records merge me zinda)
**Jaani hui limitation:** month-payment ka deletion (record clear karna) abhi bhi stale push se
"resurrect" ho sakta hai (ledger ke liye tombstones hain, month-payments ke liye nahi) — future work.

---

## 🟡 Report-only (abhi fix nahi kiye — aapki marzi se)

| # | Kya | Kahan | Risk |
|---|-----|-------|------|
| 1 | Hardcoded "BUSARA" client hack: naam me "BUSARA" hone par Jul26/Aug26/Sep26 sale months chupchaap add | `fee-module.js` `getDetectedSaleMonthsForClient` | Kisi bhi "BUSARA" naam wale future client par phantom sale months; data fix karne ke baad hata dein |
| 2 | `itms[].num` rate-based (`rt*100+1`) — offline tool sequential 1,2,3 deta hai | `json-generator.js` b2b/b2cl/cdnr/cdnur | Portal abhi accept karta hai; kabhi strict validation lag gayi to badalna padega |
| 3 | CDNUR `pos` default 96 — export notes ke liye theek, par agar portal kabhi EXP notes me specific country POS maange to check karein | `json-generator.js` | Low |
| 4 | `etsyMoney` me "-" kahin bhi ho to amount negative | `etsy-parser.js` | Low (amount fields me "-" normally sign hi hota hai) |
| 5 | Bridge `/debug` endpoint `lastDebug` dikhata hai (API_SECRET ke saath protected hai) | `server.js` | Acceptable — secret ke bina band |

## ✅ Jo theek mila (specially check kiya, bug NAHI hai)
- **B2CL threshold ₹1,00,000** validation me sahi hai (Aug-2024 rule) — sirf UI text "₹2.5 Lakh" purana tha (wo bhi fix kar diya).
- **ZIP reader** (readJsonFilesFromBuffer): zip-bomb/path-traversal/method checks solid hain.
- **Bridge auth**: `timingSafeEq`, fail-closed API_SECRET, strict CORS allowlist — solid.
- **Apps Script auth**: `isAppsScriptAuthorized_` doPost+doGet dono par, timing-safe compare.
- **fetch-all partial contract** + `not_generated` handling consistent hai app aur bridge me.
- **Fee revision tombstones** (deleted receipts) — resurrection blocked, test bhi hai.
- **Cross-file shared scope** (11 js fragments) — koi duplicate top-level declaration nahi (combined parse check kiya).
- **GSTR-1 totals/sign logic** (credit note negative, debit positive), HSN split schema (GST3.2.4), doc_issue shape — sahi.

## Files changed
- `web/js/json-generator.js` — Bugs 1, 2, 3 + stale ₹2.5L text
- `web/js/fee-module.js` — Bug 4
- `web/index.html` — Bug 3 (POS field) + threshold text
- `APPS_SCRIPT_AppSync.gs` — Bug 5 (profile union merge)
- `test/bugcheck_2026_12_08.test.js` — naye regression tests (10)
- `test/apps_script.test.js` — +1 merge test
- `android/app/src/main/assets/app/` — `npm run build:web` se rebuild (test #191 enforce karta hai)

## Final verification
```
npm test        → 226/226 pass
npm run build:web → built assets == web sources (test verified)
```

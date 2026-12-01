import Foundation

enum Reg01TargetTab: String, CaseIterable, Identifiable {
    case auto = "Smart Auto-Detect"
    case partA = "Part A · New Reg"
    case trnLogin = "Part A · TRN Login"
    case business = "Business Details"
    case promoter = "Promoter / Proprietor"
    case authSignatory = "Authorized Signatory"
    case ppob = "Principal Place (PPOB)"
    case goodsHsn = "Goods / Carpet HSN"
    case verification = "Verification & EVC"

    var id: String { rawValue }
}

enum Reg01AutoFillEngine {

    static func buildFillJS(draft: Reg01Draft, target: Reg01TargetTab) -> String {
        let payload: [String: Any] = [
            "target": target.rawValue,
            "iAmA": draft.iAmA,
            "state": draft.state,
            "district": draft.district,
            "legalName": draft.legalName,
            "pan": draft.pan.uppercased(),
            "email": draft.email,
            "mobile": draft.mobile,
            "trn": draft.trn,
            "tradeName": draft.tradeName.isEmpty ? draft.legalName : draft.tradeName,
            "constitution": draft.constitution,
            "reasonToObtain": draft.reasonToObtain,
            "commencementDate": draft.commencementDate,
            "firstName": draft.firstName,
            "middleName": draft.middleName,
            "lastName": draft.lastName,
            "fatherFirstName": draft.fatherFirstName,
            "fatherMiddleName": draft.fatherMiddleName,
            "fatherLastName": draft.fatherLastName,
            "dob": draft.dob,
            "gender": draft.gender,
            "designation": draft.designation,
            "isAuthorizedSignatory": draft.isAuthorizedSignatory,
            "resBuildingNo": draft.resBuildingNo,
            "resFloorNo": draft.resFloorNo,
            "resBuildingName": draft.resBuildingName,
            "resRoad": draft.resRoad,
            "resLocality": draft.resLocality,
            "resCity": draft.resCity,
            "resState": draft.resState.isEmpty ? draft.state : draft.resState,
            "resDistrict": draft.resDistrict.isEmpty ? draft.district : draft.resDistrict,
            "resPinCode": draft.resPinCode,
            "ppobBuildingNo": draft.ppobBuildingNo,
            "ppobFloorNo": draft.ppobFloorNo,
            "ppobBuildingName": draft.ppobBuildingName,
            "ppobRoad": draft.ppobRoad,
            "ppobLocality": draft.ppobLocality,
            "ppobCity": draft.ppobCity,
            "ppobState": draft.ppobState.isEmpty ? draft.state : draft.ppobState,
            "ppobDistrict": draft.ppobDistrict.isEmpty ? draft.district : draft.ppobDistrict,
            "ppobPinCode": draft.ppobPinCode,
            "ppobNatureOfPossession": draft.ppobNatureOfPossession,
            "ppobNatureOfBusiness": draft.ppobNatureOfBusiness,
            "hsnCodes": draft.hsnCodes.prefix(5).map { $0.code.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        ]

        let jsonData = (try? JSONSerialization.data(withJSONObject: payload, options: [])) ?? Data("{}".utf8)
        let jsonStr = String(data: jsonData, encoding: .utf8) ?? "{}"

        return """
        (function(D) {
          function norm(s) { return String(s || '').toLowerCase().replace(/\\s+/g, ' ').trim(); }
          function vis(el) {
            if (!el || el.disabled) return false;
            var st = getComputedStyle(el);
            if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) return false;
            var r = el.getBoundingClientRect();
            return r.width > 4 && r.height > 4;
          }
          function meta(el) {
            var lbl = '';
            if (el.id) {
              var l = document.querySelector('label[for="' + el.id.replace(/"/g, '\\"') + '"]');
              if (l) lbl = l.innerText || l.textContent || '';
            }
            if (!lbl && el.closest) {
              var grp = el.closest('.form-group, td, .col-sm-4, .col-sm-6, .col-md-4, .col-md-6, .row, div');
              if (grp) {
                var gl = grp.querySelector('label');
                if (gl) lbl = gl.innerText || gl.textContent || '';
                else lbl = (grp.innerText || '').slice(0, 120);
              }
            }
            return norm([el.id, el.name, el.placeholder, el.getAttribute('ng-model'), el.getAttribute('aria-label'), lbl].join(' '));
          }
          function ngSync(el) {
            try {
              if (window.angular && angular.element) {
                var ael = angular.element(el);
                ael.triggerHandler('input');
                ael.triggerHandler('change');
                var sc = ael.scope && ael.scope();
                if (sc && sc.$applyAsync) sc.$applyAsync();
              }
            } catch (e) {}
          }
          function setInput(el, val) {
            if (!el || !val) return false;
            try {
              el.focus();
              var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
              var desc = Object.getOwnPropertyDescriptor(proto, 'value');
              if (desc && desc.set) desc.set.call(el, val);
              else el.value = val;
              el.dispatchEvent(new Event('input', { bubbles: true }));
              el.dispatchEvent(new Event('change', { bubbles: true }));
              el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
              el.dispatchEvent(new Event('blur', { bubbles: true }));
              ngSync(el);
              return true;
            } catch (e) { return false; }
          }
          function setSelect(el, wanted) {
            if (!el || !wanted) return false;
            var w = norm(wanted);
            var opts = Array.prototype.slice.call(el.options || []);
            var best = opts.find(function(o) { return norm(o.text) === w; })
              || opts.find(function(o) { return norm(o.text).indexOf(w) >= 0 && norm(o.text) !== 'select'; })
              || opts.find(function(o) { return w.indexOf(norm(o.text)) >= 0 && norm(o.text).length >= 3 && norm(o.text) !== 'select'; });
            if (!best) return false;
            el.value = best.value;
            el.selectedIndex = best.index;
            el.dispatchEvent(new Event('change', { bubbles: true }));
            el.dispatchEvent(new Event('blur', { bubbles: true }));
            ngSync(el);
            return true;
          }
          function allInputs() {
            return Array.prototype.slice.call(document.querySelectorAll('input, textarea')).filter(function(el) {
              var t = (el.type || 'text').toLowerCase();
              if (t === 'hidden' || t === 'submit' || t === 'button' || t === 'file' || t === 'checkbox' || t === 'radio') return false;
              if (el.readOnly) return false;
              var m = meta(el);
              if (/captcha|cap_code|fo-captcha/.test(m)) return false;
              return vis(el);
            });
          }
          function allSelects() {
            return Array.prototype.slice.call(document.querySelectorAll('select')).filter(vis);
          }
          function findInput(re, excludeRe) {
            return allInputs().find(function(el) {
              var m = meta(el);
              return re.test(m) && (!excludeRe || !excludeRe.test(m));
            });
          }
          function findSelect(re, excludeRe) {
            return allSelects().find(function(el) {
              var m = meta(el);
              return re.test(m) && (!excludeRe || !excludeRe.test(m));
            });
          }
          function clickRadioByLabel(wanted) {
            if (!wanted) return false;
            var w = norm(wanted);
            var radios = Array.prototype.slice.call(document.querySelectorAll('input[type="radio"]')).filter(vis);
            for (var i = 0; i < radios.length; i++) {
              var m = meta(radios[i]);
              if (m.indexOf(w) >= 0) {
                radios[i].click();
                radios[i].checked = true;
                radios[i].dispatchEvent(new Event('change', { bubbles: true }));
                ngSync(radios[i]);
                return true;
              }
            }
            return false;
          }
          function setCheckboxByLabel(re, wantChecked) {
            var boxes = Array.prototype.slice.call(document.querySelectorAll('input[type="checkbox"]')).filter(vis);
            for (var i = 0; i < boxes.length; i++) {
              var m = meta(boxes[i]);
              if (re.test(m)) {
                if (Boolean(boxes[i].checked) !== Boolean(wantChecked)) {
                  boxes[i].click();
                  ngSync(boxes[i]);
                }
                return true;
              }
            }
            return false;
          }
          function selectCascadeStateDistrict(stateVal, distVal, filled) {
            var stSel = findSelect(/state|ut\\b/);
            if (stSel && setSelect(stSel, stateVal)) {
              filled.push('State');
              if (distVal) {
                var tries = 0;
                var timer = setInterval(function() {
                  tries++;
                  var dSel = findSelect(/district/);
                  if (dSel && dSel.options && dSel.options.length > 1 && setSelect(dSel, distVal)) {
                    clearInterval(timer);
                  } else if (tries >= 18) {
                    clearInterval(timer);
                  }
                }, 250);
              }
            } else if (distVal) {
              var dSel2 = findSelect(/district/);
              if (dSel2 && setSelect(dSel2, distVal)) filled.push('District');
            }
          }
          function focusCaptcha() {
            var cap = Array.prototype.slice.call(document.querySelectorAll('input')).find(function(el) {
              return vis(el) && /captcha/.test(meta(el));
            });
            if (cap) { try { cap.focus(); cap.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) {} }
          }

          var filled = [];
          var pageText = norm((document.body && document.body.innerText) || '').slice(0, 6000);
          var activeTabEl = document.querySelector('.nav-tabs li.active, .reg-tab.active, .tab-pane.active, li.active a');
          var activeTabTxt = norm(activeTabEl ? activeTabEl.innerText : '');

          function detectTab() {
            if (D.target && D.target !== 'Smart Auto-Detect') return D.target;
            if (/temporary reference number/.test(pageText) && findInput(/trn|temporary reference/)) return 'Part A · TRN Login';
            if (/i am a/.test(pageText) && /legal name of the business/.test(pageText)) return 'Part A · New Reg';
            if (/top 5 commodities|search hsn|goods and services/.test(activeTabTxt + ' ' + pageText) && findInput(/hsn|commodit|sac/)) return 'Goods / Carpet HSN';
            if (/verification/.test(activeTabTxt) || (/i hereby solemnly affirm/.test(pageText) && /submit with evc/.test(pageText))) return 'Verification & EVC';
            if (/principal place of business/.test(activeTabTxt) || (/nature of possession/.test(pageText) && /building no|flat no/.test(pageText))) return 'Principal Place (PPOB)';
            if (/promoter|partners|proprietor/.test(activeTabTxt) || (/father/.test(pageText) && /date of birth/.test(pageText))) return 'Promoter / Proprietor';
            if (/authorized signatory/.test(activeTabTxt) || /primary authorized signatory/.test(pageText)) return 'Authorized Signatory';
            if (/business details/.test(activeTabTxt) || /trade name/.test(pageText) && /constitution of business/.test(pageText)) return 'Business Details';
            return 'Part A · New Reg';
          }

          var tab = detectTab();

          if (tab === 'Part A · New Reg') {
            clickRadioByLabel('new registration');
            var iam = findSelect(/i am a|applicant|taxpayer/);
            if (iam && setSelect(iam, D.iAmA || 'Taxpayer')) filled.push('I am a');
            selectCascadeStateDistrict(D.state, D.district, filled);
            var ln = findInput(/legal name/);
            if (ln && setInput(ln, D.legalName)) filled.push('Legal Name');
            var pan = findInput(/\\bpan\\b|permanent account/);
            if (pan && setInput(pan, D.pan)) filled.push('PAN');
            var em = findInput(/email/);
            if (em && setInput(em, D.email)) filled.push('Email');
            var mob = findInput(/mobile/);
            if (mob && setInput(mob, D.mobile)) filled.push('Mobile');
            focusCaptcha();
          } else if (tab === 'Part A · TRN Login') {
            clickRadioByLabel('temporary reference number');
            setTimeout(function() {
              var trnEl = findInput(/trn|temporary reference/);
              if (trnEl) setInput(trnEl, D.trn);
              focusCaptcha();
            }, 250);
            if (D.trn) filled.push('TRN');
          } else if (tab === 'Business Details') {
            var tn = findInput(/trade name/);
            if (tn && setInput(tn, D.tradeName)) filled.push('Trade Name');
            var cons = findSelect(/constitution/);
            if (cons && setSelect(cons, D.constitution)) filled.push('Constitution');
            var rsn = findSelect(/reason to obtain|reason for/);
            if (rsn && setSelect(rsn, D.reasonToObtain)) filled.push('Reason');
            var dt = findInput(/commencement|date of commencement/);
            if (dt && setInput(dt, D.commencementDate)) filled.push('Commencement Date');
          } else if (tab === 'Promoter / Proprietor') {
            var fn = findInput(/first name/, /father|husband/);
            if (fn && setInput(fn, D.firstName)) filled.push('First Name');
            var mn = findInput(/middle name/, /father|husband/);
            if (mn && D.middleName && setInput(mn, D.middleName)) filled.push('Middle Name');
            var ln2 = findInput(/last name/, /father|husband/);
            if (ln2 && D.lastName && setInput(ln2, D.lastName)) filled.push('Last Name');
            var ffn = findInput(/father.*first|first.*father|f_fname|ffname/);
            if (ffn && setInput(ffn, D.fatherFirstName)) filled.push('Father First Name');
            var fmn = findInput(/father.*middle|middle.*father|f_mname|fmname/);
            if (fmn && D.fatherMiddleName && setInput(fmn, D.fatherMiddleName)) filled.push('Father Middle Name');
            var fln = findInput(/father.*last|last.*father|f_lname|flname/);
            if (fln && D.fatherLastName && setInput(fln, D.fatherLastName)) filled.push('Father Last Name');
            var dob = findInput(/date of birth|\\bdob\\b/);
            if (dob && setInput(dob, D.dob)) filled.push('DOB');
            var mob2 = findInput(/mobile/);
            if (mob2 && setInput(mob2, D.mobile)) filled.push('Mobile');
            var em2 = findInput(/email/);
            if (em2 && setInput(em2, D.email)) filled.push('Email');
            if (clickRadioByLabel(D.gender)) filled.push('Gender');
            var des = findInput(/designation|status/);
            if (des && setInput(des, D.designation)) filled.push('Designation');
            var rBno = findInput(/building.*no|flat.*no|door.*no/);
            if (rBno && setInput(rBno, D.resBuildingNo)) filled.push('Building No');
            var rFl = findInput(/floor/);
            if (rFl && D.resFloorNo && setInput(rFl, D.resFloorNo)) filled.push('Floor');
            var rBn = findInput(/premises|building.*name/);
            if (rBn && D.resBuildingName && setInput(rBn, D.resBuildingName)) filled.push('Building Name');
            var rRd = findInput(/road|street/);
            if (rRd && D.resRoad && setInput(rRd, D.resRoad)) filled.push('Road');
            var rLoc = findInput(/locality|sub locality|village/);
            if (rLoc && D.resLocality && setInput(rLoc, D.resLocality)) filled.push('Locality');
            var rCity = findInput(/city|town/);
            if (rCity && D.resCity && setInput(rCity, D.resCity)) filled.push('City');
            selectCascadeStateDistrict(D.resState, D.resDistrict, filled);
            var rPin = findInput(/pin\\s*code|pincode/);
            if (rPin && setInput(rPin, D.resPinCode)) filled.push('PIN');
            if (D.isAuthorizedSignatory && setCheckboxByLabel(/authorized signatory|also authorized/, true)) {
              filled.push('Also Authorized Signatory');
            }
          } else if (tab === 'Authorized Signatory') {
            if (setCheckboxByLabel(/primary authorized signatory/, true)) filled.push('Primary Auth Signatory');
          } else if (tab === 'Principal Place (PPOB)') {
            var pBno = findInput(/building.*no|flat.*no|door.*no/);
            if (pBno && setInput(pBno, D.ppobBuildingNo)) filled.push('Building No');
            var pFl = findInput(/floor/);
            if (pFl && D.ppobFloorNo && setInput(pFl, D.ppobFloorNo)) filled.push('Floor');
            var pBn = findInput(/premises|building.*name/);
            if (pBn && D.ppobBuildingName && setInput(pBn, D.ppobBuildingName)) filled.push('Premises');
            var pRd = findInput(/road|street/);
            if (pRd && D.ppobRoad && setInput(pRd, D.ppobRoad)) filled.push('Road/Street');
            var pLoc = findInput(/locality|sub locality/);
            if (pLoc && D.ppobLocality && setInput(pLoc, D.ppobLocality)) filled.push('Locality');
            var pCity = findInput(/city|town|village/);
            if (pCity && D.ppobCity && setInput(pCity, D.ppobCity)) filled.push('City/Town');
            selectCascadeStateDistrict(D.ppobState, D.ppobDistrict, filled);
            var pPin = findInput(/pin\\s*code|pincode/);
            if (pPin && setInput(pPin, D.ppobPinCode)) filled.push('PIN');
            var em3 = findInput(/email/);
            if (em3 && setInput(em3, D.email)) filled.push('Office Email');
            var mob3 = findInput(/mobile/);
            if (mob3 && setInput(mob3, D.mobile)) filled.push('Office Mobile');
            var poss = findSelect(/nature of possession|possession/);
            if (poss && setSelect(poss, D.ppobNatureOfPossession)) filled.push('Possession');
            var nobs = D.ppobNatureOfBusiness || [];
            var nobHit = 0;
            for (var k = 0; k < nobs.length; k++) {
              var kw = norm(nobs[k]).split('/')[0].trim();
              if (kw && setCheckboxByLabel(new RegExp(kw.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&'), 'i'), true)) {
                nobHit++;
              }
            }
            if (nobHit > 0) filled.push('Business Activity (' + nobHit + ')');
          } else if (tab === 'Goods / Carpet HSN') {
            var codes = D.hsnCodes || [];
            var hsnBox = findInput(/hsn|commodit|search.*goods|description/);
            if (hsnBox && codes.length) {
              var idx = 0;
              function addNextHsn() {
                if (idx >= codes.length) return;
                var code = codes[idx++];
                setInput(hsnBox, code);
                setTimeout(function() {
                  var items = Array.prototype.slice.call(document.querySelectorAll('.dropdown-menu li, .ui-menu-item, ul.typeahead li, .autocomplete li, .angucomplete-row, mat-option, li a')).filter(vis);
                  var match = items.find(function(it) { return norm(it.innerText).indexOf(code) >= 0; });
                  if (match) { match.click(); }
                  setTimeout(addNextHsn, 700);
                }, 950);
              }
              addNextHsn();
              filled.push('Queued ' + codes.length + ' Carpet HSNs (' + codes.join(', ') + ')');
            }
          } else if (tab === 'Verification & EVC') {
            if (setCheckboxByLabel(/solemnly affirm|declaration|verify|hereby/, true)) filled.push('Declaration Checked');
            var sigSel = findSelect(/authorized signatory|name of authorized/);
            if (sigSel && sigSel.options && sigSel.options.length > 1) {
              if (!setSelect(sigSel, D.legalName)) {
                sigSel.selectedIndex = 1;
                sigSel.dispatchEvent(new Event('change', { bubbles: true }));
                ngSync(sigSel);
              }
              filled.push('Signatory Selected');
            }
            var plc = findInput(/place/);
            var placeVal = D.ppobCity || D.ppobDistrict || D.district || D.state;
            if (plc && setInput(plc, placeVal)) filled.push('Place');
            var evcBtn = Array.prototype.slice.call(document.querySelectorAll('button, input[type="button"], a')).find(function(b) {
              return vis(b) && /submit with evc/.test(norm(b.innerText || b.value));
            });
            if (evcBtn) { try { evcBtn.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) {} }
          }

          return JSON.stringify({
            tab: tab,
            count: filled.length,
            filled: filled
          });
        })(\(jsonStr));
        """
    }
}

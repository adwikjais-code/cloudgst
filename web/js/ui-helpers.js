    (function () {
      var btn = document.getElementById("masterActionsDropdownBtn");
      var panel = document.getElementById("masterActionsDropdownPanel");
      if (!btn || !panel) return;
      function close() { panel.classList.add("hidden"); btn.setAttribute("aria-expanded", "false"); }
      function open() { panel.classList.remove("hidden"); btn.setAttribute("aria-expanded", "true"); }
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        if (panel.classList.contains("hidden")) open(); else close();
      });
      panel.addEventListener("click", function (e) {
        if (e.target.closest("button") || e.target.closest("label")) setTimeout(close, 80);
      });
      document.addEventListener("click", function (e) {
        if (!panel.classList.contains("hidden") && !panel.contains(e.target) && e.target !== btn && !btn.contains(e.target)) close();
      });
      document.addEventListener("keydown", function (e) { if (e.key === "Escape") close(); });
    })();

    (function () {
      var KEY = "gst_show_sheet_refs";
      function read() { try { return localStorage.getItem(KEY) === "1"; } catch (e) { return false; } }
      function applyColspans(on) {
        var cells = document.querySelectorAll("[data-sref-colspan-off]");
        for (var i = 0; i < cells.length; i++) {
          var td = cells[i];
          if (!td.getAttribute("data-sref-colspan-on")) {
            td.setAttribute("data-sref-colspan-on", td.getAttribute("colspan") || "1");
          }
          td.setAttribute("colspan", on ? td.getAttribute("data-sref-colspan-on") : td.getAttribute("data-sref-colspan-off"));
        }
      }
      // OPTION element ke andar span nahi chal sakta, isliye text swap karte hain
      var OPT_STRIP = /\s*\((?:Sheet\s+)?(?:Row|Rows|Col|Cols|Cell)\b[^)]{0,30}\)|\s*\([A-N]\d{0,2}\)/g;
      function applyOptions(on) {
        var opts = document.querySelectorAll("[data-sref-opt]");
        for (var i = 0; i < opts.length; i++) {
          var o = opts[i];
          if (!o.getAttribute("data-sref-opt-on")) o.setAttribute("data-sref-opt-on", o.textContent);
          var full = o.getAttribute("data-sref-opt-on");
          o.textContent = on ? full : full.replace(OPT_STRIP, "");
        }
      }
      function apply(on) {
        document.body.classList.toggle("show-srefs", !!on);
        var boxes = document.querySelectorAll(".sref-toggle-input");
        for (var i = 0; i < boxes.length; i++) boxes[i].checked = !!on;
        applyColspans(!!on);
        applyOptions(!!on);
      }
      apply(read());
      var boxes = document.querySelectorAll(".sref-toggle-input");
      for (var i = 0; i < boxes.length; i++) {
        boxes[i].addEventListener("change", function (ev) {
          var on = !!ev.target.checked;
          try { localStorage.setItem(KEY, on ? "1" : "0"); } catch (e) {}
          apply(on);
        });
      }
      // Tables dobara render hone par colspan phir se set karna padta hai
      var pending = false;
      var raf = (typeof requestAnimationFrame === "function") ? requestAnimationFrame : function (fn) { return setTimeout(fn, 16); };
      function schedule() {
        if (pending) return;
        pending = true;
        raf(function () { pending = false; applyColspans(document.body.classList.contains("show-srefs")); });
      }
      if (typeof MutationObserver !== "undefined") {
        var obs = new MutationObserver(schedule);
        ["pageJsonMain", "pageMasterMain"].forEach(function (id) {
          var el = document.getElementById(id);
          if (el) obs.observe(el, { childList: true, subtree: true });
        });
      }
    })();

    // v6.3.74: form/modal bharte waqt galti se "Cancel" dab jata hai — ab Yes/No lagega
    // bina confirm ke cancel nahi hoga (fee modal, quick preset, change PIN, portal — sab).
    (function () {
      if (window.__cgCancelGuardInstalled) return;
      window.__cgCancelGuardInstalled = true;
      var bar = null, hideT = null, bypass = false;
      function isCancelEl(el) {
        try {
          if (!el || el.nodeType !== 1) return false;
          var tag = String(el.tagName || "").toUpperCase();
          if (tag === "INPUT") {
            var typ = String(el.type || "").toLowerCase();
            if (typ !== "button" && typ !== "submit" && typ !== "reset") return false;
            if (!/^cancel$/i.test(String(el.value || "").trim())) return false;
          } else if (tag === "BUTTON" || tag === "A" || String((el.getAttribute && el.getAttribute("role")) || "") === "button") {
            if (!/^cancel$/i.test(String(el.textContent || "").trim())) return false;
          } else {
            return false;
          }
          if (bar && bar.contains && bar.contains(el)) return false;
          return true;
        } catch (_) { return false; }
      }
      function hideBar() { try { if (bar) bar.style.display = "none"; } catch (_) {} clearTimeout(hideT); }
      function showBar(onYes) {
        try {
          if (!bar) {
            bar = document.createElement("div");
            bar.id = "__cgCancelGuardBar";
            bar.style.cssText = "position:fixed;left:50%;bottom:26px;transform:translateX(-50%);z-index:2147483647;" +
              "background:#0f172a;color:#fff;border-radius:14px;padding:10px 12px;display:flex;align-items:center;gap:8px;" +
              "font:600 13px/1.3 system-ui,-apple-system,sans-serif;box-shadow:0 10px 30px rgba(2,6,23,.45);max-width:92vw;";
            document.body.appendChild(bar);
          }
          bar.innerHTML = "<span>\u26a0\ufe0f Cancel dab gaya \u2014 sach me band karna hai?</span>" +
            "<button type=\"button\" id=\"__cgCancelYes\" style=\"border:none;border-radius:9px;background:#dc2626;color:#fff;font-weight:800;font-size:12px;padding:7px 12px;cursor:pointer;\">\u2705 Haan</button>" +
            "<button type=\"button\" id=\"__cgCancelNo\" style=\"border:none;border-radius:9px;background:#16a34a;color:#fff;font-weight:800;font-size:12px;padding:7px 12px;cursor:pointer;\">\u274c Nahi</button>";
          bar.style.display = "flex";
          bar.querySelector("#__cgCancelYes").addEventListener("click", function (ev) {
            ev.preventDefault(); ev.stopPropagation(); hideBar(); onYes();
          });
          bar.querySelector("#__cgCancelNo").addEventListener("click", function (ev) {
            ev.preventDefault(); ev.stopPropagation(); hideBar();
            try { if (typeof showToast === "function") showToast("Theek hai \u2014 form safe hai"); } catch (_) {}
          });
          clearTimeout(hideT); hideT = setTimeout(hideBar, 9000);
        } catch (_) {}
      }
      window.addEventListener("click", function (ev) {
        if (bypass) return;
        var el = ev.target;
        if (!isCancelEl(el)) return;
        ev.preventDefault();
        ev.stopPropagation();
        if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
        showBar(function () {
          bypass = true;
          try { el.click(); } catch (_) {}
          setTimeout(function () { bypass = false; }, 50);
        });
      }, true);
    })();

    // 🔐 Header menu phone/APK par screen ke bahar na jaye — position screen ke andar rakho
    (function () {
      var wrap = document.getElementById("headerMoreWrap");
      var btn = document.getElementById("headerMoreBtn");
      var menu = document.getElementById("headerMoreMenu");
      if (!wrap || !btn || !menu) return;
      function place() {
        if (menu.classList.contains("hidden")) return;
        var w = wrap.getBoundingClientRect();
        var mw = menu.offsetWidth;
        var vw = document.documentElement.clientWidth;
        var left = Math.max(8 - w.left, Math.min(w.width - mw, vw - 8 - mw - w.left));
        menu.style.left = left + "px";
        menu.style.right = "auto";
      }
      btn.addEventListener("click", place);
      window.addEventListener("resize", place);
    })();

/* لوحة إدارة الأصيل — بدون أي مكتبات */
(function () {
  "use strict";
  var $ = function (s) { return document.querySelector(s); };
  var state = { orders: [], filter: "all" };
  var STATUS = { new: "جديد", confirmed: "مؤكد", delivered: "تم التسليم", cancelled: "ملغي" };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function money(n) { return Number(n || 0).toLocaleString("en-US") + " ج.م"; }
  function toast(msg) {
    var t = $("#toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(t._t); t._t = setTimeout(function () { t.classList.remove("show"); }, 2200);
  }
  function api(path, opts) {
    opts = opts || {};
    opts.headers = Object.assign({ "Content-Type": "application/json", "X-Requested-With": "alaseel-admin" }, opts.headers || {});
    opts.credentials = "same-origin";
    return fetch(path, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (body) {
        if (!r.ok) { var e = new Error(body.error || "request_failed"); e.status = r.status; throw e; }
        return body;
      });
    });
  }

  function show(view) {
    $("#loginView").hidden = view !== "login";
    $("#appView").hidden = view !== "app";
    $("#logout").hidden = view !== "app";
  }

  function renderStats() {
    var all = state.orders;
    var sum = function (f) { return all.filter(f).length; };
    var today = new Date().toDateString();
    var html = [
      ["كل الطلبات", all.length],
      ["جديدة", sum(function (o) { return o.status === "new"; })],
      ["النهاردة", sum(function (o) { return new Date(o.createdAt).toDateString() === today; })],
      ["إجمالي القيمة", money(all.filter(function (o) { return o.status !== "cancelled"; }).reduce(function (s, o) { return s + o.total; }, 0))]
    ].map(function (s) {
      return '<div class="stat"><b>' + (typeof s[1] === "number" ? s[1] : esc(s[1])) + "</b><span>" + s[0] + "</span></div>";
    }).join("");
    $("#stats").innerHTML = html;
  }

  function render() {
    renderStats();
    var list = state.orders.filter(function (o) {
      return state.filter === "all" || o.status === state.filter;
    });
    $("#empty").hidden = list.length > 0;
    $("#orders").innerHTML = list.map(function (o) {
      var items = o.items.map(function (i) {
        return "<li><span>" + esc(i.name) + " <b>×" + i.qty + "</b></span><span>" + money(i.line) + "</span></li>";
      }).join("");
      var opts = Object.keys(STATUS).map(function (k) {
        return '<option value="' + k + '"' + (o.status === k ? " selected" : "") + ">" + STATUS[k] + "</option>";
      }).join("");
      return '<article class="order">' +
        '<div class="order-head">' +
          '<div><div class="order-id">' + esc(o.id) + '</div>' +
          '<div class="order-meta">' + esc(new Date(o.createdAt).toLocaleString("ar-EG")) + "</div></div>" +
          '<span class="chip ' + esc(o.status) + '">' + (STATUS[o.status] || o.status) + "</span>" +
        "</div>" +
        '<div class="order-body">' +
          '<ul class="order-items">' + items + "</ul>" +
          '<div class="order-foot">' +
            '<div class="customer"><b>' + esc(o.customer.name) + "</b> — " +
              '<a href="tel:' + esc(o.customer.phone) + '" dir="ltr">' + esc(o.customer.phone) + "</a>" +
              (o.customer.note ? "<br><span>" + esc(o.customer.note) + "</span>" : "") + "</div>" +
            '<div class="total">' + money(o.total) + "</div>" +
          "</div>" +
          '<div class="order-foot">' +
            '<select class="status-select" data-id="' + esc(o.id) + '">' + opts + "</select>" +
            '<a class="btn sm ghost" href="https://wa.me/2' + esc(o.customer.phone.replace(/^0/, "")) + '" target="_blank" rel="noopener">واتساب</a>' +
          "</div>" +
        "</div></article>";
    }).join("");
  }

  function loadOrders() {
    return api("/api/orders").then(function (d) {
      state.orders = d.orders || [];
      render();
    }).catch(function (e) {
      if (e.status === 401) show("login");
      else toast("مش قادر أجيب الطلبات");
    });
  }

  $("#loginForm").addEventListener("submit", function (e) {
    e.preventDefault();
    $("#loginErr").hidden = true;
    api("/api/login", { method: "POST", body: JSON.stringify({ password: $("#password").value }) })
      .then(function () { $("#password").value = ""; show("app"); return loadOrders(); })
      .catch(function () { $("#loginErr").hidden = false; });
  });

  $("#logout").addEventListener("click", function () {
    api("/api/logout", { method: "POST" }).then(function () { show("login"); });
  });

  $("#refresh").addEventListener("click", function () { loadOrders().then(function () { toast("تم التحديث"); }); });

  $("#filter").addEventListener("change", function () { state.filter = this.value; render(); });

  $("#orders").addEventListener("change", function (e) {
    var sel = e.target.closest(".status-select");
    if (!sel) return;
    var id = sel.getAttribute("data-id");
    api("/api/orders/" + encodeURIComponent(id), { method: "PATCH", body: JSON.stringify({ status: sel.value }) })
      .then(function () { toast("تم تحديث حالة الطلب"); return loadOrders(); })
      .catch(function (err) { toast(err.status === 401 ? "الجلسة انتهت، سجّل الدخول" : "مش قادر أحدّث"); if (err.status === 401) show("login"); });
  });

  $("#pwdForm").addEventListener("submit", function (e) {
    e.preventDefault();
    $("#pwdErr").hidden = true; $("#pwdOk").hidden = true;
    api("/api/password", { method: "POST", body: JSON.stringify({ current: $("#pwdCurrent").value, next: $("#pwdNext").value }) })
      .then(function () { $("#pwdOk").hidden = false; setTimeout(function () { show("login"); }, 1200); })
      .catch(function (err) {
        var el = $("#pwdErr"); el.hidden = false;
        el.textContent = err.message === "weak_password" ? "كلمة السر لازم 10 حروف على الأقل." :
          err.message === "invalid_credentials" ? "كلمة السر الحالية غلط." : "حصل خطأ، جرّب تاني.";
      });
  });

  /* boot: هل في جلسة شغالة؟ */
  api("/api/orders").then(function (d) {
    state.orders = d.orders || [];
    show("app"); render();
  }).catch(function () { show("login"); });
})();

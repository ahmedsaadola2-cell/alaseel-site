/* =========================================================
   الأصيل | Alaseel — app logic
   ========================================================= */
(function () {
  "use strict";

  var PRODUCTS = window.ALASEEL_PRODUCTS || [];
  if ("IntersectionObserver" in window) document.documentElement.classList.add("io");
  var WHATSAPP = "201111188660";
  var PAGE = 12;

  var state = { cat: "all", brand: "all", q: "", sort: "default", visible: PAGE };
  var API = false;          // هل في سيرفر بيستقبل الطلبات؟
  var ORDER_ID = null;
  var cart = loadCart();

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var fmt = function (n) { return n.toLocaleString("en-US"); };
  var esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };

  var CATS = [
    { key: "engine", label: "زيوت محركات" },
    { key: "gear", label: "زيوت فتيس" },
    { key: "oil-filter", label: "فلاتر زيت" },
    { key: "air-filter", label: "فلاتر هواء" },
    { key: "cabin-filter", label: "فلاتر تكييف" },
    { key: "fuel-filter", label: "فلاتر بنزين" },
    { key: "coolant", label: "مياه تبريد" },
    { key: "brake", label: "زيوت فرامل" },
    { key: "specialty", label: "زيوت خاصة" },
    { key: "additive", label: "إضافات وعناية" }
  ];

  /* ---------- media ---------- */
  function initials(brand) {
    var b = String(brand || "").replace(/[^A-Za-z\u0600-\u06FF ]/g, "").trim();
    var parts = b.split(/\s+/);
    return (parts[0] || "A").slice(0, 2).toUpperCase();
  }
  function tile(p, small) {
    return '<div class="tile">' +
      '<span class="tile-mark">' + esc(initials(p.brand)) + "</span>" +
      "<b>" + esc(p.viscosity || p.brand) + "</b>" +
      "<span>" + esc(p.name) + "</span></div>";
  }
  function media(p, small) {
    if (p.img) {
      return '<img src="' + esc(p.img) + '" alt="' + esc(p.name) + '" loading="lazy" decoding="async">';
    }
    return tile(p, small);
  }

  /* image fallback (CSP-safe, no inline handlers) */
  document.addEventListener("error", function (e) {
    var img = e.target;
    if (!img || img.tagName !== "IMG" || !img.parentNode) return;
    var holder = img.parentNode;
    if (holder.dataset && holder.dataset.tile) holder.innerHTML = holder.dataset.tile;
  }, true);

  /* ---------- filters ---------- */
  function countBy(key) {
    var m = {};
    PRODUCTS.forEach(function (p) { m[p[key]] = (m[p[key]] || 0) + 1; });
    return m;
  }

  function renderFilters() {
    var cc = countBy("cat");
    var fEl = $("#filters");
    if (fEl) {
      var html = '<button class="chip' + (state.cat === "all" ? " active" : "") + '" data-cat="all">الكل <span class="n">' + PRODUCTS.length + "</span></button>";
      CATS.forEach(function (c) {
        if (!cc[c.key]) return;
        html += '<button class="chip' + (state.cat === c.key ? " active" : "") + '" data-cat="' + c.key + '">' +
          esc(c.label) + ' <span class="n">' + cc[c.key] + "</span></button>";
      });
      fEl.innerHTML = html;
    }

    var bc = countBy("brand");
    var brands = Object.keys(bc).sort();
    var bEl = $("#brandFilters");
    if (bEl) {
      var h = '<button class="chip' + (state.brand === "all" ? " active" : "") + '" data-brand="all">كل الماركات</button>';
      brands.forEach(function (b) {
        h += '<button class="chip' + (state.brand === b ? " active" : "") + '" data-brand="' + esc(b) + '">' +
          esc(b) + ' <span class="n">' + bc[b] + "</span></button>";
      });
      bEl.innerHTML = h;
    }
  }

  function renderCatStrip() {
    var el = $("#catStrip");
    if (!el) return;
    var cc = countBy("cat");
    el.innerHTML = CATS.filter(function (c) { return cc[c.key]; }).map(function (c) {
      return '<button class="cat-chip" data-jump="' + c.key + '">' + esc(c.label) +
        " <span>" + cc[c.key] + "</span></button>";
    }).join("");
  }

  function renderMarquee() {
    var el = document.getElementById("marqueeTrack");
    if (!el) return;
    var names = Object.keys(countBy("brand")).sort();
    var list = names.concat(names);
    el.innerHTML = list.map(function (b) {
      return '<span class="marquee-item">' + esc(b) + "</span>";
    }).join("");
  }

  function renderBrandGrid() {
    var el = $("#brandGrid");
    if (!el) return;
    var bc = countBy("brand");
    el.innerHTML = Object.keys(bc).sort().map(function (b) {
      return '<button class="brand-item" data-jump-brand="' + esc(b) + '">' + esc(b) + "</button>";
    }).join("");
  }

  /* ---------- filtering ---------- */
  function filtered() {
    var q = state.q.trim().toLowerCase();
    var out = PRODUCTS.filter(function (p) {
      if (state.cat !== "all" && p.cat !== state.cat) return false;
      if (state.brand !== "all" && p.brand !== state.brand) return false;
      if (!q) return true;
      var hay = (p.name + " " + p.brand + " " + p.viscosity + " " + p.volume + " " + p.spec + " " + p.kind + " " + p.label).toLowerCase();
      return q.split(/\s+/).every(function (t) { return hay.indexOf(t) > -1; });
    });
    if (state.sort === "price-asc") out.sort(function (a, b) { return a.price - b.price; });
    else if (state.sort === "price-desc") out.sort(function (a, b) { return b.price - a.price; });
    else if (state.sort === "brand") out.sort(function (a, b) { return a.brand.localeCompare(b.brand) || a.name.localeCompare(b.name); });
    return out;
  }

  /* ---------- cards ---------- */
  function cardHTML(p) {
    var badge = p.badge ? '<span class="badge' + (p.featured ? " gold" : "") + '">' + esc(p.badge) + "</span>" : "";
    var meta = [p.kind, p.volume, p.viscosity].filter(Boolean).slice(0, 3);
    return '<article class="card" data-id="' + p.id + '">' +
      '<div class="card-media" data-tile="' + esc(tile(p, true)) + '">' + badge + media(p) +
        '<button class="card-quick" data-open="' + p.id + '" type="button">عرض التفاصيل</button>' +
      "</div>" +
      '<div class="card-body">' +
        '<span class="card-brand">' + esc(p.brand) + "</span>" +
        '<h3 class="card-title">' + esc(p.name) + "</h3>" +
        '<div class="card-meta">' + meta.map(function (m) { return "<span>" + esc(m) + "</span>"; }).join("") + "</div>" +
        '<div class="card-foot">' +
          '<span class="price">' + fmt(p.price) + ' <small>ج.م</small></span>' +
          '<button class="add-btn" data-add="' + p.id + '" type="button" aria-label="أضف ' + esc(p.name) + ' للسلة">' +
            '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>' +
          "</button>" +
        "</div>" +
      "</div></article>";
  }

  function renderGrid() {
    var list = filtered();
    var grid = $("#productGrid");
    var shown = list.slice(0, state.visible);
    if (!list.length) {
      grid.innerHTML = '<div class="empty">مفيش منتج مطابق لبحثك. جرّب كلمة تانية أو امسح الفلاتر.</div>';
    } else {
      grid.innerHTML = shown.map(cardHTML).join("");
    }
    var more = $("#loadMore");
    if (more) {
      more.hidden = list.length <= state.visible;
      more.textContent = "عرض المزيد (" + (list.length - state.visible) + ")";
    }
    var reset = $("#resetBtn");
    if (reset) reset.hidden = !(state.cat !== "all" || state.brand !== "all" || state.q || state.sort !== "default");
  }

  function renderShowcase() {
    var el = $("#showcaseTrack");
    if (!el) return;
    var feat = PRODUCTS.filter(function (p) { return p.featured; });
    if (feat.length < 6) feat = feat.concat(PRODUCTS.filter(function (p) { return p.img && feat.indexOf(p) < 0; }));
    feat = feat.slice(0, 10);
    el.innerHTML = feat.map(function (p) {
      return '<article class="feature-card">' +
        '<div class="feature-media" data-tile="' + esc(tile(p, true)) + '">' + media(p) + "</div>" +
        '<div class="feature-body"><h3>' + esc(p.name) + "</h3><p>" + esc(p.kind || p.label) +
        (p.volume ? " · " + esc(p.volume) : "") + "</p></div>" +
        '<div class="feature-foot"><span class="feature-price">' + fmt(p.price) + ' <small>ج.م</small></span>' +
        '<button class="btn btn-sm btn-primary" data-open="' + p.id + '" type="button">التفاصيل</button></div>' +
        "</article>";
    }).join("");
  }

  /* ---------- modal ---------- */
  function openModal(id) {
    var p = PRODUCTS.filter(function (x) { return x.id === Number(id); })[0];
    if (!p) return;
    var rows = [
      ["الفئة", p.catLabel], ["الحجم", p.volume], ["اللزوجة / النوع", p.viscosity],
      ["النوع", p.kind], ["المواصفة", p.spec], ["الماركة", p.brand]
    ].filter(function (r) { return r[1]; });
    $("#modalBody").innerHTML =
      '<div class="modal-media" data-tile="' + esc(tile(p, true)) + '">' + media(p) + "</div>" +
      '<div class="modal-info">' +
        '<span class="card-brand">' + esc(p.brand) + "</span>" +
        '<h2 id="modalTitle">' + esc(p.name) + "</h2>" +
        '<span class="price">' + fmt(p.price) + ' <small>ج.م</small></span>' +
        '<p class="desc">' + esc(p.desc) + "</p>" +
        '<table class="spec-table"><tbody>' +
          rows.map(function (r) { return "<tr><th>" + esc(r[0]) + "</th><td>" + esc(r[1]) + "</td></tr>"; }).join("") +
        "</tbody></table>" +
        '<div class="modal-actions">' +
          '<button class="btn btn-primary" data-add="' + p.id + '" type="button">أضف للسلة</button>' +
          '<a class="btn btn-ghost" href="https://wa.me/' + WHATSAPP + "?text=" + encodeURIComponent("استفسار عن: " + p.name) + '" target="_blank" rel="noopener">اسأل عنه</a>' +
        "</div>" +
      "</div>";
    $("#modal").classList.add("open");
    document.body.style.overflow = "hidden";
  }
  function closeModal() {
    $("#modal").classList.remove("open");
    document.body.style.overflow = "";
  }

  /* ---------- cart ---------- */
  function loadCart() {
    try { return JSON.parse(localStorage.getItem("alaseel_cart") || "[]"); } catch (e) { return []; }
  }
  function saveCart() {
    try { localStorage.setItem("alaseel_cart", JSON.stringify(cart)); } catch (e) {}
  }
  function cartCount() { return cart.reduce(function (s, l) { return s + l.qty; }, 0); }
  function cartTotal() {
    return cart.reduce(function (s, l) {
      var p = PRODUCTS.filter(function (x) { return x.id === l.id; })[0];
      return s + (p ? p.price * l.qty : 0);
    }, 0);
  }
  function addToCart(id) {
    var line = cart.filter(function (l) { return l.id === Number(id); })[0];
    if (line) line.qty += 1; else cart.push({ id: Number(id), qty: 1 });
    saveCart(); renderCart(); toast("تمت إضافة المنتج للسلة");
  }
  function setQty(id, delta) {
    var line = cart.filter(function (l) { return l.id === Number(id); })[0];
    if (!line) return;
    line.qty += delta;
    if (line.qty <= 0) cart = cart.filter(function (l) { return l.id !== Number(id); });
    saveCart(); renderCart();
  }
  function renderCart() {
    var count = $("#cartCount");
    if (count) count.textContent = cartCount();
    var body = $("#cartBody");
    if (!body) return;
    if (!cart.length) {
      body.innerHTML = '<p class="cart-empty">السلة لسه فاضية.<br>اختار المنتجات اللي محتاجها من القسم فوق.</p>';
    } else {
      body.innerHTML = cart.map(function (l) {
        var p = PRODUCTS.filter(function (x) { return x.id === l.id; })[0];
        if (!p) return "";
        return '<div class="cart-line">' +
          '<div data-tile="' + esc(tile(p, true)) + '">' + media(p, true) + "</div>" +
          '<div class="cart-info"><b>' + esc(p.name) + "</b>" +
            "<small>" + esc(p.volume || "") + (p.viscosity ? " · " + esc(p.viscosity) : "") + "</small>" +
            '<div class="cart-qty">' +
              '<button class="qty-btn" data-qty="' + p.id + '" data-delta="-1" aria-label="تقليل">−</button>' +
              "<span>" + l.qty + "</span>" +
              '<button class="qty-btn" data-qty="' + p.id + '" data-delta="1" aria-label="زيادة">+</button>' +
            "</div></div>" +
          '<span class="cart-price">' + fmt(p.price * l.qty) + " ج.م</span>" +
        "</div>";
      }).join("");
    }
    var t = $("#cartTotal");
    if (t) t.textContent = fmt(cartTotal()) + " ج.م";
  }
  function money(n) { return fmt(n) + " ج.م"; }

  function apiCheck() {
    fetch("/api/health", { headers: { Accept: "application/json" } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (d && d.ok) {
          API = true;
          var f = $("#orderForm"), b = $("#checkoutBtn");
          if (f) f.hidden = false;
          if (b) { b.hidden = true; }
        }
      })
      .catch(function () {});
  }

  function submitOrder(e) {
    e.preventDefault();
    var name = ($("#custName") || {}).value || "";
    var phone = ($("#custPhone") || {}).value || "";
    var note = ($("#custNote") || {}).value || "";
    var msg = $("#orderMsg");
    if (msg) { msg.textContent = ""; msg.style.color = ""; }

    if (!cart.length) { toast("السلة فاضية"); return; }
    if (name.trim().length < 2) { if (msg) { msg.style.color = "#C0392B"; msg.textContent = "اكتب اسمك."; } return; }
    if (!/^[0-9+\s-]{8,20}$/.test(phone.trim())) { if (msg) { msg.style.color = "#C0392B"; msg.textContent = "رقم الموبايل مش صحيح."; } return; }

    var btn = $("#submitOrder");
    if (btn) { btn.disabled = true; btn.textContent = "جاري الإرسال…"; }

    fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: cart.map(function (l) { return { id: l.id, qty: l.qty }; }),
        customer: { name: name.trim(), phone: phone.trim(), note: note.trim() }
      })
    }).then(function (r) { return r.json().then(function (b) { return { ok: r.ok, status: r.status, body: b }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error(res.body && res.body.error ? res.body.error : "failed");
        ORDER_ID = res.body.id;
        var total = res.body.total;
        var body = $("#cartBody");
        if (body) {
          body.innerHTML = '<div class="order-done">تم استلام طلبك رقم <b>' + ORDER_ID + '</b> بإجمالي ' + money(total) +
            '. هنكلمك على ' + esc(phone.trim()) + ' لتأكيد السعر والتوافر.<br><a href="https://wa.me/' + WHATSAPP +
            '?text=' + encodeURIComponent("طلب رقم " + ORDER_ID) + '" target="_blank" rel="noopener">كلمنا على واتساب</a></div>';
        }
        cart = []; saveCart();
        var cnt = $("#cartCount"); if (cnt) cnt.textContent = "0";
        var tot = $("#cartTotal"); if (tot) tot.textContent = "0 ج.م";
        var f = $("#orderForm"); if (f) f.hidden = true;
        toast("تم إرسال الطلب");
      })
      .catch(function (err) {
        if (msg) {
          msg.style.color = "#C0392B";
          msg.textContent = err.message === "too_many_requests"
            ? "حاولت كتير في وقت قصير. جرّب بعد شوية."
            : "مش قادر أبعت الطلب دلوقتي. جرّب واتساب.";
        }
      })
      .then(function () {
        if (btn) { btn.disabled = false; btn.textContent = "تأكيد الطلب"; }
      });
  }

  function checkout() {
    if (!cart.length) { toast("السلة فاضية"); return; }
    var lines = ["طلب من موقع الأصيل:", ""];
    cart.forEach(function (l) {
      var p = PRODUCTS.filter(function (x) { return x.id === l.id; })[0];
      if (!p) return;
      lines.push("• " + p.name + (p.volume ? " (" + p.volume + ")" : "") + " × " + l.qty + " = " + fmt(p.price * l.qty) + " ج.م");
    });
    lines.push("", "الإجمالي التقريبي: " + fmt(cartTotal()) + " ج.م", "", "برجاء تأكيد السعر والتوافر.");
    window.open("https://wa.me/" + WHATSAPP + "?text=" + encodeURIComponent(lines.join("\n")), "_blank");
  }

  /* ---------- ui helpers ---------- */
  var toastTimer;
  function toast(msg) {
    var el = $("#toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove("show"); }, 2200);
  }
  function openCart() {
    $("#cartDrawer").classList.add("open");
    $("#overlay").classList.add("open");
    $("#cartDrawer").setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
  }
  function closeCart() {
    $("#cartDrawer").classList.remove("open");
    $("#overlay").classList.remove("open");
    $("#cartDrawer").setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
  }

  /* ---------- events ---------- */
  document.addEventListener("click", function (e) {
    var t = e.target.closest ? e.target : e.target.parentNode;
    var add = e.target.closest("[data-add]");
    if (add) { addToCart(add.getAttribute("data-add")); return; }

    var open = e.target.closest("[data-open]");
    if (open) { openModal(open.getAttribute("data-open")); return; }

    var chip = e.target.closest("[data-cat]");
    if (chip) { state.cat = chip.getAttribute("data-cat"); state.visible = PAGE; renderFilters(); renderGrid(); return; }

    var bchip = e.target.closest("[data-brand]");
    if (bchip) { state.brand = bchip.getAttribute("data-brand"); state.visible = PAGE; renderFilters(); renderGrid(); return; }

    var jump = e.target.closest("[data-jump]");
    if (jump) {
      state.cat = jump.getAttribute("data-jump"); state.brand = "all"; state.visible = PAGE;
      renderFilters(); renderGrid();
      document.getElementById("products").scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    var jb = e.target.closest("[data-jump-brand]");
    if (jb) {
      state.brand = jb.getAttribute("data-jump-brand"); state.cat = "all"; state.visible = PAGE;
      renderFilters(); renderGrid();
      document.getElementById("products").scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    var q = e.target.closest("[data-qty]");
    if (q) { setQty(q.getAttribute("data-qty"), Number(q.getAttribute("data-delta"))); return; }
  });

  var searchEl = $("#searchInput");
  if (searchEl) {
    searchEl.addEventListener("input", function () {
      state.q = this.value; state.visible = PAGE; renderGrid();
    });
  }
  var sortEl = $("#sortSelect");
  if (sortEl) sortEl.addEventListener("change", function () { state.sort = this.value; renderGrid(); });

  var resetEl = $("#resetBtn");
  if (resetEl) resetEl.addEventListener("click", function () {
    state = { cat: "all", brand: "all", q: "", sort: "default", visible: PAGE };
    if (searchEl) searchEl.value = "";
    if (sortEl) sortEl.value = "default";
    renderFilters(); renderGrid();
  });

  var moreEl = $("#loadMore");
  if (moreEl) moreEl.addEventListener("click", function () { state.visible += PAGE; renderGrid(); });

  var oc = $("#openCart"); if (oc) oc.addEventListener("click", openCart);
  var cc = $("#closeCart"); if (cc) cc.addEventListener("click", closeCart);
  var ov = $("#overlay"); if (ov) ov.addEventListener("click", closeCart);
  var ck = $("#checkoutBtn"); if (ck) ck.addEventListener("click", checkout);
  var of = $("#orderForm"); if (of) of.addEventListener("submit", submitOrder);
  var mc = $("#modalClose"); if (mc) mc.addEventListener("click", closeModal);
  var modal = $("#modal");
  if (modal) modal.addEventListener("click", function (e) { if (e.target === modal) closeModal(); });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") { closeModal(); closeCart(); }
  });

  var burger = $("#burger");
  var nav = $("#nav");
  if (burger && nav) burger.addEventListener("click", function () {
    var open = nav.classList.toggle("open");
    burger.setAttribute("aria-expanded", open ? "true" : "false");
  });
  $$("#nav a").forEach(function (a) {
    a.addEventListener("click", function () { if (nav) nav.classList.remove("open"); });
  });

  /* active nav on scroll */
  var sections = ["home", "showcase", "products", "brands", "about", "contact"];
  if ("IntersectionObserver" in window) {
    var navObs = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        $$("#nav a").forEach(function (a) {
          a.classList.toggle("active", a.getAttribute("href") === "#" + en.target.id);
        });
      });
    }, { rootMargin: "-45% 0px -50% 0px" });
    sections.forEach(function (id) {
      var el = document.getElementById(id);
      if (el) navObs.observe(el);
    });

    var revObs = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add("in"); revObs.unobserve(en.target); }
      });
    }, { threshold: 0.12 });
    $$(".reveal").forEach(function (el) { revObs.observe(el); });
    setTimeout(function () {
      $$(".reveal:not(.in)").forEach(function (el) {
        if (el.getBoundingClientRect().top < window.innerHeight) el.classList.add("in");
      });
    }, 1500);
  } else {
    $$(".reveal").forEach(function (el) { el.classList.add("in"); });
  }

  var y = $("#year"); if (y) y.textContent = new Date().getFullYear();

  /* ---------- hero parallax ---------- */
  (function heroMotion() {
    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) return;
    var p1 = document.querySelector(".hero2-p1");
    var p2 = document.querySelector(".hero2-p2");
    var word = document.querySelector(".hero2-word");
    if (!p1) return;
    var ticking = false;
    function frame() {
      var y = window.scrollY || window.pageYOffset;
      if (y < 900) {
        var k = Math.min(y / 500, 1);
        p1.style.transform = "translateY(" + (y * -0.12) + "px) scale(" + (1 - k * 0.04) + ")";
        if (p2) p2.style.transform = "translate(-38%," + (-6 - y * 0.05) + "%) rotate(-9deg)";
        if (word) word.style.transform = "translateY(" + (y * 0.18) + "px) scale(" + (1 + k * 0.05) + ")";
      }
      ticking = false;
    }
    window.addEventListener("scroll", function () {
      if (!ticking) { ticking = true; requestAnimationFrame(frame); }
    }, { passive: true });
  })();

  /* ---------- boot ---------- */
  apiCheck();
  renderFilters();
  renderMarquee();
  renderCatStrip();
  renderBrandGrid();
  renderShowcase();
  renderGrid();
  renderCart();
})();

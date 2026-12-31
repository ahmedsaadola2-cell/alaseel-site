/**
 * الأصيل — خادم بسيط بدون أي مكتبات خارجية (Node.js 18+)
 * ------------------------------------------------------------------
 * - يخدم الموقع الثابت + API للطلبات
 * - الأسعار بتتحسب على السيرفر من كتالوج السيرفر (مش من المتصفح)
 * - لوحة إدارة محمية بكلمة سر (scrypt) وجلسة موقعة HMAC
 * - بدون قاعدة بيانات خارجية: الطلبات بتتخزن في ملف JSONL
 *
 * التشغيل:  node server/server.js
 * المتغيرات: PORT, ADMIN_PASSWORD, ORDER_WEBHOOK_URL, SITE_DIR
 */
"use strict";

const http = require("node:http");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

/* ----------------------------- إعدادات ----------------------------- */
const ROOT = path.resolve(__dirname, "..");                 // مجلد الموقع
const SITE_DIR = path.resolve(process.env.SITE_DIR || ROOT);
const DATA_DIR = path.join(__dirname, "data");
const PRODUCTS_FILE = path.join(DATA_DIR, "products.json");
const ORDERS_FILE = path.join(DATA_DIR, "orders.jsonl");
const SECRET_FILE = path.join(DATA_DIR, "secret.key");
const ADMIN_FILE = path.join(DATA_DIR, "admin.json");

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;   // 8 ساعات
const MAX_BODY = 16 * 1024;                   // 16KB
const ORDER_LIMIT = { max: 12, windowMs: 10 * 60 * 1000 };   // 12 طلب / 10 دقايق لكل IP
const LOGIN_LIMIT = { max: 6, windowMs: 15 * 60 * 1000 };    // 6 محاولات / 15 دقيقة

/* ----------------------------- أدوات ----------------------------- */
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8"
};

function log(...args) {
  const t = new Date().toISOString().replace("T", " ").slice(0, 19);
  console.log(`[${t}]`, ...args);
}

function clientIp(req) {
  const xf = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return xf || req.socket.remoteAddress || "unknown";
}

/* ------------------------- rate limiting ------------------------- */
const buckets = new Map(); // key -> {count, reset}

function rateLimit(key, { max, windowMs }) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset < now) {
    b = { count: 0, reset: now + windowMs };
    buckets.set(key, b);
  }
  b.count += 1;
  return { ok: b.count <= max, remaining: Math.max(0, max - b.count), reset: b.reset };
}

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of buckets) if (v.reset < now) buckets.delete(k);
}, 60 * 1000).unref();

/* --------------------------- التخزين --------------------------- */
let SECRET = null;
let ADMIN = null;           // { salt, hash, updatedAt }
let CATALOG = new Map();    // id -> product
let CATALOG_LIST = [];
let catalogMtime = 0;

function scrypt(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) reject(err); else resolve(key);
    });
  });
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const key = await scrypt(password, salt);
  return { salt, hash: key.toString("hex"), updatedAt: new Date().toISOString() };
}

async function verifyPassword(password) {
  if (!ADMIN) return false;
  const key = await scrypt(String(password), ADMIN.salt);
  const expected = Buffer.from(ADMIN.hash, "hex");
  if (expected.length !== key.length) return false;
  return crypto.timingSafeEqual(key, expected);
}

async function loadSecrets() {
  await fsp.mkdir(DATA_DIR, { recursive: true });

  // مفتاح توقيع الجلسات
  if (fs.existsSync(SECRET_FILE)) {
    SECRET = (await fsp.readFile(SECRET_FILE, "utf8")).trim();
  }
  if (!SECRET || SECRET.length < 32) {
    SECRET = crypto.randomBytes(48).toString("hex");
    await fsp.writeFile(SECRET_FILE, SECRET, { mode: 0o600 });
    log("تم إنشاء مفتاح توقيع جديد في server/data/secret.key");
  }

  // كلمة سر الإدارة
  if (fs.existsSync(ADMIN_FILE)) {
    ADMIN = JSON.parse(await fsp.readFile(ADMIN_FILE, "utf8"));
  } else if (process.env.ADMIN_PASSWORD) {
    ADMIN = await hashPassword(process.env.ADMIN_PASSWORD);
    await fsp.writeFile(ADMIN_FILE, JSON.stringify(ADMIN, null, 1), { mode: 0o600 });
    log("تم حفظ كلمة سر الإدارة (مشفّرة) من المتغير ADMIN_PASSWORD");
  } else {
    const generated = crypto.randomBytes(9).toString("base64url");
    ADMIN = await hashPassword(generated);
    await fsp.writeFile(ADMIN_FILE, JSON.stringify(ADMIN, null, 1), { mode: 0o600 });
    log("=".repeat(58));
    log("كلمة سر الإدارة المؤقتة:  " + generated);
    log("احفظها الآن — لن تظهر مرة أخرى. غيّرها من صفحة /admin");
    log("=".repeat(58));
  }
}

async function loadCatalog(force) {
  const st = await fsp.stat(PRODUCTS_FILE);
  if (!force && st.mtimeMs === catalogMtime && CATALOG.size) return;
  const raw = JSON.parse(await fsp.readFile(PRODUCTS_FILE, "utf8"));
  const map = new Map();
  for (const p of raw) {
    if (!p || typeof p.id !== "number") continue;
    map.set(p.id, {
      id: p.id,
      name: String(p.name || ""),
      brand: String(p.brand || ""),
      price: Math.max(0, Math.round(Number(p.price) || 0)),
      volume: String(p.volume || ""),
      img: String(p.img || "")
    });
  }
  CATALOG = map;
  CATALOG_LIST = raw;
  catalogMtime = st.mtimeMs;
}

async function appendOrder(order) {
  await fsp.appendFile(ORDERS_FILE, JSON.stringify(order) + "\n", { mode: 0o600 });
}

async function readOrders(limit = 500) {
  try {
    const txt = await fsp.readFile(ORDERS_FILE, "utf8");
    const lines = txt.split("\n").filter(Boolean);
    return lines.slice(-limit).map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean).reverse();
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
}

/* --------------------------- الجلسات --------------------------- */
function sign(payload) {
  return crypto.createHmac("sha256", SECRET).update(payload).digest("base64url");
}

function createSession() {
  const payload = JSON.stringify({ role: "admin", exp: Date.now() + SESSION_TTL_MS });
  const body = Buffer.from(payload).toString("base64url");
  return body + "." + sign(body);
}

function checkSession(req) {
  const cookie = req.headers.cookie || "";
  const m = cookie.match(/(?:^|;\s*)alaseel_admin=([^;]+)/);
  if (!m) return false;
  const token = decodeURIComponent(m[1]);
  const [body, sig] = token.split(".");
  if (!body || !sig) return false;
  const expected = sign(body);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    return data.role === "admin" && data.exp > Date.now();
  } catch { return false; }
}

function sessionCookie(req, token, maxAgeSec) {
  const secure = (req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https";
  return [
    "alaseel_admin=" + encodeURIComponent(token || ""),
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    "Max-Age=" + (maxAgeSec || 0),
    secure ? "Secure" : ""
  ].filter(Boolean).join("; ");
}

/* --------------------------- استجابات --------------------------- */
function securityHeaders(res, isHtml) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "geolocation=(), microphone=(), camera=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  if (isHtml) {
    res.setHeader("Content-Security-Policy", [
      "default-src 'self'",
      "img-src 'self' data: https:",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "script-src 'self'",
      "frame-src https://www.google.com",
      "connect-src 'self'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'"
    ].join("; "));
  }
}

function sendJSON(res, code, obj, extraHeaders) {
  const body = JSON.stringify(obj);
  res.writeHead(code, Object.assign({
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  }, extraHeaders || {}));
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers["content-length"] || 0);
    if (declared > MAX_BODY) {
      return reject(Object.assign(new Error("too_large"), { code: "TOO_LARGE" }));
    }
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error("too_large"), { code: "TOO_LARGE" })); return; }
      chunks.push(c);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); }
      catch { reject(Object.assign(new Error("bad_json"), { code: "BAD_JSON" })); }
    });
    req.on("error", reject);
  });
}

/* --------------------------- التحقق --------------------------- */
function clean(v, max) {
  return String(v == null ? "" : v).replace(/[\u0000-\u001F\u007F]/g, " ").trim().slice(0, max);
}

function validPhone(p) {
  return /^[0-9+\s-]{8,20}$/.test(p);
}

/* ----------------------------- المسارات ----------------------------- */
async function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath.split("?")[0]);
  if (rel === "/") rel = "/index.html";
  if (rel.endsWith("/")) rel += "index.html";

  const full = path.resolve(SITE_DIR, "." + rel);
  if (!full.startsWith(SITE_DIR + path.sep) && full !== SITE_DIR) {
    return sendJSON(res, 403, { error: "forbidden" });
  }
  // منع الوصول لمجلدات حساسة
  const blocked = ["/server/", "/.git/", "/node_modules/", "/data/"];
  if (blocked.some((b) => ("/" + rel).includes(b))) return sendJSON(res, 404, { error: "not_found" });

  try {
    const st = await fsp.stat(full);
    if (st.isDirectory()) return sendJSON(res, 404, { error: "not_found" });
    const ext = path.extname(full).toLowerCase();
    const type = MIME[ext] || "application/octet-stream";
    const isHtml = ext === ".html";
    const headers = {
      "Content-Type": type,
      "Content-Length": st.size,
      "Cache-Control": isHtml ? "no-cache" : "public, max-age=86400"
    };
    securityHeaders(res, isHtml);
    res.writeHead(200, headers);
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(full).pipe(res);
  } catch (e) {
    if (e.code === "ENOENT") {
      securityHeaders(res, false);
      return sendJSON(res, 404, { error: "not_found" });
    }
    log("static error:", e.message);
    sendJSON(res, 500, { error: "server_error" });
  }
}

async function handleApi(req, res, url) {
  const route = url.pathname;

  /* ---- صحة الخدمة ---- */
  if (route === "/api/health" && req.method === "GET") {
    return sendJSON(res, 200, { ok: true, orders: true });
  }

  /* ---- عام: كتالوج المنتجات ---- */
  if (route === "/api/products" && req.method === "GET") {
    await loadCatalog(false);
    return sendJSON(res, 200, { products: CATALOG_LIST });
  }

  /* ---- عام: إنشاء طلب ---- */
  if (route === "/api/orders" && req.method === "POST") {
    const rl = rateLimit("order:" + clientIp(req), ORDER_LIMIT);
    if (!rl.ok) {
      return sendJSON(res, 429, { error: "too_many_requests", retryAfter: Math.ceil((rl.reset - Date.now()) / 1000) },
        { "Retry-After": String(Math.ceil((rl.reset - Date.now()) / 1000)) });
    }

    let body;
    try { body = await readBody(req); }
    catch (e) {
      return sendJSON(res, e.code === "TOO_LARGE" ? 413 : 400,
        { error: e.code === "TOO_LARGE" ? "too_large" : "bad_json" },
        e.code === "TOO_LARGE" ? { Connection: "close" } : {});
    }

    await loadCatalog(false);

    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (!rawItems.length || rawItems.length > 50) return sendJSON(res, 400, { error: "bad_items" });

    const items = [];
    let total = 0;
    for (const it of rawItems) {
      const id = Number(it && it.id);
      const qty = Math.round(Number(it && it.qty));
      if (!Number.isFinite(id) || !Number.isFinite(qty) || qty < 1 || qty > 99) return sendJSON(res, 400, { error: "bad_items" });
      const p = CATALOG.get(id);
      if (!p) return sendJSON(res, 400, { error: "unknown_product", id });
      const line = p.price * qty;
      total += line;
      items.push({ id: p.id, name: p.name, price: p.price, qty, line });
    }
    if (total > 1000000) return sendJSON(res, 400, { error: "total_too_large" });

    const c = body.customer || {};
    const customer = {
      name: clean(c.name, 60),
      phone: clean(c.phone, 20),
      note: clean(c.note, 300)
    };
    if (customer.name.length < 2) return sendJSON(res, 400, { error: "bad_name" });
    if (!validPhone(customer.phone)) return sendJSON(res, 400, { error: "bad_phone" });

    const order = {
      id: "A" + Date.now().toString(36).toUpperCase() + crypto.randomBytes(2).toString("hex").toUpperCase(),
      createdAt: new Date().toISOString(),
      items, total, customer, status: "new"
    };

    await appendOrder(order);
    log(`طلب جديد ${order.id} — ${items.length} صنف — ${total} ج.م`);

    // إشعار اختياري (Webhook)
    const hook = process.env.ORDER_WEBHOOK_URL;
    if (hook) {
      fetch(hook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: `طلب جديد ${order.id}\n${items.map((i) => `• ${i.name} ×${i.qty} = ${i.line}`).join("\n")}\nالإجمالي: ${total} ج.م\n${customer.name} — ${customer.phone}`
        })
      }).catch((e) => log("webhook failed:", e.message));
    }

    return sendJSON(res, 201, { ok: true, id: order.id, total });
  }

  /* ---- إدارة: تسجيل الدخول ---- */
  if (route === "/api/login" && req.method === "POST") {
    const rl = rateLimit("login:" + clientIp(req), LOGIN_LIMIT);
    if (!rl.ok) return sendJSON(res, 429, { error: "too_many_requests" });

    let body;
    try { body = await readBody(req); } catch { return sendJSON(res, 400, { error: "bad_request" }); }

    const ok = await verifyPassword(clean(body.password, 200));
    if (!ok) {
      log("محاولة دخول فاشلة من " + clientIp(req));
      return sendJSON(res, 401, { error: "invalid_credentials" });
    }
    const token = createSession();
    return sendJSON(res, 200, { ok: true }, { "Set-Cookie": sessionCookie(req, token, SESSION_TTL_MS / 1000) });
  }

  if (route === "/api/logout" && req.method === "POST") {
    return sendJSON(res, 200, { ok: true }, { "Set-Cookie": sessionCookie(req, "", 0) });
  }

  /* ---- إدارة: الطلبات ---- */
  if (route === "/api/orders" && req.method === "GET") {
    if (!checkSession(req)) return sendJSON(res, 401, { error: "unauthorized" });
    const orders = await readOrders(500);
    return sendJSON(res, 200, { orders });
  }

  if (route.startsWith("/api/orders/") && req.method === "PATCH") {
    if (!checkSession(req)) return sendJSON(res, 401, { error: "unauthorized" });
    if (req.headers["x-requested-with"] !== "alaseel-admin") return sendJSON(res, 403, { error: "forbidden" });

    const id = decodeURIComponent(route.slice("/api/orders/".length));
    if (!/^[A-Z0-9]{4,40}$/.test(id)) return sendJSON(res, 400, { error: "bad_id" });

    let body;
    try { body = await readBody(req); } catch { return sendJSON(res, 400, { error: "bad_request" }); }
    const status = clean(body.status, 20);
    if (!["new", "confirmed", "delivered", "cancelled"].includes(status)) return sendJSON(res, 400, { error: "bad_status" });

    const orders = await readOrders(5000);
    const target = orders.find((o) => o.id === id);
    if (!target) return sendJSON(res, 404, { error: "not_found" });
    target.status = status;
    target.updatedAt = new Date().toISOString();

    const all = orders.slice().reverse();
    const tmp = ORDERS_FILE + ".tmp";
    await fsp.writeFile(tmp, all.map((o) => JSON.stringify(o)).join("\n") + "\n", { mode: 0o600 });
    await fsp.rename(tmp, ORDERS_FILE);
    return sendJSON(res, 200, { ok: true });
  }

  /* ---- إدارة: تغيير كلمة السر ---- */
  if (route === "/api/password" && req.method === "POST") {
    if (!checkSession(req)) return sendJSON(res, 401, { error: "unauthorized" });
    if (req.headers["x-requested-with"] !== "alaseel-admin") return sendJSON(res, 403, { error: "forbidden" });
    let body;
    try { body = await readBody(req); } catch { return sendJSON(res, 400, { error: "bad_request" }); }
    const current = clean(body.current, 200);
    const next = String(body.next || "");
    if (!(await verifyPassword(current))) return sendJSON(res, 401, { error: "invalid_credentials" });
    if (next.length < 10) return sendJSON(res, 400, { error: "weak_password" });
    ADMIN = await hashPassword(next);
    await fsp.writeFile(ADMIN_FILE, JSON.stringify(ADMIN, null, 1), { mode: 0o600 });
    return sendJSON(res, 200, { ok: true }, { "Set-Cookie": sessionCookie(req, "", 0) });
  }

  return sendJSON(res, 404, { error: "not_found" });
}

/* ----------------------------- الخادم ----------------------------- */
const server = http.createServer(async (req, res) => {
  const started = Date.now();
  let url;
  try {
    url = new URL(req.url, "http://" + (req.headers.host || "localhost"));
  } catch {
    return sendJSON(res, 400, { error: "bad_request" });
  }

  try {
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
    } else if (req.method === "GET" || req.method === "HEAD") {
      if (url.pathname === "/admin" || url.pathname === "/admin/") {
        return await serveStatic(req, res, "/admin.html");
      }
      await serveStatic(req, res, url.pathname);
    } else {
      sendJSON(res, 405, { error: "method_not_allowed" });
    }
  } catch (e) {
    log("خطأ غير متوقع:", e && e.stack ? e.stack.split("\n")[0] : e);
    if (!res.headersSent) sendJSON(res, 500, { error: "server_error" });
    else res.end();
  }
});

server.on("clientError", (err, socket) => {
  if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
});

(async function main() {
  await loadSecrets();
  await loadCatalog(true);
  server.listen(PORT, HOST, () => {
    log(`الأصيل شغال على http://localhost:${PORT}  —  لوحة الإدارة: /admin`);
    log(`عدد المنتجات في الكتالوج: ${CATALOG.size}`);
  });
})();

process.on("SIGINT", () => { log("إيقاف الخادم"); server.close(() => process.exit(0)); });
process.on("SIGTERM", () => { log("إيقاف الخادم"); server.close(() => process.exit(0)); });

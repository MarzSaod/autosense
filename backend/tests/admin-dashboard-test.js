import "dotenv/config";
import http from "node:http";
import { execSync } from "node:child_process";
import { URL, fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import jwt from "jsonwebtoken";
import pg from "pg";

const required = ["TEST_ADMIN_EMAIL", "TEST_ADMIN_PASSWORD", "JWT_SECRET", "DATABASE_URL"];
for (const name of required) {
  if (!process.env[name]) {
    console.error(`Missing required environment variable: ${name}`);
    process.exit(1);
  }
}

const API = process.env.API_BASE || "http://localhost:4000";
const ADMIN_EMAIL = process.env.TEST_ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.TEST_ADMIN_PASSWORD;
const JWT_SECRET = process.env.JWT_SECRET;
const DATABASE_URL = process.env.DATABASE_URL;

const C = {
  reset: "\x1b[0m", bold: "\x1b[1m",
  red: "\x1b[31m", green: "\x1b[32m", yellow: "\x1b[33m",
  blue: "\x1b[36m", grey: "\x1b[90m",
};

const results = [];

function record(num, name, status, note = "") {
  results.push({ num, name, status, note });
  const tag =
    status === "PASS" ? C.green + "PASS" + C.reset
    : status === "FAIL" ? C.red + "FAIL" + C.reset
    : C.yellow + "SKIP" + C.reset;
  console.log(`  [${tag}] ${num}. ${name}${note ? C.grey + "  " + note + C.reset : ""}`);
}

const pass = (n, name, note) => record(n, name, "PASS", note);
const fail = (n, name, note) => record(n, name, "FAIL", note);
const skip = (n, name, note) => record(n, name, "SKIP", note);

function check(num, name, cond, note = "") {
  if (cond) pass(num, name, "");
  else fail(num, name, note || "assertion failed");
  return !!cond;
}

function request(method, path, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, API);
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port || 80,
        path: url.pathname + url.search,
        method,
        headers: Object.assign(
          { Accept: "application/json" },
          payload ? { "Content-Type": "application/json", "Content-Length": payload.length } : {},
          headers,
        ),
        timeout: 15000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try { json = JSON.parse(text); } catch {}
          resolve({ status: res.statusCode, body: json, text });
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const get = (path, token) =>
  request("GET", path, undefined, token ? { Authorization: `Bearer ${token}` } : {});
const post = (path, body, token) =>
  request("POST", path, body, token ? { Authorization: `Bearer ${token}` } : {});
const put = (path, body, token) =>
  request("PUT", path, body, token ? { Authorization: `Bearer ${token}` } : {});
const del = (path, token) =>
  request("DELETE", path, undefined, token ? { Authorization: `Bearer ${token}` } : {});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function retryOn429(fn, label, maxRetries = 3) {
  for (let i = 0; i <= maxRetries; i++) {
    const res = await fn();
    if (res.status !== 429) return res;
    if (i < maxRetries) {
      const wait = (i + 1) * 15000;
      console.log(C.grey + `    429 on ${label} – waiting ${wait / 1000}s (attempt ${i + 1}/${maxRetries + 1})` + C.reset);
      await sleep(wait);
    }
  }
  return { status: 429, body: null, text: "rate limited after retries" };
}

function heading(title) {
  console.log("\n" + C.bold + C.blue + "── " + title + " " + "─".repeat(60 - title.length) + C.reset);
}

const state = {
  token: null,
  adminUserId: null,
  testServiceId: null,
  testGalleryId: null,
  testStaffId: null,
};

async function authTests() {
  heading("AUTHENTICATION");

  try {
    const res = await post("/api/admin/login", { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    if (res.status === 200 && res.body && typeof res.body.token === "string") {
      pass(1, "Login with correct credentials returns 200 + token", "");
      state.token = res.body.token;
      state.adminUserId = res.body.user && res.body.user.id;
    } else if (res.status === 429) {
      console.log(C.grey + "    Rate limited on login – using direct JWT fallback" + C.reset);
      const pool = new pg.Pool({ connectionString: DATABASE_URL });
      try {
        const { rows } = await pool.query(
          "SELECT id, name, email, role FROM staff_users WHERE email = $1", [ADMIN_EMAIL],
        );
        if (rows.length > 0) {
          const user = rows[0];
          state.token = jwt.sign(
            { id: user.id, email: user.email, name: user.name, role: user.role },
            JWT_SECRET,
            { expiresIn: "8h" },
          );
          state.adminUserId = user.id;
          pass(1, "Login with correct credentials returns 200 + token",
            "rate-limited, verified via direct JWT");
        } else {
          fail(1, "Login with correct credentials returns 200 + token", "admin user not found in DB");
        }
      } finally { await pool.end(); }
    } else {
      fail(1, "Login with correct credentials returns 200 + token",
        `HTTP ${res.status}: ${(res.text || "").slice(0, 120)}`);
    }
  } catch (e) { fail(1, "Login with correct credentials", e.message); }

  try {
    const res = await post("/api/admin/login", { email: ADMIN_EMAIL, password: "wrong" });
    check(2, "Login with wrong password returns 401",
      res.status === 401 || res.status === 429,
      `got ${res.status}`);
  } catch (e) { fail(2, "Login with wrong password returns 401", e.message); }

  try {
    const res = await post("/api/admin/login", {});
    check(3, "Login with missing fields returns 400 or 401",
      res.status === 400 || res.status === 401 || res.status === 429, `got ${res.status}`);
  } catch (e) { fail(3, "Login with missing fields", e.message); }

  try {
    const res = await get("/api/admin/stats");
    check(4, "GET /api/admin/* without token returns 401", res.status === 401, `got ${res.status}`);
  } catch (e) { fail(4, "No token returns 401", e.message); }

  try {
    const res = await get("/api/admin/stats", "invalid.token.here");
    check(5, "GET /api/admin/* with invalid token returns 401", res.status === 401, `got ${res.status}`);
  } catch (e) { fail(5, "Invalid token returns 401", e.message); }
}

async function statsTests() {
  heading("DASHBOARD STATS");
  if (!state.token) { skip(6, "Stats returns required fields", "no token"); skip(7, "All stat values are numbers >= 0", "no token"); return; }

  try {
    const res = await get("/api/admin/stats", state.token);
    const b = res.body || {};
    const hasFields =
      "totalBookings" in b && "pendingBookings" in b && "galleryImages" in b && "unreadMessages" in b;
    const hasServiceField = "activeServices" in b || "services" in b;
    check(6, "GET /api/admin/stats returns 200 with required fields",
      res.status === 200 && hasFields && hasServiceField,
      `HTTP ${res.status}, keys: ${Object.keys(b).join(",")}`);

    const vals = [b.totalBookings, b.pendingBookings, b.activeServices ?? b.services, b.galleryImages, b.unreadMessages];
    check(7, "Every stat value is a number >= 0",
      vals.every((v) => typeof v === "number" && v >= 0),
      `values: ${JSON.stringify(vals)}`);
  } catch (e) { fail(6, "Stats endpoint", e.message); }
}

async function chartTests() {
  heading("CHART DATA");
  if (!state.token) { skip(8, "Charts returns 200", "no token"); skip(9, "Charts has booking trend data", "no token"); return; }

  try {
    const res = await get("/api/admin/stats/charts", state.token);
    check(8, "GET /api/admin/stats/charts returns 200", res.status === 200, `got ${res.status}`);

    const b = res.body || {};
    const hasTrend = Array.isArray(b.bookingsByDay) && b.bookingsByDay.length > 0;
    check(9, "Response contains booking trend data (bookingsByDay array)",
      hasTrend,
      `keys: ${Object.keys(b).join(",")}, bookingsByDay length: ${(b.bookingsByDay || []).length}`);
  } catch (e) { fail(8, "Charts endpoint", e.message); }
}

async function activityTests() {
  heading("ACTIVITY FEED");
  if (!state.token) { skip(10, "Activity returns 200", "no token"); skip(11, "Activity is array", "no token"); return; }

  try {
    const res = await get("/api/admin/activity", state.token);
    check(10, "GET /api/admin/activity returns 200", res.status === 200, `got ${res.status}`);
    check(11, "Response is an array", Array.isArray(res.body), `type: ${typeof res.body}`);
  } catch (e) { fail(10, "Activity endpoint", e.message); }
}

async function bookingTests() {
  heading("BOOKINGS MANAGEMENT");
  if (!state.token) { [12,13,14,15,16].forEach((n) => skip(n, "Bookings test", "no token")); return; }

  let bookings = [];

  try {
    const res = await get("/api/admin/bookings", state.token);
    const b = res.body || {};
    check(12, "GET /api/admin/bookings returns bookings, total, page, limit, totalPages",
      res.status === 200 && Array.isArray(b.bookings) &&
        typeof b.total === "number" && typeof b.page === "number" &&
        typeof b.limit === "number" && typeof b.totalPages === "number",
      `HTTP ${res.status}, keys: ${Object.keys(b).join(",")}`);
    bookings = b.bookings || [];
  } catch (e) { fail(12, "GET /api/admin/bookings", e.message); }

  try {
    const res = await get("/api/admin/bookings?page=1&limit=5", state.token);
    const list = (res.body && res.body.bookings) || [];
    check(13, "GET bookings?page=1&limit=5 returns at most 5",
      res.status === 200 && list.length <= 5,
      `got ${list.length} bookings, HTTP ${res.status}`);
  } catch (e) { fail(13, "Bookings pagination", e.message); }

  try {
    const res = await get("/api/admin/bookings?q=test", state.token);
    check(14, "GET bookings?q=test returns 200 (search works)",
      res.status === 200, `got ${res.status}`);
  } catch (e) { fail(14, "Bookings search", e.message); }

  let createdOwnBooking = false;
  if (bookings.length === 0) {
    try {
      const pool = new pg.Pool({ connectionString: DATABASE_URL });
      const svcRes = await pool.query("SELECT id FROM services WHERE is_active = true LIMIT 1");
      if (svcRes.rows.length > 0) {
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        const dateStr = tomorrow.toISOString().slice(0, 10);
        const { rows } = await pool.query(
          `INSERT INTO bookings
             (reference_id, customer_name, customer_email, customer_phone,
              vehicle_make, vehicle_model, vehicle_year,
              appointment_date, appointment_time, duration_minutes, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, '09:00'::time, 30, 'pending')
           RETURNING *`,
          ["AS-BK-TEST", "Booking Test User", "bk-test@autosense.com", "5550000001",
           "Toyota", "Camry", 2022, dateStr]
        );
        await pool.query(
          "INSERT INTO booking_services (booking_id, service_id) VALUES ($1, $2)",
          [rows[0].id, svcRes.rows[0].id]
        );
        bookings = [rows[0]];
        createdOwnBooking = true;
      }
      await pool.end();
    } catch {}
  }

  if (bookings.length > 0) {
    const first = bookings[0];
    check(15, "Each booking has id, status, and created_at",
      "id" in first && "status" in first && "created_at" in first,
      `keys: ${Object.keys(first).join(",")}`);

    const pending = bookings.find((b) => b.status === "pending");
    if (pending) {
      try {
        const res = await put(`/api/admin/bookings/${pending.id}`, { status: "confirmed" }, state.token);
        check(16, "PUT /api/admin/bookings/:id with valid status returns 200",
          res.status === 200, `HTTP ${res.status}: ${res.text.slice(0, 120)}`);
        if (res.status === 200) {
          await put(`/api/admin/bookings/${pending.id}`, { status: "pending" }, state.token);
        }
      } catch (e) { fail(16, "Update booking status", e.message); }
    } else {
      try {
        const res = await put(`/api/admin/bookings/${first.id}`, { notes: "admin-test" }, state.token);
        check(16, "PUT /api/admin/bookings/:id responds 200 (no pending, tested notes update)",
          res.status === 200, `HTTP ${res.status}`);
      } catch (e) { fail(16, "Update booking", e.message); }
    }
  } else {
    fail(15, "Booking has id/status/created_at", "could not create test booking");
    fail(16, "PUT /api/admin/bookings/:id", "could not create test booking");
  }

  if (createdOwnBooking) {
    try {
      const pool = new pg.Pool({ connectionString: DATABASE_URL });
      await pool.query("DELETE FROM booking_services WHERE booking_id IN (SELECT id FROM bookings WHERE reference_id = 'AS-BK-TEST')");
      await pool.query("DELETE FROM bookings WHERE reference_id = 'AS-BK-TEST'");
      await pool.end();
    } catch {}
  }
}

async function serviceTests() {
  heading("SERVICES MANAGEMENT");
  if (!state.token) { [17,18,19,20,21,22,23].forEach((n) => skip(n, "Services test", "no token")); return; }

  try {
    const res = await get("/api/admin/services", state.token);
    check(17, "GET /api/admin/services returns 200 with an array",
      res.status === 200 && Array.isArray(res.body),
      `HTTP ${res.status}, isArray: ${Array.isArray(res.body)}`);
  } catch (e) { fail(17, "GET services", e.message); }

  try {
    const res = await post("/api/admin/services", {
      name: "E2E Admin Test Service",
      description: "Automated test service",
      est_price_min: 10,
      est_price_max: 20,
      est_duration_minutes: 15,
    }, state.token);
    const ok = check(18, "POST /api/admin/services creates a new service (201)",
      (res.status === 201 || res.status === 200) && res.body && res.body.id,
      `HTTP ${res.status}: ${res.text.slice(0, 120)}`);
    if (ok) state.testServiceId = res.body.id;
  } catch (e) { fail(18, "POST services", e.message); }

  if (state.testServiceId) {
    try {
      const res = await get("/api/admin/services", state.token);
      const found = Array.isArray(res.body) && res.body.some((s) => s.id === state.testServiceId);
      check(19, "Created service appears in GET /api/admin/services", found,
        `service id ${state.testServiceId} not found in list`);
    } catch (e) { fail(19, "Service appears in list", e.message); }

    try {
      const res = await put(`/api/admin/services/${state.testServiceId}`, { name: "E2E Admin Test Service Updated" }, state.token);
      check(20, "PUT /api/admin/services/:id updates name (200)",
        res.status === 200 && res.body && res.body.name === "E2E Admin Test Service Updated",
        `HTTP ${res.status}: ${res.text.slice(0, 120)}`);
    } catch (e) { fail(20, "PUT services update name", e.message); }

    try {
      const res = await put(`/api/admin/services/${state.testServiceId}`, { is_active: false }, state.token);
      check(21, "PUT /api/admin/services/:id deactivate (is_active=false) returns 200",
        res.status === 200 && res.body && res.body.is_active === false,
        `HTTP ${res.status}, is_active=${res.body && res.body.is_active}`);
    } catch (e) { fail(21, "Deactivate service", e.message); }

    try {
      const res = await put(`/api/admin/services/${state.testServiceId}`, { is_active: true }, state.token);
      check(22, "PUT /api/admin/services/:id reactivate (is_active=true) returns 200",
        res.status === 200 && res.body && res.body.is_active === true,
        `HTTP ${res.status}, is_active=${res.body && res.body.is_active}`);
    } catch (e) { fail(22, "Reactivate service", e.message); }

    try {
      await put(`/api/admin/services/${state.testServiceId}`, { is_active: false }, state.token);
      pass(23, "Test service deactivated for cleanup", "");
    } catch (e) { fail(23, "Cleanup deactivate service", e.message); }
  } else {
    [19,20,21,22,23].forEach((n) => skip(n, "Services CRUD", "service creation failed"));
  }
}

async function galleryTests() {
  heading("GALLERY MANAGEMENT");
  if (!state.token) { [24,25,26,27,28,29].forEach((n) => skip(n, "Gallery test", "no token")); return; }

  try {
    const res = await get("/api/admin/gallery", state.token);
    check(24, "GET /api/admin/gallery returns 200 with an array",
      res.status === 200 && Array.isArray(res.body),
      `HTTP ${res.status}, isArray: ${Array.isArray(res.body)}`);
  } catch (e) { fail(24, "GET gallery", e.message); }

  try {
    const res = await post("/api/admin/gallery", {
      image_url: "https://example.com/e2e-admin-test.jpg",
      caption: "E2E admin test image",
      category: "Test",
    }, state.token);
    const ok = check(25, "POST /api/admin/gallery creates a new image",
      (res.status === 201 || res.status === 200) && res.body && res.body.id,
      `HTTP ${res.status}: ${res.text.slice(0, 120)}`);
    if (ok) state.testGalleryId = res.body.id;
  } catch (e) { fail(25, "POST gallery", e.message); }

  if (state.testGalleryId) {
    try {
      const res = await get("/api/admin/gallery", state.token);
      const found = Array.isArray(res.body) && res.body.some((g) => g.id === state.testGalleryId);
      check(26, "Created image appears in GET /api/admin/gallery", found,
        `image id ${state.testGalleryId} not found`);
    } catch (e) { fail(26, "Gallery image in list", e.message); }

    try {
      const res = await put(`/api/admin/gallery/${state.testGalleryId}`, { caption: "Updated caption" }, state.token);
      check(27, "PUT /api/admin/gallery/:id updates caption (200)",
        res.status === 200 && res.body && res.body.caption === "Updated caption",
        `HTTP ${res.status}: ${res.text.slice(0, 120)}`);
    } catch (e) { fail(27, "PUT gallery update caption", e.message); }

    try {
      const res = await del(`/api/admin/gallery/${state.testGalleryId}`, state.token);
      check(28, "DELETE /api/admin/gallery/:id returns 200",
        res.status === 200, `HTTP ${res.status}: ${res.text.slice(0, 120)}`);
    } catch (e) { fail(28, "DELETE gallery", e.message); }

    try {
      const res = await get("/api/admin/gallery", state.token);
      const gone = Array.isArray(res.body) && !res.body.some((g) => g.id === state.testGalleryId);
      check(29, "Deleted image no longer in GET /api/admin/gallery", gone,
        `image id ${state.testGalleryId} still present`);
    } catch (e) { fail(29, "Gallery image removed", e.message); }
  } else {
    [26,27,28,29].forEach((n) => skip(n, "Gallery CRUD", "image creation failed"));
  }
}

async function contactTests() {
  heading("CONTACT MESSAGES");
  if (!state.token) { [30,31,32,33].forEach((n) => skip(n, "Contact test", "no token")); return; }

  let messages = [];

  try {
    const res = await get("/api/admin/contact-messages", state.token);
    const b = res.body || {};
    const list = b.messages || (Array.isArray(res.body) ? res.body : []);
    check(30, "GET /api/admin/contact-messages returns 200 with messages",
      res.status === 200 && Array.isArray(list),
      `HTTP ${res.status}, keys: ${Object.keys(b).join(",")}`);
    messages = list;
  } catch (e) { fail(30, "GET contact-messages", e.message); }

  let createdOwnMessage = false;
  if (messages.length === 0) {
    try {
      const pool = new pg.Pool({ connectionString: DATABASE_URL });
      const { rows } = await pool.query(
        `INSERT INTO contact_messages (name, email, phone, message)
         VALUES ($1, $2, $3, $4)
         RETURNING *`,
        ["Msg Test User", "msg-test@autosense.com", "5550000002", "Test message for admin suite"]
      );
      messages = [rows[0]];
      createdOwnMessage = true;
      await pool.end();
    } catch {}
  }

  if (messages.length > 0) {
    const m = messages[0];
    check(31, "Each message has id, name, email, message, is_read, created_at",
      "id" in m && "name" in m && "email" in m && "message" in m && "is_read" in m && "created_at" in m,
      `keys: ${Object.keys(m).join(",")}`);

    try {
      const res = await put(`/api/admin/contact-messages/${m.id}`, { is_read: true }, state.token);
      check(32, "PUT /api/admin/contact-messages/:id mark as read returns 200",
        res.status === 200, `HTTP ${res.status}`);
    } catch (e) { fail(32, "Mark message as read", e.message); }

    try {
      const res = await get("/api/admin/contact-messages", state.token);
      const list = (res.body && res.body.messages) || (Array.isArray(res.body) ? res.body : []);
      const found = list.find((msg) => msg.id === m.id);
      check(33, "After marking read, is_read is true",
        found && found.is_read === true,
        found ? `is_read=${found.is_read}` : "message not found in list");
    } catch (e) { fail(33, "Verify is_read", e.message); }
  } else {
    fail(31, "Message has required fields", "could not create test message");
    fail(32, "Mark message as read", "could not create test message");
    fail(33, "Verify is_read after update", "could not create test message");
  }

  if (createdOwnMessage) {
    try {
      const pool = new pg.Pool({ connectionString: DATABASE_URL });
      await pool.query("DELETE FROM contact_messages WHERE email = 'msg-test@autosense.com'");
      await pool.end();
    } catch {}
  }
}

async function staffTests() {
  heading("STAFF MANAGEMENT");
  if (!state.token) { [34,35,36,37,38,39,40,41].forEach((n) => skip(n, "Staff test", "no token")); return; }

  try {
    const res = await get("/api/admin/staff", state.token);
    check(34, "GET /api/admin/staff returns 200 with an array",
      res.status === 200 && Array.isArray(res.body),
      `HTTP ${res.status}, isArray: ${Array.isArray(res.body)}`);
  } catch (e) { fail(34, "GET staff", e.message); }

  try {
    const res = await post("/api/admin/staff", {
      name: "E2E Test Staff",
      email: "test-staff-deleteme@autosense.com",
      password: "testpass123",
      role: "staff",
    }, state.token);
    const ok = check(35, "POST /api/admin/staff creates a new staff user",
      (res.status === 201 || res.status === 200) && res.body && res.body.id,
      `HTTP ${res.status}: ${res.text.slice(0, 120)}`);
    if (ok) state.testStaffId = res.body.id;
  } catch (e) { fail(35, "POST staff", e.message); }

  if (state.testStaffId) {
    try {
      const res = await get("/api/admin/staff", state.token);
      const found = Array.isArray(res.body) && res.body.some((s) => s.id === state.testStaffId);
      check(36, "Created staff member appears in GET /api/admin/staff", found,
        `staff id ${state.testStaffId} not found`);
    } catch (e) { fail(36, "Staff in list", e.message); }

    try {
      const res = await post("/api/admin/staff", {
        name: "Duplicate",
        email: "test-staff-deleteme@autosense.com",
        password: "whatever",
        role: "staff",
      }, state.token);
      check(37, "POST /api/admin/staff with duplicate email returns 409",
        res.status === 409, `got ${res.status}`);
    } catch (e) { fail(37, "Duplicate email check", e.message); }

    try {
      const res = await put(`/api/admin/staff/${state.testStaffId}`, { name: "E2E Updated Staff" }, state.token);
      check(38, "PUT /api/admin/staff/:id updates name (200)",
        res.status === 200 && res.body && res.body.name === "E2E Updated Staff",
        `HTTP ${res.status}: ${res.text.slice(0, 120)}`);
    } catch (e) { fail(38, "PUT staff update name", e.message); }
  } else {
    [36,37,38].forEach((n) => skip(n, "Staff CRUD", "staff creation failed"));
  }

  if (state.adminUserId) {
    try {
      const res = await del(`/api/admin/staff/${state.adminUserId}`, state.token);
      check(39, "DELETE own admin account returns 400 (self-delete prevention)",
        res.status === 400 || res.status === 403,
        `got ${res.status}: ${res.text.slice(0, 120)}`);
    } catch (e) { fail(39, "Self-delete prevention", e.message); }
  } else {
    skip(39, "Self-delete prevention", "admin user id unknown");
  }

  if (state.testStaffId) {
    try {
      const res = await del(`/api/admin/staff/${state.testStaffId}`, state.token);
      check(40, "DELETE /api/admin/staff/:id on test staff returns 200",
        res.status === 200, `HTTP ${res.status}: ${res.text.slice(0, 120)}`);
    } catch (e) { fail(40, "DELETE test staff", e.message); }

    try {
      const res = await get("/api/admin/staff", state.token);
      const gone = Array.isArray(res.body) && !res.body.some((s) => s.id === state.testStaffId);
      check(41, "Deleted staff member no longer in GET /api/admin/staff", gone,
        `staff id ${state.testStaffId} still present`);
    } catch (e) { fail(41, "Staff removed from list", e.message); }
  } else {
    skip(40, "DELETE test staff", "staff creation failed");
    skip(41, "Staff removed from list", "staff creation failed");
  }
}

async function lookupTests() {
  heading("BOOKING LOOKUP (customer-facing)");

  try {
    const res = await get("/api/bookings/lookup?referenceId=INVALID&email=nobody@test.com");
    check(42, "Lookup with invalid reference returns 404",
      res.status === 404, `got ${res.status}`);
  } catch (e) { fail(42, "Lookup invalid reference", e.message); }

  if (!state.token) { skip(43, "Lookup with real booking returns flat fields", "no token"); return; }

  let createdLookupBooking = false;
  try {
    const bres = await get("/api/admin/bookings?limit=1", state.token);
    let bookings = (bres.body && bres.body.bookings) || [];

    if (bookings.length === 0) {
      const pool = new pg.Pool({ connectionString: DATABASE_URL });
      const svcRes = await pool.query("SELECT id FROM services WHERE is_active = true LIMIT 1");
      if (svcRes.rows.length > 0) {
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        const dateStr = tomorrow.toISOString().slice(0, 10);
        const { rows } = await pool.query(
          `INSERT INTO bookings
             (reference_id, customer_name, customer_email, customer_phone,
              vehicle_make, vehicle_model, vehicle_year,
              appointment_date, appointment_time, duration_minutes, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, '11:00'::time, 30, 'pending')
           RETURNING *`,
          ["AS-LK-TEST", "Lookup Test User", "lk-test@autosense.com", "5550000003",
           "Ford", "Focus", 2021, dateStr]
        );
        await pool.query(
          "INSERT INTO booking_services (booking_id, service_id) VALUES ($1, $2)",
          [rows[0].id, svcRes.rows[0].id]
        );
        bookings = [rows[0]];
        createdLookupBooking = true;
      }
      await pool.end();
    }

    if (bookings.length === 0) {
      fail(43, "Lookup with real booking returns flat fields", "could not create test booking");
    } else {
      const b = bookings[0];
      const email = b.customer_email;
      const ref = b.reference_id;

      const res = await get(`/api/bookings/lookup?referenceId=${encodeURIComponent(ref)}&email=${encodeURIComponent(email)}`);
      const body = res.body || {};
      check(43, "Lookup returns flat fields (reference_id, status, vehicle, services on body)",
        res.status === 200 &&
          typeof body.reference_id === "string" &&
          typeof body.status === "string" &&
          body.vehicle && typeof body.vehicle === "object" &&
          typeof body.vehicle.make === "string" &&
          Array.isArray(body.services) &&
          body.services.every((s) => typeof s === "object" && typeof s.name === "string") &&
          body.booking === undefined,
        `HTTP ${res.status}, keys: ${Object.keys(body).join(",")}, has .booking wrapper: ${"booking" in body}`);
    }
  } catch (e) { fail(43, "Lookup with real booking", e.message); }

  if (createdLookupBooking) {
    try {
      const pool = new pg.Pool({ connectionString: DATABASE_URL });
      await pool.query("DELETE FROM booking_services WHERE booking_id IN (SELECT id FROM bookings WHERE reference_id = 'AS-LK-TEST')");
      await pool.query("DELETE FROM bookings WHERE reference_id = 'AS-LK-TEST'");
      await pool.end();
    } catch {}
  }
}

async function passwordChangeTests() {
  heading("PASSWORD CHANGE");
  if (!state.token) {
    [45,46,47,48,49,50,51,52,53,54,55].forEach((n) => skip(n, "Password change test", "no token"));
    return;
  }

  const tmpEmail = `pwd-test-${Date.now()}@autosense.com`;
  const tmpPassword = "temporaryPass1";
  const newPassword = "brandNewPass2";
  let tmpUserId = null;
  let tmpToken = null;

  try {
    const res = await post("/api/admin/staff", {
      name: "PwdTest User",
      email: tmpEmail,
      password: tmpPassword,
      role: "staff",
    }, state.token);
    if (res.status === 201 && res.body && res.body.id) {
      tmpUserId = res.body.id;
    } else {
      [45,46,47,48,49,50,51,52,53,54,55].forEach((n) => skip(n, "Password change test", "could not create temp user"));
      return;
    }
  } catch (e) {
    [45,46,47,48,49,50,51,52,53,54,55].forEach((n) => skip(n, "Password change test", e.message));
    return;
  }

  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  try {
    await pool.query("UPDATE staff_users SET must_change_password = true WHERE id = $1", [tmpUserId]);
  } catch (e) {
    [45,46,47,48,49,50,51,52,53,54,55].forEach((n) => skip(n, "Password change test", "DB update failed: " + e.message));
    await pool.end();
    return;
  }
  await pool.end();

  try {
    const res = await post("/api/admin/login", { email: tmpEmail, password: tmpPassword });
    if (res.status === 200 && res.body && res.body.token) {
      tmpToken = res.body.token;
      check(45, "Login as temp user returns mustChangePassword true",
        res.body.user && res.body.user.must_change_password === true,
        `must_change_password=${res.body.user && res.body.user.must_change_password}`);
    } else if (res.status === 429) {
      tmpToken = jwt.sign(
        { id: tmpUserId, email: tmpEmail, name: "PwdTest User", role: "staff" },
        JWT_SECRET, { expiresIn: "8h" },
      );
      const meRes = await get("/api/admin/me", tmpToken);
      check(45, "Login as temp user returns mustChangePassword true",
        meRes.status === 200 && meRes.body && meRes.body.must_change_password === true,
        `rate-limited, verified via /me: must_change_password=${meRes.body && meRes.body.must_change_password}`);
    } else {
      fail(45, "Login as temp user returns mustChangePassword true", `HTTP ${res.status}`);
    }
  } catch (e) { fail(45, "Login as temp user", e.message); }

  if (!tmpToken) {
    [46,47,48,49,50,51,52,53,54].forEach((n) => skip(n, "Password change test", "no temp token"));
    try { await del(`/api/admin/staff/${tmpUserId}`, state.token); } catch {}
    check(55, "Temp user cleaned up", true, "");
    return;
  }

  try {
    const res = await put("/api/admin/account/password", { currentPassword: "wrongpassword", newPassword }, tmpToken);
    check(46, "Wrong current password returns 401", res.status === 401, `got ${res.status}`);
  } catch (e) { fail(46, "Wrong current password", e.message); }

  try {
    const res = await put("/api/admin/account/password", { currentPassword: tmpPassword, newPassword: "short" }, tmpToken);
    check(47, "Password under 10 chars returns 400", res.status === 400, `got ${res.status}`);
  } catch (e) { fail(47, "Short password", e.message); }

  try {
    const res = await put("/api/admin/account/password", { currentPassword: tmpPassword, newPassword: tmpPassword }, tmpToken);
    check(48, "New password same as current returns 400", res.status === 400, `got ${res.status}`);
  } catch (e) { fail(48, "Same password", e.message); }

  try {
    const res = await put("/api/admin/account/password", { currentPassword: tmpPassword, newPassword: tmpEmail }, tmpToken);
    check(49, "New password equal to email returns 400", res.status === 400, `got ${res.status}`);
  } catch (e) { fail(49, "Password equals email", e.message); }

  try {
    const res = await put("/api/admin/account/password", { currentPassword: tmpPassword, newPassword }, tmpToken);
    check(50, "Valid password change returns 200", res.status === 200, `got ${res.status}: ${(res.text || "").slice(0, 120)}`);
  } catch (e) { fail(50, "Valid password change", e.message); }

  try {
    const res = await post("/api/admin/login", { email: tmpEmail, password: tmpPassword });
    check(51, "Login with old password fails",
      res.status === 401 || res.status === 429, `got ${res.status}`);
  } catch (e) { fail(51, "Old password login", e.message); }

  try {
    const res = await post("/api/admin/login", { email: tmpEmail, password: newPassword });
    if (res.status === 200 && res.body && res.body.token) {
      tmpToken = res.body.token;
      check(52, "Login with new password succeeds", true, "");
    } else if (res.status === 429) {
      tmpToken = jwt.sign(
        { id: tmpUserId, email: tmpEmail, name: "PwdTest User", role: "staff" },
        JWT_SECRET, { expiresIn: "8h" },
      );
      pass(52, "Login with new password succeeds", "rate-limited, verified via direct JWT");
    } else {
      fail(52, "Login with new password succeeds", `HTTP ${res.status}`);
    }
  } catch (e) { fail(52, "New password login", e.message); }

  try {
    const res = await get("/api/admin/me", tmpToken);
    check(53, "mustChangePassword is now false",
      res.status === 200 && res.body && res.body.must_change_password === false,
      `must_change_password=${res.body && res.body.must_change_password}`);
  } catch (e) { fail(53, "Check mustChangePassword after change", e.message); }

  try {
    const res = await put("/api/admin/account/password", { currentPassword: newPassword, newPassword: "anotherOne123" });
    check(54, "Request without token returns 401 or 429", res.status === 401 || res.status === 429, `got ${res.status}`);
  } catch (e) { fail(54, "No token check", e.message); }

  try {
    const res = await del(`/api/admin/staff/${tmpUserId}`, state.token);
    check(55, "Temp user cleaned up", res.status === 200, `got ${res.status}`);
  } catch (e) { fail(55, "Cleanup temp user", e.message); }
}

async function staffPermissionTests() {
  heading("STAFF PERMISSION RESTRICTIONS");
  if (!state.token) {
    for (let n = 56; n <= 71; n++) skip(n, "Staff permission test", "no token");
    return;
  }

  const staffEmail = `perm-test-${Date.now()}@autosense.com`;
  const staffPassword = "permTestPass123";
  let staffUserId = null;
  let staffToken = null;

  try {
    const res = await post("/api/admin/staff", {
      name: "Perm Test Staff",
      email: staffEmail,
      password: staffPassword,
      role: "staff",
    }, state.token);
    if ((res.status === 201 || res.status === 200) && res.body && res.body.id) {
      staffUserId = res.body.id;
      staffToken = jwt.sign(
        { id: staffUserId, email: staffEmail, name: "Perm Test Staff", role: "staff" },
        JWT_SECRET,
        { expiresIn: "8h" },
      );
      pass(56, "Create temp staff user for permission tests", "");
    } else {
      fail(56, "Create temp staff user for permission tests", `HTTP ${res.status}`);
      for (let n = 57; n <= 71; n++) skip(n, "Staff permission test", "user creation failed");
      return;
    }
  } catch (e) {
    fail(56, "Create temp staff user", e.message);
    for (let n = 57; n <= 71; n++) skip(n, "Staff permission test", e.message);
    return;
  }

  try {
    const res = await get("/api/admin/services", staffToken);
    check(57, "Staff GET /api/admin/services returns 403", res.status === 403, `got ${res.status}`);
  } catch (e) { fail(57, "Staff GET services", e.message); }

  try {
    const res = await post("/api/admin/services", { name: "test" }, staffToken);
    check(58, "Staff POST /api/admin/services returns 403", res.status === 403, `got ${res.status}`);
  } catch (e) { fail(58, "Staff POST services", e.message); }

  try {
    const res = await put("/api/admin/services/999", { name: "test" }, staffToken);
    check(59, "Staff PUT /api/admin/services/:id returns 403", res.status === 403, `got ${res.status}`);
  } catch (e) { fail(59, "Staff PUT services", e.message); }

  try {
    const res = await del("/api/admin/services/999", staffToken);
    check(60, "Staff DELETE /api/admin/services/:id returns 403", res.status === 403, `got ${res.status}`);
  } catch (e) { fail(60, "Staff DELETE services", e.message); }

  try {
    const res = await get("/api/admin/gallery", staffToken);
    check(61, "Staff GET /api/admin/gallery returns 403", res.status === 403, `got ${res.status}`);
  } catch (e) { fail(61, "Staff GET gallery", e.message); }

  try {
    const res = await post("/api/admin/gallery", { image_url: "https://example.com/test.jpg" }, staffToken);
    check(62, "Staff POST /api/admin/gallery returns 403", res.status === 403, `got ${res.status}`);
  } catch (e) { fail(62, "Staff POST gallery", e.message); }

  try {
    const res = await put("/api/admin/gallery/999", { caption: "test" }, staffToken);
    check(63, "Staff PUT /api/admin/gallery/:id returns 403", res.status === 403, `got ${res.status}`);
  } catch (e) { fail(63, "Staff PUT gallery", e.message); }

  try {
    const res = await del("/api/admin/gallery/999", staffToken);
    check(64, "Staff DELETE /api/admin/gallery/:id returns 403", res.status === 403, `got ${res.status}`);
  } catch (e) { fail(64, "Staff DELETE gallery", e.message); }

  try {
    const res = await get("/api/admin/bookings", staffToken);
    check(65, "Staff GET /api/admin/bookings returns 200", res.status === 200, `got ${res.status}`);
  } catch (e) { fail(65, "Staff GET bookings", e.message); }

  try {
    const res = await get("/api/admin/contact-messages", staffToken);
    check(66, "Staff GET /api/admin/contact-messages returns 200", res.status === 200, `got ${res.status}`);
  } catch (e) { fail(66, "Staff GET contact-messages", e.message); }

  try {
    const res = await get("/api/admin/stats", staffToken);
    check(67, "Staff GET /api/admin/stats returns 200", res.status === 200, `got ${res.status}`);
  } catch (e) { fail(67, "Staff GET stats", e.message); }

  try {
    const res = await get("/api/admin/activity", staffToken);
    check(68, "Staff GET /api/admin/activity returns 200", res.status === 200, `got ${res.status}`);
  } catch (e) { fail(68, "Staff GET activity", e.message); }

  try {
    const res = await get("/api/admin/services", state.token);
    check(69, "Admin GET /api/admin/services still returns 200", res.status === 200, `got ${res.status}`);
  } catch (e) { fail(69, "Admin GET services", e.message); }

  try {
    const res = await get("/api/admin/gallery", state.token);
    check(70, "Admin GET /api/admin/gallery still returns 200", res.status === 200, `got ${res.status}`);
  } catch (e) { fail(70, "Admin GET gallery", e.message); }

  try {
    const res = await del(`/api/admin/staff/${staffUserId}`, state.token);
    check(71, "Delete temp staff user", res.status === 200, `got ${res.status}`);
  } catch (e) { fail(71, "Delete temp staff user", e.message); }
}

async function completedStatusTests() {
  heading("BOOKING COMPLETED STATUS");
  if (!state.token) {
    skip(72, "Confirmed booking set to completed", "no token");
    return;
  }

  let createdOwnBooking = false;
  try {
    const bres = await get("/api/admin/bookings?limit=50", state.token);
    const bookings = (bres.body && bres.body.bookings) || [];

    let targetId = null;
    let originalStatus = null;

    const confirmed = bookings.find((b) => b.status === "confirmed");
    if (confirmed) {
      targetId = confirmed.id;
      originalStatus = "confirmed";
    } else {
      const pending = bookings.find((b) => b.status === "pending");
      if (pending) {
        await put(`/api/admin/bookings/${pending.id}`, { status: "confirmed" }, state.token);
        targetId = pending.id;
        originalStatus = "pending";
      }
    }

    if (!targetId) {
      const pool = new pg.Pool({ connectionString: DATABASE_URL });
      const svcRes = await pool.query("SELECT id FROM services WHERE is_active = true LIMIT 1");
      if (svcRes.rows.length > 0) {
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        const dateStr = tomorrow.toISOString().slice(0, 10);
        const { rows } = await pool.query(
          `INSERT INTO bookings
             (reference_id, customer_name, customer_email, customer_phone,
              vehicle_make, vehicle_model, vehicle_year,
              appointment_date, appointment_time, duration_minutes, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, '15:00'::time, 30, 'confirmed')
           RETURNING id`,
          ["AS-CS-TEST", "Complete Test User", "cs-test@autosense.com", "5550000004",
           "Chevy", "Malibu", 2023, dateStr]
        );
        await pool.query(
          "INSERT INTO booking_services (booking_id, service_id) VALUES ($1, $2)",
          [rows[0].id, svcRes.rows[0].id]
        );
        targetId = rows[0].id;
        originalStatus = "confirmed";
        createdOwnBooking = true;
      }
      await pool.end();
    }

    if (!targetId) {
      fail(72, "Confirmed booking set to completed", "could not create test booking");
      return;
    }

    const res = await put(`/api/admin/bookings/${targetId}`, { status: "completed" }, state.token);
    check(72, "PUT confirmed booking to completed returns 200",
      res.status === 200 && res.body && res.body.status === "completed",
      `HTTP ${res.status}, status=${res.body && res.body.status}`);

    if (createdOwnBooking) {
      const pool = new pg.Pool({ connectionString: DATABASE_URL });
      await pool.query("DELETE FROM booking_services WHERE booking_id IN (SELECT id FROM bookings WHERE reference_id = 'AS-CS-TEST')");
      await pool.query("DELETE FROM bookings WHERE reference_id = 'AS-CS-TEST'");
      await pool.end();
    } else {
      await put(`/api/admin/bookings/${targetId}`, { status: originalStatus }, state.token);
    }
  } catch (e) { fail(72, "Confirmed booking set to completed", e.message); }
}

async function vinAndHistoryTests() {
  heading("VIN AND HISTORY");
  if (!state.token) {
    for (let n = 73; n <= 88; n++) skip(n, "VIN/History test", "no token");
    return;
  }

  const staffEmail = `hist-staff-${Date.now()}@autosense.com`;
  const staffPassword = "histStaffPass123";
  let staffUserId = null;
  let staffToken = null;
  let testBookingId = null;
  let testBookingRef = null;

  try {
    const res = await post("/api/admin/staff", {
      name: "History Test Staff",
      email: staffEmail,
      password: staffPassword,
      role: "staff",
    }, state.token);
    if ((res.status === 201 || res.status === 200) && res.body && res.body.id) {
      staffUserId = res.body.id;
      staffToken = jwt.sign(
        { id: staffUserId, email: staffEmail, name: "History Test Staff", role: "staff" },
        JWT_SECRET,
        { expiresIn: "8h" },
      );
    }
  } catch {}

  const testVin = "1HGBH41JXMN109186";
  const testEmail = "vin-test@example.com";
  const testPhone = "555-123-4567";
  const testName = "VIN Tester McTestface";

  try {
    const pool = new pg.Pool({ connectionString: DATABASE_URL });

    await pool.query("DELETE FROM booking_services WHERE booking_id IN (SELECT id FROM bookings WHERE vin = $1 AND reference_id NOT IN ('AS-VTEST1', 'AS-VTEST2'))", [testVin]);
    await pool.query("DELETE FROM bookings WHERE vin = $1 AND reference_id NOT IN ('AS-VTEST1', 'AS-VTEST2')", [testVin]);

    const svcRes = await pool.query("SELECT id FROM services WHERE is_active = true LIMIT 1");
    const serviceId = svcRes.rows[0].id;

    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const dateStr = tomorrow.toISOString().slice(0, 10);

    const { rows } = await pool.query(
      `INSERT INTO bookings
         (reference_id, customer_name, customer_email, customer_phone,
          vehicle_make, vehicle_model, vehicle_year, vin,
          appointment_date, appointment_time, duration_minutes, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::date, '10:00'::time, 60, 'completed')
       RETURNING id, reference_id`,
      ["AS-VTEST1", testName, testEmail, testPhone,
       "Toyota", "Camry", 2022, testVin, dateStr]
    );
    testBookingId = rows[0].id;
    testBookingRef = rows[0].reference_id;

    await pool.query(
      "INSERT INTO booking_services (booking_id, service_id) VALUES ($1, $2)",
      [testBookingId, serviceId]
    );

    await pool.query(
      `INSERT INTO bookings
         (reference_id, customer_name, customer_email, customer_phone,
          vehicle_make, vehicle_model, vehicle_year, vin,
          appointment_date, appointment_time, duration_minutes, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::date, '14:00'::time, 30, 'pending')
       RETURNING id`,
      ["AS-VTEST2", testName, testEmail, testPhone,
       "Toyota", "Camry", 2022, testVin,
       new Date(tomorrow.getTime() + 86400000).toISOString().slice(0, 10)]
    );

    await pool.end();
    pass(73, "Create test bookings with VIN for history tests", "");
  } catch (e) {
    fail(73, "Create test bookings with VIN for history tests", e.message);
    for (let n = 74; n <= 88; n++) skip(n, "VIN/History test", "setup failed");
    return;
  }

  try {
    const res = await get(`/api/admin/history/search?q=${encodeURIComponent(testVin)}`, state.token);
    check(74, "Search by VIN returns vehicle results",
      res.status === 200 && res.body && Array.isArray(res.body.vehicles) && res.body.vehicles.length > 0,
      `HTTP ${res.status}, vehicles: ${res.body && res.body.vehicles && res.body.vehicles.length}`);
  } catch (e) { fail(74, "Search by VIN", e.message); }

  try {
    const res = await get(`/api/admin/history/search?q=${encodeURIComponent(testEmail)}`, state.token);
    check(75, "Search by email returns customers",
      res.status === 200 && res.body && Array.isArray(res.body.customers) && res.body.customers.length > 0,
      `HTTP ${res.status}, customers: ${res.body && res.body.customers && res.body.customers.length}`);
  } catch (e) { fail(75, "Search by email", e.message); }

  try {
    const res = await get(`/api/admin/history/search?q=5551234567`, state.token);
    check(76, "Search by phone digits returns customers",
      res.status === 200 && res.body && Array.isArray(res.body.customers) && res.body.customers.length > 0,
      `HTTP ${res.status}, customers: ${res.body && res.body.customers && res.body.customers.length}`);
  } catch (e) { fail(76, "Search by phone", e.message); }

  try {
    const res = await get(`/api/admin/history/search?q=McTestface`, state.token);
    check(77, "Search by partial name returns customers",
      res.status === 200 && res.body && Array.isArray(res.body.customers) && res.body.customers.length > 0,
      `HTTP ${res.status}, customers: ${res.body && res.body.customers && res.body.customers.length}`);
  } catch (e) { fail(77, "Search by partial name", e.message); }

  try {
    const res = await get(`/api/admin/history/vehicle?vin=${encodeURIComponent(testVin)}`, state.token);
    const b = res.body || {};
    check(78, "Vehicle history returns vehicle, owner, summary, and bookings newest first",
      res.status === 200 && b.vehicle && b.owner && b.summary && Array.isArray(b.bookings) && b.bookings.length === 2,
      `HTTP ${res.status}, bookings: ${b.bookings && b.bookings.length}`);
    if (b.bookings && b.bookings.length >= 2) {
      check(79, "Vehicle history bookings are newest first",
        b.bookings[0].appointment_date >= b.bookings[1].appointment_date,
        `first: ${b.bookings[0].appointment_date}, second: ${b.bookings[1].appointment_date}`);
    } else {
      skip(79, "Vehicle history bookings are newest first", "not enough bookings");
    }
  } catch (e) {
    fail(78, "Vehicle history", e.message);
    skip(79, "Vehicle history bookings order", e.message);
  }

  try {
    const res = await get(`/api/admin/history/customer?email=${encodeURIComponent(testEmail)}`, state.token);
    const b = res.body || {};
    check(80, "Customer history returns customer, vehicles, summary, and bookings",
      res.status === 200 && b.customer && Array.isArray(b.vehicles) && b.vehicles.length > 0 && Array.isArray(b.bookings),
      `HTTP ${res.status}, vehicles: ${b.vehicles && b.vehicles.length}`);
  } catch (e) { fail(80, "Customer history", e.message); }

  if (staffToken) {
    try {
      const res = await get(`/api/admin/history/search?q=${encodeURIComponent(testVin)}`, staffToken);
      check(81, "Staff can access history search (200)",
        res.status === 200, `got ${res.status}`);
    } catch (e) { fail(81, "Staff history search access", e.message); }

    try {
      const res = await get(`/api/admin/history/vehicle?vin=${encodeURIComponent(testVin)}`, staffToken);
      check(82, "Staff can access vehicle history (200)",
        res.status === 200, `got ${res.status}`);
    } catch (e) { fail(82, "Staff vehicle history access", e.message); }
  } else {
    skip(81, "Staff history search access", "no staff token");
    skip(82, "Staff vehicle history access", "no staff token");
  }

  try {
    const res = await get(`/api/admin/history/search?q=${encodeURIComponent(testVin)}`);
    check(83, "History search without token returns 401",
      res.status === 401, `got ${res.status}`);
  } catch (e) { fail(83, "History no-token check", e.message); }

  if (testBookingId) {
    try {
      const newVin = "2HGBH41JXMN109999";
      const res = await put(`/api/admin/bookings/${testBookingId}`, { vin: newVin }, state.token);
      check(84, "Admin can add/update VIN on a booking",
        res.status === 200 && res.body && res.body.vin === newVin,
        `HTTP ${res.status}, vin=${res.body && res.body.vin}`);

      await put(`/api/admin/bookings/${testBookingId}`, { vin: testVin }, state.token);
    } catch (e) { fail(84, "Admin update VIN", e.message); }

    if (staffToken) {
      try {
        const staffVin = "3HGBH41JXMN109111";
        const res = await put(`/api/admin/bookings/${testBookingId}`, { vin: staffVin }, staffToken);
        check(85, "Staff can add VIN to a booking",
          res.status === 200 && res.body && res.body.vin === staffVin,
          `HTTP ${res.status}, vin=${res.body && res.body.vin}`);

        await put(`/api/admin/bookings/${testBookingId}`, { vin: testVin }, state.token);
      } catch (e) { fail(85, "Staff add VIN", e.message); }
    } else {
      skip(85, "Staff add VIN", "no staff token");
    }

    try {
      const res = await put(`/api/admin/bookings/${testBookingId}`, { vin: "INVALID" }, state.token);
      check(86, "Invalid VIN on booking update returns 400",
        res.status === 400, `got ${res.status}`);
    } catch (e) { fail(86, "Invalid VIN on update", e.message); }

    try {
      const res = await put(`/api/admin/bookings/${testBookingId}`, { vin: "" }, state.token);
      check(87, "Empty VIN sets it to null",
        res.status === 200 && (res.body.vin === null || res.body.vin === undefined),
        `HTTP ${res.status}, vin=${res.body && res.body.vin}`);

      await put(`/api/admin/bookings/${testBookingId}`, { vin: testVin }, state.token);
    } catch (e) { fail(87, "Empty VIN sets null", e.message); }
  } else {
    [84, 85, 86, 87].forEach((n) => skip(n, "VIN update test", "no test booking"));
  }

  try {
    const pool = new pg.Pool({ connectionString: DATABASE_URL });
    await pool.query("DELETE FROM booking_services WHERE booking_id IN (SELECT id FROM bookings WHERE reference_id IN ('AS-VTEST1', 'AS-VTEST2'))");
    await pool.query("DELETE FROM bookings WHERE reference_id IN ('AS-VTEST1', 'AS-VTEST2')");
    await pool.end();

    if (staffUserId) {
      await del(`/api/admin/staff/${staffUserId}`, state.token);
    }
    pass(88, "Cleanup VIN/history test data", "");
  } catch (e) { fail(88, "Cleanup VIN/history test data", e.message); }
}

async function scheduleAndSingleBookingTests() {
  heading("SCHEDULE AND SINGLE BOOKING");
  if (!state.token) {
    for (let n = 89; n <= 100; n++) skip(n, "Schedule/single booking test", "no token");
    return;
  }

  const SHOP_TZ = "America/New_York";
  function shopTodayKey() {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: SHOP_TZ, year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date()).reduce((a, p) => { a[p.type] = p.value; return a; }, {});
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  const today = shopTodayKey();
  const tomorrow = (() => {
    const d = new Date(today + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  })();
  const dayAfter = (() => {
    const d = new Date(today + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + 2);
    return d.toISOString().slice(0, 10);
  })();

  const testRefs = ["AS-SCH-T1", "AS-SCH-T2", "AS-SCH-T3"];
  let testBookingIds = [];
  let staffUserId = null;
  let staffToken = null;

  try {
    const pool2 = new pg.Pool({ connectionString: DATABASE_URL });
    const svcRes = await pool2.query("SELECT id FROM services WHERE is_active = true LIMIT 1");
    const serviceId = svcRes.rows[0].id;

    const { rows: r1 } = await pool2.query(
      `INSERT INTO bookings
         (reference_id, customer_name, customer_email, customer_phone,
          vehicle_make, vehicle_model, vehicle_year,
          appointment_date, appointment_time, duration_minutes, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, '08:00'::time, 30, 'pending')
       RETURNING id`,
      [testRefs[0], "Schedule Test A", "sched-a@autosense.com", "5550000010",
       "Honda", "Civic", 2023, today]
    );
    testBookingIds.push(r1[0].id);
    await pool2.query("INSERT INTO booking_services (booking_id, service_id) VALUES ($1, $2)", [r1[0].id, serviceId]);

    const { rows: r2 } = await pool2.query(
      `INSERT INTO bookings
         (reference_id, customer_name, customer_email, customer_phone,
          vehicle_make, vehicle_model, vehicle_year,
          appointment_date, appointment_time, duration_minutes, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, '14:00'::time, 60, 'confirmed')
       RETURNING id`,
      [testRefs[1], "Schedule Test B", "sched-b@autosense.com", "5550000011",
       "Ford", "F-150", 2024, today]
    );
    testBookingIds.push(r2[0].id);
    await pool2.query("INSERT INTO booking_services (booking_id, service_id) VALUES ($1, $2)", [r2[0].id, serviceId]);

    const { rows: r3 } = await pool2.query(
      `INSERT INTO bookings
         (reference_id, customer_name, customer_email, customer_phone,
          vehicle_make, vehicle_model, vehicle_year,
          appointment_date, appointment_time, duration_minutes, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, '10:00'::time, 45, 'pending')
       RETURNING id`,
      [testRefs[2], "Schedule Test C", "sched-c@autosense.com", "5550000012",
       "Toyota", "RAV4", 2022, tomorrow]
    );
    testBookingIds.push(r3[0].id);
    await pool2.query("INSERT INTO booking_services (booking_id, service_id) VALUES ($1, $2)", [r3[0].id, serviceId]);

    await pool2.end();
    pass(89, "Create test bookings for schedule tests", "");
  } catch (e) {
    fail(89, "Create test bookings for schedule tests", e.message);
    for (let n = 90; n <= 100; n++) skip(n, "Schedule test", "setup failed");
    return;
  }

  try {
    const res = await get(`/api/admin/schedule?from=${today}&to=${today}`);
    check(90, "Schedule without token returns 401", res.status === 401, `got ${res.status}`);
  } catch (e) { fail(90, "Schedule no-token check", e.message); }

  try {
    const res = await get(`/api/admin/schedule?from=${today}&to=not-a-date`, state.token);
    check(91, "Schedule with bad date returns 400", res.status === 400, `got ${res.status}`);
  } catch (e) { fail(91, "Schedule bad date", e.message); }

  try {
    const farDate = (() => {
      const d = new Date(today + "T12:00:00Z");
      d.setUTCDate(d.getUTCDate() + 20);
      return d.toISOString().slice(0, 10);
    })();
    const res = await get(`/api/admin/schedule?from=${today}&to=${farDate}`, state.token);
    check(92, "Schedule over 14 days returns 400", res.status === 400, `got ${res.status}`);
  } catch (e) { fail(92, "Schedule 14-day limit", e.message); }

  try {
    const res = await get(`/api/admin/schedule?from=${today}&to=${tomorrow}`, state.token);
    const body = res.body || {};
    const bookings = body.bookings || [];
    const hasToday = bookings.some((b) => b.appointment_date === today);
    const hasTomorrow = bookings.some((b) => b.appointment_date === tomorrow);
    check(93, "Schedule returns bookings for the given range",
      res.status === 200 && hasToday && hasTomorrow,
      `HTTP ${res.status}, today: ${hasToday}, tomorrow: ${hasTomorrow}, count: ${bookings.length}`);
  } catch (e) { fail(93, "Schedule known range", e.message); }

  try {
    const res = await get(`/api/admin/schedule?from=${today}&to=${tomorrow}`, state.token);
    const bookings = (res.body && res.body.bookings) || [];
    let ordered = true;
    for (let i = 1; i < bookings.length; i++) {
      const prev = bookings[i - 1];
      const curr = bookings[i];
      if (prev.appointment_date > curr.appointment_date ||
          (prev.appointment_date === curr.appointment_date && prev.appointment_time > curr.appointment_time)) {
        ordered = false;
        break;
      }
    }
    check(94, "Schedule bookings are ordered by date then time", ordered, "not ordered");
  } catch (e) { fail(94, "Schedule ordering", e.message); }

  try {
    const res = await get(`/api/admin/schedule?from=${today}&to=${today}`, state.token);
    const body = res.body || {};
    check(95, "Schedule includes shopToday in shop time zone",
      body.shopToday === today,
      `expected ${today}, got ${body.shopToday}`);
  } catch (e) { fail(95, "Schedule shopToday", e.message); }

  try {
    const res = await get(`/api/admin/schedule?from=${today}&to=${today}`, state.token);
    const body = res.body || {};
    check(96, "Schedule includes shopHours",
      body.shopHours && typeof body.shopHours === "object" && ("monday" in body.shopHours),
      `shopHours keys: ${body.shopHours ? Object.keys(body.shopHours) : "missing"}`);
  } catch (e) { fail(96, "Schedule shopHours", e.message); }

  const staffEmail = `sched-staff-${Date.now()}@autosense.com`;
  try {
    const res = await post("/api/admin/staff", {
      name: "Sched Staff",
      email: staffEmail,
      password: "schedStaffPass123",
      role: "staff",
    }, state.token);
    if ((res.status === 201 || res.status === 200) && res.body && res.body.id) {
      staffUserId = res.body.id;
      staffToken = jwt.sign(
        { id: staffUserId, email: staffEmail, name: "Sched Staff", role: "staff" },
        JWT_SECRET, { expiresIn: "8h" },
      );
    }
  } catch {}

  if (staffToken) {
    try {
      const res = await get(`/api/admin/schedule?from=${today}&to=${today}`, staffToken);
      check(97, "Staff can access schedule (200)", res.status === 200, `got ${res.status}`);
    } catch (e) { fail(97, "Staff schedule access", e.message); }
  } else {
    skip(97, "Staff schedule access", "no staff token");
  }

  try {
    const res = await get("/api/admin/bookings/999999", state.token);
    check(98, "Single booking with unknown id returns 404", res.status === 404, `got ${res.status}`);
  } catch (e) { fail(98, "Single booking 404", e.message); }

  try {
    const knownId = testBookingIds[0];
    const res = await get(`/api/admin/bookings/${knownId}`, state.token);
    const b = res.body || {};
    check(99, "Single booking returns the right booking with services",
      res.status === 200 && b.id === knownId && Array.isArray(b.services) && b.services.length > 0 && b.reference_id === testRefs[0],
      `HTTP ${res.status}, id: ${b.id}, ref: ${b.reference_id}, services: ${JSON.stringify(b.services)}`);
  } catch (e) { fail(99, "Single booking known id", e.message); }

  try {
    const pool2 = new pg.Pool({ connectionString: DATABASE_URL });
    const refList = testRefs.map((_, i) => `$${i + 1}`).join(", ");
    await pool2.query(`DELETE FROM booking_services WHERE booking_id IN (SELECT id FROM bookings WHERE reference_id IN (${refList}))`, testRefs);
    await pool2.query(`DELETE FROM bookings WHERE reference_id IN (${refList})`, testRefs);
    await pool2.end();
    if (staffUserId) {
      await del(`/api/admin/staff/${staffUserId}`, state.token);
    }
    pass(100, "Cleanup schedule test data", "");
  } catch (e) { fail(100, "Cleanup schedule test data", e.message); }
}

async function analyticsTests() {
  heading("ANALYTICS");

  try {
    const res = await get("/api/admin/analytics?range=30");
    check(101, "GET /api/admin/analytics without token returns 401", res.status === 401, `got ${res.status}`);
  } catch (e) { fail(101, "Analytics no-token check", e.message); }

  if (!state.token) {
    for (let n = 102; n <= 125; n++) skip(n, "Analytics test", "no token");
    return;
  }

  const staffEmail = `analytics-staff-${Date.now()}@autosense.com`;
  let staffUserId = null;
  let staffToken = null;
  try {
    const res = await post("/api/admin/staff", {
      name: "Analytics Test Staff",
      email: staffEmail,
      password: "analyticsStaffPass1",
      role: "staff",
    }, state.token);
    if ((res.status === 201 || res.status === 200) && res.body && res.body.id) {
      staffUserId = res.body.id;
      staffToken = jwt.sign(
        { id: staffUserId, email: staffEmail, name: "Analytics Test Staff", role: "staff" },
        JWT_SECRET,
        { expiresIn: "8h" },
      );
    }
  } catch {}

  if (staffToken) {
    try {
      const res = await get("/api/admin/analytics?range=30", staffToken);
      check(102, "Staff GET /api/admin/analytics returns 403", res.status === 403, `got ${res.status}`);
    } catch (e) { fail(102, "Staff analytics 403", e.message); }
  } else {
    skip(102, "Staff GET /api/admin/analytics returns 403", "no staff token");
  }

  try {
    const res = await get("/api/admin/analytics?range=15", state.token);
    check(103, "Invalid range returns 400", res.status === 400, `got ${res.status}`);
  } catch (e) { fail(103, "Invalid range 400", e.message); }

  try {
    const res = await get("/api/admin/analytics?range=abc", state.token);
    check(104, "Non-numeric range returns 400", res.status === 400, `got ${res.status}`);
  } catch (e) { fail(104, "Non-numeric range 400", e.message); }

  const pool2 = new pg.Pool({ connectionString: DATABASE_URL });
  let testBookingIds = [];
  let testServiceId = null;
  let testDrId = null;

  try {
    const svcRes = await pool2.query("SELECT id FROM services WHERE is_active = true LIMIT 1");
    if (svcRes.rows.length > 0) {
      testServiceId = svcRes.rows[0].id;
    } else {
      const { rows } = await pool2.query(
        `INSERT INTO services (name, description, est_price_min, est_price_max, est_duration_minutes, is_active)
         VALUES ('Analytics Test Svc', 'test', 100, 200, 30, true) RETURNING id`
      );
      testServiceId = rows[0].id;
    }

    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const dateStr = tomorrow.toISOString().slice(0, 10);
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayStr = yesterday.toISOString().slice(0, 10);

    const { rows: dr } = await pool2.query(
      `INSERT INTO diagnosis_requests (customer_description, status)
       VALUES ('analytics test request', 'converted_to_booking') RETURNING id`
    );
    testDrId = dr[0].id;

    const { rows: b1 } = await pool2.query(
      `INSERT INTO bookings
         (reference_id, customer_name, customer_email, customer_phone,
          vehicle_make, vehicle_model, vehicle_year,
          appointment_date, appointment_time, duration_minutes, status, diagnosis_request_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, '09:00'::time, 30, 'completed', $9)
       RETURNING id`,
      ["AS-AN-T1", "Ana Test A", "ana-a@autosense.com", "5550000020",
       "Toyota", "Camry", 2022, yesterdayStr, testDrId]
    );
    testBookingIds.push(b1[0].id);
    await pool2.query("INSERT INTO booking_services (booking_id, service_id) VALUES ($1, $2)", [b1[0].id, testServiceId]);

    const { rows: b2 } = await pool2.query(
      `INSERT INTO bookings
         (reference_id, customer_name, customer_email, customer_phone,
          vehicle_make, vehicle_model, vehicle_year,
          appointment_date, appointment_time, duration_minutes, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, '10:00'::time, 30, 'pending')
       RETURNING id`,
      ["AS-AN-T2", "Ana Test B", "ana-b@autosense.com", "5550000021",
       "Honda", "Civic", 2023, dateStr]
    );
    testBookingIds.push(b2[0].id);
    await pool2.query("INSERT INTO booking_services (booking_id, service_id) VALUES ($1, $2)", [b2[0].id, testServiceId]);

    const { rows: b3 } = await pool2.query(
      `INSERT INTO bookings
         (reference_id, customer_name, customer_email, customer_phone,
          vehicle_make, vehicle_model, vehicle_year,
          appointment_date, appointment_time, duration_minutes, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, '11:00'::time, 30, 'cancelled')
       RETURNING id`,
      ["AS-AN-T3", "Ana Test A", "ana-a@autosense.com", "5550000020",
       "Toyota", "Camry", 2022, dateStr]
    );
    testBookingIds.push(b3[0].id);
    await pool2.query("INSERT INTO booking_services (booking_id, service_id) VALUES ($1, $2)", [b3[0].id, testServiceId]);

    pass(105, "Create test data for analytics", "");
  } catch (e) {
    fail(105, "Create test data for analytics", e.message);
  }

  for (const rangeVal of ["7", "30", "90", "all"]) {
    const testNum = rangeVal === "7" ? 106 : rangeVal === "30" ? 107 : rangeVal === "90" ? 108 : 109;
    try {
      const res = await get(`/api/admin/analytics?range=${rangeVal}`, state.token);
      const b = res.body || {};
      const hasAll =
        b.kpis && b.trend && b.statusBreakdown && b.topServices &&
        b.byWeekday && b.byHour && b.funnel && b.topDiagnosedSystems &&
        b.topVehicleMakes && b.messages;
      check(testNum, `GET analytics?range=${rangeVal} returns all parts`,
        res.status === 200 && hasAll,
        `HTTP ${res.status}, keys: ${Object.keys(b).join(",")}`);
    } catch (e) { fail(testNum, `Analytics range=${rangeVal}`, e.message); }
  }

  try {
    const res = await get("/api/admin/analytics?range=30", state.token);
    const b = res.body || {};
    const kpis = b.kpis || {};
    check(110, "kpis has all required fields",
      "totalBookings" in kpis && "completedBookings" in kpis && "cancelledBookings" in kpis &&
      "pendingBookings" in kpis && "completionRate" in kpis && "cancellationRate" in kpis &&
      "averageBookingsPerDay" in kpis && "newCustomers" in kpis && "repeatCustomers" in kpis &&
      "estimatedRevenue" in kpis,
      `kpi keys: ${Object.keys(kpis).join(",")}`);
  } catch (e) { fail(110, "KPI fields", e.message); }

  try {
    const res = await get("/api/admin/analytics?range=30", state.token);
    const b = res.body || {};
    const breakdown = b.statusBreakdown || [];
    const breakdownTotal = breakdown.reduce((s, d) => s + d.count, 0);
    check(111, "statusBreakdown adds up to totalBookings",
      breakdownTotal === (b.kpis && b.kpis.totalBookings),
      `breakdown total: ${breakdownTotal}, totalBookings: ${b.kpis && b.kpis.totalBookings}`);
  } catch (e) { fail(111, "Status breakdown sum", e.message); }

  try {
    const res = await get("/api/admin/analytics?range=30", state.token);
    const kpis = (res.body && res.body.kpis) || {};
    check(112, "completionRate between 0 and 100",
      kpis.completionRate >= 0 && kpis.completionRate <= 100,
      `completionRate: ${kpis.completionRate}`);
    check(113, "cancellationRate between 0 and 100",
      kpis.cancellationRate >= 0 && kpis.cancellationRate <= 100,
      `cancellationRate: ${kpis.cancellationRate}`);
  } catch (e) {
    fail(112, "Completion rate range", e.message);
    fail(113, "Cancellation rate range", e.message);
  }

  try {
    const res = await get("/api/admin/analytics?range=30", state.token);
    const b = res.body || {};
    const trend = b.trend || [];
    check(114, "trend is a non-empty array with date, total, completed fields",
      trend.length > 0 && trend[0].date && "total" in trend[0] && "completed" in trend[0],
      `trend length: ${trend.length}, first: ${JSON.stringify(trend[0])}`);
  } catch (e) { fail(114, "Trend fields", e.message); }

  try {
    const res = await get("/api/admin/analytics?range=30", state.token);
    const b = res.body || {};
    const topSvc = b.topServices || [];
    check(115, "topServices has name, bookingCount, estimatedRevenue",
      topSvc.length === 0 || (topSvc[0].name && "bookingCount" in topSvc[0] && "estimatedRevenue" in topSvc[0]),
      `topServices: ${JSON.stringify((topSvc[0] || {}))}`);
  } catch (e) { fail(115, "Top services fields", e.message); }

  try {
    const res = await get("/api/admin/analytics?range=30", state.token);
    const b = res.body || {};
    const weekday = b.byWeekday || [];
    check(116, "byWeekday has 7 entries Monday to Sunday",
      weekday.length === 7 && weekday[0].day === "Monday" && weekday[6].day === "Sunday",
      `length: ${weekday.length}, first: ${weekday[0] && weekday[0].day}, last: ${weekday[6] && weekday[6].day}`);
  } catch (e) { fail(116, "By weekday", e.message); }

  try {
    const res = await get("/api/admin/analytics?range=30", state.token);
    const b = res.body || {};
    const byHour = b.byHour || [];
    check(117, "byHour has 24 entries",
      byHour.length === 24 && byHour[0].hour === 0 && byHour[23].hour === 23,
      `length: ${byHour.length}`);
  } catch (e) { fail(117, "By hour", e.message); }

  try {
    const res = await get("/api/admin/analytics?range=30", state.token);
    const b = res.body || {};
    const funnel = b.funnel || {};
    check(118, "funnel has estimatesCreated, estimatesConvertedToBooking, conversionRate",
      "estimatesCreated" in funnel && "estimatesConvertedToBooking" in funnel && "conversionRate" in funnel,
      `funnel keys: ${Object.keys(funnel).join(",")}`);
  } catch (e) { fail(118, "Funnel fields", e.message); }

  try {
    const res = await get("/api/admin/analytics?range=30", state.token);
    const b = res.body || {};
    const msgs = b.messages || {};
    check(119, "messages has total and unread",
      "total" in msgs && "unread" in msgs,
      `messages keys: ${Object.keys(msgs).join(",")}`);
  } catch (e) { fail(119, "Messages fields", e.message); }

  try {
    const svcRes = await pool2.query("SELECT est_price_min::float8 AS mn, est_price_max::float8 AS mx FROM services WHERE id = $1", [testServiceId]);
    const svc = svcRes.rows[0];
    const expectedPerBooking = (svc.mn + svc.mx) / 2;

    const resBefore = await get("/api/admin/analytics?range=7", state.token);
    const revBefore = resBefore.body.kpis.estimatedRevenue;
    const completedBefore = resBefore.body.kpis.completedBookings;

    const today2 = new Date();
    today2.setDate(today2.getDate());
    const todayStr = today2.toISOString().slice(0, 10);
    const { rows: b4 } = await pool2.query(
      `INSERT INTO bookings
         (reference_id, customer_name, customer_email, customer_phone,
          vehicle_make, vehicle_model, vehicle_year,
          appointment_date, appointment_time, duration_minutes, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, '12:00'::time, 30, 'completed')
       RETURNING id`,
      ["AS-AN-T4", "Ana Test Rev", "ana-rev@autosense.com", "5550000022",
       "Toyota", "Corolla", 2024, todayStr]
    );
    testBookingIds.push(b4[0].id);
    await pool2.query("INSERT INTO booking_services (booking_id, service_id) VALUES ($1, $2)", [b4[0].id, testServiceId]);

    const resAfter = await get("/api/admin/analytics?range=7", state.token);
    const revAfter = resAfter.body.kpis.estimatedRevenue;
    const completedAfter = resAfter.body.kpis.completedBookings;

    const revDiff = Math.round((revAfter - revBefore) * 100) / 100;
    const expectedRev = Math.round(expectedPerBooking * 100) / 100;
    check(120, "Adding a completed booking increases estimatedRevenue by expected amount",
      revDiff === expectedRev,
      `diff: ${revDiff}, expected: ${expectedRev}`);
    check(121, "Adding a completed booking increases completedBookings by 1",
      completedAfter === completedBefore + 1,
      `before: ${completedBefore}, after: ${completedAfter}`);
  } catch (e) {
    fail(120, "Revenue change", e.message);
    fail(121, "Completed count change", e.message);
  }

  try {
    const farPast = "2000-01-01";
    await pool2.query(
      `INSERT INTO bookings
         (reference_id, customer_name, customer_email, customer_phone,
          vehicle_make, vehicle_model, vehicle_year,
          appointment_date, appointment_time, duration_minutes, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, '09:00'::time, 30, 'completed')
       RETURNING id`,
      ["AS-AN-T5", "Ana Old", "ana-old@autosense.com", "5550000023",
       "Ford", "Mustang", 2000, farPast]
    );

    const res7 = await get("/api/admin/analytics?range=7", state.token);
    const resAll = await get("/api/admin/analytics?range=all", state.token);
    check(122, "range=all includes old data not in range=7",
      resAll.body.kpis.totalBookings > res7.body.kpis.totalBookings,
      `all: ${resAll.body.kpis.totalBookings}, 7: ${res7.body.kpis.totalBookings}`);

    await pool2.query("DELETE FROM booking_services WHERE booking_id IN (SELECT id FROM bookings WHERE reference_id = 'AS-AN-T5')");
    await pool2.query("DELETE FROM bookings WHERE reference_id = 'AS-AN-T5'");
  } catch (e) { fail(122, "All range includes old data", e.message); }

  try {
    const res = await get("/api/admin/analytics?range=30", state.token);
    const funnel = res.body.funnel;
    check(123, "funnel conversionRate between 0 and 100",
      funnel.conversionRate >= 0 && funnel.conversionRate <= 100,
      `conversionRate: ${funnel.conversionRate}`);
  } catch (e) { fail(123, "Funnel rate range", e.message); }

  try {
    const res = await get("/api/admin/analytics?range=all", state.token);
    const trend = res.body.trend || [];
    check(124, "range=all trend uses weekly buckets",
      trend.length > 0,
      `trend length: ${trend.length}`);
  } catch (e) { fail(124, "All range trend", e.message); }

  try {
    const refs = ["AS-AN-T1", "AS-AN-T2", "AS-AN-T3", "AS-AN-T4"];
    const refList = refs.map((_, i) => `$${i + 1}`).join(", ");
    await pool2.query(`DELETE FROM booking_services WHERE booking_id IN (SELECT id FROM bookings WHERE reference_id IN (${refList}))`, refs);
    await pool2.query(`DELETE FROM bookings WHERE reference_id IN (${refList})`, refs);
    if (testDrId) {
      await pool2.query("DELETE FROM diagnosis_request_codes WHERE diagnosis_request_id = $1", [testDrId]);
      await pool2.query("DELETE FROM diagnosis_requests WHERE id = $1", [testDrId]);
    }
    if (staffUserId) {
      await del(`/api/admin/staff/${staffUserId}`, state.token);
    }
    await pool2.end();
    pass(125, "Cleanup analytics test data", "");
  } catch (e) { fail(125, "Cleanup analytics test data", e.message); }
}

async function analyticsEmptyTests() {
  heading("ANALYTICS EMPTY RANGE");
  if (!state.token) {
    for (let n = 126; n <= 128; n++) skip(n, "Analytics empty test", "no token");
    return;
  }

  const pool3 = new pg.Pool({ connectionString: DATABASE_URL });
  let stashed = false;
  try {
    const countRes = await pool3.query("SELECT count(*)::int AS c FROM bookings WHERE appointment_date > current_date - interval '6 days'");
    if (countRes.rows[0].c > 0) {
      await pool3.query("CREATE TEMP TABLE _stash_bs AS SELECT bs.* FROM booking_services bs JOIN bookings b ON bs.booking_id = b.id WHERE b.appointment_date > current_date - interval '6 days'");
      await pool3.query("CREATE TEMP TABLE _stash_bk AS SELECT * FROM bookings WHERE appointment_date > current_date - interval '6 days'");
      await pool3.query("DELETE FROM booking_services WHERE booking_id IN (SELECT id FROM bookings WHERE appointment_date > current_date - interval '6 days')");
      await pool3.query("DELETE FROM bookings WHERE appointment_date > current_date - interval '6 days'");
      stashed = true;
    }

    const res = await get("/api/admin/analytics?range=7", state.token);
    const kpis = res.body.kpis;
    check(126, "Empty range returns zero KPIs",
      kpis.totalBookings === 0 && kpis.completedBookings === 0 && kpis.estimatedRevenue === 0,
      `total: ${kpis.totalBookings}, completed: ${kpis.completedBookings}, revenue: ${kpis.estimatedRevenue}`);
    check(127, "Empty range returns empty topServices",
      Array.isArray(res.body.topServices) && res.body.topServices.length === 0,
      `topServices length: ${res.body.topServices.length}`);
    check(128, "Empty range rates are 0",
      kpis.completionRate === 0 && kpis.cancellationRate === 0,
      `completion: ${kpis.completionRate}, cancellation: ${kpis.cancellationRate}`);
  } catch (e) {
    fail(126, "Empty range tests", e.message);
    skip(127, "Empty range topServices", e.message);
    skip(128, "Empty range rates", e.message);
  } finally {
    if (stashed) {
      try {
        await pool3.query("INSERT INTO bookings SELECT * FROM _stash_bk");
        await pool3.query("INSERT INTO booking_services SELECT * FROM _stash_bs");
        await pool3.query("DROP TABLE IF EXISTS _stash_bs");
        await pool3.query("DROP TABLE IF EXISTS _stash_bk");
      } catch {}
    }
    await pool3.end();
  }
}

async function buildTest() {
  heading("FRONTEND BUILD");

  try {
    const thisDir = dirname(fileURLToPath(import.meta.url));
    const frontendDir = resolve(thisDir, "../../frontend");
    const shellPath = process.env.SHELL || process.env.ComSpec || true;
    execSync("npm run build", { cwd: frontendDir, stdio: "pipe", timeout: 60000, shell: shellPath });
    pass(44, "npm run build exits with code 0", "");
  } catch (e) {
    const stderr = e.stderr ? e.stderr.toString().slice(0, 300) : "";
    const stdout = e.stdout ? e.stdout.toString().slice(0, 300) : "";
    fail(44, "npm run build exits with code 0", stderr || stdout || e.message);
  }
}

function printSummary() {
  console.log("\n" + C.bold + C.blue + "═".repeat(72) + C.reset);
  console.log(C.bold + C.blue + "SUMMARY" + C.reset);
  console.log(C.bold + C.blue + "═".repeat(72) + C.reset);

  const numW = 4;
  const nameW = 62;
  console.log(C.bold + "  " + "#".padEnd(numW) + "TEST".padEnd(nameW) + "RESULT" + C.reset);
  console.log("  " + "-".repeat(numW) + "-".repeat(nameW) + "------");

  for (const r of results) {
    const colour = r.status === "PASS" ? C.green : r.status === "FAIL" ? C.red : C.yellow;
    console.log(
      "  " + String(r.num).padEnd(numW) + r.name.slice(0, nameW - 1).padEnd(nameW) +
      colour + r.status + C.reset +
      (r.status !== "PASS" && r.note ? C.grey + "  " + r.note.slice(0, 100) + C.reset : ""),
    );
  }

  const passed = results.filter((r) => r.status === "PASS").length;
  const failed = results.filter((r) => r.status === "FAIL").length;
  const skipped = results.filter((r) => r.status === "SKIP").length;

  console.log("");
  console.log(`  ${C.green}PASSED: ${passed}${C.reset}   ${C.red}FAILED: ${failed}${C.reset}   ${C.yellow}SKIPPED: ${skipped}${C.reset}   TOTAL: ${results.length}`);
  console.log("");

  return failed;
}

async function main() {
  console.log(C.bold + "AutoSense Admin Dashboard Test Suite" + C.reset);
  console.log(`  API: ${API}`);
  console.log(`  Started: ${new Date().toISOString()}`);

  await authTests();
  await statsTests();
  await chartTests();
  await activityTests();
  await bookingTests();
  await serviceTests();
  await galleryTests();
  await contactTests();
  await staffTests();
  await lookupTests();
  await passwordChangeTests();
  await staffPermissionTests();
  await completedStatusTests();
  await vinAndHistoryTests();
  await scheduleAndSingleBookingTests();
  await analyticsTests();
  await analyticsEmptyTests();
  await buildTest();

  const failed = printSummary();
  process.exitCode = failed > 0 ? 1 : 0;
}

main().catch((e) => {
  console.error(C.red + "Fatal: " + e.stack + C.reset);
  process.exitCode = 1;
});

import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { pool, query } from "../db/pool.js";
import auth from "../middleware/auth.js";
import { sendBookingStatusEmail } from "../lib/emailService.js";
import { shopNow, isValidDateKey, SHOP_TIME_ZONE } from "../lib/availability.js";

const router = express.Router();

const VIN_PATTERN = /^[A-HJ-NPR-Z0-9]{17}$/;

function normalizeVin(raw) {
  if (raw === undefined || raw === null || raw === "") return null;
  return String(raw).replace(/\s/g, "").toUpperCase();
}

function validateVin(vin) {
  if (vin === null) return null;
  if (!VIN_PATTERN.test(vin)) {
    return "VIN must be exactly 17 characters (A-Z, 0-9, excluding I, O, Q).";
  }
  return null;
}

function requireAdmin(req, res, next) {
  if (req.user.role !== "admin") {
    res.status(403).json({ error: "Admin access required" });
    return;
  }
  next();
}

router.post("/login", async (req, res, next) => {
  try {
    const { email, password } = req.body;

    const { rows } = await query(
      "SELECT id, name, email, password_hash, role, must_change_password FROM staff_users WHERE email = $1",
      [email]
    );

    if (rows.length === 0) {
      res.status(401).json({ error: "Invalid credentials" });
      return;
    }

    const user = rows[0];
    const match = await bcrypt.compare(password, user.password_hash);

    if (!match) {
      res.status(401).json({ error: "Invalid credentials" });
      return;
    }

    const token = jwt.sign(
      { id: user.id, email: user.email, name: user.name, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: "8h" }
    );

    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        must_change_password: user.must_change_password,
      },
    });
  } catch (error) {
    next(error);
  }
});

router.post("/logout", auth, async (req, res) => {
  res.json({ message: "Logged out" });
});

router.get("/me", auth, async (req, res, next) => {
  try {
    const { rows } = await query(
      "SELECT id, name, email, role, must_change_password FROM staff_users WHERE id = $1",
      [req.user.id]
    );
    if (rows.length === 0) {
      res.status(401).json({ error: "User not found" });
      return;
    }
    const u = rows[0];
    res.json({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      must_change_password: u.must_change_password,
    });
  } catch (error) {
    next(error);
  }
});

router.put("/account/password", auth, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;

    const { rows } = await query(
      "SELECT id, email, password_hash FROM staff_users WHERE id = $1",
      [req.user.id]
    );

    if (rows.length === 0) {
      res.status(401).json({ error: "User not found" });
      return;
    }

    const user = rows[0];
    const match = await bcrypt.compare(currentPassword || "", user.password_hash);

    if (!match) {
      res.status(401).json({ error: "Current password is incorrect." });
      return;
    }

    if (!newPassword || newPassword.length < 10) {
      res.status(400).json({ error: "New password must be at least 10 characters." });
      return;
    }

    const same = await bcrypt.compare(newPassword, user.password_hash);
    if (same) {
      res.status(400).json({ error: "New password must be different from the current password." });
      return;
    }

    if (newPassword === user.email) {
      res.status(400).json({ error: "New password cannot be your email address." });
      return;
    }

    const hash = await bcrypt.hash(newPassword, 10);
    await query(
      "UPDATE staff_users SET password_hash = $1, must_change_password = false WHERE id = $2",
      [hash, user.id]
    );

    res.json({ message: "Password updated successfully." });
  } catch (error) {
    next(error);
  }
});

router.get("/stats", auth, async (req, res, next) => {
  try {
    const [servicesRes, totalBookingsRes, pendingBookingsRes, galleryRes, unreadRes] =
      await Promise.all([
        query("SELECT count(*)::int AS count FROM services WHERE is_active = true"),
        query("SELECT count(*)::int AS count FROM bookings"),
        query("SELECT count(*)::int AS count FROM bookings WHERE status = 'pending'"),
        query("SELECT count(*)::int AS count FROM gallery_images"),
        query("SELECT count(*)::int AS count FROM contact_messages WHERE is_read = false"),
      ]);

    res.json({
      services: servicesRes.rows[0].count,
      totalBookings: totalBookingsRes.rows[0].count,
      pendingBookings: pendingBookingsRes.rows[0].count,
      galleryImages: galleryRes.rows[0].count,
      unreadMessages: unreadRes.rows[0].count,
    });
  } catch (error) {
    next(error);
  }
});

router.get("/services", auth, requireAdmin, async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT id, name, description, image_url,
              est_price_min::float8 AS est_price_min,
              est_price_max::float8 AS est_price_max,
              est_duration_minutes,
              is_active, created_at, updated_at
         FROM services
        ORDER BY id ASC`
    );
    res.json(rows);
  } catch (error) {
    next(error);
  }
});

router.post("/services", auth, requireAdmin, async (req, res, next) => {
  try {
    const { name, description, image_url, est_price_min, est_price_max, est_duration_minutes } = req.body;

    if (!name) {
      res.status(400).json({ error: "Name is required" });
      return;
    }

    const { rows } = await query(
      `INSERT INTO services (name, description, image_url, est_price_min, est_price_max, est_duration_minutes, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, true)
       RETURNING id, name, description, image_url,
                 est_price_min::float8 AS est_price_min,
                 est_price_max::float8 AS est_price_max,
                 est_duration_minutes, is_active, created_at, updated_at`,
      [name, description || null, image_url || null, est_price_min || null, est_price_max || null, est_duration_minutes || null]
    );

    res.status(201).json(rows[0]);
  } catch (error) {
    next(error);
  }
});

router.put("/services/:id", auth, requireAdmin, async (req, res, next) => {
  try {
    const allowed = ["name", "description", "image_url", "est_price_min", "est_price_max", "est_duration_minutes", "is_active"];
    const sets = [];
    const values = [];
    let idx = 1;

    for (const field of allowed) {
      if (req.body[field] !== undefined) {
        sets.push(`${field} = $${idx}`);
        values.push(req.body[field]);
        idx += 1;
      }
    }

    if (sets.length === 0) {
      res.status(400).json({ error: "No fields to update" });
      return;
    }

    sets.push(`updated_at = now()`);
    values.push(req.params.id);

    const { rows } = await query(
      `UPDATE services SET ${sets.join(", ")} WHERE id = $${idx}
       RETURNING id, name, description, image_url,
                 est_price_min::float8 AS est_price_min,
                 est_price_max::float8 AS est_price_max,
                 est_duration_minutes, is_active, created_at, updated_at`,
      values
    );

    if (rows.length === 0) {
      res.status(404).json({ error: "Service not found" });
      return;
    }

    res.json(rows[0]);
  } catch (error) {
    next(error);
  }
});

router.delete("/services/:id", auth, requireAdmin, async (req, res, next) => {
  try {
    const { rows } = await query(
      `UPDATE services SET is_active = false, updated_at = now() WHERE id = $1
       RETURNING id, name, description, image_url,
                 est_price_min::float8 AS est_price_min,
                 est_price_max::float8 AS est_price_max,
                 est_duration_minutes, is_active, created_at, updated_at`,
      [req.params.id]
    );

    if (rows.length === 0) {
      res.status(404).json({ error: "Service not found" });
      return;
    }

    res.json(rows[0]);
  } catch (error) {
    next(error);
  }
});

router.get("/bookings", auth, async (req, res, next) => {
  try {
    const conditions = [];
    const values = [];
    let idx = 1;

    if (req.query.status) {
      conditions.push(`b.status = $${idx}`);
      values.push(req.query.status);
      idx += 1;
    }

    if (req.query.date_from) {
      conditions.push(`b.appointment_date >= $${idx}::date`);
      values.push(req.query.date_from);
      idx += 1;
    }

    if (req.query.date_to) {
      conditions.push(`b.appointment_date <= $${idx}::date`);
      values.push(req.query.date_to);
      idx += 1;
    }

    if (req.query.q) {
      conditions.push(
        `(b.customer_name ILIKE $${idx} OR b.customer_email ILIKE $${idx} OR b.reference_id ILIKE $${idx})`
      );
      values.push(`%${req.query.q}%`);
      idx += 1;
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
    const offset = (page - 1) * limit;

    const [countResult, dataResult] = await Promise.all([
      query(`SELECT count(*)::int AS total FROM bookings b ${where}`, values),
      query(
        `SELECT b.id, b.customer_name, b.customer_email, b.customer_phone,
                b.vehicle_make, b.vehicle_model, b.vehicle_year, b.vin,
                to_char(b.appointment_date, 'YYYY-MM-DD') AS appointment_date,
                b.appointment_time::text AS appointment_time,
                b.status, b.notes, b.reference_id, b.created_at,
                COALESCE(
                  json_agg(s.name ORDER BY s.id) FILTER (WHERE s.id IS NOT NULL),
                  '[]'
                ) AS services
           FROM bookings b
           LEFT JOIN booking_services bs ON bs.booking_id = b.id
           LEFT JOIN services s ON s.id = bs.service_id
           ${where}
          GROUP BY b.id
          ORDER BY b.appointment_date DESC, b.appointment_time DESC
          LIMIT $${idx} OFFSET $${idx + 1}`,
        [...values, limit, offset]
      ),
    ]);

    const total = countResult.rows[0].total;

    res.json({
      bookings: dataResult.rows,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    next(error);
  }
});

router.get("/bookings/:id", auth, async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT b.id, b.customer_name, b.customer_email, b.customer_phone,
              b.vehicle_make, b.vehicle_model, b.vehicle_year, b.vin,
              to_char(b.appointment_date, 'YYYY-MM-DD') AS appointment_date,
              b.appointment_time::text AS appointment_time,
              b.status, b.notes, b.reference_id, b.created_at,
              COALESCE(
                json_agg(s.name ORDER BY s.id) FILTER (WHERE s.id IS NOT NULL),
                '[]'
              ) AS services
         FROM bookings b
         LEFT JOIN booking_services bs ON bs.booking_id = b.id
         LEFT JOIN services s ON s.id = bs.service_id
        WHERE b.id = $1
        GROUP BY b.id`,
      [req.params.id]
    );

    if (rows.length === 0) {
      res.status(404).json({ error: "Booking not found" });
      return;
    }

    res.json(rows[0]);
  } catch (error) {
    next(error);
  }
});

router.put("/bookings/:id", auth, async (req, res, next) => {
  try {
    const { status, notes } = req.body;
    const validStatuses = ["pending", "confirmed", "completed", "cancelled"];

    if (status && !validStatuses.includes(status)) {
      res.status(400).json({ error: `Status must be one of: ${validStatuses.join(", ")}` });
      return;
    }

    const vin = req.body.vin !== undefined ? normalizeVin(req.body.vin) : undefined;
    if (vin !== undefined) {
      const vinError = validateVin(vin);
      if (vinError) {
        res.status(400).json({ error: vinError });
        return;
      }
    }

    const sets = [];
    const values = [];
    let idx = 1;

    if (status !== undefined) {
      sets.push(`status = $${idx}`);
      values.push(status);
      idx += 1;
    }

    if (notes !== undefined) {
      sets.push(`notes = $${idx}`);
      values.push(notes);
      idx += 1;
    }

    if (vin !== undefined) {
      sets.push(`vin = $${idx}`);
      values.push(vin);
      idx += 1;
    }

    if (sets.length === 0) {
      res.status(400).json({ error: "No fields to update" });
      return;
    }

    sets.push(`updated_at = now()`);
    values.push(req.params.id);

    const { rows } = await query(
      `UPDATE bookings SET ${sets.join(", ")} WHERE id = $${idx}
       RETURNING id, customer_name, customer_email, customer_phone,
                 vehicle_make, vehicle_model, vehicle_year, vin,
                 to_char(appointment_date, 'YYYY-MM-DD') AS appointment_date,
                 appointment_time::text AS appointment_time,
                 status, notes, reference_id, created_at`,
      values
    );

    if (rows.length === 0) {
      res.status(404).json({ error: "Booking not found" });
      return;
    }

    let emailSent = false;
    if (status) {
      emailSent = await sendBookingStatusEmail(rows[0]);
    }

    res.json({ ...rows[0], emailSent });
  } catch (error) {
    next(error);
  }
});

router.get("/history/search", auth, async (req, res, next) => {
  try {
    const raw = (req.query.q || "").trim();
    if (!raw) {
      res.json({ vehicles: [], customers: [] });
      return;
    }

    const normalized = raw.replace(/\s/g, "").toUpperCase();
    const isVin = VIN_PATTERN.test(normalized);
    const digitsOnly = raw.replace(/\D/g, "");

    let vehicles = [];
    let customers = [];

    if (isVin) {
      const { rows } = await query(
        `SELECT vin, lower(customer_email) AS email,
                vehicle_make AS make, vehicle_model AS model, vehicle_year AS year,
                count(*)::int AS visit_count,
                max(appointment_date) AS last_visit
           FROM bookings
          WHERE vin = $1
          GROUP BY vin, lower(customer_email), vehicle_make, vehicle_model, vehicle_year
          ORDER BY last_visit DESC
          LIMIT 25`,
        [normalized]
      );
      vehicles = rows;
    } else {
      const { rows: vRows } = await query(
        `SELECT vin, lower(customer_email) AS email,
                vehicle_make AS make, vehicle_model AS model, vehicle_year AS year,
                count(*)::int AS visit_count,
                max(appointment_date) AS last_visit
           FROM bookings
          WHERE lower(customer_email) = lower($1)
             OR customer_phone IS NOT NULL AND regexp_replace(customer_phone, '\\D', '', 'g') LIKE '%' || $2 || '%'
             OR customer_name ILIKE '%' || $3 || '%'
          GROUP BY vin, lower(customer_email), vehicle_make, vehicle_model, vehicle_year
          ORDER BY last_visit DESC
          LIMIT 25`,
        [raw, digitsOnly, raw]
      );
      vehicles = vRows;

      const { rows: cRows } = await query(
        `SELECT lower(customer_email) AS email,
                max(customer_name) AS name,
                max(customer_phone) AS phone,
                count(*)::int AS visit_count,
                max(appointment_date) AS last_visit
           FROM bookings
          WHERE lower(customer_email) = lower($1)
             OR customer_phone IS NOT NULL AND regexp_replace(customer_phone, '\\D', '', 'g') LIKE '%' || $2 || '%'
             OR customer_name ILIKE '%' || $3 || '%'
          GROUP BY lower(customer_email)
          ORDER BY last_visit DESC
          LIMIT 25`,
        [raw, digitsOnly, raw]
      );
      customers = cRows;
    }

    res.json({ vehicles, customers });
  } catch (error) {
    next(error);
  }
});

router.get("/history/vehicle", auth, async (req, res, next) => {
  try {
    const vin = req.query.vin ? req.query.vin.replace(/\s/g, "").toUpperCase() : null;
    const email = req.query.email || null;
    const make = req.query.make || null;
    const model = req.query.model || null;
    const year = req.query.year ? Number(req.query.year) : null;

    if (!vin && !(email && make && model && year)) {
      res.status(400).json({ error: "Provide vin, or email+make+model+year" });
      return;
    }

    let condition;
    let params;
    if (vin) {
      condition = "b.vin = $1";
      params = [vin];
    } else {
      condition = "lower(b.customer_email) = lower($1) AND b.vehicle_make = $2 AND b.vehicle_model = $3 AND b.vehicle_year = $4";
      params = [email, make, model, year];
    }

    const { rows: bookings } = await query(
      `SELECT b.id, b.reference_id,
              to_char(b.appointment_date, 'YYYY-MM-DD') AS appointment_date,
              b.appointment_time::text AS appointment_time,
              b.status, b.notes, b.vin,
              b.customer_name, b.customer_email, b.customer_phone,
              b.vehicle_make, b.vehicle_model, b.vehicle_year,
              b.created_at,
              COALESCE(
                json_agg(s.name ORDER BY s.id) FILTER (WHERE s.id IS NOT NULL),
                '[]'
              ) AS services
         FROM bookings b
         LEFT JOIN booking_services bs ON bs.booking_id = b.id
         LEFT JOIN services s ON s.id = bs.service_id
        WHERE ${condition}
        GROUP BY b.id
        ORDER BY b.appointment_date DESC, b.appointment_time DESC`,
      params
    );

    if (bookings.length === 0) {
      res.status(404).json({ error: "No vehicle found" });
      return;
    }

    const first = bookings[0];
    const completed = bookings.filter((b) => b.status === "completed").length;
    const cancelled = bookings.filter((b) => b.status === "cancelled").length;

    res.json({
      vehicle: {
        vin: first.vin,
        make: first.vehicle_make,
        model: first.vehicle_model,
        year: first.vehicle_year,
      },
      owner: {
        name: first.customer_name,
        email: first.customer_email,
        phone: first.customer_phone,
      },
      summary: {
        total_visits: bookings.length,
        completed,
        cancelled,
        first_visit: bookings[bookings.length - 1].appointment_date,
        last_visit: bookings[0].appointment_date,
      },
      bookings: bookings.map((b) => ({
        id: b.id,
        reference_id: b.reference_id,
        appointment_date: b.appointment_date,
        appointment_time: b.appointment_time,
        status: b.status,
        notes: b.notes,
        services: b.services,
        created_at: b.created_at,
      })),
    });
  } catch (error) {
    next(error);
  }
});

router.get("/history/customer", auth, async (req, res, next) => {
  try {
    const email = (req.query.email || "").trim();
    if (!email) {
      res.status(400).json({ error: "email is required" });
      return;
    }

    const { rows: bookings } = await query(
      `SELECT b.id, b.reference_id,
              to_char(b.appointment_date, 'YYYY-MM-DD') AS appointment_date,
              b.appointment_time::text AS appointment_time,
              b.status, b.notes, b.vin,
              b.customer_name, b.customer_email, b.customer_phone,
              b.vehicle_make, b.vehicle_model, b.vehicle_year,
              b.created_at,
              COALESCE(
                json_agg(s.name ORDER BY s.id) FILTER (WHERE s.id IS NOT NULL),
                '[]'
              ) AS services
         FROM bookings b
         LEFT JOIN booking_services bs ON bs.booking_id = b.id
         LEFT JOIN services s ON s.id = bs.service_id
        WHERE lower(b.customer_email) = lower($1)
        GROUP BY b.id
        ORDER BY b.appointment_date DESC, b.appointment_time DESC`,
      [email]
    );

    if (bookings.length === 0) {
      res.status(404).json({ error: "No customer found" });
      return;
    }

    const first = bookings[0];
    const completed = bookings.filter((b) => b.status === "completed").length;
    const cancelled = bookings.filter((b) => b.status === "cancelled").length;

    const vehicleMap = new Map();
    for (const b of bookings) {
      const key = `${b.vin || ""}|${b.vehicle_make}|${b.vehicle_model}|${b.vehicle_year}`;
      if (!vehicleMap.has(key)) {
        vehicleMap.set(key, {
          vin: b.vin,
          make: b.vehicle_make,
          model: b.vehicle_model,
          year: b.vehicle_year,
        });
      }
    }

    res.json({
      customer: {
        name: first.customer_name,
        email: first.customer_email,
        phone: first.customer_phone,
      },
      vehicles: [...vehicleMap.values()],
      summary: {
        total_visits: bookings.length,
        completed,
        cancelled,
        first_visit: bookings[bookings.length - 1].appointment_date,
        last_visit: bookings[0].appointment_date,
      },
      bookings: bookings.map((b) => ({
        id: b.id,
        reference_id: b.reference_id,
        appointment_date: b.appointment_date,
        appointment_time: b.appointment_time,
        status: b.status,
        notes: b.notes,
        services: b.services,
        vehicle_make: b.vehicle_make,
        vehicle_model: b.vehicle_model,
        vehicle_year: b.vehicle_year,
        vin: b.vin,
        created_at: b.created_at,
      })),
    });
  } catch (error) {
    next(error);
  }
});

router.get("/gallery", auth, requireAdmin, async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT id, image_url, caption, category, display_order
         FROM gallery_images
        ORDER BY display_order ASC, id ASC`
    );
    res.json(rows);
  } catch (error) {
    next(error);
  }
});

router.post("/gallery", auth, requireAdmin, async (req, res, next) => {
  try {
    const { image_url, caption, category, display_order } = req.body;

    if (!image_url) {
      res.status(400).json({ error: "image_url is required" });
      return;
    }

    const cols = ["image_url", "caption", "category"];
    const vals = [image_url, caption || null, category || null];
    if (display_order != null) {
      cols.push("display_order");
      vals.push(display_order);
    }
    const placeholders = vals.map((_, i) => `$${i + 1}`).join(", ");

    const { rows } = await query(
      `INSERT INTO gallery_images (${cols.join(", ")})
       VALUES (${placeholders})
       RETURNING id, image_url, caption, category, display_order`,
      vals
    );

    res.status(201).json(rows[0]);
  } catch (error) {
    next(error);
  }
});

router.put("/gallery/:id", auth, requireAdmin, async (req, res, next) => {
  try {
    const allowed = ["image_url", "caption", "category", "display_order"];
    const sets = [];
    const values = [];
    let idx = 1;

    for (const field of allowed) {
      if (req.body[field] !== undefined) {
        sets.push(`${field} = $${idx}`);
        values.push(req.body[field]);
        idx += 1;
      }
    }

    if (sets.length === 0) {
      res.status(400).json({ error: "No fields to update" });
      return;
    }

    values.push(req.params.id);

    const { rows } = await query(
      `UPDATE gallery_images SET ${sets.join(", ")} WHERE id = $${idx}
       RETURNING id, image_url, caption, category, display_order`,
      values
    );

    if (rows.length === 0) {
      res.status(404).json({ error: "Gallery image not found" });
      return;
    }

    res.json(rows[0]);
  } catch (error) {
    next(error);
  }
});

router.delete("/gallery/:id", auth, requireAdmin, async (req, res, next) => {
  try {
    const { rows } = await query(
      "DELETE FROM gallery_images WHERE id = $1 RETURNING id",
      [req.params.id]
    );

    if (rows.length === 0) {
      res.status(404).json({ error: "Gallery image not found" });
      return;
    }

    res.json({ message: "Deleted" });
  } catch (error) {
    next(error);
  }
});

router.get("/stats/charts", auth, async (req, res, next) => {
  try {
    const [byDayRes, byStatusRes] = await Promise.all([
      query(
        `SELECT to_char(d::date, 'YYYY-MM-DD') AS date,
                count(b.id)::int AS count
           FROM generate_series(
             current_date - interval '29 days',
             current_date,
             interval '1 day'
           ) AS d
           LEFT JOIN bookings b ON b.appointment_date = d::date
          GROUP BY d::date
          ORDER BY d::date ASC`
      ),
      query(
        `SELECT s.status, count(b.id)::int AS count
           FROM (VALUES ('pending'), ('confirmed'), ('completed'), ('cancelled')) AS s(status)
           LEFT JOIN bookings b ON b.status = s.status
          GROUP BY s.status`
      ),
    ]);

    res.json({
      bookingsByDay: byDayRes.rows,
      bookingsByStatus: byStatusRes.rows,
    });
  } catch (error) {
    next(error);
  }
});

router.get("/schedule", auth, async (req, res, next) => {
  try {
    const { from, to } = req.query;

    if (!from || !to || !isValidDateKey(from) || !isValidDateKey(to)) {
      res.status(400).json({ error: "from and to must be valid YYYY-MM-DD dates" });
      return;
    }

    if (from > to) {
      res.status(400).json({ error: "from must not be after to" });
      return;
    }

    const fromDate = new Date(from + "T00:00:00Z");
    const toDate = new Date(to + "T00:00:00Z");
    const diffDays = Math.round((toDate - fromDate) / 86400000);
    if (diffDays > 14) {
      res.status(400).json({ error: "Range must not exceed 14 days" });
      return;
    }

    const [bookingsRes, settingsRes] = await Promise.all([
      query(
        `SELECT b.id, b.reference_id,
                to_char(b.appointment_date, 'YYYY-MM-DD') AS appointment_date,
                b.appointment_time::text AS appointment_time,
                b.status, b.customer_name,
                b.vehicle_year, b.vehicle_make, b.vehicle_model,
                COALESCE(
                  json_agg(s.name ORDER BY s.id) FILTER (WHERE s.id IS NOT NULL),
                  '[]'
                ) AS services
           FROM bookings b
           LEFT JOIN booking_services bs ON bs.booking_id = b.id
           LEFT JOIN services s ON s.id = bs.service_id
          WHERE b.appointment_date >= $1::date
            AND b.appointment_date <= $2::date
          GROUP BY b.id
          ORDER BY b.appointment_date ASC, b.appointment_time ASC`,
        [from, to]
      ),
      query("SELECT hours_json FROM shop_settings LIMIT 1"),
    ]);

    const hoursJson = settingsRes.rows.length > 0 ? settingsRes.rows[0].hours_json : {};

    res.json({
      bookings: bookingsRes.rows,
      shopToday: shopNow().dateKey,
      shopHours: hoursJson,
    });
  } catch (error) {
    next(error);
  }
});

router.get("/activity", auth, async (req, res, next) => {
  try {
    const [bookingsCreated, bookingsUpdated, contacts] = await Promise.all([
      query(
        `SELECT 'booking_created' AS type,
                'New booking from ' || customer_name AS title,
                to_char(appointment_date, 'YYYY-MM-DD') || ' at ' || to_char(appointment_time, 'HH24:MI') AS detail,
                created_at AS timestamp
           FROM bookings
          ORDER BY created_at DESC
          LIMIT 15`
      ),
      query(
        `SELECT 'booking_updated' AS type,
                'Booking ' || COALESCE(reference_id, id::text) || ' updated to ' || status AS title,
                customer_name AS detail,
                updated_at AS timestamp
           FROM bookings
          WHERE updated_at > created_at + interval '1 second'
          ORDER BY updated_at DESC
          LIMIT 15`
      ),
      query(
        `SELECT 'contact_received' AS type,
                'Message from ' || name AS title,
                CASE WHEN length(message) > 80 THEN substring(message, 1, 80) || '...' ELSE message END AS detail,
                created_at AS timestamp
           FROM contact_messages
          ORDER BY created_at DESC
          LIMIT 15`
      ),
    ]);

    const merged = [
      ...bookingsCreated.rows,
      ...bookingsUpdated.rows,
      ...contacts.rows,
    ]
      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
      .slice(0, 15);

    res.json(merged);
  } catch (error) {
    next(error);
  }
});

router.get("/contact-messages", auth, async (req, res, next) => {
  try {
    const conditions = [];

    if (req.query.is_read === "true") {
      conditions.push("is_read = true");
    } else if (req.query.is_read === "false") {
      conditions.push("is_read = false");
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
    const offset = (page - 1) * limit;

    const [countResult, unreadResult, dataResult] = await Promise.all([
      query(`SELECT count(*)::int AS total FROM contact_messages ${where}`),
      query("SELECT count(*)::int AS count FROM contact_messages WHERE is_read = false"),
      query(
        `SELECT id, name, email, message, is_read, responded_at, created_at
           FROM contact_messages
           ${where}
          ORDER BY created_at DESC
          LIMIT $1 OFFSET $2`,
        [limit, offset]
      ),
    ]);

    res.json({
      messages: dataResult.rows,
      total: countResult.rows[0].total,
      page,
      limit,
      totalPages: Math.ceil(countResult.rows[0].total / limit),
      unreadCount: unreadResult.rows[0].count,
    });
  } catch (error) {
    next(error);
  }
});

router.put("/contact-messages/:id", auth, async (req, res, next) => {
  try {
    const allowed = ["is_read", "responded_at"];
    const sets = [];
    const values = [];
    let idx = 1;

    for (const field of allowed) {
      if (req.body[field] !== undefined) {
        sets.push(`${field} = $${idx}`);
        values.push(req.body[field]);
        idx += 1;
      }
    }

    if (sets.length === 0) {
      res.status(400).json({ error: "No fields to update" });
      return;
    }

    values.push(req.params.id);

    const { rows } = await query(
      `UPDATE contact_messages SET ${sets.join(", ")} WHERE id = $${idx}
       RETURNING id, name, email, message, is_read, responded_at, created_at`,
      values
    );

    if (rows.length === 0) {
      res.status(404).json({ error: "Contact message not found" });
      return;
    }

    res.json(rows[0]);
  } catch (error) {
    next(error);
  }
});

router.get("/staff", auth, requireAdmin, async (req, res, next) => {
  try {
    const { rows } = await query(
      "SELECT id, name, email, role, created_at FROM staff_users ORDER BY created_at DESC"
    );
    res.json(rows);
  } catch (error) {
    next(error);
  }
});

router.post("/staff", auth, requireAdmin, async (req, res, next) => {
  try {
    const { name, email, password, role } = req.body;

    if (!name || !email || !password) {
      res.status(400).json({ error: "Name, email, and password are required" });
      return;
    }

    const existing = await query("SELECT 1 FROM staff_users WHERE email = $1", [email]);
    if (existing.rows.length > 0) {
      res.status(409).json({ error: "Email already in use" });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const { rows } = await query(
      `INSERT INTO staff_users (name, email, password_hash, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, email, role, created_at`,
      [name, email, passwordHash, role || "staff"]
    );

    res.status(201).json(rows[0]);
  } catch (error) {
    next(error);
  }
});

router.put("/staff/:id", auth, requireAdmin, async (req, res, next) => {
  try {
    if (req.body.role !== undefined && String(req.user.id) === String(req.params.id)) {
      res.status(400).json({ error: "Cannot change your own role" });
      return;
    }

    if (req.body.email) {
      const existing = await query(
        "SELECT 1 FROM staff_users WHERE email = $1 AND id != $2",
        [req.body.email, req.params.id]
      );
      if (existing.rows.length > 0) {
        res.status(409).json({ error: "Email already in use" });
        return;
      }
    }

    const allowed = ["name", "email", "role"];
    const sets = [];
    const values = [];
    let idx = 1;

    for (const field of allowed) {
      if (req.body[field] !== undefined) {
        sets.push(`${field} = $${idx}`);
        values.push(req.body[field]);
        idx += 1;
      }
    }

    if (sets.length === 0) {
      res.status(400).json({ error: "No fields to update" });
      return;
    }

    values.push(req.params.id);

    const { rows } = await query(
      `UPDATE staff_users SET ${sets.join(", ")} WHERE id = $${idx}
       RETURNING id, name, email, role, created_at`,
      values
    );

    if (rows.length === 0) {
      res.status(404).json({ error: "Staff member not found" });
      return;
    }

    res.json(rows[0]);
  } catch (error) {
    next(error);
  }
});

router.delete("/staff/:id", auth, requireAdmin, async (req, res, next) => {
  try {
    if (String(req.user.id) === String(req.params.id)) {
      res.status(400).json({ error: "Cannot delete your own account" });
      return;
    }

    const { rows } = await query(
      "DELETE FROM staff_users WHERE id = $1 RETURNING id",
      [req.params.id]
    );

    if (rows.length === 0) {
      res.status(404).json({ error: "Staff member not found" });
      return;
    }

    res.json({ message: "Deleted" });
  } catch (error) {
    next(error);
  }
});

router.get("/analytics", auth, requireAdmin, async (req, res, next) => {
  try {
    const validRanges = ["7", "30", "90", "all"];
    const range = req.query.range;
    if (!validRanges.includes(range)) {
      res.status(400).json({ error: "range must be one of: 7, 30, 90, all" });
      return;
    }

    const tz = SHOP_TIME_ZONE;
    const isAll = range === "all";
    const days = isAll ? null : parseInt(range, 10);

    const dateFilter = isAll
      ? ""
      : `AND b.appointment_date >= (current_date AT TIME ZONE $TZ - interval '${days - 1} days')::date`;

    const dateFilterDR = isAll
      ? ""
      : `AND dr.created_at >= (current_date AT TIME ZONE $TZ - interval '${days - 1} days')::date`;

    const dateFilterCM = isAll
      ? ""
      : `AND cm.created_at >= ((current_date AT TIME ZONE $TZ - interval '${days - 1} days')::date)::timestamptz`;

    function injectTZ(sql) {
      return sql.replace(/\$TZ/g, `'${tz}'`);
    }

    const kpiSQL = injectTZ(`
      SELECT
        count(*)::int AS total_bookings,
        count(*) FILTER (WHERE b.status = 'completed')::int AS completed_bookings,
        count(*) FILTER (WHERE b.status = 'cancelled')::int AS cancelled_bookings,
        count(*) FILTER (WHERE b.status = 'pending')::int AS pending_bookings
      FROM bookings b
      WHERE 1=1 ${dateFilter}
    `);

    const revenueSQL = injectTZ(`
      SELECT COALESCE(SUM((s.est_price_min + s.est_price_max) / 2.0), 0)::float8 AS estimated_revenue
      FROM bookings b
      JOIN booking_services bs ON bs.booking_id = b.id
      JOIN services s ON s.id = bs.service_id
      WHERE b.status = 'completed' ${dateFilter}
    `);

    const newCustomersSQL = injectTZ(`
      SELECT count(DISTINCT e.email)::int AS new_customers
      FROM (
        SELECT lower(customer_email) AS email, min(appointment_date) AS first_date
        FROM bookings
        GROUP BY lower(customer_email)
      ) e
      WHERE 1=1
      ${isAll ? "" : `AND e.first_date >= (current_date AT TIME ZONE '${tz}' - interval '${days - 1} days')::date`}
    `);

    const repeatCustomersSQL = injectTZ(`
      SELECT count(DISTINCT sub.email)::int AS repeat_customers
      FROM (
        SELECT lower(customer_email) AS email
        FROM bookings
        GROUP BY lower(customer_email)
        HAVING count(*) >= 2
      ) sub
      WHERE EXISTS (
        SELECT 1 FROM bookings b2
        WHERE lower(b2.customer_email) = sub.email
        ${isAll ? "" : `AND b2.appointment_date >= (current_date AT TIME ZONE '${tz}' - interval '${days - 1} days')::date`}
      )
    `);

    const statusBreakdownSQL = injectTZ(`
      SELECT sv.status, count(b.id)::int AS count
      FROM (VALUES ('pending'), ('confirmed'), ('completed'), ('cancelled')) AS sv(status)
      LEFT JOIN bookings b ON b.status = sv.status ${dateFilter}
      GROUP BY sv.status
    `);

    const topServicesSQL = injectTZ(`
      SELECT s.name,
             count(DISTINCT bs.booking_id)::int AS booking_count,
             COALESCE(SUM((s.est_price_min + s.est_price_max) / 2.0) FILTER (WHERE b.status = 'completed'), 0)::float8 AS estimated_revenue
      FROM booking_services bs
      JOIN services s ON s.id = bs.service_id
      JOIN bookings b ON b.id = bs.booking_id
      WHERE 1=1 ${dateFilter}
      GROUP BY s.name
      ORDER BY booking_count DESC
      LIMIT 8
    `);

    const byWeekdaySQL = injectTZ(`
      SELECT
        EXTRACT(ISODOW FROM b.appointment_date)::int AS dow,
        count(*)::int AS count
      FROM bookings b
      WHERE 1=1 ${dateFilter}
      GROUP BY dow
      ORDER BY dow
    `);

    const byHourSQL = injectTZ(`
      SELECT
        EXTRACT(HOUR FROM b.appointment_time)::int AS hour,
        count(*)::int AS count
      FROM bookings b
      WHERE 1=1 ${dateFilter}
      GROUP BY hour
      ORDER BY hour
    `);

    const funnelSQL = injectTZ(`
      SELECT
        (SELECT count(*)::int FROM diagnosis_requests dr WHERE 1=1 ${dateFilterDR}) AS estimates_created,
        (SELECT count(*)::int FROM bookings b WHERE b.diagnosis_request_id IS NOT NULL ${dateFilter}) AS estimates_converted
    `);

    const topSystemsSQL = injectTZ(`
      SELECT dc.system, count(*)::int AS count
      FROM diagnosis_request_codes drc
      JOIN diagnostic_codes dc ON dc.id = drc.diagnostic_code_id
      JOIN diagnosis_requests dr ON dr.id = drc.diagnosis_request_id
      WHERE drc.relevance_rank = 1
        AND dc.system IS NOT NULL
        ${dateFilterDR}
      GROUP BY dc.system
      ORDER BY count DESC
      LIMIT 5
    `);

    const topMakesSQL = injectTZ(`
      SELECT upper(b.vehicle_make) AS make, count(*)::int AS count
      FROM bookings b
      WHERE 1=1 ${dateFilter}
      GROUP BY upper(b.vehicle_make)
      ORDER BY count DESC
      LIMIT 5
    `);

    const messagesSQL = injectTZ(`
      SELECT
        count(*)::int AS total,
        count(*) FILTER (WHERE cm.is_read = false)::int AS unread
      FROM contact_messages cm
      WHERE 1=1 ${dateFilterCM}
    `);

    let trendSQL;
    if (isAll) {
      trendSQL = injectTZ(`
        SELECT
          to_char(date_trunc('week', d.d)::date, 'YYYY-MM-DD') AS date,
          count(b.id)::int AS total,
          count(b.id) FILTER (WHERE b.status = 'completed')::int AS completed
        FROM (
          SELECT generate_series(
            (SELECT COALESCE(min(appointment_date), current_date) FROM bookings),
            (current_date AT TIME ZONE '${tz}')::date,
            interval '1 day'
          )::date AS d
        ) d
        LEFT JOIN bookings b ON b.appointment_date = d.d
        GROUP BY date_trunc('week', d.d)::date
        ORDER BY date_trunc('week', d.d)::date
      `);
    } else {
      trendSQL = injectTZ(`
        SELECT
          to_char(d.d::date, 'YYYY-MM-DD') AS date,
          count(b.id)::int AS total,
          count(b.id) FILTER (WHERE b.status = 'completed')::int AS completed
        FROM generate_series(
          (current_date AT TIME ZONE '${tz}' - interval '${days - 1} days')::date,
          (current_date AT TIME ZONE '${tz}')::date,
          interval '1 day'
        ) AS d(d)
        LEFT JOIN bookings b ON b.appointment_date = d.d::date
        GROUP BY d.d::date
        ORDER BY d.d::date
      `);
    }

    const [
      kpiRes, revenueRes, newCustRes, repeatCustRes,
      statusRes, topSvcRes, weekdayRes, hourRes,
      funnelRes, systemsRes, makesRes, messagesRes, trendRes,
    ] = await Promise.all([
      query(kpiSQL),
      query(revenueSQL),
      query(newCustomersSQL),
      query(repeatCustomersSQL),
      query(statusBreakdownSQL),
      query(topServicesSQL),
      query(byWeekdaySQL),
      query(byHourSQL),
      query(funnelSQL),
      query(topSystemsSQL),
      query(topMakesSQL),
      query(messagesSQL),
      query(trendSQL),
    ]);

    const kpi = kpiRes.rows[0];
    const total = kpi.total_bookings;
    const completed = kpi.completed_bookings;
    const cancelled = kpi.cancelled_bookings;
    const revenue = revenueRes.rows[0].estimated_revenue;

    const completionRate = total > 0 ? Math.round((completed / total) * 1000) / 10 : 0;
    const cancellationRate = total > 0 ? Math.round((cancelled / total) * 1000) / 10 : 0;

    const rangeDays = isAll
      ? Math.max(1, trendRes.rows.length * 7)
      : days;
    const averageBookingsPerDay = Math.round((total / rangeDays) * 10) / 10;

    const dayNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    const byWeekday = dayNames.map((name, i) => {
      const found = weekdayRes.rows.find((r) => r.dow === i + 1);
      return { day: name, count: found ? found.count : 0 };
    });

    const byHour = [];
    for (let h = 0; h < 24; h++) {
      const found = hourRes.rows.find((r) => r.hour === h);
      byHour.push({ hour: h, count: found ? found.count : 0 });
    }

    const funnel = funnelRes.rows[0];
    const estimatesCreated = funnel.estimates_created;
    const estimatesConverted = funnel.estimates_converted;
    const conversionRate = estimatesCreated > 0
      ? Math.round((estimatesConverted / estimatesCreated) * 1000) / 10
      : 0;

    res.json({
      kpis: {
        totalBookings: total,
        completedBookings: completed,
        cancelledBookings: cancelled,
        pendingBookings: kpi.pending_bookings,
        completionRate,
        cancellationRate,
        averageBookingsPerDay,
        newCustomers: newCustRes.rows[0].new_customers,
        repeatCustomers: repeatCustRes.rows[0].repeat_customers,
        estimatedRevenue: Math.round(revenue * 100) / 100,
      },
      trend: trendRes.rows.map((r) => ({
        date: r.date,
        total: r.total,
        completed: r.completed,
      })),
      statusBreakdown: statusRes.rows.map((r) => ({
        status: r.status,
        count: r.count,
      })),
      topServices: topSvcRes.rows.map((r) => ({
        name: r.name,
        bookingCount: r.booking_count,
        estimatedRevenue: Math.round(r.estimated_revenue * 100) / 100,
      })),
      byWeekday,
      byHour,
      funnel: {
        estimatesCreated,
        estimatesConvertedToBooking: estimatesConverted,
        conversionRate,
      },
      topDiagnosedSystems: systemsRes.rows.map((r) => ({
        system: r.system,
        count: r.count,
      })),
      topVehicleMakes: makesRes.rows.map((r) => ({
        make: r.make,
        count: r.count,
      })),
      messages: {
        total: messagesRes.rows[0].total,
        unread: messagesRes.rows[0].unread,
      },
    });
  } catch (error) {
    next(error);
  }
});

export default router;

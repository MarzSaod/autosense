import "dotenv/config";
import pg from "pg";
import bcrypt from "bcryptjs";

const DATABASE_URL = process.env.DATABASE_URL;
const DEMO_DAY = process.env.DEMO_DAY;
const DEMO_RESEND_EMAIL = process.env.DEMO_RESEND_EMAIL;
const DEMO_STAFF_EMAIL = process.env.DEMO_STAFF_EMAIL;
const DEMO_STAFF_PASSWORD = process.env.DEMO_STAFF_PASSWORD;
const CONFIRM_SEED = process.env.CONFIRM_SEED;

const REQUIRED = {
  DATABASE_URL,
  DEMO_DAY,
  DEMO_RESEND_EMAIL,
  DEMO_STAFF_EMAIL,
  DEMO_STAFF_PASSWORD,
};

for (const [name, value] of Object.entries(REQUIRED)) {
  if (!value) {
    console.error(`${name} is not set. Set it in .env or the shell.`);
    process.exit(1);
  }
}

if (!/^\d{4}-\d{2}-\d{2}$/.test(DEMO_DAY)) {
  console.error(`DEMO_DAY must be YYYY-MM-DD. Got "${DEMO_DAY}".`);
  process.exit(1);
}

function parseConnection(url) {
  const parsed = new URL(url);
  return {
    host: parsed.hostname + (parsed.port ? ":" + parsed.port : ""),
    database: parsed.pathname.replace(/^\//, ""),
  };
}

const { host, database } = parseConnection(DATABASE_URL);

const DAY_NAMES = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

function dayNameForDateKey(dateKey) {
  const [year, month, day] = dateKey.split("-").map(Number);
  return DAY_NAMES[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

function addDays(dateKey, n) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const d = new Date(Date.UTC(year, month - 1, day + n));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function minutesToTime(minutes) {
  return `${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`;
}

function timeToMinutes(value) {
  const [hour, minute] = String(value).split(":").map(Number);
  return hour * 60 + minute;
}

function isOpenDay(hoursJson, dateKey) {
  const hours = (hoursJson || {})[dayNameForDateKey(dateKey)];
  return !!(hours && hours.open && hours.close);
}

function getOpenMinutesAndClose(hoursJson, dateKey) {
  const hours = hoursJson[dayNameForDateKey(dateKey)];
  if (!hours || !hours.open || !hours.close) return null;
  return {
    openMinutes: timeToMinutes(hours.open),
    closeMinutes: timeToMinutes(hours.close),
  };
}

function buildSlotGrid(openMinutes, closeMinutes, stepMinutes) {
  const slots = [];
  for (let start = openMinutes; start < closeMinutes; start += Math.max(stepMinutes, 1)) {
    slots.push(start);
  }
  return slots;
}

function nthOpenDay(hoursJson, baseDate, n) {
  let count = 0;
  let current = baseDate;
  while (count < n) {
    current = addDays(current, 1);
    if (isOpenDay(hoursJson, current)) {
      count += 1;
    }
  }
  return current;
}

const REFERENCE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

function randomReferenceId() {
  let suffix = "";
  for (let index = 0; index < 6; index += 1) {
    suffix +=
      REFERENCE_ALPHABET[Math.floor(Math.random() * REFERENCE_ALPHABET.length)];
  }
  return `AS-${suffix}`;
}

async function generateReferenceId(client, attempts = 10) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const candidate = randomReferenceId();
    const { rows } = await client.query(
      `SELECT 1 FROM bookings WHERE reference_id = $1`,
      [candidate],
    );
    if (rows.length === 0) {
      return candidate;
    }
  }
  throw new Error(
    `Could not generate an unused booking reference after ${attempts} attempts.`,
  );
}

const BOOKINGS = [
  {
    name: "Alex Morgan",
    email: DEMO_RESEND_EMAIL,
    phone: "5550102201",
    year: 2003,
    make: "Honda",
    model: "Accord",
    vin: "1HGCM82633A004352",
    services: ["Oil Change"],
    dayOffset: 0,
    slotOrder: "last",
    status: "completed",
  },
  {
    name: "Maria Lopez",
    email: "maria.lopez@example.com",
    phone: "5550102202",
    year: 2018,
    make: "Honda",
    model: "Civic",
    vin: null,
    services: ["Brake Repair", "Tire Rotation & Alignment"],
    dayOffset: 0,
    slotOrder: null,
    status: "confirmed",
  },
  {
    name: "David Chen",
    email: "david.chen@example.com",
    phone: "5550102203",
    year: 2020,
    make: "Ford",
    model: "F-150",
    vin: null,
    services: ["Engine Diagnostics"],
    dayOffset: 0,
    slotOrder: null,
    status: "pending",
  },
  {
    name: "Priya Nair",
    email: "priya.nair@example.com",
    phone: "5550102204",
    year: 2017,
    make: "Subaru",
    model: "Outback",
    vin: null,
    services: ["AC & Heating Repair"],
    dayOffset: 1,
    slotOrder: null,
    status: "confirmed",
  },
  {
    name: "Omar Haddad",
    email: "omar.haddad@example.com",
    phone: "5550102205",
    year: 2021,
    make: "Toyota",
    model: "RAV4",
    vin: null,
    services: ["Battery Replacement"],
    dayOffset: 1,
    slotOrder: null,
    status: "pending",
  },
  {
    name: "Sara Kim",
    email: "sara.kim@example.com",
    phone: "5550102206",
    year: 2016,
    make: "Chevrolet",
    model: "Malibu",
    vin: null,
    services: ["Transmission Service"],
    dayOffset: 2,
    slotOrder: null,
    status: "confirmed",
  },
  {
    name: "Liam Brooks",
    email: "liam.brooks@example.com",
    phone: "5550102207",
    year: 2019,
    make: "Ford",
    model: "Escape",
    vin: null,
    services: ["Oil Change"],
    dayOffset: 2,
    slotOrder: null,
    status: "pending",
  },
  {
    name: "Nina Patel",
    email: "nina.patel@example.com",
    phone: "5550102208",
    year: 2015,
    make: "Nissan",
    model: "Altima",
    vin: null,
    services: ["General Inspection"],
    dayOffset: 3,
    slotOrder: null,
    status: "confirmed",
  },
  {
    name: "Ben Carter",
    email: "ben.carter@example.com",
    phone: "5550102209",
    year: 2022,
    make: "Hyundai",
    model: "Elantra",
    vin: null,
    services: ["Brake Repair"],
    dayOffset: 3,
    slotOrder: null,
    status: "cancelled",
  },
  {
    name: "Eva Rossi",
    email: "eva.rossi@example.com",
    phone: "5550102210",
    year: 2018,
    make: "Honda",
    model: "Civic",
    vin: null,
    services: ["Oil Change"],
    dayOffset: 4,
    slotOrder: null,
    status: "pending",
  },
  {
    name: "Jack Wilson",
    email: "jack.wilson@example.com",
    phone: "5550102211",
    year: 2020,
    make: "Toyota",
    model: "Camry",
    vin: null,
    services: ["Tire Rotation & Alignment"],
    dayOffset: 4,
    slotOrder: null,
    status: "confirmed",
  },
  {
    name: "Practice Cancel",
    email: "practice.cancel@example.com",
    phone: "5550102212",
    year: 2014,
    make: "Kia",
    model: "Soul",
    vin: null,
    services: ["Oil Change"],
    dayOffset: 5,
    slotOrder: null,
    status: "pending",
  },
];

async function run() {
  const pool = new pg.Pool({ connectionString: DATABASE_URL });

  try {
    console.log(`\nAutoSense Seed Demo Data`);
    console.log(`Database: ${host} / ${database}\n`);

    const settingsRes = await pool.query(
      `SELECT hours_json, appointment_duration_minutes, max_concurrent_appointments
         FROM shop_settings
        LIMIT 1`,
    );

    if (settingsRes.rows.length === 0) {
      console.error("No shop_settings row found. Run the app first to create it.");
      process.exit(1);
    }

    const settings = settingsRes.rows[0];
    const hoursJson = settings.hours_json;
    const slotMinutes = settings.appointment_duration_minutes;
    const maxConcurrent = Math.max(settings.max_concurrent_appointments || 1, 1);

    if (!isOpenDay(hoursJson, DEMO_DAY)) {
      console.error(
        `DEMO_DAY (${DEMO_DAY}) is a ${dayNameForDateKey(DEMO_DAY)}, which is closed in shop_settings.hours_json. Pick an open day.`,
      );
      process.exit(1);
    }

    const servicesRes = await pool.query(
      `SELECT id, name, est_duration_minutes FROM services WHERE is_active = true`,
    );
    const servicesByName = new Map();
    for (const row of servicesRes.rows) {
      servicesByName.set(row.name.toLowerCase(), row);
    }

    for (const booking of BOOKINGS) {
      for (const svcName of booking.services) {
        if (!servicesByName.has(svcName.toLowerCase())) {
          console.error(
            `Service "${svcName}" (booking for ${booking.name}) not found in the services table. Available: ${servicesRes.rows.map((r) => r.name).join(", ")}`,
          );
          process.exit(1);
        }
      }
    }

    const dateMap = new Map();
    for (const booking of BOOKINGS) {
      const dateKey =
        booking.dayOffset === 0
          ? DEMO_DAY
          : nthOpenDay(hoursJson, DEMO_DAY, booking.dayOffset);
      booking._dateKey = dateKey;
      if (!dateMap.has(dateKey)) {
        dateMap.set(dateKey, []);
      }
      dateMap.get(dateKey).push(booking);
    }

    const existingBookingsRes = await pool.query(
      `SELECT to_char(appointment_date, 'YYYY-MM-DD') AS date_key,
              appointment_time::text AS appointment_time,
              duration_minutes, status
         FROM bookings
        WHERE appointment_date = ANY($1::date[])`,
      [Array.from(dateMap.keys())],
    );

    const existingByDate = new Map();
    for (const row of existingBookingsRes.rows) {
      if (row.status === "cancelled") continue;
      const list = existingByDate.get(row.date_key) || [];
      const start = timeToMinutes(row.appointment_time);
      list.push({ start, end: start + row.duration_minutes });
      existingByDate.set(row.date_key, list);
    }

    const duplicateCheck = await pool.query(
      `SELECT customer_name, customer_email
         FROM bookings
        WHERE (customer_name, lower(customer_email)) IN (${BOOKINGS.map((_, i) => `($${i * 2 + 1}, lower($${i * 2 + 2}))`).join(", ")})`,
      BOOKINGS.flatMap((b) => [b.name, b.email]),
    );

    if (duplicateCheck.rows.length > 0) {
      console.error("Duplicate bookings already exist:");
      for (const row of duplicateCheck.rows) {
        console.error(`  ${row.customer_name} <${row.customer_email}>`);
      }
      console.error("Run the reset script first, or remove them manually.");
      process.exit(1);
    }

    for (const [dateKey, bookingsForDay] of dateMap) {
      const dayHours = getOpenMinutesAndClose(hoursJson, dateKey);
      if (!dayHours) {
        console.error(`${dateKey} resolved to a closed day. This should not happen.`);
        process.exit(1);
      }

      const grid = buildSlotGrid(dayHours.openMinutes, dayHours.closeMinutes, slotMinutes);
      const occupancy = (existingByDate.get(dateKey) || []).slice();

      const normalBookings = bookingsForDay.filter((b) => b.slotOrder !== "last");
      const lastBookings = bookingsForDay.filter((b) => b.slotOrder === "last");
      const ordered = [...normalBookings, ...lastBookings];

      const assignedSlots = [];

      for (const booking of ordered) {
        const serviceRows = booking.services.map((s) =>
          servicesByName.get(s.toLowerCase()),
        );
        const duration = serviceRows.reduce(
          (total, s) => total + s.est_duration_minutes,
          0,
        );
        booking._duration = duration;
        booking._serviceRows = serviceRows;

        let slotCandidates;
        if (booking.slotOrder === "last") {
          slotCandidates = [...grid].reverse();
        } else {
          slotCandidates = grid;
        }

        let assigned = false;
        for (const slotStart of slotCandidates) {
          if (slotStart + duration > dayHours.closeMinutes) continue;

          let overlapping = 0;
          for (const existing of occupancy) {
            if (existing.start < slotStart + duration && existing.end > slotStart) {
              overlapping += 1;
            }
          }

          if (overlapping + 1 > maxConcurrent) continue;

          if (assignedSlots.includes(slotStart) && booking.slotOrder !== "last") {
            continue;
          }

          booking._timeMinutes = slotStart;
          booking._time = minutesToTime(slotStart);
          occupancy.push({ start: slotStart, end: slotStart + duration });
          assignedSlots.push(slotStart);
          assigned = true;
          break;
        }

        if (!assigned) {
          console.error(
            `Could not find an available slot for ${booking.name} on ${dateKey}. Not enough open slots for ${bookingsForDay.length} bookings with max_concurrent=${maxConcurrent}.`,
          );
          process.exit(1);
        }
      }
    }

    const now = new Date();

    for (let i = 0; i < BOOKINGS.length; i++) {
      const booking = BOOKINGS[i];
      const daysAgo = 1 + ((i * 5 + 3) % 7);
      const hoursOffset = (i * 3 + 2) % 10 + 8;
      const minutesOffset = (i * 17) % 60;
      const createdAt = new Date(now);
      createdAt.setDate(createdAt.getDate() - daysAgo);
      createdAt.setHours(hoursOffset, minutesOffset, 0, 0);
      if (createdAt > now) {
        createdAt.setDate(createdAt.getDate() - 1);
      }
      booking._createdAt = createdAt;

      if (booking.status === "pending") {
        booking._updatedAt = createdAt;
      } else {
        const updatedAt = new Date(createdAt);
        const addHours = 2 + (i % 4);
        updatedAt.setHours(updatedAt.getHours() + addHours);
        if (updatedAt > now) {
          updatedAt.setTime(now.getTime() - 60000);
        }
        booking._updatedAt = updatedAt;
      }
    }

    if (CONFIRM_SEED !== "yes") {
      console.log("=== DRY RUN ===\n");
      console.log("Plan:");
      for (let i = 0; i < BOOKINGS.length; i++) {
        const b = BOOKINGS[i];
        console.log(
          `  ${String(i + 1).padStart(2)}. ${b._dateKey} ${b._time}  ${b.name.padEnd(18)} ${b.services.join(" + ").padEnd(36)} ${b.status}`,
        );
      }

      console.log(`\nStaff user: Chris Walker <${DEMO_STAFF_EMAIL}> (role: staff)`);

      console.log(`\nSlot length: ${slotMinutes} minutes`);
      console.log(`Max concurrent: ${maxConcurrent}`);
      console.log(
        `Open days: ${Object.entries(hoursJson)
          .filter(([, v]) => v && v.open && v.close)
          .map(([day, v]) => `${day} ${v.open}-${v.close}`)
          .join(", ")}`,
      );

      console.log(`\nTo proceed set CONFIRM_SEED=yes`);
      return;
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      let bookingsInserted = 0;
      let bookingServicesInserted = 0;
      let staffInserted = 0;

      for (const booking of BOOKINGS) {
        const referenceId = await generateReferenceId(client);
        booking._referenceId = referenceId;

        const { rows } = await client.query(
          `INSERT INTO bookings
             (reference_id, customer_name, customer_email, customer_phone,
              vehicle_make, vehicle_model, vehicle_year, vin,
              appointment_date, appointment_time, duration_minutes,
              status, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::date, $10::time, $11, $12, $13, $14)
           RETURNING id`,
          [
            referenceId,
            booking.name,
            booking.email,
            booking.phone,
            booking.make,
            booking.model,
            booking.year,
            booking.vin,
            booking._dateKey,
            booking._time,
            booking._duration,
            booking.status,
            booking._createdAt,
            booking._updatedAt,
          ],
        );

        const bookingId = rows[0].id;
        bookingsInserted += 1;

        for (const service of booking._serviceRows) {
          await client.query(
            `INSERT INTO booking_services (booking_id, service_id) VALUES ($1, $2)`,
            [bookingId, service.id],
          );
          bookingServicesInserted += 1;
        }
      }

      const existingStaff = await client.query(
        `SELECT 1 FROM staff_users WHERE lower(email) = lower($1)`,
        [DEMO_STAFF_EMAIL],
      );

      if (existingStaff.rows.length > 0) {
        console.log(`Staff user with email "${DEMO_STAFF_EMAIL}" already exists. Skipping.`);
      } else {
        const passwordHash = await bcrypt.hash(DEMO_STAFF_PASSWORD, 10);
        await client.query(
          `INSERT INTO staff_users (name, email, password_hash, role, must_change_password)
           VALUES ($1, $2, $3, 'staff', false)`,
          ["Chris Walker", DEMO_STAFF_EMAIL, passwordHash],
        );
        staffInserted = 1;

        const maxId = await client.query(
          "SELECT coalesce(max(id), 0)::int AS m FROM staff_users",
        );
        await client.query("SELECT setval('staff_users_id_seq', $1)", [
          maxId.rows[0].m,
        ]);
      }

      await client.query("COMMIT");

      console.log("Seed complete.\n");
      console.log(`  Bookings inserted:         ${bookingsInserted}`);
      console.log(`  Booking_services inserted:  ${bookingServicesInserted}`);
      console.log(`  Staff users inserted:       ${staffInserted}`);

      const b12 = BOOKINGS[11];
      console.log(`\nBooking 12 (for Check My Booking):`);
      console.log(`  Reference: ${b12._referenceId}`);
      console.log(`  Email:     ${b12.email}`);
      console.log(`  Date:      ${b12._dateKey}`);
    } catch (e) {
      await client.query("ROLLBACK");
      throw new Error(`Transaction rolled back: ${e.message}`);
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

run().catch((e) => {
  console.error(e.message);
  process.exit(1);
});

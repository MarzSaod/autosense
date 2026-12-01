import "dotenv/config";
import pg from "pg";

const DATABASE_URL = process.env.DATABASE_URL;
const KEEP_ADMIN_EMAIL = process.env.KEEP_ADMIN_EMAIL;
const CONFIRM_RESET = process.env.CONFIRM_RESET;

if (!DATABASE_URL) {
  console.error("DATABASE_URL is not set. Set it in .env or the shell.");
  process.exit(1);
}

if (!KEEP_ADMIN_EMAIL) {
  console.error("KEEP_ADMIN_EMAIL is not set. Set it in .env or the shell.");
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

const CLEAR_TABLES = [
  "booking_services",
  "bookings",
  "diagnosis_request_codes",
  "diagnosis_requests",
  "contact_messages",
];

const CLEAR_SEQUENCES = [
  "booking_services_id_seq",
  "bookings_id_seq",
  "diagnosis_request_codes_id_seq",
  "diagnosis_requests_id_seq",
  "contact_messages_id_seq",
];

const PRESERVE_TABLES = [
  "diagnostic_codes",
  "services",
  "reviews",
  "gallery_images",
  "shop_settings",
];

async function run() {
  const pool = new pg.Pool({ connectionString: DATABASE_URL });

  try {
    console.log(`\nAutoSense Reset Demo Data`);
    console.log(`Database: ${host} / ${database}\n`);

    const adminCheck = await pool.query(
      "SELECT id, email, role FROM staff_users WHERE lower(email) = lower($1)",
      [KEEP_ADMIN_EMAIL],
    );

    if (adminCheck.rows.length === 0) {
      console.error(`No staff_users row found with email "${KEEP_ADMIN_EMAIL}". Exiting.`);
      return;
    }

    const keptAdmin = adminCheck.rows[0];

    if (keptAdmin.role !== "admin") {
      console.error(`"${keptAdmin.email}" has role "${keptAdmin.role}", not "admin". Exiting.`);
      return;
    }

    const before = {};
    for (const t of [...CLEAR_TABLES, "staff_users", ...PRESERVE_TABLES]) {
      const r = await pool.query(`SELECT count(*)::int AS c FROM ${t}`);
      before[t] = r.rows[0].c;
    }

    const staffToDelete = await pool.query(
      "SELECT email FROM staff_users WHERE lower(email) != lower($1) ORDER BY email",
      [KEEP_ADMIN_EMAIL],
    );

    if (!CONFIRM_RESET) {
      console.log("=== DRY RUN ===\n");
      console.log("Tables to clear:");
      for (const t of CLEAR_TABLES) {
        console.log(`  ${t}: ${before[t]} rows`);
      }

      console.log(`\nStaff accounts to delete (${staffToDelete.rows.length}):`);
      for (const row of staffToDelete.rows) {
        console.log(`  ${row.email}`);
      }
      if (staffToDelete.rows.length === 0) {
        console.log("  (none)");
      }

      console.log(`\nStaff account to keep:`);
      console.log(`  ${keptAdmin.email} (admin)`);

      console.log(`\nTables NOT touched:`);
      for (const t of PRESERVE_TABLES) {
        console.log(`  ${t}: ${before[t]} rows`);
      }

      console.log(`\nTo proceed set CONFIRM_RESET to ${host}:${database}`);
      return;
    }

    const expected = `${host}:${database}`;
    if (CONFIRM_RESET !== expected) {
      console.error(`CONFIRM_RESET is "${CONFIRM_RESET}" but expected "${expected}". Exiting.`);
      return;
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      for (const t of CLEAR_TABLES) {
        await client.query(`DELETE FROM ${t}`);
      }

      await client.query(
        "DELETE FROM staff_users WHERE lower(email) != lower($1)",
        [KEEP_ADMIN_EMAIL],
      );

      for (const seq of CLEAR_SEQUENCES) {
        await client.query(`ALTER SEQUENCE ${seq} RESTART WITH 1`);
      }

      const maxId = await client.query("SELECT coalesce(max(id), 0)::int AS m FROM staff_users");
      await client.query("SELECT setval('staff_users_id_seq', $1)", [maxId.rows[0].m]);

      await client.query("COMMIT");
      console.log("Reset complete.\n");
    } catch (e) {
      await client.query("ROLLBACK");
      throw new Error(`Transaction rolled back: ${e.message}`);
    } finally {
      client.release();
    }

    const after = {};
    for (const t of [...CLEAR_TABLES, "staff_users", ...PRESERVE_TABLES]) {
      const r = await pool.query(`SELECT count(*)::int AS c FROM ${t}`);
      after[t] = r.rows[0].c;
    }

    console.log("Before / After row counts:");
    for (const t of [...CLEAR_TABLES, "staff_users", ...PRESERVE_TABLES]) {
      console.log(`  ${t}: ${before[t]} -> ${after[t]}`);
    }

    console.log("\nSequence next values:");
    for (const seq of CLEAR_SEQUENCES) {
      console.log(`  ${seq}: 1`);
    }
    const staffSeqVal = await pool.query("SELECT last_value::int AS v FROM staff_users_id_seq");
    console.log(`  staff_users_id_seq: ${staffSeqVal.rows[0].v}`);

    const svcRows = await pool.query(
      "SELECT id, name, is_active FROM services ORDER BY id",
    );
    console.log(`\nRemaining services (${svcRows.rows.length}):`);
    for (const s of svcRows.rows) {
      console.log(`  [${s.id}] ${s.name} (${s.is_active ? "active" : "inactive"})`);
    }

    const galRows = await pool.query(
      "SELECT id, caption FROM gallery_images ORDER BY id",
    );
    console.log(`\nRemaining gallery images (${galRows.rows.length}):`);
    for (const g of galRows.rows) {
      console.log(`  [${g.id}] ${g.caption || "(no caption)"}`);
    }
  } finally {
    await pool.end();
  }
}

run().catch((e) => {
  console.error(e.message);
  process.exit(1);
});

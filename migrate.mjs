// Schema migrations.
//
// The SQL files in ./drizzle are the single source of truth: the Node server applies
// them through this runner, and Cloudflare D1 applies the same files with
// `wrangler d1 migrations apply` (see docs/RUNBOOK.md).
//
// Nothing in here runs at request time. The server refuses to start on a database
// that has pending migrations unless AUTO_MIGRATE=1 is set explicitly.

import {readdirSync, readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {join} from "node:path";

export const MIGRATIONS_DIR = fileURLToPath(new URL("./drizzle/", import.meta.url));

// A database created before migrations were tracked already has these effects.
const BASELINE = {
  "0000_runs.sql": () => true,
  "0001_runs_owner.sql": columns => columns.includes("owner")
};

export function migrationFiles(dir = MIGRATIONS_DIR) {
  return readdirSync(dir).filter(name => name.endsWith(".sql")).sort();
}

export function tableColumns(db, table) {
  if (!/^[a-z_][a-z0-9_]*$/.test(table)) throw new Error(`Unsafe table name: ${table}`);
  return db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all().map(row => row.name);
}

export function ensureMigrationTable(db) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (" +
      "name TEXT PRIMARY KEY, " +
      "applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))" +
    ")"
  );
}

export function appliedMigrations(db) {
  ensureMigrationTable(db);
  return new Set(db.prepare("SELECT name FROM schema_migrations ORDER BY name").all().map(row => row.name));
}

export function pendingMigrations(db, dir = MIGRATIONS_DIR) {
  const applied = appliedMigrations(db);
  return migrationFiles(dir).filter(name => !applied.has(name));
}

/**
 * Apply every pending migration in order, each inside its own transaction.
 * Returns the names that were applied by this call.
 */
export function migrate(db, {dir = MIGRATIONS_DIR, log = () => {}} = {}) {
  ensureMigrationTable(db);
  const files = migrationFiles(dir);
  const applied = appliedMigrations(db);

  // Adopt a database that predates migration tracking instead of failing on it.
  const existingRuns = tableColumns(db, "runs");
  if (existingRuns.length > 0 && applied.size === 0) {
    for (const file of files) {
      const satisfied = BASELINE[file];
      if (satisfied && satisfied(existingRuns)) {
        db.prepare("INSERT OR IGNORE INTO schema_migrations(name) VALUES (?)").run(file);
        applied.add(file);
        log(`baseline ${file}`);
      }
    }
  }

  const ran = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = readFileSync(join(dir, file), "utf8");
    db.exec("BEGIN");
    try {
      db.exec(sql);
      db.prepare("INSERT INTO schema_migrations(name) VALUES (?)").run(file);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw new Error(`Migration ${file} failed: ${error.message}`);
    }
    ran.push(file);
    log(`applied ${file}`);
  }
  return ran;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const {DatabaseSync} = await import("node:sqlite");
  const path = process.env.APP_DB || "runs.sqlite3";
  const db = new DatabaseSync(path);
  const ran = migrate(db, {log: message => console.log(message)});
  console.log(JSON.stringify({database: path, applied: ran}));
  db.close();
}

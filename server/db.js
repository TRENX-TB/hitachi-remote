'use strict';
/* SQLite storage in a single file: /config/data.db
   units      – custom names + per-unit preferences
   kv         – settings (rates, connection) and small bits of state, as JSON
   energy     – kWh and cost per unit per local hour
   schedules  – recurring weekly schedules
   timers     – one-off countdown timers
   events     – activity history */
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const config = require('./config');
const log = require('./log')('db');

fs.mkdirSync(config.configDir, { recursive: true });
const file = path.join(config.configDir, 'data.db');
const db = new Database(file);
db.pragma('journal_mode = WAL');
// the file holds the saved passwords and tokens: the owner and group only (its -wal and -shm files follow it)
for (const f of [file, `${file}-wal`, `${file}-shm`]) { try { fs.chmodSync(f, 0o660); } catch (e) {} }
db.pragma('synchronous = NORMAL');
db.pragma('foreign_keys = ON');
db.pragma('temp_store = MEMORY');   // temporary tables never touch the disk

db.exec(`
CREATE TABLE IF NOT EXISTS units (
  slot TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  temp_step REAL NOT NULL DEFAULT 0.5
);
CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS energy (
  unit TEXT NOT NULL,
  hour INTEGER NOT NULL,          -- epoch seconds at the start of the local hour
  kwh REAL NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (unit, hour)
);
CREATE TABLE IF NOT EXISTS schedules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  unit TEXT NOT NULL,             -- a unit's slot id, or all
  name TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  time TEXT NOT NULL,             -- HH:MM (local)
  days TEXT NOT NULL,             -- JSON array of weekdays, 0 = Sunday
  action TEXT NOT NULL,           -- JSON command
  last_run INTEGER,
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS timers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  unit TEXT NOT NULL,
  action TEXT NOT NULL,           -- JSON command
  label TEXT NOT NULL DEFAULT '',
  run_at INTEGER NOT NULL,        -- epoch ms
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  unit TEXT,
  source TEXT NOT NULL,           -- user | schedule | timer | system
  text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS energy_hour ON energy(hour);
CREATE INDEX IF NOT EXISTS events_ts ON events(ts);
`);

if (!db.prepare("SELECT 1 FROM pragma_table_info('units') WHERE name = 'swing_speed'").get()) db.exec("ALTER TABLE units ADD COLUMN swing_speed TEXT NOT NULL DEFAULT 'normal'");
// units from before this setting keep the side view they had; a new unit is saved with 'front'
if (!db.prepare("SELECT 1 FROM pragma_table_info('units') WHERE name = 'facing'").get()) db.exec("ALTER TABLE units ADD COLUMN facing TEXT NOT NULL DEFAULT 'right'");
if (!db.prepare("SELECT 1 FROM pragma_table_info('units') WHERE name = 'pos'").get()) db.exec('ALTER TABLE units ADD COLUMN pos INTEGER NOT NULL DEFAULT 0');
// first run only: start with two units (they can be added and removed in the app afterwards)
function seed() {
  if (!db.prepare('SELECT COUNT(*) n FROM units').get().n) {
    const ins = db.prepare("INSERT OR IGNORE INTO units (slot, name, pos, facing) VALUES (?, ?, ?, 'front')");
    ins.run('unit1', config.defaults.unit1Name, 1);
    ins.run('unit2', config.defaults.unit2Name, 2);
  }
  // setup.fresh: a new install, with nothing to keep when it is set up (setup.js), and no old port to answer on (index.js)
  db.prepare("INSERT OR REPLACE INTO kv (key, value) VALUES ('units.seeded', 'true'), ('setup.fresh', 'true')").run();
}
if (!db.prepare("SELECT 1 FROM kv WHERE key = 'units.seeded'").get()) seed();
/* Back to a new install. The space is overwritten, so deleted passwords and readings can't be read back out of the file. */
function wipe() {
  save();
  const old = db.prepare("SELECT 1 FROM kv WHERE key = 'port.old'").get() || !db.prepare("SELECT 1 FROM kv WHERE key = 'setup.fresh'").get();
  db.pragma('secure_delete = ON');
  db.transaction(() => {
    for (const t of ['units', 'kv', 'energy', 'climate', 'schedules', 'timers', 'events']) db.prepare(`DELETE FROM ${t}`).run();
    seed();
    if (old) db.prepare("INSERT INTO kv (key, value) VALUES ('port.old', 'true')").run();   // the container still has the old port mapped
  })();
  db.exec('VACUUM'); db.pragma('wal_checkpoint(TRUNCATE)');
}
// size: incremental auto-vacuum lets the file shrink again after old data is compacted or cleared
if (db.pragma('auto_vacuum', { simple: true }) !== 2) { db.pragma('auto_vacuum = INCREMENTAL'); db.exec('VACUUM'); }

/* ---------- fewer writes ----------
   Readings arrive every minute. They wait in temporary tables, in memory, and are saved together: every 10 minutes, when the app
   stops, and before anything that needs all of them in the file (an export, clearing, removing a unit…).
   energy.js and climate.js each have such a table, and a view that shows the saved and the waiting rows as one.
   kv_new holds small state that may wait as well. Everything is saved in one transaction, so a meter's last value and the energy
   counted from it always go together: after a power cut the meter is simply read on from there. */
const SAVE_EVERY = 10 * 60e3;
db.exec('CREATE TEMP TABLE kv_new (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
const saving = [`INSERT INTO kv SELECT key, value FROM kv_new WHERE true ON CONFLICT(key) DO UPDATE SET value = excluded.value;
  DELETE FROM kv_new;`];
const save = db.transaction(() => { for (const sql of saving) db.exec(sql); });
setInterval(() => { try { save(); } catch (e) { log.warn('the readings couldn’t be saved, trying again later:', e.message); } }, SAVE_EVERY).unref();
// however the app ends (all but a power cut or a kill)
process.on('exit', () => { try { if (db.open) save(); } catch (e) { log.warn(e.message); } });

const getKv = db.prepare('SELECT IFNULL((SELECT value FROM kv_new WHERE key = @key), (SELECT value FROM kv WHERE key = @key))').pluck();   // the waiting one first
const dropKvNew = db.prepare('DELETE FROM kv_new WHERE key = ?');
const setKv = db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE value <> excluded.value');   // unchanged: nothing is written
const setKvNew = db.prepare('INSERT INTO kv_new (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
const qSlots = db.prepare('SELECT slot FROM units ORDER BY pos, rowid');

module.exports = {
  db,
  file,
  Error: Database.SqliteError,
  wipe,
  slots: () => qSlots.all().map((r) => r.slot),   // the units, in the order they are shown
  kvGet(key, def) {
    const v = getKv.get({ key });
    if (v == null) return def;
    try { return JSON.parse(v); } catch (e) { return def; }
  },
  kvSet(key, value) { dropKvNew.run(key); setKv.run(key, JSON.stringify(value)); },
  kvLater(key, value) { setKvNew.run(key, JSON.stringify(value)); },   // may wait until the next save
  save,
  saveWith(sql) { saving.push(sql); },
  close() { try { save(); } catch (e) { log.warn(e.message); } try { db.close(); } catch (e) { log.warn(e.message); } },
};

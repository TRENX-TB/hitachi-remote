'use strict';
/* Few writes to the disk: readings wait in memory for a while. They show at once, are saved together, and none is lost or counted twice. */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { start } = require('./helpers');

/* the app's own modules, on a database of this test */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hitachi-remote-disk-'));
Object.assign(process.env, { CONFIG_DIR: dir, TZ: 'Europe/London', LOG_LEVEL: 'error' });
const { db, kvGet, kvSet, kvLater, save } = require('../server/db');
const energy = require('../server/energy');
const climate = require('../server/climate');
const units = require('../server/units');
const file = new Database(path.join(dir, 'data.db'), { readonly: true });   // what is really in the file, as another program sees it
after(() => { file.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const saved = (sql) => file.prepare(sql).pluck().get();
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what || ''} ${a} is not ${b}`);
const NOON = new Date().setHours(12, 0, 0, 0) - 864e5, MIN = 60e3, DAY = (() => { const d = new Date(NOON); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
const kwh = () => energy.series('day', DAY).units.unit1.kwh[12];
const room = () => climate.series('unit1', 'day', DAY).points[48];   // 12:00–12:15
const writes = () => { const s = fs.statSync(path.join(dir, 'data.db-wal')); return `${s.size} ${s.mtimeMs}`; };

test('a reading shows before it is saved, and adds up after', () => {
  save(); const quiet = writes();
  energy.sample('unit1', { energyTotalKwh: 100 }, NOON); energy.sample('unit1', { energyTotalKwh: 100.4 }, NOON + MIN);
  climate.sample('unit1', { indoorTemp: 20, humidity: 50 }, NOON); climate.sample('unit1', { indoorTemp: 21 }, NOON + MIN);
  near(kwh(), 0.4); assert.deepEqual([room().t, room().tMin, room().tMax, room().h], [20.5, 20, 21, 50]);
  assert.equal(writes(), quiet);                                       // nothing went to the disk
  assert.equal(saved('SELECT COUNT(*) FROM energy') + saved('SELECT COUNT(*) FROM climate'), 0);

  save();
  near(kwh(), 0.4); near(saved('SELECT SUM(kwh) FROM energy'), 0.4);

  // the same hour and the same five minutes, now in both places
  energy.sample('unit1', { energyTotalKwh: 101 }, NOON + 2 * MIN); climate.sample('unit1', { indoorTemp: 25, humidity: 60 }, NOON + 2 * MIN);
  near(kwh(), 1); assert.deepEqual([room().t, room().tMin, room().tMax, room().h], [22, 20, 25, 55]);
  near(saved('SELECT SUM(kwh) FROM energy'), 0.4);
  near(energy.summary().all.unit1.kwh, 1);
  const counts = () => [energy.stats().energyHours, climate.stats().climateRows, climate.stats().climateReadings];
  assert.deepEqual(counts(), [1, 1, 3]);
  save();
  near(kwh(), 1); assert.deepEqual([room().t, room().tMin, room().tMax, room().h], [22, 20, 25, 55]); assert.deepEqual(counts(), [1, 1, 3]);
  near(saved('SELECT SUM(kwh) FROM energy'), 1); assert.equal(saved('SELECT COUNT(*) FROM energy'), 1);

  const still = writes(); save(); assert.equal(writes(), still);       // nothing new: nothing written
});

test('a meter’s value and the energy counted from it are saved together', () => {
  energy.sample('unit1', { energyTotalKwh: 102 }, NOON + 3 * MIN);
  const [meter, sum] = [JSON.parse(saved("SELECT value FROM kv WHERE key = 'energy.meta.unit1'")).counter, saved('SELECT SUM(kwh) FROM energy')];
  near(sum, meter - 100, 'after a power cut now, the meter is read on from what was saved:');
  assert.equal(kvGet('energy.meta.unit1').counter, 102);
  assert.throws(db.transaction(() => { save(); throw new Error('halfway'); }), /halfway/);   // undone: everything waits again
  near(kwh(), 2); near(saved('SELECT SUM(kwh) FROM energy'), 1);
  energy.sample('unit1', { energyTotalKwh: 102.5 }, NOON + 4 * MIN); near(kwh(), 2.5);
});

test('state that hasn’t changed isn’t written, and a setting is saved at once', () => {
  save(); kvSet('x', { a: 1 }); const quiet = writes();
  kvSet('x', { a: 1 }); assert.equal(writes(), quiet);
  kvLater('x', { a: 2 }); assert.equal(writes(), quiet); assert.deepEqual(kvGet('x'), { a: 2 });
  kvSet('x', { a: 3 }); assert.equal(saved("SELECT value FROM kv WHERE key = 'x'"), '{"a":3}');
  save(); assert.deepEqual(kvGet('x'), { a: 3 });                      // the older one that was waiting doesn't come back
});

test('exports and prices have everything, and what is cleared or removed stays away', () => {
  energy.sample('unit1', { energyTotalKwh: 103 }, NOON + 5 * MIN); climate.sample('unit1', { indoorTemp: 30 }, NOON + 5 * MIN);
  assert.match(energy.csv({}), /unit1,"unit1",3\.0000,/);
  assert.match(climate.csv(null, {}), /12:05,unit1,"unit1",30,/);
  energy.sample('unit1', { energyTotalKwh: 104 }, NOON + 6 * MIN); assert.equal(energy.recalculateCosts(), 1); near(kwh(), 4); near(saved('SELECT SUM(kwh) FROM energy'), 4);

  energy.sample('unit1', { energyTotalKwh: 105 }, NOON + 7 * MIN); climate.sample('unit1', { indoorTemp: 30 }, NOON + 7 * MIN);
  energy.clear(); climate.clear(); save();
  assert.deepEqual([kwh(), energy.stats().energyHours, climate.stats().climateRows], [0, 0, 0]);
  energy.sample('unit1', { energyTotalKwh: 106 }, NOON + 8 * MIN); assert.equal(kwh(), 0);   // starts counting afresh

  energy.sample('unit2', { energyTotalKwh: 1 }, NOON); energy.sample('unit2', { energyTotalKwh: 2 }, NOON + MIN); climate.sample('unit2', { indoorTemp: 20 }, NOON);
  units.erase('unit2'); save();
  for (const t of ['energy', 'climate']) assert.equal(saved(`SELECT COUNT(*) FROM ${t} WHERE unit = 'unit2'`), 0, t);
  assert.equal(kvGet('energy.meta.unit2'), undefined);
});

test('the tidy-up folds old readings into hours, and leaves the rest alone', () => {
  const old = Math.floor(Date.now() / 3600e3) * 3600 - 20 * 86400, ins = db.prepare("INSERT INTO climate VALUES ('unit1', ?, 40, 2, 19, 21, NULL, 0, NULL, NULL, NULL, 0)");
  for (const at of [-7200, -3600, 0, 300, 600, 3600, 5400]) ins.run(old + at);
  assert.equal(climate.compact(), 3);                                  // 300, 600 and 5400 weren't on the hour
  assert.deepEqual(db.prepare('SELECT ts - ? AS at, t_sum, t_n FROM climate ORDER BY ts').raw().all(old), [[-7200, 40, 2], [-3600, 40, 2], [0, 120, 6], [3600, 80, 4]]);
  assert.equal(climate.compact(), 0); climate.clear();
});

test('readings survive a stop', async (t) => {
  const app = await start(); t.after(() => app.stop());
  const look = (sql) => { const d = new Database(path.join(app.dir, 'data.db'), { readonly: true }); try { return d.prepare(sql).pluck().get(); } finally { d.close(); } };
  const total = 'SELECT SUM(MAX(t_n, h_n)) FROM climate';
  await app.post('/api/units', { name: 'Loft' });                      // reconnects, which saves what was waiting
  const shown = async () => (await app.get('/api/data')).json.climateReadings, now = await shown();
  assert.ok(now >= look(total));
  await app.stop();
  assert.equal(look(total), now); assert.match(app.log(), /SIGTERM received/); assert.doesNotMatch(app.log(), /WARN|ERROR/);
  const again = await start({ CONFIG_DIR: app.dir }, { setup: false }); t.after(() => again.stop());
  assert.ok((await again.get('/api/data')).json.climateReadings >= now);
});

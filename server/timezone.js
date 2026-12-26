'use strict';
/* The time zone of schedules, timers and the charts: the one chosen in the app, or else the container's TZ. */
const config = require('./config');
const settings = require('./settings');

let current = config.tz;
/* Dates follow process.env.TZ, which may change while the app runs. Returns true when the zone is a different one from before. */
function apply() {
  const zone = settings.get().timezone || config.tz, changed = zone !== current;
  process.env.TZ = current = zone;
  return changed;
}
apply();

module.exports = { apply, current: () => current };

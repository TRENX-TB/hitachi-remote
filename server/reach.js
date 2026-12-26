'use strict';
/* Can a unit be reached? 'online', 'connecting' or 'offline'.
   Not having heard from a unit yet isn't the same as it being off: it is 'connecting' while the app is still trying, and 'offline' once
   that has gone on too long, or when the service itself says the unit is off, or when something has to be filled in first. */
const FIRST = 45e3;    // to connect, or to come back
const DROP = 180e3;    // a unit that was fine stays online through a short hiccup of its service (airCloud is asked about once a minute)

class Reach {
  constructor() { this.since = new Map(); }        // slot -> when the trouble began
  restart() { this.since.clear(); }                // a new connection gets its time again
  /* up: the service answers. state: the last the unit said. reports: the service knows by itself whether a unit is on (a bridge that
     is off just doesn't answer). ready: nothing is missing, like an address */
  of(slot, { up, state, reports, ready }, now = Date.now()) {
    const on = !!(state && state.online);
    if (on && up) { this.since.delete(slot); return 'online'; }
    if (!ready || (up && reports && state && !(state.raw && state.raw.note))) { this.since.delete(slot); return 'offline'; }
    if (!this.since.has(slot)) this.since.set(slot, now);
    if (now - this.since.get(slot) >= (on ? DROP : FIRST)) return 'offline';
    return on ? 'online' : 'connecting';
  }
}

module.exports = { Reach, FIRST, DROP };

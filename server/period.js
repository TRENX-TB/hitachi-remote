'use strict';
/* What Usage (energy.js) and History (climate.js) share. Dates: which day, week, month or year a request is about,
   its title, and the dates of the periods either side. Local time (TZ); weeks start on Monday. */
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// "YYYY-MM-DD" (or today) at local midnight
function parseDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}
const weekStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));

// title, previous and next period for the day/week/month/year holding d (anything else counts as a year)
function nav(view, d) {
  const y = d.getFullYear(), mo = d.getMonth(), da = d.getDate();
  if (view === 'day') {
    return { title: +d === +parseDate() ? 'Today' : `${DOW[d.getDay()]} ${da} ${MON[mo]} ${y}`, prev: ymd(new Date(y, mo, da - 1)), next: ymd(new Date(y, mo, da + 1)) };
  }
  if (view === 'week') {
    const s = weekStart(d), e = new Date(s.getFullYear(), s.getMonth(), s.getDate() + 6);
    return {
      title: `${s.getDate()} ${s.getMonth() !== e.getMonth() ? MON[s.getMonth()] + ' ' : ''}– ${e.getDate()} ${MON[e.getMonth()]} ${e.getFullYear()}`,
      prev: ymd(new Date(y, mo, da - 7)), next: ymd(new Date(y, mo, da + 7)),
    };
  }
  if (view === 'month') return { title: `${MONL[mo]} ${y}`, prev: ymd(new Date(y, mo - 1, 1)), next: ymd(new Date(y, mo + 1, 1)) };
  return { title: String(y), prev: ymd(new Date(y - 1, 0, 1)), next: ymd(new Date(y + 1, 0, 1)) };
}

/* a name in a CSV file: quoted, and never one that a spreadsheet would run as a formula */
const cell = (v) => `"${String(v).replace(/^(?=[=+\-@\t\r])/, "'").replace(/"/g, '""')}"`;

module.exports = { MON, DOW, pad, ymd, parseDate, weekStart, nav, cell };

# Contributing

Bug reports, fixes and support for more units are welcome.

## Reporting a bug

Open an issue with the version (More → About), how your units are connected (ESPHome, airCloud, Home Assistant or MQTT), what
you did and what happened. Remove passwords, tokens and email addresses from anything you paste. Security problems go to
[SECURITY.md](SECURITY.md) instead.

## Working on it

You need Node 22 or newer, and Python 3 if you change the page.

```bash
npm ci
npm run dev        # http://localhost:3000, with two pretend units and its data in ./config
npm test
```

- **The server** is in `server/`: plain Node and Express, no build step. Each kind of connection is one file in
  `server/adapters/`, and turns its device's data into the shape described in `base.js`. A new kind of connection is a new file
  there, a line in `adapters/index.js` and a choice in the page.
- **The page** is in `web/`. `public/index.html` is built from it and never edited by hand: change `web/src`, run
  `npm run build` and commit both. `web/README.md` says what is where.

## Pull requests

- Keep each one to a single change, and say why it is needed.
- `npm test` passes, and a fix comes with a test that fails without it.
- No new dependency unless there is no reasonable way without one.
- Settings, saved data and the API keep working for people who update.
- Nothing personal in code, tests or pictures: use `192.168.1.10` and `someone@example.com`.

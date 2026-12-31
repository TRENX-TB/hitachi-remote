<p align="center"><img src="docs/icon.png" width="104" alt=""></p>

<h1 align="center">Hitachi Remote</h1>

<p align="center">
  <b>A remote, temperature history and energy monitor for Hitachi air conditioners.</b><br>
  Self-hosted in one small Docker container.
</p>

<p align="center">
  <a href="https://github.com/TRENX-TB/hitachi-remote/actions/workflows/ci.yml"><img src="https://github.com/TRENX-TB/hitachi-remote/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/TRENX-TB/hitachi-remote/actions/workflows/codeql.yml"><img src="https://github.com/TRENX-TB/hitachi-remote/actions/workflows/codeql.yml/badge.svg" alt="CodeQL"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-blue.svg" alt="Licence: MIT"></a>
</p>

<p align="center">
  <a href="#screenshots">Screenshots</a> · <a href="#quick-start">Quick start</a> · <a href="#settings">Settings</a> ·
  <a href="#security">Security</a> · <a href="#updating">Updating</a> · <a href="#if-something-doesnt-work">Help</a>
</p>

<p align="center"><img src="docs/hero.webp" width="100%" alt="The remote on an iPad, heating the living room, and on an iPhone, cooling the bedroom"></p>

Control your Hitachi air conditioners from one page, including the ones you now control with Hitachi's **airCloud Go** app. It runs on
your own server, on your own network, and opens like an app from your Home Screen.

**Works with:** Hitachi airCloud Go · ESPHome (H-Link) · Home Assistant · MQTT · Tuya / Smart Life room sensors (through Home
Assistant) · Open-Meteo weather · Docker, Docker Compose and Unraid

> An independent hobby project. It isn't made, approved or supported by Hitachi, and "Hitachi", "airCloud" and the other names here
> belong to their owners. It isn't connected with Apple either: the Liquid Glass look is recreated here in CSS and JavaScript. The
> airCloud connection uses an interface Hitachi doesn't publish, so it can stop working at any time.

## What it does

- **Remote:** power, mode, target temperature, fan speed, swing, and Eco, Powerful, Silent, GoodSleep, Leave Home and
  FrostWash where the unit has them, with a picture of the unit that moves as the real one does.
- **Several units**, chosen with the button at the top. Units on different airCloud accounts work side by side.
- **Schedules and timers** that run on the server, so they work with every phone switched off.
- **Energy monitoring:** kWh and cost per hour, day, week, month and year, with flat or peak/off-peak rates.
- **History:** room temperature, humidity and outdoor temperature, kept for years in a small file. Both export as CSV.
- **Room sensors:** use a **Tuya / Smart Life**, Zigbee or any other temperature and humidity sensor that is in Home Assistant.
- **Weather** for your town, from Open-Meteo.
- **A setup page** on the first start: sign in to the services you use, and your air conditioners are found on them.
- **Made for iPhone and iPad:** a floating tab bar at the bottom on a phone; tabs along the top and cards side by side on an iPad or
  computer. Add it to your Home Screen and it opens like an app.
- **Liquid Glass:** see-through bars, buttons and menus in the style of iOS 27, in Light, Dark and Colourful, with ten accent colours. Under
  **Appearance** you choose how clear the glass is, simpler glass for older devices, coloured or monochrome icons, and the size.
- **Backup and reset:** export your history, names and schedules to a file and import them again; run the setup again, or erase everything.
- **Tells you about new versions** (and can be told not to). It never updates itself.
- **Demo Mode** with two pretend units and a year of history, so you can try it without an air conditioner.

## Screenshots

<p align="center">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/iphone-small.webp">
    <img src="docs/iphone.webp" width="100%" alt="Four iPhones: electricity use and its cost, the room temperature through the day, the schedules, and the settings">
  </picture><br>
  <sub>On an iPhone: Usage, History, Schedule and More</sub>
</p>

<p align="center">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/ipad-small.webp">
    <img src="docs/ipad.webp" width="100%" alt="Two iPads: electricity use in the dark theme and the temperature history in the light theme">
  </picture><br>
  <sub>On an iPad: Usage and History</sub>
</p>

<p align="center">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/details-small.webp">
    <img src="docs/details.webp" width="100%" alt="Four iPhones: modes, fan speed and timers; the room and the weather; a unit's own page; a schedule being changed">
  </picture><br>
  <sub>Up close: every control, the room and the weather, a unit's own page, and a schedule</sub>
</p>

<p align="center">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/themes-small.webp">
    <img src="docs/themes.webp" width="100%" alt="The remote in four looks: Light, Dark, and Colourful in its dark and its light style">
  </picture><br>
  <sub>Light, Dark and Colourful, which follows what the unit is doing: red for heating, blue for cooling</sub>
</p>

<p align="center"><sub>All pictures show made-up data.</sub></p>

## What you need

- [Docker](https://docs.docker.com/get-docker/) with Compose 2.24 or newer, on a 64-bit Intel, AMD or ARM machine
- One of these ways to reach your air conditioners. You can mix them, a different one for each unit:

| | Local? | Needs |
|---|---|---|
| **Hitachi airCloud Go** | no, cloud | the login you use in Hitachi's app |
| **ESPHome** | yes | an ESP32 H-Link bridge in each unit, e.g. [esphome-hlink-ac](https://github.com/lumixen/esphome-hlink-ac) |
| **MQTT** | yes | the same bridge, and a broker |
| **Home Assistant** | yes | any `climate` entity |

No air conditioner at hand? Demo Mode needs nothing.

## Quick start

### Docker Compose

```bash
git clone https://github.com/TRENX-TB/hitachi-remote.git
cd hitachi-remote
cp .env.example .env          # optional: your time zone goes in here
docker compose up -d --build
```

Open `http://YOUR-SERVER:24726`.

### Docker without Compose

```bash
docker build -t hitachi-remote .
docker run -d --name hitachi-remote --restart unless-stopped \
  -p 24726:24726 -v hitachi-remote-data:/config \
  -e TZ=Europe/London \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  hitachi-remote
```

### Unraid

In Unraid's terminal, for a new install:

```bash
wget -O /boot/config/plugins/dockerMan/templates-user/my-hitachi-remote.xml \
  https://raw.githubusercontent.com/TRENX-TB/hitachi-remote/main/unraid/hitachi-remote.xml
```

Then **Docker → Add Container → Template → hitachi-remote**, check the port, the appdata folder and the time zone, and **Apply**. Unraid
downloads the ready-made image `ghcr.io/trenx-tb/hitachi-remote`, for Intel and AMD processors.

**Did you build the image yourself before?** Don't run the command above: it would replace the settings Unraid saved. Open the container's
**Edit**, change **Repository** to `ghcr.io/trenx-tb/hitachi-remote:latest`, and **Apply**. Settings and history stay.

**On br0 (a custom network)** the container has an IP address of its own, and Unraid ignores the port mapping. Give it a **Fixed IP
address** that nothing else uses, outside your router's DHCP range, and open `http://THAT-IP:24726`, not your server's address. The
container's log shows the address. Unraid itself usually can't reach br0 containers, so there use the icon from this repository.

Its icon on the Docker page comes from this repository. To load it from the app itself instead, set **Icon URL** (Advanced View) to
`http://YOUR-SERVER:24726/icon-512.png`.

### The first start

A setup page asks which services you use and finds your air conditioners on them, or starts the demo. The weather, energy rates, room
sensors, schedules and theme are optional steps after that. Everything can be changed later under **More**, including **Demo Mode**
(More → Connection).

<p align="center">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/setup-small.webp">
    <img src="docs/setup.webp" width="100%" alt="Four steps of the setup on an iPhone: Welcome, Services, Location with a map, and Theme">
  </picture><br>
  <sub>The setup page: Welcome, your services, your town and time zone, and the theme</sub>
</p>

### On your iPhone and iPad

Open the app in Safari and choose **Share → Add to Home Screen**. On Android it's **Install app** in the browser's menu.

## Connecting your units

Open **More → Connection**, choose how, fill it in, **Test Connection**, then **Save & Connect**. The demo's history is deleted the
first time a real connection is used.

<details><summary><b>ESPHome by IP</b></summary>

Hitachi's own Wi-Fi adapter only talks to Hitachi's cloud. For local control, fit each indoor unit with an ESP32 H-Link bridge
running ESPHome, and turn on ESPHome's `web_server:` component.

Under **More → Air Conditioners → (unit) → IP Address**, tap **Scan** and pick the unit, or type its address. The app listens to
`http://IP/events` and sends commands to `http://IP/climate/<id>/set`. Extra sensors on the device are found by name: outdoor
temperature, power, energy, humidity, Wi-Fi signal, error code, filter, and a FrostWash or clean button.

A unit whose web server asks for a login shows up in a scan by its address only; its name appears once it is added.
</details>

<details><summary><b>Hitachi airCloud Go</b></summary>

Enter the email and password of the airCloud Go app. Units on several accounts? **Add Another Account** for each: they are pooled,
and Test Connection lists them all.

The app uses the same endpoints as the community integration [aircloud_ha](https://github.com/svmironov/aircloud_ha). airCloud
offers power, mode, target, fan speed, swing, room temperature, FrostWash and a kWh meter, but not Eco, Powerful, GoodSleep or
Leave Home, so those say "Not available". Power draw is estimated from what the unit is doing.
</details>

<details><summary><b>Home Assistant</b></summary>

Enter its address and a long-lived access token (Profile → Security), then a `climate` entity for each unit. The other fields are
optional sensors. Eco, Powerful, GoodSleep and Leave Home use the presets `eco`, `boost`, `sleep` and `away`, if the entity has
them.
</details>

<details><summary><b>MQTT</b></summary>

Enter the broker (`mqtt://host:1883`) and, for each unit, ESPHome's climate topic, e.g. `living-room/climate/hitachi_ac`. The app
reads `<base>/mode/state`, `target_temperature`, `current_temperature`, `fan_mode`, `swing_mode`, `preset` and `action`, and
writes the matching `/command` topics. Test Connection lists every climate topic it can hear.
</details>

<details><summary><b>Room sensors and weather</b></summary>

**More → Room Sensors** takes a unit's room temperature or humidity from any Home Assistant sensor, however the unit itself is
connected. For a **Tuya** sensor, add Home Assistant's Tuya integration and scan its QR code with the Smart Life app; the app
doesn't talk to Tuya directly.

**More → Outdoor Weather** gets the weather for your town from [Open-Meteo](https://open-meteo.com) every 15 minutes: free, without
an account. Only the coordinates of the town are sent.
</details>

<details><summary><b>How energy is counted</b></summary>

Every minute, for each unit: if it has a kWh meter, what the meter gained; otherwise its power draw over time, measured if the unit
reports it and estimated if not. The cost uses the rate at that moment. **Usage → Rates → Recalculate History** prices everything
again.
</details>

## Settings

All optional. With Compose they go in `.env`; with `docker run`, use `-e NAME=value`. What you save in the app wins over them.

| Variable | Default | What it does |
|---|---|---|
| `HOST_PORT` | `24726` | Where to open the app; `127.0.0.1:24726` keeps it to this machine. Compose only |
| `CONFIG_PATH` | a volume | A folder for the data instead of a volume. Compose only |
| `TZ` | `Etc/UTC` | Time zone of schedules, timers and charts, until one is chosen in the app |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |
| **Who may use it** | | |
| `APP_PASSWORD`, `APP_USERNAME` | none, `admin` | Ask for a login |
| `ALLOWED_HOSTS` | none | Names the app may be opened at, besides IP addresses and home names (`*` = any) |
| `FRAME_ANCESTORS` | none | Sites that may show the app in a frame, e.g. a dashboard |
| `TRUST_PROXY` | `0` | How many reverse proxies stand in front of it |
| **Connection** | | |
| `BACKEND` | none | `esphome`, `aircloud`, `homeassistant` or `mqtt` |
| `POLL_INTERVAL` | `30` | Seconds between reads of airCloud or Home Assistant |
| `UNIT1_IP`, `UNIT2_IP` | none | ESPHome: each unit's address |
| `UNIT1_ESPHOME_CLIMATE` … | none | ESPHome: which climate entity, if a device has several |
| `ESPHOME_SUBNET` | your network | ESPHome: the network to search, e.g. `192.168.1` |
| `ESPHOME_USERNAME`, `ESPHOME_PASSWORD` | none | ESPHome: the devices' web login |
| `AIRCLOUD_EMAIL`, `AIRCLOUD_PASSWORD` | none | airCloud: your login |
| `UNIT1_AIRCLOUD_ID`, `UNIT2_AIRCLOUD_ID` | the first two | airCloud: which unit is which, by id or name |
| `HA_URL`, `HA_TOKEN` | none | Home Assistant: address and long-lived token |
| `UNIT1_HA_CLIMATE` … | none | Home Assistant: the climate entity of each unit |
| `UNIT1_HA_POWER`, `_ENERGY`, `_OUTDOOR`, `_HUMIDITY`, `_FILTER`, `_ERROR`, `_RSSI`, `_FROSTWASH` | none | Home Assistant: extra entities |
| `MQTT_URL`, `MQTT_USERNAME`, `MQTT_PASSWORD` | none | MQTT: the broker |
| `UNIT1_MQTT_BASE` … | none | MQTT: each unit's climate topic |
| `UNIT1_MQTT_POWER`, `_ENERGY`, `_OUTDOOR`, `_HUMIDITY`, `_RSSI`, `_ERROR`, `_AVAILABILITY` | none | MQTT: extra topics |
| **First run** | | |
| `UNIT1_NAME`, `UNIT2_NAME` | Living Room AC, Master Bedroom AC | Names |
| `CURRENCY`, `RATE_PER_KWH` | `£`, `0.245` | Currency and price |
| `WEATHER_MODE` | `fallback` | `off`, `fallback` (units that don't report an outdoor temperature) or `always` |
| `WEATHER_LAT`, `WEATHER_LON`, `WEATHER_PLACE` | none | Your town |
| **Rarely needed** | | |
| `PORT`, `CONFIG_DIR` | `24726`, `/config` | Inside the container |
| `PUID`, `PGID`, `UMASK` | `99`, `100`, `002` | Owner of the files, when started as root: see below |
| `AIRCLOUD_API`, `AIRCLOUD_WSS`, `UPDATE_URL`, `WEATHER_API_URL`, `WEATHER_GEO_URL` | the real ones | Other service addresses, for testing |

`UNIT2_…` works like `UNIT1_…` everywhere. More units are added in the app.

## Security

The app is made for a home network. Out of the box **anyone on that network can use it**, as with a remote on the table.

- **Ask for a password:** set `APP_PASSWORD`. The browser then asks for it, with the name in `APP_USERNAME` (`admin`).
- **From outside your home**, use a VPN, or a reverse proxy with HTTPS and a login. Don't forward the port to the internet.
- **Behind a reverse proxy**, put the name you open it at in `ALLOWED_HOSTS` and set `TRUST_PROXY=1`. An unknown name is refused,
  because a website could otherwise point its own name at your server.
- **Passwords and tokens** you save are kept in `data.db`, unencrypted. Keep that file, and backups of it, to yourself.

[SECURITY.md](SECURITY.md) has the details, and how to report a problem.

## Your data

Everything is in one file, `data.db`, in `/config`: names, settings, schedules, readings and energy use. To back it up, stop the
container and copy the folder or volume.

Readings are kept in memory and saved together every 10 minutes, and when the container stops, so the disk has little to do. A power cut
can lose up to the last 10 minutes of the history; energy from a unit with a kWh meter catches up by itself. What you change in the app is
saved straight away.

**More → Export Backup** saves the names, history, schedules, rates and time zone as a file you can import on another server. It never
holds passwords, tokens, logins or addresses.

The app runs as the user `99:100`, not as root. A volume needs nothing. **A folder of your own must belong to that user:**

```bash
sudo chown -R 99:100 /path/to/folder
```

To keep the files under another user, start the container as root with that user in `PUID` and `PGID`; it hands the folder over
and stops being root before the app starts: `docker run --user 0:0 -e PUID=1000 -e PGID=1000 …`, without `--cap-drop` and
`--security-opt` (in Compose: `user: "0:0"`, and remove those two).

## Updating

**More → Software Update** shows whether there is a newer version, and what is new in it. The container can't update itself, on purpose:
it has no rights over Docker.

**The app:**

```bash
git pull
docker compose up -d --build --pull always
```

On Unraid: **Docker → Check for Updates**, then **apply update** beside the container. If you build the image yourself: `git pull`,
`docker build --pull -t hitachi-remote:latest .`, then the container's **Edit → Apply** (a restart alone keeps the old version).

**Its dependencies:** Dependabot opens pull requests every week for the npm packages, the base image and the GitHub Actions, and
CI builds, tests and scans each one. By hand:

```bash
npm outdated                  # what is new
npm update                    # within the ranges in package.json; for a new major: npm install NAME@latest
npm audit
npm test
docker compose build --pull   # also fetches the newest patch of the base image
```

Commit `package-lock.json` with it: the image installs exactly what is in there. To build without any cached layer, add
`--no-cache`.

## If something doesn't work

- **The page doesn't open.** The container's log says which address to open. On br0 that is the container's own address, not your server's.
- **"This address isn't on the app's list."** You opened the app by a name it doesn't know. Add it to `ALLOWED_HOSTS`.
- **"Hitachi Remote can't write to its data folder."** The line below it in the log is the command that puts it right, see [Your data](#your-data).
- **A unit says Connecting or Offline.** It is Connecting while the app is still trying, and Offline after 45 seconds, or as soon as its
  service says it is off. **More → Connection → Test Connection** says what is wrong.
- **airCloud doesn't let you in.** Use the email and password of the airCloud Go app, and check that they work there.
- **An ESPHome unit isn't found.** Turn on `web_server:` on the bridge, or type its address in.
- **"Not available".** airCloud doesn't offer Eco, Powerful, GoodSleep and Leave Home.
- **Something else?** Set `LOG_LEVEL=debug`, try again, and [open an issue](https://github.com/TRENX-TB/hitachi-remote/issues) with your
  version, how your units are connected and what the log says. Take out passwords, tokens and addresses first.

## API

Everything the page does goes through a small JSON API, which scripts can use too. With a password set, send it as HTTP Basic
(`curl -u admin:PASSWORD`).

| Method | Path | |
|---|---|---|
| GET | `/api/health` | `{"ok": true}` while the app is up |
| GET | `/api/bootstrap` | everything the page shows first, with the version in `server.version` |
| GET, POST | `/api/units` | all units; add one: `{"name": "Study"}` |
| PATCH, DELETE | `/api/units/unit1` | change its name, step, picture; remove it with its history |
| POST | `/api/units/unit1/command` | `{"power": true, "mode": "cool", "target": 21.5, "fan": "quiet", "swing": "both", "eco": true}` |
| POST | `/api/units/unit1/frostwash` | start FrostWash |
| POST | `/api/all-off` | turn every unit off |
| GET, POST, PUT, DELETE | `/api/schedules[/:id]` | weekly schedules |
| GET, POST, DELETE | `/api/timers[/:id]` | `{"unit": "unit2", "power": false, "minutes": 60}` |
| GET | `/api/energy?view=day&date=2026-01-31` | chart data; `view`: `day`, `week`, `month`, `year` |
| GET | `/api/energy/summary`, `/api/energy/export.csv?unit=unit1` | totals; CSV |
| GET | `/api/climate?unit=unit1&view=day` | temperature and humidity |
| GET | `/api/climate/export.csv?unit=unit1` | CSV |
| GET | `/api/data` | what is stored |
| POST | `/api/data/clear` | `{"what": "climate"}`, `"energy"` or `"all"` |
| GET | `/api/stream` | live changes, as Server-Sent Events |

## How it is put together

```
server/                 Node and Express: API, schedules, history, one adapter for each kind of connection
public/                 what the browser gets; index.html is built from web/
web/                    the page's source and its build script
test/                   npm test
tools/render-unit/      the 3D scene the unit's pictures come from
tools/world-map/        makes the time zone map
unraid/                 template for Unraid
Dockerfile, docker-compose.yml, .env.example
```

`npm ci && npm run dev` starts it on `http://localhost:24726`, and `npm test` runs the tests.

## Sources and dependencies

**Libraries the app uses** (exact versions are in `package-lock.json`)

| | For | Licence |
|---|---|---|
| [Express](https://github.com/expressjs/express) | the web server and API | MIT |
| [better-sqlite3](https://github.com/WiseLibs/better-sqlite3) | the database ([SQLite](https://sqlite.org), public domain) | MIT |
| [MQTT.js](https://github.com/mqttjs/MQTT.js) | the MQTT connection | MIT |
| [ws](https://github.com/websockets/ws) | live updates from airCloud | MIT |
| [node-cron](https://github.com/node-cron/node-cron) | schedules | ISC |
| [esbuild](https://github.com/evanw/esbuild) | only to build the page | MIT |

**In the image:** [Node.js](https://github.com/nodejs/docker-node) on [Alpine Linux](https://alpinelinux.org),
[tini](https://github.com/krallin/tini) and [su-exec](https://github.com/ncopa/su-exec).

**Projects and services it builds on**

- [aircloud_ha](https://github.com/svmironov/aircloud_ha): the airCloud Go endpoints
- [esphome-hlink-ac](https://github.com/lumixen/esphome-hlink-ac) and [ESPHome](https://esphome.io): local control over H-Link
- [Home Assistant](https://www.home-assistant.io): climate entities and room sensors, with its
  [Tuya integration](https://www.home-assistant.io/integrations/tuya/)
- [Open-Meteo](https://open-meteo.com): weather and town search
- [Natural Earth](https://www.naturalearthdata.com) (through [world-atlas](https://github.com/topojson/world-atlas)) and the
  [time zone database](https://www.iana.org/time-zones): the time zone map, both public domain
- [liquid_prism](https://github.com/rehmatsg/liquid_prism), [liquid_glass_widgets](https://github.com/sdegenaar/liquid_glass_widgets)
  and [liquidum](https://github.com/mohamedalsamrai/liquidum): the glass effect

## Contributing

Bug reports, fixes and support for more units are welcome: [CONTRIBUTING.md](CONTRIBUTING.md) says how. [CHANGELOG.md](CHANGELOG.md) has
all the changes.

## Licence

[MIT](LICENSE). The glass effect builds on three open-source projects, credited in [THIRD_PARTY.md](THIRD_PARTY.md): keep that file
with the app.

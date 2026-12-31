# Changelog

## 1.9.0

- Far fewer writes to the disk. Readings used to be saved every minute; now they are kept in memory and saved together every 10 minutes, and
  when the app stops. Graphs and totals are still up to date to the minute. Settings, schedules and timers are saved straight away, as before.
- A power cut can lose up to the last 10 minutes of the history. Energy from a unit with a kWh meter catches up by itself.
- Tidying up old temperatures, every 6 hours, no longer rewrites the whole history.
- The demo no longer saves its state every minute.
- The database hasn't changed: you can go back to an earlier version and keep everything.

## 1.8.5

- The chosen tab's icon no longer flashes white when the glass lens lifts off the tab bar.

## 1.8.4

- Scrolling with a finger on the temperature bar scrolls the page, and no longer changes the temperature. Slide it sideways to set it; a tap on
  it does nothing. The sliders under Appearance work the same way.
- Scrolling from the tab bar no longer opens another tab.

## 1.8.3

- On a phone, the unit's button in the top bar shrinks to its dot as you scroll, so the page's name has room beside every unit's name. Tap the
  dot to choose a unit.
- The theme button is gone from the top bar: choose the theme under More → Appearance, or in the setup.
- No more haptics.

## 1.8.2

- The page's name in the top bar is in the middle of the screen. Before, a unit's name beside it pushed it to the right.

## 1.8.1

Security fixes, from GitHub's code scanning. Updating is recommended, above all if others can reach the app.

- One specially made request could keep the app busy for half a minute. Such requests are now refused at once.
- The limit on requests now covers every address of the app, and comes before the password is looked at.
- Home Assistant's address: link-local addresses (169.254…) are refused, and a redirect isn't followed, so the token only goes where you
  sent it. If yours redirects from http to https, enter the https address.
- The password is compared without a quick hash of it, and SHA-1 is no longer used.

## 1.8.0

- **The setup starts with your services.** Turn on airCloud Go, ESPHome, Home Assistant or MQTT and sign in: the units on them are found
  and filled in for you. You only name them.
- **New optional steps in the setup:** your town for the weather, energy rates, room sensors from Home Assistant (Tuya, Zigbee …),
  schedules, and the theme. "Skip the Rest" jumps to the end.
- **Connecting isn't Offline any more.** A unit says Connecting… while the app is still trying, and Offline when it hasn't answered after
  45 seconds, or as soon as its service says it is off.
- A unit whose service stops answering for 3 minutes is now shown as Offline. Before, a cloud unit went on looking online with old readings,
  and those were logged.
- The dot beside a unit's name is about that unit.

## 1.7.0

- **Time zone:** choose it in the setup or under More, on a map with a pin or from a list. It starts as your phone's or computer's own.
  Schedules follow at once, without a restart. Until you choose one, the container's TZ is used, as before.
- **Software Update** (More): shows whether there is a newer version and what is new. Your server looks once a day; you can turn that off.
- **Backup:** export the names, history, schedules, rates and time zone to a file, and import them here or on a new install. Never with
  passwords, tokens or logins. Importing only adds what isn't there yet.
- **Reset:** start the setup again with everything kept, or erase everything, including saved passwords.

## 1.6.0

- **A setup page on the first start** (`/setup`): add your air conditioners, choose how each one is connected, sign in and pick which
  device it is, or start the demo.
- **Each air conditioner can use its own connection**, e.g. one through airCloud Go and one through Home Assistant: on its page, **Connect via**.
- **Demo Mode is a switch in the app** (More → Connection). It keeps your connection and your own history. `MOCK_MODE` is gone from the
  files here; a container that still sets it starts in the demo until the switch is used.
- **The port is now 24726** instead of 3000, which many other apps use.
- **Unraid's br0:** "Web UI Port" now works there, the log shows the address to open, and the page opens before the connections start.
- More has links to the project on GitHub.

**Updating from an earlier version**
- Your units, settings and history are kept, and there is no setup page if a connection is already set up.
- The app still answers on port 3000 as well, so your container's port mapping and bookmarks keep working.

## 1.5.1

- A new unit is drawn face on. Units you already have keep their angle: change it under **More → Air Conditioners → (unit) → Facing**.
- The container has an icon on Unraid's Docker page.

## 1.5.0

The first public version. The page looks and works as before.

**Safer**
- A saved Home Assistant token or MQTT password is never used with a new address: it has to be typed again. Before, anyone who
  could reach the app could have it sent to a machine of their own.
- Other websites can't send commands through your browser, or reach the app by pointing their own name at it. The app answers to
  IP addresses, home names and whatever is in `ALLOWED_HOSTS`.
- An optional password for the whole app: `APP_PASSWORD`.
- An error code from a unit, and the currency symbol, could carry code into the page. They no longer can, and a Content Security
  Policy lets only the page's own scripts run.
- One malformed settings request could stop the app from working for good. Settings are checked before they are saved.
- Limits on requests and wrong passwords; network scans only on home networks, and without sending the ESPHome login to every
  machine; no internal errors in answers; email addresses shortened in the log; the database can't be read by other users; names
  can't become formulas in exported spreadsheets.
- `ws` updated for a high-severity vulnerability (GHSA-37g9-w4hg-h9qr), and every other dependency to its latest version.

**The container**
- Runs as `99:100` instead of starting as root, on Node 26. It builds faster, without compilers, and npm isn't in the image.
- Compose keeps the data in a volume, takes its settings from `.env` and locks the container down.

**Updating from an earlier version**
- Your data, settings and commands work as before.
- **Opened by a domain name?** Add it to `ALLOWED_HOSTS`.
- **`PUID` or `PGID` other than 99 and 100?** They now only work when the container is started as root: see "Your data" in the
  README.
- **Used the old `docker-compose.yml`?** It kept the data in `/mnt/user/appdata/hitachi-remote`: put
  `CONFIG_PATH=/mnt/user/appdata/hitachi-remote` in `.env`, or the app starts with an empty volume.

## 1.4

- A new design on every screen, with a rewritten glass effect and springs. Themes, accent colours and every setting stay.
- The chosen tab is easier to read in the Colourful theme. The power button in the header is green while a unit is on.
- The Low glass quality draws every frame.

## 1.3

- The glass takes far fewer pictures of the page, and today's use is read without adding up the whole history.
- Fixed: airCloud accounts that didn't answer at start-up stayed offline; a new unit could take over the settings of a removed one;
  timers due at the same moment; charts that showed the wrong period on a slow connection.

## 1.2

- Real refraction in the glass, on phones too, and the air from the unit is drawn by the graphics chip.
- airCloud: follows each model's rules for each mode, so Dry and Fan mode work on more units. Commands sent close together no longer
  undo each other.
- The page is a quarter of its size to download, and opens with what it showed last time.

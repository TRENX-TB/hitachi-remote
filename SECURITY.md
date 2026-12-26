# Security

## Reporting a problem

Please **don't open a public issue** for a security problem. On this repository's page choose **Security → Report a
vulnerability**: only the maintainers see it. Say what you did, what happened and which version you run (More → About).
This is a hobby project, so please
allow some time for an answer.

Only the latest version gets fixes.

## Before you share a log or a screenshot

The log shortens email addresses, but it can still show unit names and addresses on your network. **More → (unit) → All
Reported Values** shows everything your unit reports, which can include its serial number. Never share `data.db`: it holds
your passwords and tokens.

## What the app protects against, and what it doesn't

It is made for a home network, not for the open internet.

| | |
|---|---|
| Strangers on your network | Anyone who can open the app can use it, unless you set `APP_PASSWORD`. The login is HTTP Basic: use it with HTTPS (a reverse proxy) wherever others could listen in. |
| Other websites in your browser | Their requests are refused (`Origin` and `Sec-Fetch-Site` are checked), and so are names the app doesn't know (`ALLOWED_HOSTS`), which stops DNS rebinding. |
| Saved passwords and tokens | Never sent to the browser. A saved Home Assistant token or MQTT password is never used with a new address: it has to be typed again. |
| The data folder | `data.db` holds those passwords and tokens **unencrypted**, because the app has to use them. Only its owner and group can read it. Keep backups of it private. |
| Code injected into the page | Text from units and services is escaped, and the page's Content Security Policy only lets its own scripts run. |
| A backup file | Exported without passwords, tokens, logins or addresses. An imported one isn't trusted: every value is checked, sizes are limited, and it is stored completely or not at all. |
| The check for updates | Your server reads two public files of this repository, at one fixed address, once a day (**More → Software Update** turns it off). Nothing about your home is sent. The answer is only shown as text: the app never downloads or installs anything itself. |
| Erasing | **More → Reset → Erase Everything** overwrites the database, so old passwords can't be read back out of `data.db`. Your own copies and backups of the folder aren't touched. |
| Addresses you enter | The app calls the Home Assistant, broker and bridges you tell it to, on your own network too: that is its job. It only uses http(s) or MQTT, never link-local addresses, doesn't follow Home Assistant to another address, and never sends a saved token to a new one. |
| Flooding | 600 requests a minute from one address, 60 for the heavy ones; 10 wrong passwords lock an address out for 5 minutes. |
| The app as a stepping stone | It talks to the addresses you give it (units, Home Assistant, an MQTT broker): that is its job, so whoever may use the app can point it at other machines on your network. Network scans are limited to private addresses. |

The app serves plain HTTP. If you put it behind HTTPS, set `Strict-Transport-Security` there.

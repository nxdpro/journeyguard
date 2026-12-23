# Deployment

JourneyGuard needs Chromium, so the Docker image is the easiest way to run it. One instance comfortably checks dozens of journeys on a small VPS (1 vCPU, 1–2 GB RAM); journeys run one at a time to keep memory flat.

## Docker Compose (recommended)

```bash
mkdir journeyguard && cd journeyguard

# 1. Guided setup: writes journeyguard.yml and .env (dashboard password + alert secrets)
docker run --rm -it --user "$(id -u):$(id -g)" -v "$PWD:/config" ghcr.io/nxdpro/journeyguard \
  init --config /config/journeyguard.yml

# 2. Start
curl -O https://raw.githubusercontent.com/nxdpro/journeyguard/main/docker-compose.yml
docker compose up -d
docker compose logs -f
```

The dashboard is on port 8080; sign in with any username and the password from `.env`. Check that alerts arrive with `docker compose run --rm journeyguard test-alerts`. Every `${VARIABLE}` that `journeyguard.yml` references must be in `.env` (the guided setup takes care of the ones it creates). JourneyGuard refuses to serve the dashboard on a public address without a password of at least 10 characters. Results live in the `journeyguard-data` volume.

If the dashboard is reachable from the internet, put it behind a reverse proxy with HTTPS (Caddy, Nginx, Traefik) and set `dashboard.publicUrl` so alerts link to it. Example Caddyfile:

```
monitor.example.com {
  reverse_proxy localhost:8080
}
```

With a reverse proxy in front, change the port line in `docker-compose.yml` to `"127.0.0.1:8080:8080"` so the dashboard is reachable only through the proxy.

Custom headers you set for a site (for example a firewall allow-list token) are sent with requests to that site only, not to the third-party scripts, images or payment providers on its pages. There is one exception: when an address of the site redirects to another domain, the browser takes the headers along. Use a secret made only for this purpose, never a password or a key that opens anything else, and change it if the site ever redirected to a domain you do not trust. (With and without `www.` counts as the same site.)

Monitor the monitor: point Uptime Kuma or any uptime checker at `/healthz` (no password needed). It answers `200 {"ok":true}` while checks are running, and `503 {"ok":false}` when JourneyGuard itself cannot check (for example the browser no longer starts). JourneyGuard also sends one "cannot run checks" alert in that case, and another when checks resume.

Upgrade with `docker compose pull && docker compose up -d`: the Compose file follows the 0.3 line, which receives bug fixes. To move to a new version (0.4), read its release notes, then change the `image:` line in `docker-compose.yml`. If your file still says `0.1` or `0.2`, read "Before you upgrade" in the [changelog](../CHANGELOG.md), change the line to `0.3`, and run `docker compose run --rm journeyguard validate` before you restart.

## One-off checks and reports

`check` looks at any site once, without a configuration file, alerts or saved history. It detects the platform, runs the journeys that fit, fills in the contact form without sending it, and exits with 1 if a journey is broken (2 if nothing could be checked):

```bash
docker run --rm ghcr.io/nxdpro/journeyguard check https://shop.example.com

# With an HTML report in the current folder, in Greek
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -e JOURNEYGUARD_DATA_DIR=/tmp/jg -v "$PWD:/out" \
  ghcr.io/nxdpro/journeyguard check https://shop.example.com --lang el --report /out/report.html
```

`--json` prints the detection and every result as JSON (when the address cannot be opened at all, a document with `unreachable` and the reason; when what you gave is not a web address, the same document with `invalid` in its place); `--send-test-message` really submits the contact form once. This is the quickest way to run a free health check for a prospect or a new client, with their permission.

## Node.js with systemd

Requires Node.js 22+ and root access for the browser's system libraries.

```bash
sudo useradd --system --create-home --home-dir /opt/journeyguard --shell /usr/sbin/nologin journeyguard
# The latest release (the newest tag), not the work in progress on main
sudo -u journeyguard -H sh -c 'git clone https://github.com/nxdpro/journeyguard /opt/journeyguard/app && cd /opt/journeyguard/app && git checkout -q "$(git describe --tags --abbrev=0)" && npm ci && npm run build'

# Chromium where the service user can read it, plus its system libraries. Run it from the app
# folder so the Chromium build matches the bundled Playwright version.
sudo sh -c 'cd /opt/journeyguard/app && PLAYWRIGHT_BROWSERS_PATH=/opt/journeyguard/browsers npx playwright install --with-deps chromium'
sudo chown -R journeyguard: /opt/journeyguard/browsers

# Guided setup: writes journeyguard.yml and a private .env (dashboard password + alert secrets)
sudo -u journeyguard -H sh -c 'cd /opt/journeyguard && node app/dist/src/bin.js init https://your-site.com --config /opt/journeyguard/journeyguard.yml'
```

`/etc/systemd/system/journeyguard.service`:

```ini
[Unit]
Description=JourneyGuard
After=network-online.target
Wants=network-online.target

[Service]
User=journeyguard
WorkingDirectory=/opt/journeyguard
Environment=PLAYWRIGHT_BROWSERS_PATH=/opt/journeyguard/browsers
EnvironmentFile=/opt/journeyguard/.env
ExecStart=/usr/bin/node /opt/journeyguard/app/dist/src/bin.js start --config /opt/journeyguard/journeyguard.yml
Restart=always
RestartSec=30

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now journeyguard
journalctl -u journeyguard -f
```

The dashboard listens on 127.0.0.1:8080 by default; expose it through a reverse proxy (see above) or set `dashboard.host: 0.0.0.0` together with a strong password.

To upgrade to the latest release (read the [changelog](../CHANGELOG.md) first): `sudo -u journeyguard -H sh -c 'cd /opt/journeyguard/app && git fetch -q --tags origin && git checkout -q "$(git describe --tags --abbrev=0 origin/main)" && npm ci && npm run build'`, run the `playwright install` line again (a new Playwright version needs its matching Chromium), then look at what the new version makes of your file and your sites, and restart. No alert is sent by this; a contact form that submits sends its test message:

```bash
sudo -u journeyguard -H sh -c 'cd /opt/journeyguard && node app/dist/src/bin.js validate --config journeyguard.yml'
sudo -u journeyguard -H sh -c 'cd /opt/journeyguard && PLAYWRIGHT_BROWSERS_PATH=/opt/journeyguard/browsers node app/dist/src/bin.js run --no-alerts --config journeyguard.yml'
sudo systemctl restart journeyguard
```

## Cron instead of a long-running process

Cron starts with an almost empty environment, so point at the browsers yourself (JourneyGuard reads the `.env` next to the config by itself). Use `run --due`: it runs only the journeys whose `interval` has passed, so a contact form set to 24h is still sent once a day although cron calls every 15 minutes. In the service user's crontab (`sudo crontab -u journeyguard -e`):

```cron
*/15 * * * * cd /opt/journeyguard && PLAYWRIGHT_BROWSERS_PATH=/opt/journeyguard/browsers node app/dist/src/bin.js run --due --config journeyguard.yml >> run.log 2>&1
```

Alerts still fire on state changes because state is stored in `dataDir`. A journey whose message was held by [quiet hours](alerts.md#quiet-hours) is due as soon as they end, whatever its interval. To browse the results, serve the dashboard separately (it only reads the data folder): `node app/dist/src/bin.js serve --config journeyguard.yml`.

Two things only the long-running `start` can do: the "JourneyGuard cannot run checks" alert (with cron, watch for exit code 2 instead, for example with your cron's mail), and a meaningful `/healthz` (under `serve` it always answers 200, because `serve` cannot see whether cron is still running).

## GitHub Actions instead of a server

With a GitHub account you do not need a server at all: a scheduled workflow runs the checks on GitHub's machines, attaches the HTML report to each run and fails, so GitHub notifies you, when a journey breaks. [GitHub Action](github-action.md) has a workflow to copy, every input, and what to expect from scheduled runs.

## CI: smoke-test every deploy

Run the same journeys after each deploy and fail the pipeline when one breaks. `--no-alerts` ignores the alert settings (and their secrets); the HTML report with screenshots is attached to the run. Every `run` checks every journey, so in a CI configuration set `submit: false` on `contact-form` journeys, or each deploy sends a real message, and leave out `prestashop` journeys with `createGuest: true`, or each deploy adds a guest customer to the shop.

```yaml
# .github/workflows/smoke.yml
name: Post-deploy smoke test
on:
  deployment_status:
jobs:
  journeys:
    if: github.event.deployment_status.state == 'success'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - name: Run journeys
        run: |
          docker run --rm -v "$PWD:/work" -w /work -e HOME=/tmp -e JOURNEYGUARD_DATA_DIR=/tmp/jg \
            --user "$(id -u):$(id -g)" ghcr.io/nxdpro/journeyguard \
            run --config journeyguard.yml --no-alerts --report report.html
      - uses: actions/upload-artifact@v7
        if: always()
        with: { name: journeyguard-report, path: report.html }
```

## Pausing the checks during a deployment

While you deploy, the shop may be broken for a few minutes, and that is no news. Pause the checks first, and resume them when you are done:

```bash
journeyguard pause --for 20m
./deploy.sh
journeyguard resume
```

| Command | What it does |
|---|---|
| `journeyguard pause` | No automatic checks and no alerts for the sites of the configuration file, for 1 hour |
| `journeyguard pause --for 30m` | The same for 30 minutes: `m`, `h` or `d`, at most `7d` |
| `journeyguard pause --site "My Shop"` | Only this site. For several, repeat `--site`: a shop that is [listed twice](alerts.md#quiet-hours) has two names |
| `journeyguard pause --status` | Shows what is paused, also by a [maintenance window](configuration.md#maintenance), and changes nothing |
| `journeyguard resume` | Ends the pauses of the sites of the configuration file; with `--site "My Shop"` only of this site |

- **Every pause ends by itself**, so a script that dies half way cannot leave the shop unwatched. Give it a little more time than the deployment needs. A new `pause` takes the place of the one before it.
- **After every pause, each journey of the paused sites is checked once**, whatever its interval, also when the pause ended by itself: by `start` within seconds, with cron at the next call of `run --due`. If the deployment broke the checkout, that is when you hear about it. A contact form that submits sends one test message after each such pause, and a `prestashop` journey with `createGuest: true` leaves one test guest. If that check cannot run (the browser does not start), it is tried again: with cron at the next call, with `start` after ten minutes and then after growing pauses.
- `--site` takes the name of the site as it is in the file (capital letters, accents, spacing and punctuation make no difference), or its id, the name of its folder under `runs/` in the data folder.
- To test the shop while it is still paused, run `journeyguard run --site "My Shop"`: it checks, answers with its exit code, and sends no alert.
- Work that comes back every week belongs in the configuration file, as a [maintenance window](configuration.md#maintenance). `resume` does not end such a window. After a window, only what became due during it is checked.
- `/healthz` keeps answering 200 while every site is paused. The exception is a monitor that could not run its last three checks: it answers 503 before the pause and during it, until a check works again.

The pause is a small file, `pause.json`, in `dataDir`. `start`, `run --due` and the dashboard read it, so nothing has to be restarted. The commands therefore need the same configuration file and the same data folder as the monitor, and must be run on the same machine. `pause` prints the path of the file, so you can compare it with the `dataDir` of the monitor. In a script, an empty name (`--site ""`, from a variable that is not set) is refused, and nothing is paused:

```bash
# Docker Compose, in the folder of docker-compose.yml
docker compose run --rm journeyguard pause --for 20m
docker compose run --rm journeyguard resume

# systemd or cron: as the user of the service, so that it can read the file and change it later
sudo -u journeyguard -H sh -c 'cd /opt/journeyguard && node app/dist/src/bin.js pause --for 20m --config journeyguard.yml'
sudo -u journeyguard -H sh -c 'cd /opt/journeyguard && node app/dist/src/bin.js resume --config journeyguard.yml'
```

With cron there is nothing else to set up: `run --due` leaves out what is paused and says so in its output.

## Changing the configuration

Edit `journeyguard.yml` (and `.env` for new secrets), check it, then restart:

```bash
docker compose run --rm journeyguard validate
docker compose up -d --force-recreate     # systemd: sudo systemctl restart journeyguard
```

`docker compose restart` alone does not reload `.env`.

## Troubleshooting

- **Logs:** `docker compose logs -f`, or `journalctl -u journeyguard -f` with systemd.
- **"the environment variable X is not set":** add `X` to `.env` next to `journeyguard.yml`, then restart.
- **"Chromium is not installed" or missing libraries** (Node.js only): run the `playwright install --with-deps` line again from the app folder.
- **A journey shows *not tested* behind a firewall:** see [Allow-listing JourneyGuard](firewalls.md) for Cloudflare, Wordfence, Sucuri and Imunify360.
- **A false alarm:** run the site's journeys once with details, `journeyguard run --site "My Shop" --no-alerts` (with Docker Compose: `docker compose run --rm journeyguard run --site "My Shop" --no-alerts`; if the site has a contact-form journey, this also sends its test message, and a `prestashop` journey with `createGuest: true` leaves one more test guest), then [report it](https://github.com/nxdpro/journeyguard/issues/new/choose). `check` is not the same test: it runs only the presets it detects, without your options, custom journeys or headers. False alarms are the bugs we fix first.

## Backups

Back up three things: `journeyguard.yml`, `.env` (it holds secrets, so keep the copy private) and `dataDir` (one folder per run with JSON, PNG and HTML files, plus `state.json`, the alert state, and `pause.json` after a pause). Losing `dataDir` only loses history. With Docker Compose the data is in a named volume:

```bash
docker run --rm -v journeyguard_journeyguard-data:/data:ro -v "$PWD:/backup" busybox tar czf /backup/journeyguard-data.tgz -C /data .
```

(`docker volume ls` shows the exact volume name.)

## Uninstall

- Docker Compose: `docker compose down -v` in the folder, then delete the folder (`-v` also deletes the stored history).
- systemd: `sudo systemctl disable --now journeyguard`, delete `/etc/systemd/system/journeyguard.service`, then `sudo userdel -r journeyguard` (removes `/opt/journeyguard`).

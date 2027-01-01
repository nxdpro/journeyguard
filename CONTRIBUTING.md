# Contributing to JourneyGuard

Thanks for helping small businesses catch broken checkouts and forms before their customers do.

## Ways to help

- **Report a false alarm or a missed failure.** These are the most valuable issues. Include the platform, the preset, the dashboard error and, if you can, the screenshot.
- **Request or build a preset** for a platform (Magento, Wix, Squarespace, booking systems…).
- **Add diagnosis rules.** If you know what a symptom usually means, add it to [`src/diagnose.ts`](src/diagnose.ts) in English, Greek and the supported translations.
- **Translate** JourneyGuard into another language: the strings in [`src/i18n.ts`](src/i18n.ts), [`src/diagnose.ts`](src/diagnose.ts), [`src/presets/options.ts`](src/presets/options.ts), [`src/setup.ts`](src/setup.ts) and the terminal wording in [`src/cli.ts`](src/cli.ts); the dashboard labels, dates and browser locale in [`src/render.ts`](src/render.ts), [`src/report.ts`](src/report.ts) and [`src/runner.ts`](src/runner.ts); plus the language code in `src/types.ts` (`Language`) and `src/config.ts`. The build fails until `i18n.ts`, `diagnose.ts`, `setup.ts` and `cli.ts` have every message; elsewhere a missing translation quietly shows English, so search the code for `'es'` and add your language next to each Spanish branch. One language per pull request.
- **Improve the docs**, especially setup guides for specific hosts and firewalls.

## Development

```bash
git clone https://github.com/nxdpro/journeyguard && cd journeyguard
npm install
npx playwright install chromium
npm test                     # builds, then runs unit + end-to-end tests against the demo shop and imitations of PrestaShop and OpenCart
npm run demo                 # try your changes interactively
```

The code is TypeScript (ES modules, Node 22+). Useful places:

| Path | What lives there |
|---|---|
| `src/presets/` | Preset journeys (`website`, `woocommerce`, `shopify`, `prestashop`, `opencart`, `contact-form`) |
| `src/steps.ts` | YAML step actions |
| `src/runner.ts` | Browser session, evidence capture, retries |
| `src/diagnose.ts` | Plain-language hints (EN/EL/ES) |
| `src/alerts/` | Telegram, Discord, Slack, email, webhook |
| `src/demo/shop.ts` | Demo shop with break modes, used by tests and `journeyguard demo` |
| `test/` | `node:test` suites |
| `lab/` | Real WooCommerce, PrestaShop and OpenCart shops in Docker, to try a preset on and to break on purpose |

## Rules of thumb

1. **Every new failure you detect gets a break mode (in the demo shop, or in the imitation shops under `test/helpers/`) and an end-to-end test.** That is how we keep false alarms out.
2. **Safety first.** Nothing may place an order, take a payment or bypass a CAPTCHA by default.
3. **Plain language.** Messages are read by shop owners, not only developers. Say what is broken and what to do.
4. Keep dependencies few. Ask in an issue before adding one.

## Pull requests

- One topic per PR, with a short description of the user-visible change.
- `npm test` must pass. CI runs it on Node 22, 24 and 26 and builds and smoke-tests the Docker image (arm64 is also built after merging to `main`).
- Add a line to `CHANGELOG.md` under *Unreleased*.

## Releasing (maintainers)

1. Set the new version in `package.json` and `package-lock.json` (`npm version 0.4.0 --no-git-tag-version`), move the *Unreleased* notes in `CHANGELOG.md` under `## [0.4.0] - <date>` and update the links at the bottom of the changelog. Write the new version where the newest release is named: the status line of both READMEs, the full `@v…` examples there and in `docs/github-action.md`, and the placeholder in `.github/ISSUE_TEMPLATE/bug_report.yml`. For a new minor version, also update the image tag in `docker-compose.yml` and `docs/deployment.md`, the example of the `image` input in `action.yml`, and the two-part `@v…` tag in `docs/github-action.md` (`scripts/test-action.sh` checks that one, so change it there too).
2. Merge to `main` and wait for CI.
3. Actions → **Release** → **Run workflow**. It tests again, tags `v0.4.0`, publishes the Docker image (and npm, when `NPM_TOKEN` is set) and creates the GitHub release with the changelog section as notes. Pushing a `v0.4.0` tag does the same. Versions with a suffix such as `0.4.0-beta.1` become pre-releases and never move `latest`. If a job fails, fix the cause and use **Re-run failed jobs** on that run; a second **Run workflow** for a version that is already out is refused. Do not create releases on the Releases page: the workflow does it.

By contributing you agree that your contribution is licensed under the MIT license, and you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

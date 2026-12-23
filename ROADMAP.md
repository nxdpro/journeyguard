# Roadmap

Priorities follow user feedback: 👍 the issues you care about, or open one.

## Released in v0.3 — More shops, alerts per client
- Presets for [PrestaShop](docs/presets.md#prestashop-beta) and [OpenCart](docs/presets.md#opencart-beta) (beta)
- [Alerts per site](docs/alerts.md#who-receives-what), each reader in their own language; reminders for long outages; quiet hours
- A notice when a [payment method disappears](docs/presets.md#when-a-payment-method-disappears) from a WooCommerce checkout
- [Maintenance windows](docs/configuration.md#maintenance), and `journeyguard pause` during deploys

Before that, v0.2 brought the [GitHub Action](docs/github-action.md) and inbox verification for contact forms (beta). Everything else is in the [changelog](CHANGELOG.md).

## v0.4 — Explain more
- Optional AI diagnosis with your own API key (local-first, off by default)
- Visual change detection for key pages
- Performance budgets (alert when checkout gets slower than N seconds)
- Journey recorder: click through your site once, get the YAML

## v0.5 — Teams and agencies
- Multi-user dashboard with roles
- Public status page per site
- Agency workspaces, scheduled PDF reports to clients

## Ideas under discussion
- Magento and Wix presets
- WooCommerce: very large variable products, whose options load on demand (today *not tested* without a `productUrl`)
- Greek-market checks: Skroutz/BestPrice product feeds, a named courier for a test postcode (ACS, BOX NOW, ΕΛΤΑ)
- A mobile-viewport journey
- Login journeys with TOTP test accounts
- Checking from multiple locations

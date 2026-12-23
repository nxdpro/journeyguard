# GitHub Action: monitoring without a server

If you have a GitHub account, GitHub can run JourneyGuard for you on a schedule. There is no server to rent or keep updated. When a journey breaks, the run fails and GitHub sends you its usual "run failed" notification. The HTML report with screenshots is attached to every run, and a short result table is shown on the run's page.

It suits one or a few sites checked a few times a day. It is not a replacement for the [always-on setup](deployment.md): read [What to expect](#what-to-expect) first.

## Quick start: one site, once a day

In any repository of yours (a new, empty one is fine), create the file `.github/workflows/journeyguard.yml`:

```yaml
name: Shop check

on:
  schedule:
    - cron: '17 5 * * *'   # every day at 05:17 UTC; pick your own minute, not :00
  workflow_dispatch:        # adds a "Run workflow" button for a manual run

permissions:
  contents: read

jobs:
  check:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: nxdpro/journeyguard@v0.2.0
        with:
          url: https://myshop.gr
```

Commit it, open the **Actions** tab, choose **Shop check** and press **Run workflow** to try it at once. JourneyGuard detects the platform and runs the journeys that fit: the path to checkout for a shop, the contact form (filled in, not sent), and the health of the website. It never places an order.

Use the newest release tag of JourneyGuard after `@`. The action is part of JourneyGuard from version 0.2.0 on; an older tag does not contain it.

What you write after `@` also decides which version of JourneyGuard runs:

| After `@` | The Docker image that runs |
| --- | --- |
| A full version tag, `@v0.2.0` | `ghcr.io/nxdpro/journeyguard:0.2.0`, always the same version. |
| A two-part tag, `@v0.2` | `ghcr.io/nxdpro/journeyguard:0.2`: the newest `0.2.x` release at the time of each run. JourneyGuard's own release tags are full versions, so this matters only where such a tag exists, for example in a fork. |
| A commit, `@3f3bf2a…` (40 characters) | The image of the version written in that commit's `package.json`. Which release that is depends on the commit: see [Pinning a commit](#pinning-a-commit). |
| A branch or a one-part tag, `@main`, `@v0`, `@v1` | `ghcr.io/nxdpro/journeyguard:latest`: the newest release at the time of each run. |

With a full version tag, nothing changes until you change the line. With a two-part tag, a branch or a one-part tag you get new versions without doing anything, including changes in what is checked.

On GitHub's own runners every run downloads the image. On a machine that keeps its images, a full version is downloaded once. `latest` and a two-part version are asked for again on every run; if that download fails, the copy already on the machine runs and the log says so.

The log of the step names the version and the image that ran, and says so when it used `latest` because no version could be read. To choose the image yourself, set the `image` input; an image named there is downloaded only when it is not on the machine.

### Pinning a commit

In JourneyGuard's repository the version in `package.json` changes in the commit that makes a release. So:

- The commit of a release runs the image of that release.
- A commit between two releases still carries the version of the release before it, so it runs the previous release's image: newer action files with an older JourneyGuard. The action does not switch to `latest` here, because that image exists.
- Only when no image with the commit's version was ever published does the action use `latest`, and the log says so.

Pin a release tag, or the commit that a release tag points to. Then the action's files and the image belong together.

To be told when a check fails, make sure GitHub may notify you. This is a setting of your GitHub account, not of the repository: click your picture at the top right, then **Settings → Notifications → Actions**, with email or web switched on. "Only notify for failed workflows" keeps it quiet while everything works. GitHub notifies the person who created the workflow file, or who last changed its `cron` line.

## With a configuration file

A [`journeyguard.yml`](configuration.md) gives you several sites, your own journeys and your own alert channels. Keep it in the repository, check the repository out, and point the action at the file:

```yaml
name: Shop check

on:
  schedule:
    - cron: '17 5 * * *'
  workflow_dispatch:

permissions:
  contents: read

jobs:
  check:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v7
      - uses: nxdpro/journeyguard@v0.2.0
        with:
          config: journeyguard.yml
        env:
          TELEGRAM_BOT_TOKEN: ${{ secrets.TELEGRAM_BOT_TOKEN }}
          TELEGRAM_CHAT_ID: ${{ secrets.TELEGRAM_CHAT_ID }}
          SMTP_URL: ${{ secrets.SMTP_URL }}
```

Three differences from the quick check are worth knowing:

- Every run checks every journey in the file, whatever its `interval`. A `contact-form` journey really sends its test message on each run. Once a day that is usually what you want; with a tighter schedule set `submit: false` on it. A `prestashop` journey with `createGuest: true` leaves one more guest customer in the shop on each run.
- The alerts in the file are sent as well as GitHub's own notification. Without memory between runs they repeat on every run while a journey is broken: see [Remembering the last result](#remembering-the-last-result).
- In a [maintenance window](configuration.md#maintenance) of the file the action still checks, like every `run` without `--due`. Your alert channels stay silent then, but a journey that fails makes the step fail, so GitHub notifies you. Choose a schedule outside the window.

## Passing secrets

Never write a bot token, a webhook address or a mail password into `journeyguard.yml`. Write the name of a variable there, as in every other setup:

```yaml
alerts:
  - type: telegram
    botToken: ${TELEGRAM_BOT_TOKEN}
    chatId: ${TELEGRAM_CHAT_ID}
```

Store the values in the repository, under **Settings → Secrets and variables → Actions → New repository secret**, and hand them to the step in its `env:` block, as in the example above. The action passes on exactly the variables your file names, and only those. GitHub hides secret values in the log. In the result table and in its own error messages the action replaces every value it passed on with `***`, when the value has six characters or more (a shorter one, such as a port number, would blank out half the table). It cannot tell a secret from an ordinary value, so a site address that comes from a variable is shown as `***` there as well.

If you made the file with `journeyguard init`, it also wrote a `.env` file with your secrets next to it. Do not commit that file: copy its values into repository secrets instead.

A secret that does not exist arrives as an empty value, and JourneyGuard treats an empty variable like one that is not set. When the file cannot be used because of that, the step fails, and the error lists every variable the file names that has no value:

```text
config: JourneyGuard does not accept "journeyguard.yml". It says: alerts[0].botToken: the environment variable TELEGRAM_BOT_TOKEN is not set
These variables are used in the file, but have no value in this step: TELEGRAM_BOT_TOKEN. If that is the reason, give each of them a value in the env: block of this step.
```

The first line is the reason JourneyGuard gave (the log has the full message). The second line is only there when the file uses a variable that has no value; the mistake can be something else, and then the first line says what. A variable with a fallback, written `${NAME:-value}`, is never listed, neither is one in a line that is switched off with `#`, and one that only fills a field JourneyGuard can do without does not fail the step: the log mentions it and the check runs.

## Inputs

| Input | Default | Meaning |
| --- | --- | --- |
| `url` | | Address of one website to check with no configuration file, for example `https://myshop.gr`. Set `url` or `config`, not both. |
| `config` | | Path to a `journeyguard.yml` inside your repository, for example `journeyguard.yml` or `monitoring/shop.yml`. Needs an `actions/checkout` step before it. |
| `lang` | | `en`, `el` or `es`. With `url` it sets the language of everything: the result on the run's page, the journey names and details, and the report. Left empty, a `url` check answers in English, and in Greek for `.gr` and `.cy` addresses. With `config` it changes only the action's own words on the run's page: the headline, the column titles and the result words of the table ("Working", "Problem", ...). The journey names, the details, the report and your alerts stay in the language set with `language` in the file. Left empty, the action's own words follow the file too. |
| `report` | `journeyguard-report.html` | Where to write the HTML report, as a path inside the repository folder. The file is uploaded as an artifact of the run. The name must end in `.html`, and each part of the path may contain only letters (a-z, A-Z), digits, `.`, `-` and `_`: `reports/shop-1.html` is fine, while a space, `*` or Greek letters are refused before the check runs. Set it to `''` for no report. |
| `fail-on-untested` | `false` | Also fail the step when nothing is broken but a journey could not be fully checked. A broken journey and a site that does not answer at all fail it in any case. See [Results](#results). |
| `image` | | Advanced. A full Docker image name to run instead of the one that belongs to the version after `@`, for example an image built earlier in the same job. |

## Outputs

| Output | Meaning |
| --- | --- |
| `status` | `passed`, `failed` or `not-tested`. It is also `not-tested` when the step refuses a mistake in the setup, because nothing was tested then: see [Results](#results). |
| `report` | Full path of the HTML report on the runner; empty when no report was written. |

Later steps can use them. Give the step an `id`, and add `if: always()` to a step that must also run after a failure:

```yaml
      - uses: nxdpro/journeyguard@v0.2.0
        id: journeyguard
        with:
          url: https://myshop.gr
      - if: always()
        env:
          STATUS: ${{ steps.journeyguard.outputs.status }}
        run: echo "JourneyGuard says $STATUS"
```

Hand a value to a script through `env:`, as here, and not by writing `${{ ... }}` inside the `run:` line. For this one word it would make no difference, but it is the habit that keeps text from outside from being run as a command.

## Results

| `status` | What happened | The step |
| --- | --- | --- |
| `failed` | At least one journey is broken, or the site does not answer at all. | fails |
| `not-tested` | No journey is broken, but at least one could not be fully checked: JourneyGuard could not start, a firewall kept it out, a CAPTCHA protects the form. What was not checked says nothing about your website, good or bad. | passes with a warning; fails with `fail-on-untested: true` |
| `passed` | Every journey was checked and works. A journey that works with a warning (a certificate that expires soon) still counts as working; the table says so. | passes |

The three are tried in this order: one broken journey makes the run `failed`, whatever the others say; otherwise one journey that could not be fully checked makes it `not-tested`; only a run in which every journey was checked and works is `passed`. A step that JourneyGuard leaves out on purpose does not count as "not checked": it never presses the button that places the order, and a shop whose journey reaches that button is `passed`. A result that the action does not know (possible when the action and the image are of different versions) counts as not checked, never as working.

A site that does not answer at all (the server is off, the domain has expired, the address is wrong) is `failed`, with `url` and with `config` alike. With `url`, JourneyGuard asks a second time after 20 seconds before it says so, so that a short network problem is not reported as an outage. There is no report for such a run, because there was no page to look at; the reason is on the run's page.

`not-tested` is for the runs in which JourneyGuard could not see enough to say "it works": its image could not be downloaded, the browser did not start, a firewall or bot protection answered with a block page, or one journey stopped at something it cannot pass (a CAPTCHA). The headline says "the check could not be done" only when nothing ran at all, for example when a firewall answered every page with a block. As soon as a part of any journey ran, the headline counts: "1 of 3 journeys could not be fully checked", or "the journey could not be fully checked" when there is only one. The table gives the reason for each journey. Such a run is never reported as working. By default it stays green, with a warning on the run's page that nobody is notified about. Set `fail-on-untested: true` if you would sooner get a failure email for those too; expect one now and then for a problem that is GitHub's and not your site's.

If every run is `not-tested` because a firewall blocks GitHub's addresses, the monitor sees nothing until that is solved: see [Firewalls](firewalls.md).

A mistake in your own setup always fails the step, whatever `fail-on-untested` says: both `url` and `config` set, or neither; a `lang` other than `en`, `el` or `es`; a `url` that is not a web address; a file that is not there; a `report` path that cannot be used; an `image` that is not an image name; a `journeyguard.yml` that JourneyGuard does not accept (also when the reason is a variable without a value). The error on the run's page says what to change. The `status` output is `not-tested` in every one of these cases.

The report is uploaded before the step fails, so it is there when you need it most. You find it at the bottom of the run's page, as a single HTML file named after the `report` input. GitHub keeps it for 90 days unless your repository is set otherwise. Give each check its own `report` name when one workflow checks several sites, in one job or in several: two reports with the same name in one run replace each other. If GitHub cannot store the report (an incident on its side, a full storage quota), the run shows a warning and the result of the check still counts.

## Remembering the last result

Each run starts on a fresh machine and knows nothing about the run before it. GitHub's own notification does not need more. Your own alert channels do: without memory, a broken journey alerts again on every run, and no "it works again" message is sent, because JourneyGuard does not know it was broken.

To give it a memory, save its data folder with `actions/cache` around the step:

```yaml
    steps:
      - uses: actions/checkout@v7
      - uses: actions/cache/restore@v6
        with:
          path: ${{ runner.temp }}/journeyguard/data
          key: journeyguard-data-${{ github.run_id }}-${{ github.run_attempt }}
          restore-keys: journeyguard-data-
      - uses: nxdpro/journeyguard@v0.2.0
        with:
          config: journeyguard.yml
        env:
          TELEGRAM_BOT_TOKEN: ${{ secrets.TELEGRAM_BOT_TOKEN }}
          TELEGRAM_CHAT_ID: ${{ secrets.TELEGRAM_CHAT_ID }}
      - uses: actions/cache/save@v6
        if: always()
        with:
          path: ${{ runner.temp }}/journeyguard/data
          key: journeyguard-data-${{ github.run_id }}-${{ github.run_attempt }}
```

The two halves are separate steps on purpose: the save must also happen when the check fails (`if: always()`), and that is exactly the run whose result has to be remembered. A saved cache cannot be changed, so every run saves under a new name and the next run restores the newest one.

The limits are GitHub's: a cache that no run has used for 7 days is deleted, so after a longer pause JourneyGuard starts from nothing again. The data folder holds the screenshots of the last runs of every journey; set `settings.keepRuns` to a small number, such as `10`, to keep it small. A `url` check keeps nothing between runs, with or without a cache.

## What to expect

- **Scheduled runs can be late, and can be skipped.** GitHub starts scheduled workflows when it has room. A delay of several minutes is normal, at busy times (the start of every hour) it can be much longer, and under heavy load a run can be dropped. Choose a minute that is not `:00`. If you need to know within minutes that checkout is down, use the [always-on setup](deployment.md).
- **In a public repository other people can see the results.** The run, its log, the result table and the attached report, with screenshots of your pages and the text the test typed into your form, are visible to others. Use a private repository if that matters.
- **Schedules stop after 60 days without activity.** In a public repository GitHub switches a scheduled workflow off when nothing has happened in the repository for 60 days. Any commit starts the count again, and the workflow can be switched back on in the **Actions** tab. The times in `cron` are in UTC, and the schedule in the default branch is the one that counts.
- **Private repositories use paid minutes.** Runs in a public repository are free. In a private one they come out of the minutes included in your plan, and are charged beyond that. GitHub counts every started minute, and a check of one shop takes a few of them (most of the time goes to downloading the image), so once a day stays far inside the free allowance and every five minutes does not.
- **Each run is independent.** There is no dashboard and no history beyond the reports attached to the runs. See [Remembering the last result](#remembering-the-last-result).
- **The checks come from GitHub's network**, from addresses that change. A firewall or bot protection may block them. JourneyGuard then reports "not tested", not an outage and not "works": the run gets the status `not-tested` and a warning. See [Firewalls](firewalls.md). A shop that only serves visitors from one country may refuse them too.
- **A Linux runner with Docker and `jq` is needed**: `runs-on: ubuntu-latest` has both. A runner of your own needs both installed; without `jq` the step fails at once and says so. On GitHub's runners every run downloads the JourneyGuard image first, so even a quick check takes a minute or two.
- **Not inside a job container.** The action does not work in a job that has `container:` set: it starts JourneyGuard with Docker and shares folders of the runner with it, and from inside a container those folders are not the ones Docker sees. Give the check a job of its own without `container:`.
- **On github.com, not on GitHub Enterprise Server.** The report is uploaded with `actions/upload-artifact` version 7, which GitHub Enterprise Server does not support. There the check itself runs, but the report is not attached to the run; `report: ''` switches the report off.
- **If JourneyGuard cannot run, or cannot see the site**, the status is `not-tested` and, by default, the run stays green. Set `fail-on-untested: true` when you would sooner hear about it. See [Results](#results).

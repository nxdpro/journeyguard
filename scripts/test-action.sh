#!/usr/bin/env bash
# Tests the shell logic of the GitHub Action (scripts/action.sh) without Docker and without GitHub:
# a fake "docker" is put first on PATH. It records how it was called and plays the JourneyGuard image.
# Run: bash scripts/test-action.sh     (needs bash, jq and the usual core tools; exit code 1 when a test fails)
# shellcheck disable=SC2016,SC1007,SC2034  # conditions are kept as text and evaluated by ok()
set -u

HERE="$(cd "$(dirname "$0")" && pwd)"
ACTION="$HERE/action.sh"
ROOT="$(mktemp -d)"
trap 'rm -rf "$ROOT"' EXIT
command -v jq >/dev/null 2>&1 || { echo "jq is needed for these tests"; exit 1; }

# ---------- the fake docker ----------
mkdir -p "$ROOT/bin"
cat > "$ROOT/bin/docker" <<'FAKE'
#!/usr/bin/env bash
printf 'docker' >> "$FAKE_LOG"; printf ' [%s]' "$@" >> "$FAKE_LOG"; printf '\n' >> "$FAKE_LOG"
run() {
  local site="${FAKE_SITE:-Aegean Coffee Co.}"
  [ "${*: -1}" = "--version" ] && { echo "0.1.1"; return 0; }
  if [[ " $* " == *" validate --config "* ]]; then
    [ "${FAKE_VALIDATE_EXIT:-0}" = 0 ] || echo "${FAKE_VALIDATE_MSG:-Invalid configuration: alerts[0].botToken: the environment variable TELEGRAM_BOT_TOKEN is not set}" >&2
    return "${FAKE_VALIDATE_EXIT:-0}"
  fi
  local jg="" prev="" names="" a
  for a in "$@"; do
    [ "$prev" = "-v" ] && [[ "$a" == *":/jg" ]] && jg="${a%:/jg}"
    # A variable passed by name only reaches the container when it is set in docker's own environment.
    [ "$prev" = "-e" ] && [[ "$a" != *=* ]] && [ -n "${!a+x}" ] && names="$names $a"
    prev="$a"
  done
  echo "ENV-BY-NAME:$names" >> "$FAKE_LOG"
  # Something that appears at the report path while the check runs.
  [ -z "${FAKE_BLOCK_REPORT:-}" ] || mkdir -p "$FAKE_BLOCK_REPORT"
  local result="${FAKE_RESULT:-ok}"
  if [ "$result" = down-once ]; then
    if [ -e "$FAKE_LOG.seen" ]; then result=check-ok; else : > "$FAKE_LOG.seen"; result=down; fi
  fi
  # Like the real CLI: no report for an address that could not be opened.
  if [[ " $* " == *" --report /jg/out/report.html "* ]] && [ "${FAKE_NO_REPORT:-0}" != 1 ] && [ "$result" != down ]; then
    echo "<html>report</html>" > "$jg/out/report.html"
    # Versions up to 0.1.1 print this line on stdout, before the JSON document. Later ones print it on stderr.
    if [ "${FAKE_REPORT_LINE:-stdout}" = stderr ]; then printf '\nReport written to /jg/out/report.html\n' >&2; else printf '\nReport written to /jg/out/report.html\n'; fi
  fi
  local ok1='{"siteName":"'"$site"'","journeyName":"Contact form","status":"passed","durationMs":424,"stages":[{"name":"Contact page","status":"passed","steps":[]}],"hints":[]}'
  local ok2='{"siteName":"'"$site"'","journeyName":"Website health","status":"passed","durationMs":106,"stages":[],"hints":[]}'
  local shop_ok='{"siteName":"'"$site"'","journeyName":"Shop checkout (WooCommerce)","status":"passed","durationMs":1933,"stages":[],"hints":[]}'
  # Text that comes from the monitored site may try to break the table or add markup.
  local shop_bad='{"siteName":"'"$site"'","journeyName":"Shop checkout (WooCommerce)","status":"failed","failedStage":"Checkout","durationMs":511,"stages":[{"name":"Checkout","status":"failed","steps":[{"name":"Checkout page opens","status":"failed","error":"HTTP 500 on http://shop/checkout/ | <script>x</script>\n::error::fake [link](http://evil)"}]}],"hints":[{"id":"wp-critical","severity":"critical","title":"PHP/WordPress fatal error","detail":"d"}]}'
  # The shape the engine stores when JourneyGuard itself could not run a journey: "warning" plus monitorError.
  local unchecked='{"siteName":"'"$site"'","journeyName":"Website health","status":"warning","durationMs":12,"stages":[],"hints":[],"monitorError":"The browser could not start"}'
  # A step error that is nothing but text of the site, with no stage name in front of it.
  local spoof='{"siteName":"'"$site"'","journeyName":"Website health","status":"failed","failedStage":"","durationMs":40,"stages":[{"name":"","status":"failed","steps":[{"name":"x","status":"failed","error":"::error title=SPOOF::from the site"}]}],"hints":[]}'
  # A step error that repeats a value JourneyGuard was given (a webhook address in a failed request, say).
  local leak='{"siteName":"'"$site"'","journeyName":"Website health","status":"failed","failedStage":"Home page","durationMs":40,"stages":[{"name":"Home page","status":"failed","steps":[{"name":"x","status":"failed","error":"request to '"${SMTP_URL:-nothing}"' failed"}]}],"hints":[]}'
  # "check" on an address that cannot be opened: no runs, and the reason.
  local down='{\n  "detection": null,\n  "runs": [],\n  "unreachable": {\n    "url": "https://shop.example",\n    "reason": "the server refused the connection\\n::error::spoof"\n  }\n}\n'
  # What the runner stores when part of a journey could not be tested at run time: "warning" plus inconclusive.
  local partial='{"siteName":"'"$site"'","journeyName":"Contact form","status":"warning","inconclusive":true,"durationMs":300,"stages":[{"name":"Contact page","status":"passed","steps":[]},{"name":"Send","status":"not_tested","reason":"A CAPTCHA protects the form","steps":[]}],"hints":[]}'
  # A firewall that answers 403 on every page: nothing could be tested, no stage ran. Exit code 0, no monitorError.
  local blocked='"status":"warning","inconclusive":true,"monitorError":null,"durationMs":210,"stages":[{"name":"Home page","status":"not_tested","reason":"Cloudflare blocked the monitor (HTTP 403) on https://shop.example/","steps":[]},{"name":"Checkout","status":"not_tested","reason":"Not reached: \"Home page\" could not be tested","steps":[]}],"hints":[{"id":"bot-protection","title":"Bot protection"}]}'
  local fw1='{"siteName":"'"$site"'","journeyName":"Shop checkout (WooCommerce)",'"$blocked" fw2='{"siteName":"'"$site"'","journeyName":"Contact form",'"$blocked" fw3='{"siteName":"'"$site"'","journeyName":"Website health",'"$blocked"
  # Safe mode leaves the last step out on purpose: the stage is "not_tested", the journey is "passed" and not inconclusive.
  local safe='{"siteName":"'"$site"'","journeyName":"Shop checkout (WooCommerce)","status":"passed","durationMs":1933,"stages":[{"name":"Checkout","status":"passed","steps":[]},{"name":"Place order","status":"not_tested","reason":"Not tested: safe mode never places an order","steps":[]}],"hints":[]}'
  # Results a different version of JourneyGuard could print: a status this action does not know, or none.
  local odd='"siteName":"'"$site"'","journeyName":"Website health","durationMs":1,"stages":[],"hints":[]}'
  # Text of the site that tries the older "##[command]" form, in the middle of a line.
  local legacy='{"siteName":"Shop ##[group]from the site","journeyName":"Website health","status":"failed","failedStage":"Home ##[error]page","durationMs":40,"stages":[{"name":"Home page","status":"failed","steps":[{"name":"x","status":"failed","error":"text then ##[error]boom from the site\n::error::second line from the site"}]}],"hints":[]}'
  case "$result" in
    unknown-status) printf '[\n{"status":"skipped",%s\n]\n' "$odd" ;;
    not-tested-status) printf '[\n{"status":"not_tested",%s\n]\n' "$odd" ;;
    no-status) printf '[\n{%s\n]\n' "$odd" ;;
    null-status) printf '[\n{"status":null,%s\n]\n' "$odd" ;;
    nulls) printf '[null]\n' ;;
    unknown-mixed) printf '[\n{"status":"skipped",%s,\n%s\n]\n' "$odd" "$ok2" ;;
    one-partial) printf '[\n%s\n]\n' "$partial" ;;
    legacy) printf '[\n%s\n]\n' "$legacy"; echo "the page said ##[error]from the site" >&2; echo "   ::warning::from the site" >&2 ;;
    down) printf "$down"; echo "Could not open https://shop.example: the server refused the connection. Check the address and that the site is online." >&2; return 2 ;;
    trailing) printf '[\n%s\n]\nDone in 3 s\n' "$ok2" ;;
    spoof) printf '[\n%s\n]\n' "$spoof" ;;
    leak) printf '[\n%s\n]\n' "$leak" ;;
    ok) printf '[\n%s,\n%s,\n%s\n]\n' "$shop_ok" "$ok1" "$ok2" ;;
    check-ok) printf '{\n"detection":{"platform":"woocommerce"},"runs":[%s,%s,%s]\n}\n' "$shop_ok" "$ok1" "$ok2" ;;
    one-ok) printf '[\n%s\n]\n' "$ok2" ;;
    broken) printf '[\n%s,\n%s,\n%s\n]\n' "$shop_bad" "$ok1" "$ok2" ;;
    unchecked) printf '[\n%s\n]\n' "$unchecked" ;;
    warning) printf '[\n%s\n]\n' '{"siteName":"'"$site"'","journeyName":"Website health","status":"warning","durationMs":90,"stages":[{"name":"SSL certificate","status":"warning","reason":"The certificate expires in 6 days","steps":[]}],"hints":[]}' ;;
    partial) printf '[\n%s,\n%s\n]\n' "$partial" "$ok2" ;;
    firewall) printf '[\n%s,\n%s,\n%s\n]\n' "$fw1" "$fw2" "$fw3" ;;
    check-firewall) printf '{\n"detection":{"platform":"unknown"},"runs":[%s]\n}\n' "$fw3" ;;
    broken-firewall) printf '[\n%s,\n%s\n]\n' "$shop_bad" "$fw3" ;;
    safe-mode) printf '[\n%s,\n%s\n]\n' "$safe" "$ok2" ;;
    invalid) printf '{\n  "detection": null,\n  "runs": [],\n  "invalid": {\n    "url": "https://shop.example",\n    "reason": "this is not a valid web address"\n  }\n}\n'; echo "Could not open https://shop.example: this is not a valid web address." >&2; return 2 ;;
    empty) printf '[]\n' ;;
    garbage) printf '[\n{"siteName": tru\n' ;;
    none) echo "${FAKE_STDERR:-Could not open the site}" >&2 ;;
  esac
  return "${FAKE_EXIT:-0}"
}
case "$1" in
  image) exit "${FAKE_IMAGE_MISSING:-0}" ;;
  pull)
    [ "${FAKE_PULL_FAIL:-0}" = 1 ] && { echo "Error response from daemon: denied" >&2; exit 1; }
    # One tag that was never published.
    [ -n "${FAKE_PULL_MISSING:-}" ] && [[ "${*: -1}" == *"$FAKE_PULL_MISSING" ]] && { echo "Error response from daemon: manifest unknown" >&2; exit 1; }
    exit 0 ;;
  run) run "$@" ;;
esac
FAKE
chmod +x "$ROOT/bin/docker"

# ---------- helpers ----------
pass=0; failn=0; T=""
ok() {
  if eval "$2"; then pass=$((pass + 1)); echo "ok - $1"
  else
    failn=$((failn + 1)); echo "NOT OK - $1"; echo "    condition: $2"
    echo "    output:    $(tail -n 6 "$T/stdout" 2>/dev/null | tr '\n' '~')"
    echo "    outputs:   $(tr '\n' '~' < "$GITHUB_OUTPUT")"
    echo "    docker:    $(tr '\n' '~' < "$FAKE_LOG")"
  fi
}
fresh() {
  T="$(mktemp -d "$ROOT/t.XXXXXX")"
  export RUNNER_TEMP="$T/tmp" GITHUB_WORKSPACE="$T/ws" GITHUB_OUTPUT="$T/output" GITHUB_STEP_SUMMARY="$T/summary" FAKE_LOG="$T/docker.log"
  mkdir -p "$RUNNER_TEMP" "$GITHUB_WORKSPACE"; : > "$GITHUB_OUTPUT"; : > "$GITHUB_STEP_SUMMARY"; : > "$FAKE_LOG"
  export RUNNER_OS=Linux JG_PULL_WAIT=0 JG_RETRY_WAIT=0
  unset JG_URL JG_CONFIG JG_LANG JG_REPORT JG_IMAGE JG_FAIL_ON_UNTESTED JG_ACTION_REF JG_ACTION_PATH JG_STATUS JG_HEADLINE JG_UPLOAD TZ \
    FAKE_EXIT FAKE_VALIDATE_EXIT FAKE_VALIDATE_MSG FAKE_RESULT FAKE_NO_REPORT FAKE_IMAGE_MISSING FAKE_PULL_FAIL FAKE_PULL_MISSING \
    FAKE_BLOCK_REPORT FAKE_STDERR FAKE_SITE FAKE_REPORT_LINE \
    TELEGRAM_BOT_TOKEN SMTP_URL SLACK_WEBHOOK_URL EMPTY_BUT_SET NOT_SET_ANYWHERE SHOP_URL OPTIONAL_PORT SLACK_WEBHOOK OLD_URL IN_QUOTES
}
act() { PATH="$ROOT/bin:$PATH" bash "$ACTION" "$@" > "$T/stdout" 2>&1; echo $? > "$T/code"; }
# check + verdict, the way action.yml chains them
both() {
  act check; cp "$T/stdout" "$T/check.out"; cp "$T/code" "$T/check.code"
  JG_STATUS="$(outv status)" JG_HEADLINE="$(outv headline)" act verdict
}
outv() { grep "^$1=" "$GITHUB_OUTPUT" | tail -n 1 | cut -d= -f2-; }
code() { cat "$T/code"; }
ran() { grep -q '^docker \[run\].*\[--json\]' "$FAKE_LOG"; }
checks() { grep -c '^docker \[run\].*\[--json\]' "$FAKE_LOG"; }
# No line of the log may read as a workflow command, with or without spaces in front of it.
no_command() { ! grep -Eq "^[[:space:]]*(::|##\[)[a-z-]*[ :\]].*$1" "$2"; }
# A refused setup: an error annotation, exit code 2, Docker never touched, and the status output says "not-tested".
rejected() { [ "$(code)" = 2 ] && grep -q '^::error title=JourneyGuard::' "$T/stdout" && ! grep -q '^docker' "$FAKE_LOG" && [ "$(outv status)" = not-tested ]; }

# ---------- 1. one address, healthy ----------
fresh; export JG_URL=https://myshop.gr JG_LANG=el JG_REPORT=journeyguard-report.html JG_IMAGE=example.org/jg:test FAKE_RESULT=check-ok
both
ok "url: the check step succeeds" '[ "$(cat "$T/check.code")" = 0 ]'
ok "url: runs check with the address, language, report and JSON" 'grep -q "\[example.org/jg:test\] \[check\] \[https://myshop.gr\] \[--lang\] \[el\] \[--report\] \[/jg/out/report.html\] \[--json\]$" "$FAKE_LOG"'
ok "url: runs as the runner user, with a writable home and the data folder" 'grep -q "\[--user\] \[$(id -u):$(id -g)\] \[-e\] \[HOME=/tmp\] \[-e\] \[NO_COLOR=1\] \[-e\] \[JOURNEYGUARD_DATA_DIR=/jg/data\]" "$FAKE_LOG"'
ok "url: host network, repository mounted read-only, scratch folder mounted" 'grep -q "\[--network\] \[host\]" "$FAKE_LOG" && grep -q "\[-v\] \[$GITHUB_WORKSPACE:/work:ro\] \[-w\] \[/work\] \[-v\] \[$RUNNER_TEMP/journeyguard:/jg\]" "$FAKE_LOG"'
ok "url: an image named with the image input is not pulled when it is already there" '! grep -q "^docker \[pull\]" "$FAKE_LOG"'
ok "url: status passed, report inside the repository folder" '[ "$(outv status)" = passed ] && [ "$(outv report)" = "$GITHUB_WORKSPACE/journeyguard-report.html" ] && grep -q "<html>report" "$(outv report)"'
ok "url: the summary has a Greek headline and a table with three rows" 'grep -q "^### JourneyGuard: και οι 3 διαδρομές λειτουργούν$" "$GITHUB_STEP_SUMMARY" && [ "$(grep -c "^| Λειτουργεί | Aegean Coffee Co. | " "$GITHUB_STEP_SUMMARY")" = 3 ] && grep -q "^| Αποτέλεσμα | Ιστοσελίδα | Διαδρομή | Λεπτομέρειες | Χρόνος |$" "$GITHUB_STEP_SUMMARY"'
ok "url: the summary points to the artifact" 'grep -q "\*\*journeyguard-report.html\*\*" "$GITHUB_STEP_SUMMARY"'
ok "url: the log lists every journey" '[ "$(grep -c "^PASSED    Aegean Coffee Co. › " "$T/check.out")" = 3 ]'
ok "url: the step passes" '[ "$(code)" = 0 ] && ! grep -q "^::error" "$T/stdout"'

fresh; export JG_URL=https://www.myshop.gr/eshop/ JG_IMAGE=img
both
ok "url: no lang means no --lang, no report means no --report" 'grep -q "\[img\] \[check\] \[https://www.myshop.gr/eshop/\] \[--json\]$" "$FAKE_LOG" && [ -z "$(outv report)" ] && ! grep -q "\*\*" "$GITHUB_STEP_SUMMARY"'
ok "url: a .gr address gets a Greek summary, as JourneyGuard answers in Greek there" 'grep -q "^### JourneyGuard: και οι 3 διαδρομές λειτουργούν$" "$GITHUB_STEP_SUMMARY"'

fresh; export JG_URL=myshop.com JG_IMAGE=img JG_LANG=es FAKE_RESULT=one-ok
both
ok "url: a bare host name is accepted; Spanish summary for one journey" 'ran && grep -q "\[check\] \[myshop.com\] \[--lang\] \[es\]" "$FAKE_LOG" && grep -q "^### JourneyGuard: el recorrido funciona$" "$GITHUB_STEP_SUMMARY" && grep -q "^| Funciona | " "$GITHUB_STEP_SUMMARY"'

# ---------- 2. the default image follows the ref the action is used at ----------
image_for() {
  fresh; export JG_URL=https://a.example JG_ACTION_REF="$1"
  # $2: the version in the package.json that sits next to action.yml at that ref
  if [ -n "${2:-}" ]; then export JG_ACTION_PATH="$T/action"; mkdir -p "$JG_ACTION_PATH"; printf '{\n  "name": "journeyguard",\n  "version": "%s",\n  "type": "module"\n}\n' "$2" > "$JG_ACTION_PATH/package.json"; fi
  act check; grep '^docker \[run\].*\[--json\]' "$FAKE_LOG" | sed -E 's/.*\[(ghcr[^]]*)\] \[check\].*/\1/'
}
ok "image: v0.2.0 -> 0.2.0" '[ "$(image_for v0.2.0)" = ghcr.io/nxdpro/journeyguard:0.2.0 ]'
ok "image: v0.2 -> 0.2" '[ "$(image_for v0.2)" = ghcr.io/nxdpro/journeyguard:0.2 ]'
ok "image: v1.4.0-rc.1 -> 1.4.0-rc.1" '[ "$(image_for v1.4.0-rc.1)" = ghcr.io/nxdpro/journeyguard:1.4.0-rc.1 ]'
ok "image: a branch -> latest" '[ "$(image_for main)" = ghcr.io/nxdpro/journeyguard:latest ]'
ok "image: a major tag has no image of its own -> latest" '[ "$(image_for v1)" = ghcr.io/nxdpro/journeyguard:latest ]'
ok "image: a full tag ref -> the same version" '[ "$(image_for refs/tags/v0.2.0)" = ghcr.io/nxdpro/journeyguard:0.2.0 ]'
ok "image: a version tag wins over package.json" '[ "$(image_for v0.2.0 0.3.0)" = ghcr.io/nxdpro/journeyguard:0.2.0 ]'
ok "image: a commit -> the version of the action files at that commit" '[ "$(image_for 3f3bf2a9c0d1e2f3a4b5c6d7e8f90a1b2c3d4e5f 0.2.0)" = ghcr.io/nxdpro/journeyguard:0.2.0 ]'
ok "image: a branch stays on latest, whatever package.json says" '[ "$(image_for main 0.2.0)" = ghcr.io/nxdpro/journeyguard:latest ]'
ok "image: a commit whose version cannot be read -> latest" '[ "$(image_for 3f3bf2a9c0d1e2f3a4b5c6d7e8f90a1b2c3d4e5f)" = ghcr.io/nxdpro/journeyguard:latest ] && [ "$(image_for 3f3bf2a9c0d1e2f3a4b5c6d7e8f90a1b2c3d4e5f "0.2.0 --privileged")" = ghcr.io/nxdpro/journeyguard:latest ]'

fresh; export JG_URL=https://a.example JG_ACTION_REF=3f3bf2a9c0d1e2f3a4b5c6d7e8f90a1b2c3d4e5f JG_ACTION_PATH="$T/action" FAKE_IMAGE_MISSING=1 FAKE_PULL_MISSING=:0.9.0
mkdir -p "$JG_ACTION_PATH"; echo '  "version": "0.9.0",' > "$JG_ACTION_PATH/package.json"
both
ok "image: a commit whose version has no published image yet -> latest, and the log says so" 'grep -q "\[ghcr.io/nxdpro/journeyguard:latest\] \[check\]" "$FAKE_LOG" && grep -q "journeyguard:0.9.0 is not published" "$T/check.out" && [ "$(outv status)" = passed ]'
ok "image: no ref (uses: ./) -> latest" '[ "$(image_for "")" = ghcr.io/nxdpro/journeyguard:latest ]'
ok "image: a ref with shell text in it -> latest" '[ "$(image_for "v0.2.0;id")" = ghcr.io/nxdpro/journeyguard:latest ]'

fresh; export JG_URL=https://a.example JG_ACTION_REF=main; act check
ok "image: the log says so when no version could be read from the ref" 'grep -q "^No full version after @ (got \"main\"), so the newest JourneyGuard image runs: ghcr.io/nxdpro/journeyguard:latest$" "$T/stdout"'
fresh; export JG_URL=https://a.example; act check
ok "image: ... also when the ref is empty" 'grep -q "^No full version after @ (got \"nothing\")" "$T/stdout"'
fresh; export JG_URL=https://a.example JG_ACTION_REF=v0.2.0; act check
ok "image: ... and not for a version tag" '! grep -q "No full version" "$T/stdout"'

fresh; export JG_URL=https://a.example JG_ACTION_REF=v0.2.0 FAKE_IMAGE_MISSING=1
both
ok "image: one that is not there yet is pulled" 'grep -q "^docker \[pull\] \[-q\] \[ghcr.io/nxdpro/journeyguard:0.2.0\]$" "$FAKE_LOG" && ran && [ "$(outv status)" = passed ]'

fresh; export JG_URL=https://a.example FAKE_IMAGE_MISSING=1 FAKE_PULL_FAIL=1
both
ok "image: a failed download is tried three times, then not-tested (the site is not blamed)" '[ "$(grep -c "^docker \[pull\]" "$FAKE_LOG")" = 3 ] && ! ran && [ "$(outv status)" = not-tested ] && [ "$(cat "$T/check.code")" = 0 ]'
ok "image: not-tested passes the step by default, with a warning" '[ "$(code)" = 0 ] && grep -q "^::warning title=JourneyGuard::" "$T/stdout"'
ok "image: the summary says it says nothing about the website" 'grep -q "could not be downloaded" "$GITHUB_STEP_SUMMARY" && grep -q "says nothing about your website" "$GITHUB_STEP_SUMMARY"'

# A full version never changes: one copy is enough. A tag that moves is asked for on every run.
pulls() { grep -c "^docker \[pull\] \[-q\] \[ghcr.io/nxdpro/journeyguard:$1\]\$" "$FAKE_LOG"; }
fresh; export JG_URL=https://a.example JG_ACTION_REF=v0.2.0; both
ok "image: a full version that is already there is not pulled" '! grep -q "^docker \[pull\]" "$FAKE_LOG" && ran && [ "$(outv status)" = passed ]'
fresh; export JG_URL=https://a.example JG_ACTION_REF=3f3bf2a9c0d1e2f3a4b5c6d7e8f90a1b2c3d4e5f JG_ACTION_PATH="$T/action"
mkdir -p "$JG_ACTION_PATH"; echo '  "version": "0.2.0",' > "$JG_ACTION_PATH/package.json"; both
ok "image: the same for the version of a commit" '! grep -q "^docker \[pull\]" "$FAKE_LOG" && grep -q "\[ghcr.io/nxdpro/journeyguard:0.2.0\] \[check\]" "$FAKE_LOG"'
fresh; export JG_URL=https://a.example JG_ACTION_REF=main; both
ok "image: latest is asked for on every run, also when a copy is there" '[ "$(pulls latest)" = 1 ] && ran && [ "$(outv status)" = passed ]'
fresh; export JG_URL=https://a.example JG_ACTION_REF=v0.2; both
ok "image: a two-part version moves too, so it is asked for on every run" '[ "$(pulls 0.2)" = 1 ] && ran && [ "$(outv status)" = passed ]'
fresh; export JG_URL=https://a.example JG_ACTION_REF=main FAKE_PULL_FAIL=1; both
ok "image: when the newest latest cannot be downloaded, the copy on the machine runs and the log says so" '[ "$(pulls latest)" = 1 ] && ran && [ "$(outv status)" = passed ] && grep -q "^The newest ghcr.io/nxdpro/journeyguard:latest could not be downloaded, so the copy that is already on this machine is used\.$" "$T/check.out"'
fresh; export JG_URL=https://a.example JG_ACTION_REF=v0.2 FAKE_IMAGE_MISSING=1 FAKE_PULL_FAIL=1; both
ok "image: a moving tag with no copy and no download -> three tries, then not-tested" '[ "$(pulls 0.2)" = 3 ] && ! ran && [ "$(outv status)" = not-tested ]'

# The waiting times come from the environment of the step. Digits only.
fresh; export JG_URL=https://a.example JG_PULL_WAIT=abc; act check
ok "JG_PULL_WAIT: a word is refused with an error annotation" 'rejected && grep -q "^::error title=JourneyGuard::JG_PULL_WAIT: use a whole number of seconds, e.g. 5 (got \"abc\")\.$" "$T/stdout"'
fresh; export JG_URL=https://a.example FAKE_IMAGE_MISSING=1 FAKE_PULL_FAIL=1 JG_PULL_WAIT='HOME[$(touch '"$T"'/pwned)]'; act check
ok "JG_PULL_WAIT: a value with a command in it is refused, and nothing runs" 'rejected && [ ! -e "$T/pwned" ] && grep -q "JG_PULL_WAIT: use a whole number" "$T/stdout"'
fresh; export JG_URL=https://a.example JG_PULL_WAIT=-1; act check
ok "JG_PULL_WAIT: a minus sign is refused" 'rejected'
fresh; export JG_URL=https://a.example JG_RETRY_WAIT=soon; act check
ok "JG_RETRY_WAIT: the same rule" 'rejected && grep -q "JG_RETRY_WAIT: use a whole number" "$T/stdout"'
fresh; export JG_URL=https://a.example JG_IMAGE=img JG_PULL_WAIT= JG_RETRY_WAIT=; both
ok "JG_PULL_WAIT: empty means the default" 'ran && [ "$(outv status)" = passed ]'

# ---------- 3. a broken journey ----------
fresh; export JG_URL=https://shop.example JG_REPORT=journeyguard-report.html JG_IMAGE=img FAKE_RESULT=broken FAKE_EXIT=1
both
ok "broken: the check step itself succeeds, so the report can be uploaded first" '[ "$(cat "$T/check.code")" = 0 ]'
ok "broken: status failed, and the report is there" '[ "$(outv status)" = failed ] && [ -s "$(outv report)" ]'
ok "broken: headline counts the broken journeys" 'grep -q "^### JourneyGuard: 1 of 3 journeys has a problem$" "$GITHUB_STEP_SUMMARY"'
ok "broken: the row says where it stopped, why, and the first hint" 'grep -q "^| \*\*Problem\*\* | Aegean Coffee Co. | Shop checkout (WooCommerce) | Checkout: HTTP 500 on http://shop/checkout/ .* — PHP/WordPress fatal error | 0.5 s |$" "$GITHUB_STEP_SUMMARY"'
ok "broken: text from the site cannot add markup, links or table cells" '! grep -q "<script>" "$GITHUB_STEP_SUMMARY" && ! grep -q "\[link\]" "$GITHUB_STEP_SUMMARY" && grep -q "&lt;script&gt;" "$GITHUB_STEP_SUMMARY" && [ "$(grep -c "^| " "$GITHUB_STEP_SUMMARY")" = 4 ]'
ok "broken: text from the site cannot start a workflow command in the log" 'no_command fake "$T/check.out" && grep -q "^          > Checkout: HTTP 500 .*::error::fake" "$T/check.out"'
ok "broken: the step fails with exit code 1 and an error annotation" '[ "$(code)" = 1 ] && grep -q "^::error title=JourneyGuard::JourneyGuard: 1 of 3 journeys has a problem$" "$T/stdout"'

fresh; export JG_URL=https://shop.example JG_IMAGE=img FAKE_RESULT=spoof FAKE_EXIT=1
both
ok "broken: an error that is only text of the site, after spaces, is not a workflow command either" 'no_command SPOOF "$T/check.out" && grep -q "^          > ::error title=SPOOF::from the site" "$T/check.out" && [ "$(outv status)" = failed ]'

fresh; export JG_URL=https://shop.example JG_IMAGE=img FAKE_RESULT=none FAKE_EXIT=2 FAKE_STDERR="   ::error title=SPOOF::from the site"
both
ok "not tested: what JourneyGuard prints is passed on, but never as a workflow command" 'no_command SPOOF "$T/check.out" && grep -q "> ::error title=SPOOF::from the site" "$T/check.out" && [ "$(outv status)" = not-tested ]'

# The older "##[command]" form is read anywhere in a line, so it is taken apart wherever site text goes.
fresh; export JG_URL=https://shop.example JG_IMAGE=img FAKE_RESULT=legacy FAKE_EXIT=1
both
ok "site text: \"##[\" reaches neither the log, nor an annotation, nor the summary" '[ "$(outv status)" = failed ] && ! grep -q "##\[" "$T/check.out" "$T/stdout" "$GITHUB_STEP_SUMMARY" "$GITHUB_OUTPUT"'
ok "site text: ... it is still readable, and no line of it starts with \"::\"" 'grep -q "# #\[error\]boom from the site" "$T/check.out" && grep -q "^the page said # #\[error\]from the site$" "$T/check.out" && no_command "from the site" "$T/check.out" && grep -q "^   > ::warning::from the site$" "$T/check.out"'
fresh; export JG_URL=https://shop.example JG_IMAGE=img FAKE_RESULT=none FAKE_EXIT=2 FAKE_STDERR="Could not open the page: ##[error]from the site"
both
ok "site text: the same for the explanation that is shown in the summary" '! grep -q "##\[" "$T/check.out" "$GITHUB_STEP_SUMMARY" && grep -q "^Could not open the page: # #\[error\]from the site$" "$GITHUB_STEP_SUMMARY"'
fresh; export JG_CONFIG=journeyguard.yml JG_IMAGE=img FAKE_VALIDATE_EXIT=2 FAKE_VALIDATE_MSG='Invalid configuration:
  - sites[0].name: "##[error]from the file" is too long'
echo "sites: []" > "$GITHUB_WORKSPACE/journeyguard.yml"; act check
ok "site text: ... and for a reason that goes into an error annotation" '[ "$(code)" = 2 ] && ! grep -q "##\[" "$T/stdout" && grep -q "^::error title=JourneyGuard::config: .*# #\[error\]from the file" "$T/stdout"'

# ---------- 3b. the address does not answer at all ----------
fresh; export JG_URL=https://shop.example JG_IMAGE=img FAKE_RESULT=down
both
ok "down: a site that cannot be opened is asked a second time" '[ "$(checks)" = 2 ] && grep -q "then trying once more" "$T/check.out"'
ok "down: it is an outage, not \"not tested\": status failed" '[ "$(cat "$T/check.code")" = 0 ] && [ "$(outv status)" = failed ]'
ok "down: the step fails with the default fail-on-untested" '[ "$(code)" = 1 ] && grep -q "^::error title=JourneyGuard::JourneyGuard: the website did not answer$" "$T/stdout"'
ok "down: the summary gives the reason and does not say \"this says nothing about your website\"" 'grep -q "^### JourneyGuard: the website did not answer$" "$GITHUB_STEP_SUMMARY" && grep -q "the server refused the connection" "$GITHUB_STEP_SUMMARY" && ! grep -q "says nothing" "$GITHUB_STEP_SUMMARY"'
ok "down: the log names the address and the reason, on lines that are not workflow commands" 'grep -q "^FAILED    https://shop.example$" "$T/check.out" && grep -q "^          > the server refused the connection" "$T/check.out" && no_command spoof "$T/check.out"'

fresh; export JG_URL=https://myshop.gr JG_IMAGE=img JG_REPORT=journeyguard-report.html FAKE_RESULT=down
both
ok "down: Greek headline for a .gr address" 'grep -q "^### JourneyGuard: η ιστοσελίδα δεν απάντησε$" "$GITHUB_STEP_SUMMARY" && [ "$(code)" = 1 ]'
ok "down: no report and no second message about it" '[ -z "$(outv report)" ] && ! grep -q "No report was written" "$T/check.out"'

fresh; export JG_URL=https://shop.example JG_IMAGE=img JG_LANG=es FAKE_RESULT=down
both
ok "down: Spanish headline" 'grep -q "^### JourneyGuard: el sitio web no respondió$" "$GITHUB_STEP_SUMMARY"'

fresh; export JG_URL=https://shop.example JG_IMAGE=img FAKE_RESULT=down-once
both
ok "down: a site that answers on the second try is not reported as broken" '[ "$(checks)" = 2 ] && [ "$(outv status)" = passed ] && [ "$(code)" = 0 ] && [ "$(grep -c "^| Working | " "$GITHUB_STEP_SUMMARY")" = 3 ]'

# ---------- 4. could not test ----------
fresh; export JG_URL=https://shop.example JG_IMAGE=img FAKE_RESULT=unchecked FAKE_EXIT=2
both
ok "not tested: exit code 2 with results -> not-tested, the row says why" '[ "$(outv status)" = not-tested ] && grep -q "^| Not tested | Aegean Coffee Co. | Website health | The browser could not start | " "$GITHUB_STEP_SUMMARY"'
ok "not tested: passes by default with a warning" '[ "$(code)" = 0 ] && grep -q "^::warning title=JourneyGuard::JourneyGuard: the check could not be done$" "$T/stdout"'
export JG_FAIL_ON_UNTESTED=true; both
ok "not tested: fails with exit code 2 when fail-on-untested is true" '[ "$(outv status)" = not-tested ] && [ "$(code)" = 2 ] && grep -q "^::error title=JourneyGuard::" "$T/stdout"'

fresh; export JG_URL=https://nowhere.example JG_IMAGE=img FAKE_RESULT=none FAKE_EXIT=2 FAKE_STDERR="Could not open https://nowhere.example: the address was not found."
both
ok "not tested: an older image that prints no results for a site it cannot open -> not-tested, the reason is in the summary and the log" '[ "$(outv status)" = not-tested ] && grep -q "the address was not found" "$GITHUB_STEP_SUMMARY" && grep -q "the address was not found" "$T/check.out" && [ "$(code)" = 0 ]'

fresh; export JG_URL=https://shop.example JG_IMAGE=img FAKE_RESULT=none FAKE_EXIT=1
both
ok "not tested: exit code 1 without results is a crash, not an outage" '[ "$(outv status)" = not-tested ] && grep -q "ended without results" "$T/check.out" && [ "$(code)" = 0 ]'

fresh; export JG_URL=https://shop.example JG_IMAGE=img FAKE_RESULT=ok FAKE_EXIT=1
both
ok "not tested: exit code 1 with no broken journey in the results is not an outage" '[ "$(outv status)" = not-tested ]'

fresh; export JG_URL=https://shop.example JG_IMAGE=img FAKE_RESULT=garbage FAKE_EXIT=0
both
ok "not tested: results that cannot be read are never reported as passed" '[ "$(outv status)" = not-tested ]'

fresh; export JG_URL=https://shop.example JG_IMAGE=img FAKE_RESULT=trailing
both
ok "results: text after the JSON document does not break the run" '[ "$(cat "$T/check.code")" = 0 ] && [ "$(outv status)" = passed ] && grep -q "^| Working | Aegean Coffee Co. | Website health | " "$GITHUB_STEP_SUMMARY" && ! grep -q "^jq:" "$T/check.out"'

fresh; export JG_URL=https://shop.example JG_IMAGE=img FAKE_RESULT=unchecked FAKE_EXIT=0
both
ok "not tested: a journey JourneyGuard could not run (stored as a warning with a monitor error) is never passed" '[ "$(outv status)" = not-tested ] && grep -q "^UNTESTED  Aegean Coffee Co. › Website health$" "$T/check.out"'

fresh; export JG_URL=https://shop.example JG_IMAGE=img FAKE_RESULT=empty FAKE_EXIT=0
both
ok "not tested: no journey ran -> not-tested" '[ "$(outv status)" = not-tested ]'

fresh; export JG_URL=https://shop.example JG_IMAGE=img FAKE_RESULT=none FAKE_EXIT=137
both
ok "not tested: the container was killed (137) -> not-tested with a warning" '[ "$(outv status)" = not-tested ] && grep -q "ended unexpectedly (exit code 137)" "$T/check.out"'

# ---------- 4b. the status rule: failed > not-tested > passed ----------
# A firewall answers 403 on every page. JourneyGuard exits with 0 and every journey is "not tested":
# that is a monitor that saw nothing, and it must never read as "works".
fresh; export JG_CONFIG=journeyguard.yml JG_IMAGE=img JG_REPORT=r.html FAKE_RESULT=firewall FAKE_EXIT=0
echo "sites: []" > "$GITHUB_WORKSPACE/journeyguard.yml"
both
ok "firewall: every journey not tested -> not-tested, never passed" '[ "$(cat "$T/check.code")" = 0 ] && [ "$(outv status)" = not-tested ]'
ok "firewall: the headline says the check could not be done, and nothing says the journeys work" 'grep -q "^### JourneyGuard: the check could not be done$" "$GITHUB_STEP_SUMMARY" && ! grep -Eq "journeys? works?" "$GITHUB_STEP_SUMMARY" "$T/stdout" "$T/check.out" && [ "$(outv headline)" = "JourneyGuard: the check could not be done" ]'
ok "firewall: every row says not tested, and why" '[ "$(grep -c "^| Not tested | Aegean Coffee Co. | .* | Home page: Cloudflare blocked the monitor (HTTP 403) on https://shop.example/ | " "$GITHUB_STEP_SUMMARY")" = 3 ] && ! grep -q "^| Working" "$GITHUB_STEP_SUMMARY"'
ok "firewall: the summary says this is no verdict on the website" 'grep -q "^What could not be checked says nothing about your website, good or bad\. The table says why" "$GITHUB_STEP_SUMMARY"'
ok "firewall: the log lists the journeys as untested" '[ "$(grep -c "^UNTESTED  Aegean Coffee Co. › " "$T/check.out")" = 3 ]'
ok "firewall: a warning annotation is written, and the step passes by default" '[ "$(code)" = 0 ] && grep -q "^::warning title=JourneyGuard::JourneyGuard: the check could not be done$" "$T/stdout"'
ok "firewall: the report is still there to read" '[ -s "$(outv report)" ]'
export JG_FAIL_ON_UNTESTED=true; both
ok "firewall: fail-on-untested fails the step" '[ "$(outv status)" = not-tested ] && [ "$(code)" = 2 ] && grep -q "^::error title=JourneyGuard::JourneyGuard: the check could not be done$" "$T/stdout"'

fresh; export JG_URL=https://myshop.gr JG_IMAGE=img FAKE_RESULT=check-firewall FAKE_EXIT=0
both
ok "firewall: the same with url and one journey, in Greek" '[ "$(outv status)" = not-tested ] && grep -q "^### JourneyGuard: ο έλεγχος δεν ήταν δυνατός$" "$GITHUB_STEP_SUMMARY" && ! grep -q "λειτουργ" "$GITHUB_STEP_SUMMARY" && grep -q "^| Δεν ελέγχθηκε | " "$GITHUB_STEP_SUMMARY" && grep -q "^Ό,τι δεν ελέγχθηκε" "$GITHUB_STEP_SUMMARY"'
fresh; export JG_URL=https://shop.example JG_IMAGE=img JG_LANG=es FAKE_RESULT=check-firewall FAKE_EXIT=0
both
ok "firewall: and in Spanish" '[ "$(outv status)" = not-tested ] && grep -q "^### JourneyGuard: no se pudo hacer la comprobación$" "$GITHUB_STEP_SUMMARY" && ! grep -q "funciona" "$GITHUB_STEP_SUMMARY" && grep -q "^| No comprobado | " "$GITHUB_STEP_SUMMARY" && grep -q "^Lo que no se pudo comprobar" "$GITHUB_STEP_SUMMARY"'

fresh; export JG_URL=https://shop.example JG_IMAGE=img FAKE_RESULT=partial
both
ok "partly tested: one journey that could not be fully checked -> not-tested, and the headline counts it" '[ "$(outv status)" = not-tested ] && grep -q "^### JourneyGuard: 1 of 2 journeys could not be fully checked$" "$GITHUB_STEP_SUMMARY" && ! grep -Eq "journeys? works?" "$GITHUB_STEP_SUMMARY"'
ok "partly tested: the row says what could not be tested, the other row says working" 'grep -q "^| Not fully tested | Aegean Coffee Co. | Contact form | Send: A CAPTCHA protects the form | " "$GITHUB_STEP_SUMMARY" && grep -q "^| Working | Aegean Coffee Co. | Website health | " "$GITHUB_STEP_SUMMARY" && grep -q "^PARTIAL   Aegean Coffee Co. › Contact form$" "$T/check.out"'
ok "partly tested: a warning by default" '[ "$(code)" = 0 ] && grep -q "^::warning title=JourneyGuard::JourneyGuard: 1 of 2 journeys could not be fully checked$" "$T/stdout"'
export JG_FAIL_ON_UNTESTED=true; both
ok "partly tested: fail-on-untested fails the step" '[ "$(code)" = 2 ]'
fresh; export JG_URL=https://myshop.gr JG_IMAGE=img FAKE_RESULT=partial; both
ok "partly tested: Greek headline" 'grep -q "^### JourneyGuard: 1 από 2 διαδρομές δεν ελέγχθηκε πλήρως$" "$GITHUB_STEP_SUMMARY"'
fresh; export JG_URL=https://shop.example JG_LANG=es JG_IMAGE=img FAKE_RESULT=partial; both
ok "partly tested: Spanish headline" 'grep -q "^### JourneyGuard: 1 de 2 recorridos no se pudo comprobar del todo$" "$GITHUB_STEP_SUMMARY"'

fresh; export JG_URL=https://shop.example JG_IMAGE=img FAKE_RESULT=broken-firewall FAKE_EXIT=1
both
ok "broken and not tested together: a broken journey wins -> failed" '[ "$(outv status)" = failed ] && [ "$(code)" = 1 ] && grep -q "^### JourneyGuard: 1 of 2 journeys has a problem$" "$GITHUB_STEP_SUMMARY" && grep -q "^| Not tested | " "$GITHUB_STEP_SUMMARY"'

fresh; export JG_URL=https://shop.example JG_IMAGE=img FAKE_RESULT=safe-mode
both
ok "safe mode: a step left out on purpose inside a passed journey does not change it -> passed" '[ "$(outv status)" = passed ] && [ "$(code)" = 0 ] && grep -q "^### JourneyGuard: all 2 journeys work$" "$GITHUB_STEP_SUMMARY" && [ "$(grep -c "^| Working | " "$GITHUB_STEP_SUMMARY")" = 2 ] && ! grep -q "::warning" "$T/stdout"'

# Fail closed: only a result this action knows counts as working.
for r in unknown-status not-tested-status no-status null-status nulls; do
  fresh; export JG_CONFIG=journeyguard.yml JG_IMAGE=img FAKE_RESULT="$r" FAKE_EXIT=0
  echo "sites: []" > "$GITHUB_WORKSPACE/journeyguard.yml"; both
  ok "unknown result ($r): not-tested, never passed" '[ "$(cat "$T/check.code")" = 0 ] && [ "$(outv status)" = not-tested ] && grep -q "^### JourneyGuard: the check could not be done$" "$GITHUB_STEP_SUMMARY" && grep -q "^| Not tested | " "$GITHUB_STEP_SUMMARY" && ! grep -Eq "journeys? works?|^\| Working" "$GITHUB_STEP_SUMMARY" "$T/stdout" "$T/check.out"'
done
ok "unknown result: the row and the log say why it does not count" 'grep -q "^| Not tested | ? | ? | JourneyGuard gave a result that this action does not know" "$GITHUB_STEP_SUMMARY" && grep -q "^UNTESTED  ? › ?$" "$T/check.out"'
export JG_FAIL_ON_UNTESTED=true; both
ok "unknown result: fail-on-untested fails the step" '[ "$(code)" = 2 ]'
fresh; export JG_URL=https://shop.example JG_IMAGE=img FAKE_RESULT=unknown-mixed; both
ok "unknown result next to a working journey: not-tested, and the headline counts it" '[ "$(outv status)" = not-tested ] && grep -q "^### JourneyGuard: 1 of 2 journeys could not be fully checked$" "$GITHUB_STEP_SUMMARY" && grep -q "^| Working | Aegean Coffee Co. | Website health | " "$GITHUB_STEP_SUMMARY"'
fresh; export JG_URL=https://myshop.gr JG_IMAGE=img FAKE_RESULT=unknown-status; both
ok "unknown result: the reason in Greek" 'grep -q "^| Δεν ελέγχθηκε | Aegean Coffee Co. | Website health | Το JourneyGuard έδωσε ένα αποτέλεσμα που αυτή η ενέργεια δεν αναγνωρίζει" "$GITHUB_STEP_SUMMARY"'
fresh; export JG_URL=https://shop.example JG_LANG=es JG_IMAGE=img FAKE_RESULT=unknown-status; both
ok "unknown result: the reason in Spanish" 'grep -q "^| No comprobado | Aegean Coffee Co. | Website health | JourneyGuard dio un resultado que esta acción no conoce" "$GITHUB_STEP_SUMMARY"'

# The headline: "could not be done" only when nothing ran at all. One journey of which a part ran is counted.
fresh; export JG_URL=https://shop.example JG_IMAGE=img FAKE_RESULT=one-partial; both
ok "one journey, partly tested: the headline does not say that nothing could be checked" '[ "$(outv status)" = not-tested ] && grep -q "^### JourneyGuard: the journey could not be fully checked$" "$GITHUB_STEP_SUMMARY" && ! grep -q "could not be done" "$GITHUB_STEP_SUMMARY" "$T/stdout" && grep -q "^| Not fully tested | Aegean Coffee Co. | Contact form | Send: A CAPTCHA protects the form | " "$GITHUB_STEP_SUMMARY" && grep -q "^::warning title=JourneyGuard::JourneyGuard: the journey could not be fully checked$" "$T/stdout"'
fresh; export JG_URL=https://myshop.gr JG_IMAGE=img FAKE_RESULT=one-partial; both
ok "one journey, partly tested: Greek headline" 'grep -q "^### JourneyGuard: η διαδρομή δεν ελέγχθηκε πλήρως$" "$GITHUB_STEP_SUMMARY"'
fresh; export JG_URL=https://shop.example JG_LANG=es JG_IMAGE=img FAKE_RESULT=one-partial; both
ok "one journey, partly tested: Spanish headline" 'grep -q "^### JourneyGuard: el recorrido no se pudo comprobar del todo$" "$GITHUB_STEP_SUMMARY"'

# ---------- 4c. stdout that is exactly one JSON document (the "report written" line on stderr) ----------
fresh; export JG_URL=https://shop.example JG_IMAGE=img JG_REPORT=r.html FAKE_RESULT=check-ok FAKE_REPORT_LINE=stderr
both
ok "results: pure JSON on stdout is read, and the report is found" '[ "$(outv status)" = passed ] && [ -s "$(outv report)" ] && [ "$(head -c 1 "$RUNNER_TEMP/journeyguard/out/stdout.txt")" = "{" ]'
fresh; export JG_URL=https://shop.example JG_IMAGE=img JG_REPORT=r.html FAKE_RESULT=check-ok
both
ok "results: an older image that prints the report line before the JSON is still read" '[ "$(outv status)" = passed ] && [ -s "$(outv report)" ] && grep -q "^Report written to" "$RUNNER_TEMP/journeyguard/out/stdout.txt"'

# ---------- 4d. jq is needed: without it "works" and "saw nothing" cannot be told apart ----------
fresh; export JG_URL=https://shop.example JG_IMAGE=img
PATH="$ROOT/bin" "$BASH" "$ACTION" check > "$T/stdout" 2>&1; echo $? > "$T/code"
ok "no jq on the runner: refused before anything runs, never guessed from the exit code" 'rejected && grep -q "jq is not available on this runner" "$T/stdout"'

fresh; export JG_URL=https://shop.example JG_IMAGE=img FAKE_RESULT=warning
both
ok "warning: passes, and the row says what the warning is" '[ "$(outv status)" = passed ] && grep -q "^| Working, with a warning | Aegean Coffee Co. | Website health | SSL certificate: The certificate expires in 6 days | " "$GITHUB_STEP_SUMMARY" && [ "$(code)" = 0 ]'

# ---------- 5. the report ----------
fresh; export JG_URL=https://shop.example JG_IMAGE=img JG_REPORT=journeyguard-report.html FAKE_NO_REPORT=1
both
ok "report: missing -> the status stands, the output is empty, a warning explains" '[ "$(outv status)" = passed ] && [ -z "$(outv report)" ] && grep -q "^::warning title=JourneyGuard::No report was written" "$T/check.out" && [ "$(code)" = 0 ]'

fresh; export JG_URL=https://shop.example JG_IMAGE=img JG_REPORT=reports/daily/shop.html
both
ok "report: a sub-folder is created" '[ "$(outv report)" = "$GITHUB_WORKSPACE/reports/daily/shop.html" ] && [ -s "$GITHUB_WORKSPACE/reports/daily/shop.html" ]'

fresh; export JG_URL=https://shop.example JG_IMAGE=img JG_REPORT=reports/shop.html
mkdir -p "$T/outside"; ln -s "$T/outside" "$GITHUB_WORKSPACE/reports"
both
ok "report: a folder that is a link to outside the repository is refused before anything runs" '[ "$(cat "$T/check.code")" = 2 ] && [ -z "$(ls -A "$T/outside")" ] && grep -q "leads outside your repository" "$T/check.out" && ! grep -q "^docker" "$FAKE_LOG"'

fresh; export JG_URL=https://shop.example JG_IMAGE=img JG_REPORT=out/deep/er/shop.html
mkdir -p "$T/outside"; ln -s "$T/outside" "$GITHUB_WORKSPACE/out"
act check
ok "report: no folder is created outside the repository on the way to refusing it" 'rejected && [ -z "$(ls -A "$T/outside")" ] && grep -q "leads outside your repository" "$T/stdout"'

fresh; export JG_URL=https://shop.example JG_IMAGE=img JG_REPORT=dir.html
mkdir -p "$GITHUB_WORKSPACE/dir.html"
act check
ok "report: a folder at the report path is refused before anything runs" 'rejected && grep -q "report: \"dir.html\" is a folder" "$T/stdout" && ! grep -q "^rm:" "$T/stdout"'

fresh; export JG_URL=https://shop.example JG_IMAGE=img JG_REPORT=a.yml/x.html
echo "sites: []" > "$GITHUB_WORKSPACE/a.yml"
act check
ok "report: a file where a folder is needed is refused before anything runs" 'rejected && grep -q "\"a.yml\" is a file, not a folder" "$T/stdout" && ! grep -q "^mkdir:" "$T/stdout"'

fresh; export JG_URL=https://shop.example JG_IMAGE=img JG_REPORT=reports/shop.html FAKE_RESULT=broken FAKE_EXIT=1
export FAKE_BLOCK_REPORT="$GITHUB_WORKSPACE/reports/shop.html"
both
ok "report: one that cannot be saved after the check costs the upload, not the result" '[ "$(cat "$T/check.code")" = 0 ] && [ "$(outv status)" = failed ] && [ -z "$(outv report)" ] && grep -q "^::warning title=JourneyGuard::The report could not be saved" "$T/check.out" && [ "$(code)" = 1 ]'

fresh; export JG_URL=https://shop.example JG_IMAGE=img JG_REPORT=r.html
echo keep > "$T/precious"; ln -s "$T/precious" "$GITHUB_WORKSPACE/r.html"
both
ok "report: a file that is a link is replaced, not written through" '[ "$(cat "$T/precious")" = keep ] && [ ! -L "$GITHUB_WORKSPACE/r.html" ] && [ "$(outv status)" = passed ]'

# The file name becomes the name of the artifact and is handed to the upload as a pattern.
for name in "my report.html" "r*.html" "a[1].html" "sh?p.html" "αναφορά.html" 'shop$(id).html' "a;b.html" "reports//shop.html" "rep orts/shop.html" "shop!.html"; do
  fresh; export JG_URL=https://a.example JG_REPORT="$name"; act check
  ok "report name: \"$name\" is refused before anything runs" 'rejected && grep -q "^::error title=JourneyGuard::report: use only letters (a-z, A-Z), digits, " "$T/stdout" && [ -z "$(ls -A "$GITHUB_WORKSPACE")" ]'
done
fresh; export JG_URL=https://a.example JG_IMAGE=img JG_REPORT=reports/2026-12/Shop_1.v2.html; both
ok "report name: letters, digits, dot, dash and underscore are accepted in every part" '[ "$(outv status)" = passed ] && [ -s "$GITHUB_WORKSPACE/reports/2026-12/Shop_1.v2.html" ]'

# ---------- 6. a config file, with secrets from the environment ----------
fresh; export JG_CONFIG=monitoring/shop.yml JG_IMAGE=img JG_REPORT=r.html FAKE_SITE="Mi Tienda"
mkdir -p "$GITHUB_WORKSPACE/monitoring"
cat > "$GITHUB_WORKSPACE/monitoring/shop.yml" <<'YML'
settings:
  language: es
alerts:
  - type: telegram
    botToken: ${TELEGRAM_BOT_TOKEN}
    chatId: "${NOT_SET_ANYWHERE}"
  - type: email
    smtp: ${SMTP_URL}
    to: owner@example.com
  - type: slack
    url: ${SLACK_WEBHOOK_URL}
    note: ${HOME} ${PATH} ${JOURNEYGUARD_DATA_DIR} ${NODE_OPTIONS} ${EMPTY_BUT_SET}
sites:
  - name: Mi Tienda
    url: https://tienda.example
    journeys: [{ preset: website }]
YML
export TELEGRAM_BOT_TOKEN=123456:SECRETVALUE SMTP_URL=smtps://user:SECRETVALUE@mail.example:465 EMPTY_BUT_SET= NODE_OPTIONS=--max-old-space-size=64
both
ok "config: runs run --config with the path inside the repository" 'grep -q "\[img\] \[run\] \[--config\] \[monitoring/shop.yml\] \[--report\] \[/jg/out/report.html\] \[--json\]$" "$FAKE_LOG"'
ok "config: the file is validated first, with the same variables" 'grep -q "\[-e\] \[TELEGRAM_BOT_TOKEN\] .*\[img\] \[validate\] \[--config\] \[monitoring/shop.yml\]$" "$FAKE_LOG"'
ok "config: the variables the file names, and that are set, are handed over by name" 'grep -q "^ENV-BY-NAME: EMPTY_BUT_SET SMTP_URL TELEGRAM_BOT_TOKEN$" "$FAKE_LOG"'
ok "config: no secret value on a command line, in the log, the summary or the outputs" '! grep -rq SECRETVALUE "$FAKE_LOG" "$T/check.out" "$T/stdout" "$GITHUB_STEP_SUMMARY" "$GITHUB_OUTPUT"'
ok "config: variables that steer the container itself are not forwarded" '! grep -Eq "\[-e\] \[(HOME|PATH|NODE_OPTIONS|JOURNEYGUARD_DATA_DIR)\]" "$FAKE_LOG"'
ok "config: the summary uses the language of the file" 'grep -q "^### JourneyGuard: los 3 recorridos funcionan$" "$GITHUB_STEP_SUMMARY" && grep -q "^| Funciona | Mi Tienda | " "$GITHUB_STEP_SUMMARY"'
ok "config: the log lists the variables the file names that have no value" 'grep -q "^Named in the file, but not set or empty: EMPTY_BUT_SET, NOT_SET_ANYWHERE, SLACK_WEBHOOK_URL\. That is fine" "$T/check.out"'
ok "config: the data folder exists for actions/cache" '[ -d "$RUNNER_TEMP/journeyguard/data" ]'
export JG_LANG=el; both
ok "config: the lang input wins over the file" 'grep -q "\[run\] \[--config\] \[monitoring/shop.yml\] \[--lang\] \[el\]" "$FAKE_LOG" && grep -q "και οι 3 διαδρομές λειτουργούν" "$GITHUB_STEP_SUMMARY"'

fresh; export JG_CONFIG=journeyguard.yml JG_IMAGE=img FAKE_RESULT=none FAKE_EXIT=2 FAKE_STDERR="Invalid configuration: alerts[0].url: https://hooks.example/SECRETVALUE"
echo "sites: []" > "$GITHUB_WORKSPACE/journeyguard.yml"
both
ok "config: what JourneyGuard prints about a config is not copied into the summary" '[ "$(outv status)" = not-tested ] && ! grep -q SECRETVALUE "$GITHUB_STEP_SUMMARY"'

fresh; export JG_CONFIG=journeyguard.yml JG_IMAGE=img FAKE_VALIDATE_EXIT=2
echo "sites: []" > "$GITHUB_WORKSPACE/journeyguard.yml"
both
ok "config: a mistake in the file always fails the step, and nothing is run" '[ "$(cat "$T/check.code")" = 2 ] && ! ran && grep -q "^::error title=JourneyGuard::config: JourneyGuard does not accept" "$T/check.out" && [ "$(outv status)" = not-tested ]'
ok "config: the log shows what JourneyGuard said about the file" 'grep -q "TELEGRAM_BOT_TOKEN is not set" "$T/check.out"'

# The file is refused because of a field for which JourneyGuard does not name the variable itself.
fresh; export JG_CONFIG=journeyguard.yml JG_IMAGE=img FAKE_VALIDATE_EXIT=2 FAKE_VALIDATE_MSG='Invalid configuration:
  - sites[0].url: "" is not a valid URL'
cat > "$GITHUB_WORKSPACE/journeyguard.yml" <<'YML'
settings:
  language: 'el'
  port: ${OPTIONAL_PORT:-8080}
alerts:
  - type: telegram
    botToken: ${TELEGRAM_BOT_TOKEN}
    chatId: "1"
    note: ${HOME}
sites:
  - name: Shop
    url: ${SHOP_URL}
    journeys: [{ preset: website }]
YML
export TELEGRAM_BOT_TOKEN=
both
ok "config: the error gives the reason JourneyGuard gave, first" '[ "$(cat "$T/check.code")" = 2 ] && ! ran && grep -q "^::error title=JourneyGuard::config: JourneyGuard does not accept \"journeyguard.yml\"\. It says: sites\[0\]\.url: \"\" is not a valid URL%0A" "$T/check.out"'
ok "config: every variable without a value is named after it, whatever field it is for" 'grep -q "^::error title=JourneyGuard::config: .*%0AThese variables are used in the file, but have no value in this step: SHOP_URL, TELEGRAM_BOT_TOKEN\. If that is the reason, give each of them a value in the env: block of this step\.$" "$T/check.out"'
ok "config: a variable with a fallback, and one the container sets itself, are not called missing" '! grep -q "OPTIONAL_PORT" "$T/check.out" && ! grep -Eq "(empty|set): .*HOME" "$T/check.out"'
ok "config: the summary names them too, in the language of the file (also when it is in single quotes)" 'grep -q "^Αναφέρονται στο αρχείο, αλλά δεν έχουν οριστεί ή είναι κενές: SHOP_URL, TELEGRAM_BOT_TOKEN\.$" "$GITHUB_STEP_SUMMARY"'

fresh; export JG_CONFIG=journeyguard.yml JG_IMAGE=img FAKE_VALIDATE_EXIT=2
echo "sites: []" > "$GITHUB_WORKSPACE/journeyguard.yml"
both
ok "config: a refused file that names no variable gets no advice about variables" 'grep -q "^::error title=JourneyGuard::config: .* It says: Invalid configuration: alerts\[0\]\.botToken: the environment variable TELEGRAM_BOT_TOKEN is not set$" "$T/check.out" && ! grep -q "env: block" "$T/check.out"'

# A mistake that has nothing to do with variables, in a file with a switched-off line that names one.
fresh; export JG_CONFIG=journeyguard.yml JG_IMAGE=img FAKE_VALIDATE_EXIT=2 FAKE_VALIDATE_MSG='Invalid configuration:
  - sites[0].journeys[0].preset: unknown preset "wocommerce"
  - sites[0].journeys[1].interval: use a number of minutes'
cat > "$GITHUB_WORKSPACE/journeyguard.yml" <<'YML'
# alerts:
#   - type: slack
#     webhook: ${SLACK_WEBHOOK}
sites:
  - name: Shop
    url: https://shop.example   # was ${OLD_URL}
    note: "sale #${IN_QUOTES}"
    journeys: [{ preset: wocommerce }]
YML
both
ok "config: the error names the real mistake" '[ "$(cat "$T/check.code")" = 2 ] && grep -q "^::error title=JourneyGuard::config: JourneyGuard does not accept \"journeyguard.yml\"\. It says: sites\[0\]\.journeys\[0\]\.preset: unknown preset \"wocommerce\"; sites\[0\]\.journeys\[1\]\.interval: use a number of minutes" "$T/check.out"'
ok "config: a variable that is only named in a comment is never called missing" '! grep -Eq "SLACK_WEBHOOK|OLD_URL" "$T/check.out" "$GITHUB_STEP_SUMMARY"'
ok "config: a \"#\" inside a quoted text is not a comment" 'grep -q "have no value in this step: IN_QUOTES\. If that is the reason" "$T/check.out"'

fresh; export JG_CONFIG=journeyguard.yml JG_IMAGE=img FAKE_VALIDATE_EXIT=2 SMTP_URL=smtps://user:SECRETVALUE@mail.example:465
export FAKE_VALIDATE_MSG="Invalid configuration:
  - alerts[0].smtp: \"$SMTP_URL\" is not a mail server address"
printf 'alerts:\n  - type: email\n    smtp: ${SMTP_URL}\nsites: []\n' > "$GITHUB_WORKSPACE/journeyguard.yml"
both
ok "config: a value that was handed over is not repeated in the error annotation or the summary" 'grep -q "^::error title=JourneyGuard::config: .* It says: alerts\[0\]\.smtp: \"\*\*\*\" is not a mail server address$" "$T/check.out" && ! grep "^::error" "$T/check.out" | grep -q SECRETVALUE && ! grep -q SECRETVALUE "$GITHUB_STEP_SUMMARY" "$GITHUB_OUTPUT"'

fresh; export JG_CONFIG=journeyguard.yml JG_IMAGE=img FAKE_RESULT=leak FAKE_EXIT=1
printf 'alerts:\n  - type: email\n    smtp: ${SMTP_URL}\nsites: []\n' > "$GITHUB_WORKSPACE/journeyguard.yml"
export SMTP_URL=smtps://user:SECRETVALUE@mail.example:465
both
ok "config: a value that was handed over never reaches the summary, even inside an error of a journey" '[ "$(outv status)" = failed ] && ! grep -q SECRETVALUE "$GITHUB_STEP_SUMMARY" && grep -q "| Home page: request to \*\*\* failed |" "$GITHUB_STEP_SUMMARY"'

fresh; export JG_CONFIG=journeyguard.yml JG_IMAGE=img FAKE_VALIDATE_EXIT=125
echo "sites: []" > "$GITHUB_WORKSPACE/journeyguard.yml"
both
ok "config: a validation that could not run at all is not blamed on the file" '[ "$(cat "$T/check.code")" = 0 ] && ran'

# ---------- 7. bad inputs: refused before Docker is touched ----------
fresh; export JG_URL=https://a.example JG_CONFIG=journeyguard.yml; act check
ok "inputs: url and config together" 'rejected && grep -q "not both" "$T/stdout"'
fresh; act check
ok "inputs: neither url nor config" 'rejected && grep -q "Nothing to check" "$T/stdout"'
fresh; export JG_URL=https://a.example JG_LANG=de; act check
ok "inputs: an unknown language" 'rejected && grep -q "lang: use en, el or es" "$T/stdout"'
fresh; export JG_URL=https://a.example JG_FAIL_ON_UNTESTED=yes; act check
ok "inputs: fail-on-untested must be true or false" 'rejected'
fresh; export JG_URL="https://a.example --headed"; act check
ok "inputs: an address with a space" 'rejected'
fresh; export JG_URL=$'https://a.example\n::set-output name=x::y'; act check
ok "inputs: an address with a line break" 'rejected && ! grep -q "^::set-output" "$T/stdout"'
fresh; export JG_URL=--send-test-message; act check
ok "inputs: an address that reads as an option" 'rejected'
fresh; export JG_URL=ftp://a.example; act check
ok "inputs: an address that is not http or https" 'rejected'
fresh; export JG_URL="javascript:alert(1)"; act check
ok "inputs: an address that is neither a web address nor a host name" 'rejected'
fresh; export JG_URL=https://:80; act check
ok "inputs: an address without a host name" 'rejected && grep -q "url: write the full address" "$T/stdout"'
fresh; export JG_URL=https://shop.example:port/; act check
ok "inputs: an address with a port that is not a number" 'rejected'
fresh; export JG_URL=https://παράδειγμα.gr/ JG_IMAGE=img; both
ok "inputs: a host name in Greek letters is accepted" 'ran && grep -q "διαδρομές λειτουργούν" "$GITHUB_STEP_SUMMARY"'
fresh; export JG_URL="http://[::1]:8090/shop" JG_IMAGE=img; both
ok "inputs: an IPv6 address in brackets is accepted" 'ran'
# An address the wrapper lets through but JourneyGuard cannot read: a mistake to correct, not an outage.
fresh; export JG_URL=https://shop.example JG_IMAGE=img FAKE_RESULT=invalid
both
ok "inputs: an address JourneyGuard calls invalid fails the step at once, with no second try" '[ "$(cat "$T/check.code")" = 2 ] && [ "$(checks)" = 1 ] && grep -q "^::error title=JourneyGuard::url: \"https://shop.example\" cannot be used: this is not a valid web address\. Write the full address" "$T/check.out"'
ok "inputs: ... and it is not reported as a website that did not answer" '[ "$(outv status)" = not-tested ] && ! grep -q "did not answer" "$T/check.out" "$GITHUB_STEP_SUMMARY"'
fresh; export JG_URL=HTTPS://Shop.GR JG_IMAGE=img; both
ok "inputs: an address in capital letters is accepted, as JourneyGuard accepts it" 'ran && grep -q "\[check\] \[HTTPS://Shop.GR\]" "$FAKE_LOG" && grep -q "διαδρομές λειτουργούν" "$GITHUB_STEP_SUMMARY"'
fresh; export JG_URL=https://user:pw@shop.gr/ JG_IMAGE=img; both
ok "inputs: the language follows the host name, not a user name in front of it" 'ran && grep -q "διαδρομές λειτουργούν" "$GITHUB_STEP_SUMMARY"'
fresh; export JG_URL=https://shop.gr.example.com:8443/a JG_IMAGE=img; both
ok "inputs: .gr in the middle of a host name is not a Greek address" 'ran && grep -q "all 3 journeys work" "$GITHUB_STEP_SUMMARY"'
fresh; export JG_URL=shop.cy:8443/eshop JG_IMAGE=img; both
ok "inputs: a bare host name with a port and a folder" 'ran && grep -q "διαδρομές λειτουργούν" "$GITHUB_STEP_SUMMARY"'
fresh; export JG_URL=https://a.example JG_REPORT=../report.html; act check
ok "inputs: a report path with .." 'rejected && [ ! -e "$T/report.html" ]'
fresh; export JG_URL=https://a.example JG_REPORT=/tmp/report.html; act check
ok "inputs: a report path that starts with /" 'rejected'
fresh; export JG_URL=https://a.example JG_REPORT=report.txt; act check
ok "inputs: a report that is not .html" 'rejected'
fresh; export JG_URL=https://a.example JG_IMAGE="--privileged"; act check
ok "inputs: an image that reads as an option" 'rejected'
fresh; export JG_URL=https://a.example JG_IMAGE="img:1 --privileged"; act check
ok "inputs: an image with a space" 'rejected'
fresh; export JG_CONFIG=../../etc/passwd; act check
ok "inputs: a config path with .." 'rejected && grep -q "must stay inside your repository" "$T/stdout"'
fresh; export JG_CONFIG=monitoring/../../outside.yml; act check
ok "inputs: a config path with .. in the middle" 'rejected'
fresh; export JG_CONFIG=/etc/passwd; act check
ok "inputs: a config path that starts with /" 'rejected'
fresh; export JG_CONFIG=missing.yml; act check
ok "inputs: a config file that is not there (checkout forgotten)" 'rejected && grep -q "actions/checkout" "$T/stdout"'
fresh; export JG_CONFIG=linked.yml; echo "sites: []" > "$T/outside.yml"; ln -s "$T/outside.yml" "$GITHUB_WORKSPACE/linked.yml"; act check
ok "inputs: a config file that is a link to outside the repository" 'rejected && grep -q "leads outside your repository" "$T/stdout"'
fresh; export JG_URL=https://a.example RUNNER_OS=Windows; act check
ok "inputs: a runner that is not Linux" 'rejected && grep -q "ubuntu-latest" "$T/stdout"'
fresh; act bogus
ok "usage: an unknown phase" '[ "$(code)" = 2 ]'

# ---------- 8. the report upload may fail without hiding the result ----------
fresh; export JG_STATUS=passed JG_HEADLINE="JourneyGuard: all 3 journeys work" JG_UPLOAD=failure; act verdict
ok "upload failed: a healthy check still passes, with a warning about the report" '[ "$(code)" = 0 ] && grep -q "^::warning title=JourneyGuard::The report could not be uploaded" "$T/stdout" && grep -q "all 3 journeys work" "$T/stdout"'
fresh; export JG_STATUS=failed JG_HEADLINE="JourneyGuard: the journey has a problem" JG_UPLOAD=failure; act verdict
ok "upload failed: a broken journey still fails the step" '[ "$(code)" = 1 ] && grep -q "^::error title=JourneyGuard::JourneyGuard: the journey has a problem$" "$T/stdout"'
fresh; export JG_STATUS=passed JG_HEADLINE=x JG_UPLOAD=success; act verdict
ok "upload worked (or was skipped): no warning" '[ "$(code)" = 0 ] && ! grep -q "::warning" "$T/stdout"'
YML_ACTION="$HERE/../action.yml"; WORKFLOWS="$HERE/../.github/workflows"
ok "action.yml: the upload step may fail, and the result step hears about it" 'grep -A4 "name: Upload the report" "$YML_ACTION" | grep -q "^      continue-on-error: true$" && grep -q "JG_UPLOAD: \${{ steps.upload.outcome }}" "$YML_ACTION" && grep -A2 "name: Upload the report" "$YML_ACTION" | grep -q "id: upload"'
ok "action.yml: the result step has no condition of its own, so it runs after a failed upload" '! sed -n "/- name: Result/,\$p" "$YML_ACTION" | grep -q "^      if:"'

# ---------- 9. the files themselves ----------
# "A && B || C" is not if-then-else; older ShellCheck versions refuse it, so it is kept out of every workflow.
ok "workflows: no test written as A && B || C" '! grep -En "\]\]? && .*\]\]? \|\|" "$WORKFLOWS"/*.yml'
ok "workflows: the lint runs with one pinned ShellCheck, not the one the runner happens to have" 'grep -q "SHELLCHECK_VERSION: [0-9]" "$WORKFLOWS/action-selftest.yml" && grep -q "SHELLCHECK_SHA256: [0-9a-f]\{64\}$" "$WORKFLOWS/action-selftest.yml" && grep -q "actionlint\" -color -shellcheck \"\$RUNNER_TEMP/shellcheck\"" "$WORKFLOWS/action-selftest.yml" && ! grep -Eq "run: shellcheck|^[[:space:]]+shellcheck " "$WORKFLOWS/action-selftest.yml"'

SELFTEST="$WORKFLOWS/action-selftest.yml"; GUIDE="$HERE/../docs/github-action.md"
ok "self-test: both lint tool downloads are tried again on a network error" '[ "$(grep -c "curl -fsSL --retry 3 " "$SELFTEST")" = 2 ] && ! grep -q "curl -fsSL -o" "$SELFTEST"'
ok "self-test: a step checks that the reports really became artifacts of the run" 'grep -q "actions/runs/\$GITHUB_RUN_ID/artifacts" "$SELFTEST" && grep -q "for report in healthy broken config; do" "$SELFTEST" && grep -q "^      actions: read" "$SELFTEST"'
ok "guide: no example writes a GitHub expression into a run line" '! grep -E "^[[:space:]]*(- )?run:" "$GUIDE" | grep -q "\${{"'
ok "guide: says what a commit pin runs in this repository, and what to pin" 'grep -q "^| A commit, .*package.json" "$GUIDE" && grep -q "A commit between two releases still carries the version of the release before it, so it runs the previous release.s image" "$GUIDE" && grep -q "^Pin a release tag, or the commit that a release tag points to" "$GUIDE" && ! grep -q "commit between two releases), the action falls back" "$GUIDE"'
ok "guide: says what applies before the first release that has the action" 'grep -q "^Before the first release that contains the action (0.2.0) is published" "$GUIDE" && grep -q "either the image you name with the .image. input or the newest published one (.latest." "$GUIDE"'
ok "guide: says what a two-part tag runs, and which tags are downloaded on every run" 'grep -q "^| A two-part tag, .@v0.2. | .ghcr.io/nxdpro/journeyguard:0.2.: the newest .0.2.x. release" "$GUIDE" && grep -q ".latest. and a two-part version are asked for again on every run" "$GUIDE"'
ok "guide: the headline rule is the one the script follows" 'grep -q "only when nothing ran at all" "$GUIDE" && grep -q "the journey could not be fully checked" "$GUIDE" "$ACTION"'
ok "guide: status is not-tested for a refused setup, and the list names every kind" 'grep -q "^| .status. | .*also .not-tested. when the step refuses a mistake in the setup" "$GUIDE" && grep -q "or neither; a .lang. other than .*an .image. that is not an image name.*The .status. output is .not-tested. in every one of these cases" "$GUIDE" && grep -q "Also not-tested when the step refuses a mistake in the inputs" "$YML_ACTION"'
ok "guide: says which characters a report name may have, and that jq is needed" 'grep -q "^| .report. | .*only letters (a-z, A-Z), digits, .\.., .-. and ._." "$GUIDE" && grep -q "Docker and .jq. is needed.*A runner of your own needs both installed" "$GUIDE"'
ok "deployment guide: names both special answers of check --json" 'grep -q "a document with .unreachable. and the reason; when what you gave is not a web address, the same document with .invalid." "$HERE/../docs/deployment.md"'
ok "guide: says exactly what lang changes with a config file" 'grep -q "^| .lang. | .*With .config. it changes only the action.s own words on the run.s page" "$GUIDE" && grep -q "stay in the language set with .language. in the file" "$GUIDE"'
ok "guide: the three results are in the order they are decided, and a blocked site is never called working" 'grep -n "^| .failed. | \|^| .not-tested. | \|^| .passed. | " "$GUIDE" | cut -d"|" -f2 | tr -d " \n" | grep -qx ".failed..not-tested..passed." && grep -q "Such a run is never reported as working" "$GUIDE"'
ok "guide: says which values are replaced in the table" 'grep -q "six characters or more" "$GUIDE" && grep -q "length >= 6" "$ACTION"'

ok "action.sh: strict mode is on" 'grep -q "^set -euo pipefail$" "$ACTION"'
ok "action.sh: no GitHub expression in the script" '! grep -q "\${{" "$ACTION"'
ok "action.yml: no GitHub expression inside a run script" '! grep -E "^[[:space:]]*run:" "$HERE/../action.yml" | grep -q "\${{"'
ok "action.yml: every run line only calls the script" '[ "$(grep -Ec "^[[:space:]]*run:" "$HERE/../action.yml")" = "$(grep -Ec "^[[:space:]]*run: bash \"\\\$JG_ACTION_PATH/scripts/action.sh\" (check|verdict)$" "$HERE/../action.yml")" ]'

echo
echo "$pass passed, $failn failed"
[ "$failn" = 0 ]

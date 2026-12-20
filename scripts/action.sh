#!/usr/bin/env bash
# The logic of the JourneyGuard GitHub Action. action.yml only calls this file:
#   action.sh check     check the inputs, run JourneyGuard in Docker, write the job summary and the outputs
#   action.sh verdict   pass or fail the step
# Inputs arrive as JG_* environment variables and are never pasted into script text.
# scripts/test-action.sh runs this file on any machine with a fake "docker" first on PATH.
# shellcheck disable=SC2016  # jq programs are kept in single quotes: their $names are jq's, not the shell's
set -euo pipefail

DEFAULT_IMAGE="ghcr.io/nxdpro/journeyguard"
# Seconds between two tries of a download; multiplied by the number of the try.
PULL_WAIT=5

out() { printf '%s=%s\n' "$1" "$2" >> "${GITHUB_OUTPUT:-/dev/null}"; }
# Workflow-command escaping, so a message can never smuggle in another command.
esc() { local s="${1//'%'/%25}"; s="${s//$'\r'/%0D}"; s="${s//'##['/# #[}"; printf '%s' "${s//$'\n'/%0A}"; }
# Every refusal is a mistake in the setup: nothing was tested, and the status output says so.
die() { out status not-tested; out report ""; echo "::error title=JourneyGuard::$(esc "$1")"; exit 2; }
warn() { echo "::warning title=JourneyGuard::$(esc "$1")"; }
# Output that is passed on from JourneyGuard can carry text of the monitored site.
# It must never read as a command to the runner: "::" is one at the start of a line (with or without
# spaces in front), the older "##[" form anywhere in a line.
plain() { sed -E 's/##\[/# #[/g; s/^([[:space:]]*)::/\1> ::/'; }

# The image tag that belongs to the ref the action is used at: v0.2.0 -> 0.2.0, v0.2 -> 0.2,
# anything else (a branch, a major tag such as v1, a local "uses: ./") -> latest.
image_tag_for_ref() {
  if [[ "${1#refs/tags/}" =~ ^v([0-9]+\.[0-9]+(\.[0-9]+(-[0-9A-Za-z.]+)?)?)$ ]]; then printf '%s' "${BASH_REMATCH[1]}"; else printf 'latest'; fi
}

# The version of the action's own files (package.json next to action.yml). A commit has no tag to
# read the version from, but the files of that commit say which release they belong to.
action_version() {
  local file="${JG_ACTION_PATH:-}/package.json" version
  [ -f "$file" ] || return 0
  version="$(sed -nE 's/^[[:space:]]*"version":[[:space:]]*"([^"]+)".*$/\1/p' "$file" | head -n 1)"
  if [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]]; then printf '%s' "$version"; fi
}

# Three tries: a registry that hiccups once must not cost a check.
pull_image() {
  local n
  for n in 1 2 3; do
    if docker pull -q "$1"; then return 0; fi
    [ "$n" = 3 ] || sleep $((n * PULL_WAIT))
  done
  return 1
}
have_image() { docker image inspect "$1" >/dev/null 2>&1; }
# Gets the image ready to run. A tag that moves ($2 = true: "latest", or a two-part version such as 0.2) is asked
# for on every run, so a machine that keeps its images still gets new releases; when that fails, the copy on the
# machine is used. A full version never changes, so it is downloaded only when it is missing.
ready_image() {
  if [ "$2" = true ] && have_image "$1"; then
    docker pull -q "$1" || echo "The newest $1 could not be downloaded, so the copy that is already on this machine is used."
    return 0
  fi
  have_image "$1" || pull_image "$1"
}

# True when the path (which must exist) is inside the folder, after following links.
inside() {
  local real root
  real="$(realpath -- "$1")" && root="$(realpath -- "$2")" || return 1
  case "$real" in "$root"|"$root"/*) return 0 ;; *) return 1 ;; esac
}

# A path the caller gives must stay inside the repository folder.
relative_path() {
  case "/$2/" in
    //*) die "$1: give a path inside your repository, not one that starts with \"/\" (got \"$2\")." ;;
    */../*) die "$1: the path must stay inside your repository, so it cannot contain \"..\" (got \"$2\")." ;;
  esac
  case "$2" in
    -*|*[[:cntrl:]]*|*:*) die "$1: this path cannot be used (it starts with \"-\", or contains \":\" or a control character)." ;;
  esac
}

# The report becomes an artifact named after the file, and the path is handed to the upload as a pattern:
# only characters that mean nothing special to either are allowed.
report_name_ok() { local LC_ALL=C; [[ "$1" =~ ^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$ ]]; }

# Names of the ${VARIABLES} a config file reads, one per line.
config_variables() {
  { grep -oE '\$\{[A-Za-z_][A-Za-z0-9_]*' "$1" || true; } | sed 's/^\${//' | sort -u
}
# The file without its comments. Only what is surely a comment is dropped: a "#" at the start of a line,
# or after a space with no quote behind it (a "#" inside a quoted text stays).
without_comments() { sed -E 's/^[[:space:]]*#.*$//; s/[[:space:]]#[^"'"'"']*$//' "$1"; }
# The ones the file really uses and writes without a fallback: ${NAME}, not ${NAME:-value}.
# A name in a line that is switched off with "#" is not one the file is waiting for.
config_variables_without_fallback() {
  { without_comments "$1" | grep -oE '\$\{[A-Za-z_][A-Za-z0-9_]*\}' || true; } | sed -E 's/^..//; s/.$//' | sort -u
}
# Variables that steer the container itself: never taken from the caller, whatever the file names.
reserved_variable() {
  case "$1" in PATH|HOME|PWD|USER|SHELL|HOSTNAME|TMPDIR|NO_COLOR|NODE_*|LD_*|PLAYWRIGHT_*|JOURNEYGUARD_DATA_DIR|JOURNEYGUARD_CONFIG|JOURNEYGUARD_CHROMIUM_PATH) return 0 ;; esac
  return 1
}

# Why the report cannot be placed at "$2" inside the folder "$1"; prints nothing when it can.
report_problem() {
  local target="$1/$2" dir
  if [ -d "$target" ]; then echo "report: \"$2\" is a folder. Give the name of a file, e.g. $2/journeyguard-report.html."; return 0; fi
  # The deepest part of the path that exists decides: it must be a folder, and inside the repository.
  dir="$(dirname "$target")"
  while [ ! -e "$dir" ] && [ ! -L "$dir" ]; do dir="$(dirname "$dir")"; done
  if [ ! -d "$dir" ]; then echo "report: \"$2\" cannot be written, because \"${dir#"$1"/}\" is a file, not a folder."; return 0; fi
  inside "$dir" "$1" || echo "report: \"$2\" leads outside your repository."
}

# ---- wording of the job summary (the report itself is written by JourneyGuard) ----
say() {
  local key="$1" n="${2:-0}" bad="${3:-0}"
  case "$LANG_UI:$key" in
    en:ok) if [ "$n" = 1 ]; then echo "the journey works"; else echo "all $n journeys work"; fi ;;
    el:ok) if [ "$n" = 1 ]; then echo "η διαδρομή λειτουργεί"; else echo "και οι $n διαδρομές λειτουργούν"; fi ;;
    es:ok) if [ "$n" = 1 ]; then echo "el recorrido funciona"; else echo "los $n recorridos funcionan"; fi ;;
    en:bad) if [ "$n" = 1 ]; then echo "the journey has a problem"; elif [ "$bad" = 1 ]; then echo "1 of $n journeys has a problem"; else echo "$bad of $n journeys have a problem"; fi ;;
    el:bad) if [ "$n" = 1 ]; then echo "η διαδρομή έχει πρόβλημα"; elif [ "$bad" = 1 ]; then echo "1 από $n διαδρομές έχει πρόβλημα"; else echo "$bad από $n διαδρομές έχουν πρόβλημα"; fi ;;
    es:bad) if [ "$n" = 1 ]; then echo "el recorrido falla"; elif [ "$bad" = 1 ]; then echo "1 de $n recorridos falla"; else echo "$bad de $n recorridos fallan"; fi ;;
    en:down) echo "the website did not answer" ;;
    el:down) echo "η ιστοσελίδα δεν απάντησε" ;;
    es:down) echo "el sitio web no respondió" ;;
    en:missing) echo "Named in the file, but not set or empty: $2." ;;
    el:missing) echo "Αναφέρονται στο αρχείο, αλλά δεν έχουν οριστεί ή είναι κενές: $2." ;;
    es:missing) echo "Se nombran en el archivo, pero no están definidas o están vacías: $2." ;;
    en:some-untested) if [ "$n" = 1 ]; then echo "the journey could not be fully checked"; elif [ "$bad" = 1 ]; then echo "1 of $n journeys could not be fully checked"; else echo "$bad of $n journeys could not be fully checked"; fi ;;
    el:some-untested) if [ "$n" = 1 ]; then echo "η διαδρομή δεν ελέγχθηκε πλήρως"; elif [ "$bad" = 1 ]; then echo "1 από $n διαδρομές δεν ελέγχθηκε πλήρως"; else echo "$bad από $n διαδρομές δεν ελέγχθηκαν πλήρως"; fi ;;
    es:some-untested) if [ "$n" = 1 ]; then echo "el recorrido no se pudo comprobar del todo"; elif [ "$bad" = 1 ]; then echo "1 de $n recorridos no se pudo comprobar del todo"; else echo "$bad de $n recorridos no se pudieron comprobar del todo"; fi ;;
    en:unchecked-note) echo "What could not be checked says nothing about your website, good or bad. The table says why it could not be checked." ;;
    el:unchecked-note) echo "Ό,τι δεν ελέγχθηκε δεν λέει κάτι για την ιστοσελίδα σας, ούτε καλό ούτε κακό. Ο πίνακας εξηγεί γιατί δεν έγινε ο έλεγχος." ;;
    es:unchecked-note) echo "Lo que no se pudo comprobar no dice nada sobre tu sitio web, ni bueno ni malo. La tabla explica por qué no se pudo comprobar." ;;
    en:unknown-result) echo "JourneyGuard gave a result that this action does not know, so it is not counted as working. The action and the JourneyGuard image may be of different versions." ;;
    el:unknown-result) echo "Το JourneyGuard έδωσε ένα αποτέλεσμα που αυτή η ενέργεια δεν αναγνωρίζει, γι' αυτό δεν μετρά ως «λειτουργεί». Ίσως η ενέργεια και η εικόνα του JourneyGuard είναι διαφορετικών εκδόσεων." ;;
    es:unknown-result) echo "JourneyGuard dio un resultado que esta acción no conoce, así que no cuenta como «funciona». Puede que la acción y la imagen de JourneyGuard sean de versiones distintas." ;;
    en:untested) echo "the check could not be done" ;;
    el:untested) echo "ο έλεγχος δεν ήταν δυνατός" ;;
    es:untested) echo "no se pudo hacer la comprobación" ;;
    en:untested-note) echo "JourneyGuard could not test, so this says nothing about your website. The log of this step has the details." ;;
    el:untested-note) echo "Το JourneyGuard δεν μπόρεσε να κάνει τον έλεγχο, άρα αυτό δεν λέει κάτι για την ιστοσελίδα σας. Οι λεπτομέρειες βρίσκονται στο αρχείο καταγραφής αυτού του βήματος." ;;
    es:untested-note) echo "JourneyGuard no pudo hacer la comprobación, así que esto no dice nada sobre tu sitio web. Los detalles están en el registro de este paso." ;;
    en:bad-config) echo "Your journeyguard.yml has a mistake, so nothing was checked. The log of this step says what to change." ;;
    el:bad-config) echo "Το journeyguard.yml έχει ένα λάθος, γι' αυτό δεν ελέγχθηκε τίποτα. Το αρχείο καταγραφής αυτού του βήματος εξηγεί τι χρειάζεται αλλαγή." ;;
    es:bad-config) echo "Tu journeyguard.yml tiene un error, así que no se comprobó nada. El registro de este paso explica qué hay que cambiar." ;;
    en:columns) echo "Result|Site|Journey|Details|Time" ;;
    el:columns) echo "Αποτέλεσμα|Ιστοσελίδα|Διαδρομή|Λεπτομέρειες|Χρόνος" ;;
    es:columns) echo "Resultado|Sitio|Recorrido|Detalles|Tiempo" ;;
    en:results) echo "Working|Problem|Not tested|Not fully tested|Working, with a warning" ;;
    el:results) echo "Λειτουργεί|Πρόβλημα|Δεν ελέγχθηκε|Δεν ελέγχθηκε πλήρως|Λειτουργεί, με προειδοποίηση" ;;
    es:results) echo "Funciona|Problema|No comprobado|No comprobado del todo|Funciona, con un aviso" ;;
    en:report) echo "Full report with screenshots: the artifact **$2** at the bottom of this page." ;;
    el:report) echo "Πλήρης αναφορά με στιγμιότυπα: το αρχείο **$2** στο κάτω μέρος αυτής της σελίδας." ;;
    es:report) echo "Informe completo con capturas: el archivo **$2** al final de esta página." ;;
  esac
}

# Shared jq helpers: one shape for "check" ({detection, runs}) and "run" ([...]) results.
JQ_LIB='
def runs: (if type == "array" then . else (.runs // []) end) | map(if type == "object" then . else {} end);
# "inconclusive" is set by JourneyGuard when something could not be tested at run time (a firewall, a CAPTCHA).
# A stage that is left out on purpose (safe mode never places the order) does not set it, and the journey stays "passed".
# Only "passed" and "warning" count as working. A status this action does not know, or none at all, is "untested".
def kind: if .monitorError then "untested" elif .status == "failed" then "failed"
  elif .inconclusive then (if any(.stages[]?; .status != "not_tested") then "partial" else "untested" end)
  elif .status == "warning" then "warning" elif .status == "passed" then "passed" else "untested" end;
# Text from the monitored site goes into a table cell: one line, no markup, not too long.
def oneline: tostring | gsub("[\\r\\n]+"; " ") | gsub("##\\["; "# #[");
# Values of the variables that were handed to JourneyGuard never go into the job summary.
def redact: reduce ($names | split(" ") | map(select(. != "") | (env[.] // "")) | map(select(length >= 6)) | .[]) as $v (.; split($v) | join("***"));
def clean: tostring | gsub("[\\r\\n\\t]+"; " ") | gsub("&"; "&amp;") | gsub("<"; "&lt;") | gsub(">"; "&gt;")
  | gsub("\\|"; "&#124;") | gsub("`"; "&#96;") | gsub("\\["; "&#91;") | if length > 240 then .[0:240] + "…" else . end;
def why: [.name, (.reason // .error)] | map(select(. != null and . != "")) | join(": ");
def detail:
  if .monitorError then .monitorError
  elif .status == "failed" then
    ([.failedStage, ([.stages[]?.steps[]? | select(.status == "failed") | .error] | map(select(. != null)) | .[0])] | map(select(. != null and . != "")) | join(": "))
    + (if ((.hints // []) | length) > 0 then " — " + ((.hints[0].title // "") | tostring) else "" end)
  elif .inconclusive then ([.stages[]? | select(.status == "not_tested") | why] | .[0] // "")
  elif .status == "warning" then ([.stages[]? | select(.status == "warning") | why] | .[0] // "")
  elif .status == "passed" then "" else $unknown end;
'
# Names of the variables handed to the container, for "redact".
FORWARDED=""
jqr() { jq -r --arg names "$FORWARDED" --arg unknown "$(say unknown-result)" "$@"; }
# The same replacement for a text that goes into an annotation.
hide_values() {
  local text="$1" name value
  for name in $FORWARDED; do
    value="$(printenv "$name" || true)"
    if [ "${#value}" -ge 6 ]; then text="${text//"$value"/***}"; fi
  done
  printf '%s' "$text"
}

# Could not test: say so, never "failed". The verdict step decides whether that fails the job.
untested() {
  warn "$1"
  printf '### JourneyGuard: %s\n\n%s\n\n%s\n' "$(say untested)" "$1" "$(say untested-note)" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
  out status not-tested
  out report ""
  out headline "JourneyGuard: $(say untested)"
}

check() {
  local url="${JG_URL:-}" config="${JG_CONFIG:-}" lang="${JG_LANG:-}" report="${JG_REPORT:-}" image="${JG_IMAGE:-}"
  local workspace="${GITHUB_WORKSPACE:?GITHUB_WORKSPACE is not set}"
  local work="${RUNNER_TEMP:?RUNNER_TEMP is not set}/journeyguard"
  LANG_UI=en

  # ---- inputs ----
  [ "${RUNNER_OS:-Linux}" = "Linux" ] || die "This action needs a Linux runner with Docker. Use runs-on: ubuntu-latest."
  command -v docker >/dev/null 2>&1 || die "Docker is not available on this runner. Use runs-on: ubuntu-latest."
  # The exit code alone cannot tell "works" from "a firewall kept JourneyGuard out", so the results must be readable.
  command -v jq >/dev/null 2>&1 || die "jq is not available on this runner, and the action reads the results with it. Use runs-on: ubuntu-latest, or install jq before this step."
  if [ -n "$url" ] && [ -n "$config" ]; then die "Set either \"url\" (check one website, no file needed) or \"config\" (your journeyguard.yml), not both."; fi
  if [ -z "$url" ] && [ -z "$config" ]; then die "Nothing to check: set \"url: https://your-site\" or \"config: journeyguard.yml\"."; fi
  case "$lang" in ''|en|el|es) ;; *) die "lang: use en, el or es (got \"$lang\")." ;; esac
  case "${JG_FAIL_ON_UNTESTED:-false}" in true|false) ;; *) die "fail-on-untested: use true or false (got \"${JG_FAIL_ON_UNTESTED}\")." ;; esac
  # The two waiting times can be set from the step's environment. Digits only: one of them is used in arithmetic.
  local waiting
  for waiting in JG_PULL_WAIT JG_RETRY_WAIT; do
    case "$(printenv "$waiting" || true)" in *[!0-9]*) die "$waiting: use a whole number of seconds, e.g. 5 (got \"$(printenv "$waiting")\")." ;; esac
  done
  PULL_WAIT="${JG_PULL_WAIT:-5}"
  if [ -n "$url" ]; then
    # A full address, or a bare host name that JourneyGuard completes with https://. Never something that reads as an option.
    if [[ "$url" =~ [[:space:][:cntrl:]] ]]; then die "url: the address cannot contain spaces or line breaks."; fi
    # After http(s):// there must be a host name (or an address in brackets), then at most a port and a path.
    local full='^[Hh][Tt][Tt][Pp][Ss]?://([^/?#@]*@)?(\[[0-9A-Fa-f:.]+\]|[^]/?#@:[]+)(:[0-9]+)?([/?#].*)?$'
    local bare='^[A-Za-z0-9][A-Za-z0-9.-]*(:[0-9]+)?([/?#].*)?$'
    if ! [[ "$url" =~ $full || "$url" =~ $bare ]]; then
      die "url: write the full address of the website, e.g. https://myshop.gr (got \"$url\")."
    fi
    if [ -z "$lang" ]; then
      # JourneyGuard answers in Greek for .gr and .cy sites; the summary follows. Only the host name counts.
      case "$(printf '%s' "$url" | sed -E 's#^[a-zA-Z]+://##; s#[/?\#].*$##; s#^.*@##; s#:[0-9]*$##' | tr '[:upper:]' '[:lower:]')" in *.gr|*.cy) LANG_UI=el ;; esac
    fi
  else
    relative_path config "$config"
    [ -f "$workspace/$config" ] || die "config: the file \"$config\" was not found in your repository. Add an actions/checkout step before this one and check the path."
    inside "$workspace/$config" "$workspace" || die "config: \"$config\" leads outside your repository."
    if [ -z "$lang" ]; then
      LANG_UI="$(sed -nE "s/^[[:space:]]+language:[[:space:]]*[\"']?(en|el|es)[\"']?[[:space:]]*(#.*)?\$/\\1/p" "$workspace/$config" | head -n 1)"
    fi
  fi
  [ -n "$lang" ] && LANG_UI="$lang"
  [ -n "$LANG_UI" ] || LANG_UI=en
  if [ -n "$report" ]; then
    relative_path report "$report"
    report_name_ok "$report" || die "report: use only letters (a-z, A-Z), digits, \".\", \"-\" and \"_\" in the file name and in each folder name, e.g. reports/shop.html (got \"$report\")."
    case "$report" in *.html) ;; *) die "report: the file name must end in .html, e.g. journeyguard-report.html (got \"$report\")." ;; esac
    # Found now, not after the check has run and its result would be lost.
    local problem
    problem="$(report_problem "$workspace" "$report")"
    [ -z "$problem" ] || die "$problem"
  fi
  local fallback="" moving=false
  if [ -z "$image" ]; then
    local ref="${JG_ACTION_REF:-}" tag version
    tag="$(image_tag_for_ref "$ref")"
    if [[ "$ref" =~ ^[0-9a-f]{40}$ ]]; then
      # Pinned to a commit: run the image of the release those files belong to, not one that moves.
      version="$(action_version)"
      if [ -n "$version" ]; then tag="$version"; fallback="$DEFAULT_IMAGE:latest"; fi
    fi
    image="$DEFAULT_IMAGE:$tag"
    if [[ "$tag" =~ ^(latest|[0-9]+\.[0-9]+)$ ]]; then moving=true; fi
    # Said in the log, so a version that was not understood never turns into "latest" without a word.
    if [ "$tag" = latest ]; then echo "No full version after @ (got \"${ref:-nothing}\"), so the newest JourneyGuard image runs: $image"; fi
  fi
  [[ "$image" =~ ^[A-Za-z0-9][A-Za-z0-9._/:@-]*$ ]] || die "image: \"$image\" is not a Docker image name."

  # ---- folders: results in a scratch folder, remembered data in one the caller may cache ----
  local outdir="$work/out" datadir="$work/data"
  rm -rf "$outdir"
  mkdir -p "$outdir" "$datadir"

  # ---- the image ----
  echo "::group::JourneyGuard image"
  if ! ready_image "$image" "$moving"; then
    if [ -n "$fallback" ] && ready_image "$fallback" true; then
      echo "The image $image is not published, so $fallback is used."
      image="$fallback"
    else
      echo "::endgroup::"
      untested "The JourneyGuard image $image could not be downloaded."
      return 0
    fi
  fi
  echo "JourneyGuard $(docker run --rm "$image" --version 2>/dev/null | tr -d '[:space:]' || true) ($image)" | plain
  echo "::endgroup::"

  # ---- the command ----
  local args=() env_args=() missing=() name
  if [ -n "$url" ]; then
    args=(check "$url")
  else
    args=(run --config "$config")
    # Hand over exactly the variables the file asks for, by name: a value never appears on a command line.
    while IFS= read -r name; do
      [ -n "$name" ] || continue
      if reserved_variable "$name"; then continue; fi
      if printenv "$name" >/dev/null 2>&1; then env_args+=(-e "$name"); FORWARDED="$FORWARDED $name"; fi
    done < <(config_variables "$workspace/$config")
    # JourneyGuard treats an empty variable like one that is not set. A secret that does not exist arrives empty.
    while IFS= read -r name; do
      [ -n "$name" ] || continue
      if reserved_variable "$name"; then continue; fi
      [ -n "$(printenv "$name" || true)" ] || missing+=("$name")
    done < <(config_variables_without_fallback "$workspace/$config")
  fi
  [ -n "$lang" ] && args+=(--lang "$lang")
  [ -n "$report" ] && args+=(--report /jg/out/report.html)
  args+=(--json)
  [ -n "${TZ:-}" ] && env_args+=(-e TZ)

  # The container runs as the runner's user, so the report it writes can be read and uploaded.
  # The repository is mounted read-only; host networking also reaches a site started on the runner.
  local container=(run --rm --shm-size=1g --network host --user "$(id -u):$(id -g)"
    -e HOME=/tmp -e NO_COLOR=1 -e JOURNEYGUARD_DATA_DIR=/jg/data
    ${env_args[@]+"${env_args[@]}"}
    -v "$workspace:/work:ro" -w /work -v "$work:/jg" "$image")
  local code=0

  # A mistake in the file is the caller's to fix, like a wrong input: it always fails the step.
  # Left as "not tested" it would be a warning nobody reads, on a monitor that checks nothing.
  if [ -n "$config" ]; then
    local list=""
    if [ "${#missing[@]}" -gt 0 ]; then list="$(printf '%s, ' "${missing[@]}")"; list="${list%, }"; fi
    echo "::group::Configuration"
    if [ -n "$list" ]; then echo "$(LANG_UI=en say missing "$list") That is fine when the file does not need them."; fi
    set +e
    docker "${container[@]}" validate --config "$config" > "$outdir/validate.txt" 2>&1
    code=$?
    set -e
    plain < "$outdir/validate.txt"
    echo "::endgroup::"
    if [ "$code" = 2 ]; then
      {
        printf '### JourneyGuard: %s\n\n%s\n' "$(say untested)" "$(say bad-config)"
        if [ -n "$list" ]; then printf '\n%s\n' "$(say missing "$list")"; fi
      } >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
      # What JourneyGuard said is the reason, so it comes first (up to three of its points; all of them are in the log).
      local reason hint=""
      reason="$({ grep -E '^[[:space:]]*- ' "$outdir/validate.txt" || true; } | sed -n -E '1,3s/^[[:space:]]*- //p' | awk 'NR > 1 { printf "; " } { printf "%s", $0 }')"
      [ -n "$reason" ] || reason="$({ grep -v '^[[:space:]]*$' "$outdir/validate.txt" || true; } | tail -n 1)"
      reason="$(hide_values "$reason" | cut -c1-600)"
      [ -n "$reason" ] || reason="see the log of this step"
      # JourneyGuard names a variable itself only for some fields. The names are added as a fact, not as the cause:
      # the mistake may be something else.
      if [ -n "$list" ]; then hint=$'\n'"These variables are used in the file, but have no value in this step: $list. If that is the reason, give each of them a value in the env: block of this step."; fi
      die "config: JourneyGuard does not accept \"$config\". It says: $reason$hint"
    fi
  fi

  # ---- the check, and its results ----
  local results="$outdir/results.json" have_results total failed unchecked seen down invalid attempt
  for attempt in 1 2; do
    set +e
    docker "${container[@]}" "${args[@]}" > "$outdir/stdout.txt" 2> "$outdir/stderr.txt"
    code=$?
    set -e
    plain < "$outdir/stderr.txt" >&2
    have_results=false total=0 failed=0 unchecked=0 seen=0 down=0 invalid=0
    : > "$results"
    # The results are one JSON document. Older versions print a "report written" line before it; whatever comes after it is ignored.
    sed -n '/^[[{]/,$p' "$outdir/stdout.txt" | jq -n 'input' > "$results" 2>/dev/null || : > "$results"
    # "unchecked" counts every journey that could not be fully checked: JourneyGuard could not run it, or something
    # (a firewall, a CAPTCHA) kept it from testing all or part of it. "seen" counts the journeys of which at least
    # a part ran: everything except the ones that could not be tested at all.
    if [ -s "$results" ] && read -r total failed unchecked seen down invalid < <(jqr "$JQ_LIB"'
      def has($k): if type == "object" and (.[$k] | type) == "object" then 1 else 0 end;
      [(runs | length), (runs | map(select(kind == "failed")) | length), (runs | map(select(kind == "untested" or kind == "partial")) | length), (runs | map(select(kind != "untested")) | length), has("unreachable"), has("invalid")] | @tsv' "$results" 2>/dev/null); then
      have_results=true
    fi
    if [ "$down" != 1 ] || [ "$attempt" = 2 ]; then break; fi
    # One address was asked once: a second try keeps a short network problem from being reported as an outage.
    echo "The website did not answer. Waiting ${JG_RETRY_WAIT:-20} s, then trying once more."
    sleep "${JG_RETRY_WAIT:-20}"
  done
  # An address that is not an address is a mistake in the setup, like a wrong input: it fails the step, and it is not an outage.
  if [ "$invalid" = 1 ]; then
    printf '### JourneyGuard: %s\n\n%s\n' "$(say untested)" "$(say untested-note)" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
    die "url: \"$url\" cannot be used: $(jqr '.invalid.reason | tostring | gsub("[\r\n]+"; " ")' "$results" 2>/dev/null || true). Write the full address of the website, e.g. https://myshop.gr."
  fi
  if [ "$have_results" = true ]; then
    # Every line starts with a fixed word or mark, so text of the monitored site is never at the start of a line.
    jqr "$JQ_LIB"'runs[] | "\(kind | ascii_upcase | (. + "         ")[0:9]) \(.siteName // "?" | oneline) › \(.journeyName // "?" | oneline)" + (detail | if . == "" then "" else "\n          > " + oneline end)' "$results" || true
    if [ "$down" = 1 ]; then jqr "$JQ_LIB"'.unreachable | "FAILED    \(.url | oneline)\n          > \(.reason | oneline)"' "$results" || true; fi
  fi

  local status
  case "$code" in
    0|1|2)
      if [ "$have_results" = true ]; then
        # The results decide, in this order:
        #   failed      a journey is broken (or the address could not be opened at all, twice: for a monitor that is the outage)
        #   not-tested  nothing is broken, but a journey could not be fully checked. A site behind a firewall that
        #               answers 403 on every page ends here, never in "passed": blind is not the same as working.
        #               So does a journey whose result this action does not know.
        #               Exit code 1 without a broken journey is a crash, and no journey at all is no check.
        #   passed      every journey was checked and works
        if [ "$failed" -gt 0 ]; then status=failed
        elif [ "$down" = 1 ]; then status=failed
        elif [ "$code" = 1 ] || [ "$total" -eq 0 ] || [ "$unchecked" -gt 0 ]; then status=not-tested
        else status=passed; fi
      else
        if [ "$code" != 2 ]; then warn "The check ended without results (exit code $code)."; fi
        status=not-tested
      fi ;;
    *) warn "The check ended unexpectedly (exit code $code)."; status=not-tested ;;
  esac

  # ---- the report ----
  local report_path=""
  if [ -n "$report" ]; then
    if [ -s "$outdir/report.html" ]; then
      # The path was checked before the run; it is checked again because the folders may have changed since.
      # Whatever is at that path is replaced, never written through (it could be a link).
      # A report that cannot be saved must not cost the result of the check.
      if [ -z "$(report_problem "$workspace" "$report")" ] && mkdir -p "$(dirname "$workspace/$report")" 2>/dev/null \
        && rm -f "$workspace/$report" 2>/dev/null && mv -f "$outdir/report.html" "$workspace/$report" 2>/dev/null; then
        report_path="$workspace/$report"
      else
        warn "The report could not be saved as \"$report\" in your repository folder, so it is not uploaded. The result of the check is not affected."
      fi
    elif [ "$down" != 1 ]; then
      # (A site that did not answer has no page to report on; that needs no second message.)
      warn "No report was written, so there is nothing to upload."
    fi
  fi

  # ---- the job summary ----
  local headline
  case "$status" in
    passed) headline="JourneyGuard: $(say ok "$total")" ;;
    failed) if [ "$failed" -gt 0 ]; then headline="JourneyGuard: $(say bad "$total" "$failed")"; else headline="JourneyGuard: $(say down)"; fi ;;
    # At least a part of one journey ran: say how many journeys could not be fully checked.
    # Nothing ran at all: say that the check could not be done.
    *) if [ "$have_results" = true ] && [ "$unchecked" -gt 0 ] && [ "$seen" -gt 0 ]; then headline="JourneyGuard: $(say some-untested "$total" "$unchecked")"; else headline="JourneyGuard: $(say untested)"; fi ;;
  esac
  {
    printf '### %s\n\n' "$headline"
    if [ "$have_results" = true ] && [ "$total" -gt 0 ]; then
      local columns
      columns="$(say columns)"
      printf '| %s |\n|---|---|---|---|---|\n' "${columns//|/ | }"
      jqr --arg labels "$(say results)" "$JQ_LIB"'
        ($labels | split("|")) as $l
        | {passed: $l[0], failed: ("**" + $l[1] + "**"), untested: $l[2], partial: $l[3], warning: $l[4]} as $label
        | runs[] | "| \($label[kind]) | \(.siteName // "?" | clean) | \(.journeyName // "?" | clean) | \(detail | redact | clean) | \((.durationMs // 0) / 100 | round / 10) s |"' "$results" || true
      printf '\n'
    elif [ -z "$config" ] && [ -s "$outdir/stderr.txt" ]; then
      # A quick check of one address involves no secrets, so its own explanation can be shown.
      printf '```\n%s\n```\n\n' "$(tail -n 5 "$outdir/stderr.txt" | plain | cut -c1-500 | tr -d '`')"
    fi
    if [ "$status" = not-tested ]; then
      if [ "$have_results" = true ] && [ "$unchecked" -gt 0 ]; then printf '%s\n\n' "$(say unchecked-note)"; else printf '%s\n\n' "$(say untested-note)"; fi
    fi
    if [ -n "$report_path" ]; then printf '%s\n' "$(say report "$(basename "$report")")"; fi
  } >> "${GITHUB_STEP_SUMMARY:-/dev/null}"

  out status "$status"
  out report "$report_path"
  out headline "$headline"
}

verdict() {
  local status="${JG_STATUS:-}" headline="${JG_HEADLINE:-}"
  [ -n "$headline" ] || headline="JourneyGuard did not finish the check"
  # The upload is allowed to fail (an incident at GitHub, a full storage quota): the result below still counts.
  if [ "${JG_UPLOAD:-}" = failure ]; then warn "The report could not be uploaded as an artifact of this run. The result of the check is not affected."; fi
  case "$status" in
    passed) echo "$headline" ;;
    failed) echo "::error title=JourneyGuard::$(esc "$headline")"; exit 1 ;;
    *)
      if [ "${JG_FAIL_ON_UNTESTED:-false}" = true ]; then
        echo "::error title=JourneyGuard::$(esc "$headline")"
        exit 2
      fi
      warn "$headline" ;;
  esac
}

case "${1:-}" in
  check) check ;;
  verdict) verdict ;;
  *) echo "usage: action.sh check|verdict" >&2; exit 2 ;;
esac

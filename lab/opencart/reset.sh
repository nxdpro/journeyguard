#!/usr/bin/env bash
# Puts both shops back to the baseline that up.sh saved, in well under a minute: throws away the
# containers, the databases and the shop folders, and builds them again from the snapshot.
# That undoes every variant and any damage (changed settings, broken or deleted files, dropped
# tables, stopped containers) and forgets every cart, session and order made since.
set -euo pipefail
# shellcheck source=lab/opencart/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"
# shellcheck source=lab/opencart/check.sh
. "$LAB_DIR/check.sh"

say "Restoring the baseline of $(site_url v4) and $(site_url v3)"
restore_snapshot
# The first visit after a restore is the slow one (PHP compiles everything again): better here
# than in the middle of somebody's test.
say "Checking the shops"
check_shops || die "the baseline is not healthy: build the lab again with up.sh --rebuild"
say "Baseline restored in $SECONDS s"

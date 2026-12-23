#!/usr/bin/env bash
# Puts the lab back to the baseline that up.sh saved, in well under a minute: throws away the two
# containers, the database and the PrestaShop folder, and builds them again from the snapshot.
# That undoes every variant and any damage (changed settings, broken or deleted files, dropped
# tables, stopped containers) and forgets every cart, guest and order made since.
set -euo pipefail
# shellcheck source=lab/prestashop/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

say "Restoring the baseline of $SITE_URL"
restore_snapshot
# The first visit after a restore is the slow one (PHP compiles everything again): better here
# than in the middle of somebody's test.
say "Checking the shop"
check_shop || die "the baseline is not healthy: build the lab again with up.sh --rebuild"
clean_visits
say "Baseline restored in $SECONDS s"

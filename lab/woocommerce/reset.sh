#!/usr/bin/env bash
# Puts the lab back to the baseline that up.sh saved, in about 15 seconds: throws away the three
# containers, the database and the WordPress folder, and builds them again from the snapshot.
# That undoes every variant and any damage (changed settings, broken or deleted files, dropped
# tables, stopped containers) and empties the mailbox.
set -euo pipefail
# shellcheck source=lab/woocommerce/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

say "Restoring the baseline of $SITE_URL"
restore_snapshot
# The first visit after a restore is the slow one (PHP compiles everything again): better here
# than in the middle of somebody's test.
say "Checking the shop"
urls="$(page_urls)" || die "WordPress does not answer after the restore (see: docker logs $WP)"
check_shop "$urls" || die "the baseline is not healthy: build the lab again with up.sh --rebuild"
say "Baseline restored in $SECONDS s"

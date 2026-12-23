#!/usr/bin/env bash
# Removes the lab: its three containers, its three volumes (WordPress folder, database, baseline
# snapshot) and its network. Nothing else on this machine is touched. The images and the download
# cache stay, so up.sh builds a new lab in a few minutes without downloading anything again.
set -euo pipefail
# shellcheck source=lab/woocommerce/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

say "Removing lab \"$LAB_NAME\""
remove_containers
drop_volume "$WP_VOLUME"
drop_volume "$DB_VOLUME"
drop_volume "$SNAP_VOLUME"
if docker network inspect "$NET" >/dev/null 2>&1; then
  docker network rm "$NET" >/dev/null || die "could not remove the network $NET"
fi
say "Removed (the downloads stay in $CACHE)"

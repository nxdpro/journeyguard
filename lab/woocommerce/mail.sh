#!/usr/bin/env bash
# Shows what the lab shop has mailed. Every message the shop sends (a contact form, an order
# confirmation, a password reset) lands on the lab's own mail server and never leaves this machine.
#
#   mail.sh            list the messages in the shop's mailbox, oldest first
#   mail.sh show N     print message N as it was sent: headers, then the text
#   mail.sh clear      empty the mailbox
#
# The mailbox lives in memory: reset.sh, or a restart of the mail container, empties it too.
# README.md shows how to read the same mailbox over IMAP, the way a mail program or a monitor does.
set -euo pipefail
# shellcheck source=lab/woocommerce/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

command="${1:-list}"
case "$command" in
  list | show) ;;
  clear)
    mail_ready || die "the mail server does not answer: run up.sh first"
    empty_mailbox
    say "The mailbox is empty"
    exit 0
    ;;
  *)
    sed -n '2,9s/^# \{0,1\}//p' "${BASH_SOURCE[0]}"
    exit 2
    ;;
esac

mail_ready || die "the mail server does not answer: run up.sh first"
# The mail server answers in JSON and subjects may be in Greek: a throwaway PHP container on the
# lab's network reads and prints them, so nothing extra is needed on this machine.
docker run --rm -i --network "$NET" --entrypoint php "$WP_IMAGE" -- \
  "http://mail:8080/api/user/$MAIL_USER/messages/INBOX/" "$command" "${2:-0}" <"$LAB_DIR/mail.php"

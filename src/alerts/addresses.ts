import addressparser from 'nodemailer/lib/addressparser';
import { looksSecret } from '../util.js';

/** A sender or a recipient as the mail library takes it: an address and nothing else, with the name that stands beside it. */
export interface Mailbox {
  name: string;
  address: string;
}

/** An entry of "from:" or "to:" that is not an address as it stands, and the addresses that stand in it. */
export interface UnreadEntry {
  text: string;
  found: string[];
}

/** What stands between an address and the words, quotation marks and brackets around it. */
const AROUND_AN_ADDRESS = /[\s<>"'(),;]+/;

/** True for a piece of text that is an address from its first letter to its last. */
const isAddress = (piece: string) => piece.includes('@') && addressparser(piece, { flatten: true })[0]?.address === piece;

/**
 * Reads "from:" or "to:" of an email channel the way the mail library does, which takes an entry only when all of
 * it is one address. Until nodemailer 11 it sent to the first address it found in any other entry, and said
 * nothing about the rest. Such an entry is returned apart, with every address that stands in it: two addresses
 * on two lines of the settings file, without a dash or a comma, arrive here as one line with a space between them.
 */
export function readAddresses(value: unknown): { mailboxes: Mailbox[]; unread: UnreadEntry[] } {
  const mailboxes: Mailbox[] = [];
  const unread: UnreadEntry[] = [];
  const add = (box: Mailbox) => {
    if (!mailboxes.some((known) => known.address.toLowerCase() === box.address.toLowerCase())) mailboxes.push(box);
  };
  for (const part of [value].flat()) {
    if (part === undefined || part === null) continue;
    const written = String(part);
    for (const { name, address } of addressparser(written, { flatten: true })) {
      if (address) {
        add({ name, address });
        continue;
      }
      // Nothing is looked for in what may be the address of a server, written under the wrong key: before its "@" stands a password.
      const found = looksSecret(written) ? [] : [...new Set(name.split(AROUND_AN_ADDRESS).filter(isAddress))];
      unread.push({ text: name, found });
      for (const one of found) add({ name: '', address: one });
    }
  }
  return { mailboxes, unread };
}

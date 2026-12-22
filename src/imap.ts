/**
 * The small IMAP client behind inbox verification (contact-form preset).
 * Built on node:net and node:tls only, and limited to the commands the feature needs:
 * CAPABILITY, STARTTLS, AUTHENTICATE PLAIN, LOGIN, LIST, STATUS, EXAMINE/SELECT, UID SEARCH,
 * UID FETCH (partial, PEEK), UID STORE, UID EXPUNGE / EXPUNGE, UID MOVE, LOGOUT.
 * Folders are opened read-only (EXAMINE) and messages are read with PEEK, so nothing in the
 * mailbox changes until the one test message is deleted.
 */
import net from 'node:net';
import { performance } from 'node:perf_hooks';
import tls from 'node:tls';

export type ImapSecurity = 'tls' | 'starttls' | 'none';

export interface ImapOptions {
  host: string;
  port: number;
  security: ImapSecurity;
  user: string;
  password: string;
  /** false accepts a certificate that is self-signed, expired or issued for another name. */
  checkCertificate: boolean;
  /** Upper bound for connecting and for every single command. */
  timeoutMs: number;
  /**
   * Optional moment on the monotonic clock (performance.now()) after which nothing waits any longer:
   * connecting, encryption and every answer are cut short there. Keeps a slow server inside the step's time budget.
   */
  giveUpAt?: number;
}

/** Why the mailbox could not be used. None of these says anything about the monitored site. */
export type ImapFailure = 'unreachable' | 'tls' | 'login' | 'unsupported' | 'protocol' | 'timeout' | 'mailbox';

export class ImapError extends Error {
  readonly kind: ImapFailure;
  constructor(kind: ImapFailure, message: string) {
    super(message);
    this.name = 'ImapError';
    this.kind = kind;
  }
}

export interface ImapLine {
  /** The line with every literal replaced by "{}" (latin1, so bytes survive). */
  text: string;
  literals: Buffer[];
}

export interface ImapResult {
  status: 'OK' | 'NO' | 'BAD';
  /** Text after the status word of the tagged response. */
  text: string;
  untagged: ImapLine[];
}

export interface ImapFolder {
  /** Name exactly as the server sent it (modified UTF-7); use this in commands. */
  wire: string;
  /** Decoded name for people. */
  name: string;
  flags: string[];
  delimiter: string | null;
}

export interface MailboxStatus {
  uidValidity: number;
  uidNext: number;
  exists: number;
  readOnly: boolean;
}

const MAX_BUFFER = 8 * 1024 * 1024;

/** RFC 3501 5.1.3: mailbox names travel in modified UTF-7. */
export function encodeMailboxName(name: string): string {
  return name.replace(/&/g, '&-').replace(/[^\x20-\x7e]+/g, (run) => {
    const utf16 = Buffer.alloc(run.length * 2);
    for (let i = 0; i < run.length; i++) utf16.writeUInt16BE(run.charCodeAt(i), i * 2);
    return `&${utf16.toString('base64').replace(/=+$/, '').replace(/\//g, ',')}-`;
  });
}

export function decodeMailboxName(wire: string): string {
  return wire.replace(/&([^-]*)-/g, (_m, b64: string) => {
    if (b64 === '') return '&';
    const buf = Buffer.from(b64.replace(/,/g, '/'), 'base64');
    let out = '';
    for (let i = 0; i + 1 < buf.length; i += 2) out += String.fromCharCode(buf.readUInt16BE(i));
    return out;
  });
}

function quote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** True when the value can travel as a quoted string (printable ASCII only). */
function quotable(value: string): boolean {
  return /^[\x20-\x7e]*$/.test(value);
}

/** Milliseconds this connection may still wait for one thing (never more than the per-command limit). */
function patience(opts: ImapOptions): number {
  return opts.giveUpAt === undefined ? opts.timeoutMs : Math.max(0, Math.min(opts.timeoutMs, opts.giveUpAt - performance.now()));
}

/** The names a certificate was issued for, as Node reports them in its mismatch error (at most three). */
function certificateNames(message: string): string {
  const names = [...message.matchAll(/DNS:([^,\s]+)/g)].map((m) => m[1]!);
  const cn = /is not cert's CN: (\S+)/.exec(message)?.[1];
  return (names.length ? names : cn ? [cn] : []).slice(0, 3).join(', ');
}

export function describeSocketError(e: NodeJS.ErrnoException, host: string, port: number): ImapError {
  const code = e.code ?? '';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return new ImapError('unreachable', `the mail server name ${host} could not be found`);
  if (code === 'ECONNREFUSED') return new ImapError('unreachable', `${host} refused the connection on port ${port}`);
  if (code === 'ETIMEDOUT' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return new ImapError('unreachable', `${host} did not answer on port ${port}`);
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ALTNAME/i.test(code)) {
    const why =
      code === 'CERT_HAS_EXPIRED'
        ? 'it has expired'
        : code === 'ERR_TLS_CERT_ALTNAME_INVALID'
          ? `it was issued for ${certificateNames(e.message) || 'another name'}, not for ${host}`
          : /SELF_SIGNED/.test(code)
            ? 'it is self-signed'
            : 'it could not be verified';
    return new ImapError('tls', `the security certificate of ${host} was not accepted: ${why}`);
  }
  if (/SSL|TLS|EPROTO/i.test(code) || /wrong version number|ssl routines/i.test(e.message)) {
    return new ImapError('tls', `${host}:${port} did not start an encrypted connection (check the port: the encrypted port is usually 993)`);
  }
  return new ImapError('unreachable', `the connection to ${host}:${port} failed (${code || e.message})`);
}

/**
 * The sign-in was refused. That is reported as what it is, a refused user name or password.
 * The note about OAuth is added only for Microsoft's own cloud: an Exchange server somewhere else
 * may simply have been given a wrong password.
 */
export function refusedPassword(host: string, said: string): ImapError {
  const cloud = /(^|\.)(office365|outlook)\.com$/i.test(host) ? ' (Microsoft 365 and Outlook.com mailboxes accept only OAuth sign-in for IMAP, which JourneyGuard does not support, so they cannot be used)' : '';
  return new ImapError('login', `${host} refused the user name or password${said ? `: ${said}` : ''}${cloud}`);
}

export class ImapClient {
  capabilities = new Set<string>();
  private socket: net.Socket;
  private buf: Buffer = Buffer.alloc(0);
  private waiter: (() => void) | undefined;
  private closed: ImapError | undefined;
  private tagNo = 0;
  private readonly opts: ImapOptions;

  private constructor(socket: net.Socket, opts: ImapOptions) {
    this.socket = socket;
    this.opts = opts;
    this.wire(socket);
  }

  /** Connects, upgrades to TLS when asked, and signs in. Throws ImapError; never includes the password. */
  static async connect(opts: ImapOptions): Promise<ImapClient> {
    const socket = await openSocket(opts);
    const client = new ImapClient(socket, opts);
    try {
      const greeting = await client.readLine().catch((e: unknown) => {
        // A port that expects encryption from the first byte stays silent on a plain connection.
        if (e instanceof ImapError && e.kind === 'timeout' && opts.security !== 'tls') {
          throw new ImapError('timeout', `${opts.host}:${opts.port} did not greet (if this is the encrypted port, usually 993, set tls: true)`);
        }
        throw e;
      });
      if (/^\* BYE/i.test(greeting.text)) throw new ImapError('protocol', `the mail server refused the connection: ${greeting.text.slice(6, 160)}`);
      if (!/^\* (OK|PREAUTH)/i.test(greeting.text)) throw new ImapError('protocol', `${opts.host}:${opts.port} does not look like an IMAP mail server`);
      await client.refreshCapabilities();
      if (opts.security === 'starttls') {
        if (!client.capabilities.has('STARTTLS')) throw new ImapError('unsupported', `${opts.host} does not offer an encrypted connection on port ${opts.port} (try port 993)`);
        const r = await client.command('STARTTLS');
        if (r.status !== 'OK') throw new ImapError('tls', `${opts.host} could not start encryption: ${r.text.slice(0, 120)}`);
        await client.upgrade();
        await client.refreshCapabilities();
      }
      if (!/^\* PREAUTH/i.test(greeting.text)) await client.login();
      await client.refreshCapabilities();
      return client;
    } catch (e) {
      client.destroy();
      throw e;
    }
  }

  private wire(socket: net.Socket): void {
    socket.on('data', (chunk: Buffer) => {
      this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
      if (this.buf.length > MAX_BUFFER) this.fail(new ImapError('protocol', 'the mail server sent more data than expected'));
      this.wake();
    });
    socket.on('error', (e: NodeJS.ErrnoException) => this.fail(describeSocketError(e, this.opts.host, this.opts.port)));
    socket.on('close', () => this.fail(new ImapError('unreachable', 'the mail server closed the connection')));
  }

  private fail(e: ImapError): void {
    if (!this.closed) this.closed = e;
    this.wake();
  }

  private wake(): void {
    const w = this.waiter;
    this.waiter = undefined;
    w?.();
  }

  private destroy(): void {
    this.socket.removeAllListeners('data');
    this.socket.destroy();
  }

  /** Server text for an error message: one line, short, and never with the password in it. */
  private clean(text: string): string {
    let out = text.replace(/\s+/g, ' ').trim();
    const { user, password } = this.opts;
    if (password.length >= 4) {
      out = out.split(password).join('***');
      out = out.split(Buffer.from(`\0${user}\0${password}`, 'utf8').toString('base64')).join('***');
    }
    return out.slice(0, 160);
  }

  /** One complete response line, literals included, or undefined when more bytes are needed. */
  private take(): ImapLine | undefined {
    let pos = 0;
    let text = '';
    const literals: Buffer[] = [];
    for (;;) {
      const eol = this.buf.indexOf('\r\n', pos);
      if (eol < 0) return undefined;
      const segment = this.buf.toString('latin1', pos, eol);
      const lit = /\{(\d+)\}$/.exec(segment);
      if (!lit) {
        text += segment;
        this.buf = this.buf.subarray(eol + 2);
        return { text, literals };
      }
      const size = Number(lit[1]);
      const start = eol + 2;
      if (this.buf.length < start + size) return undefined;
      text += `${segment.slice(0, lit.index)}{}`;
      literals.push(Buffer.from(this.buf.subarray(start, start + size)));
      pos = start + size;
    }
  }

  private async readLine(): Promise<ImapLine> {
    // The monotonic clock: a clock change on the machine must not shorten or stretch the wait.
    const deadline = performance.now() + patience(this.opts);
    for (;;) {
      const line = this.take();
      if (line) return line;
      if (this.closed) throw this.closed;
      const left = deadline - performance.now();
      if (left <= 0) {
        this.destroy();
        throw new ImapError('timeout', `${this.opts.host} stopped answering`);
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        this.waiter = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  }

  /**
   * Sends one command and collects everything up to its tagged answer.
   * `continuations` are sent as synchronising literals (the server asks for each with "+").
   */
  async command(first: string, ...continuations: (string | Buffer)[]): Promise<ImapResult> {
    if (this.closed) throw this.closed;
    const tag = `J${++this.tagNo}`;
    this.socket.write(`${tag} ${first}\r\n`);
    const untagged: ImapLine[] = [];
    const queue = [...continuations];
    for (;;) {
      const line = await this.readLine();
      if (line.text.startsWith('+')) {
        const next = queue.shift();
        // Nothing left to say: cancel the exchange (RFC 3501 6.2.2) so the server answers the tag.
        this.socket.write(next === undefined ? '*\r\n' : Buffer.concat([Buffer.isBuffer(next) ? next : Buffer.from(next, 'utf8'), Buffer.from('\r\n')]));
        continue;
      }
      if (line.text.startsWith(`${tag} `)) {
        const m = /^(OK|NO|BAD)\b ?(.*)$/i.exec(line.text.slice(tag.length + 1));
        if (!m) throw new ImapError('protocol', 'the mail server sent an answer JourneyGuard does not understand');
        return { status: m[1]!.toUpperCase() as ImapResult['status'], text: m[2] ?? '', untagged };
      }
      if (/^\* BYE/i.test(line.text) && !/^LOGOUT/i.test(first)) {
        this.destroy();
        throw new ImapError('unreachable', `the mail server ended the session: ${line.text.slice(6, 160)}`);
      }
      untagged.push(line);
    }
  }

  private async refreshCapabilities(): Promise<void> {
    const r = await this.command('CAPABILITY');
    const line = r.untagged.find((l) => /^\* CAPABILITY /i.test(l.text));
    if (r.status !== 'OK' || !line) throw new ImapError('protocol', 'the mail server did not list what it supports');
    this.capabilities = new Set(line.text.slice(13).trim().toUpperCase().split(/\s+/));
  }

  private upgrade(): Promise<void> {
    // Anything already buffered was sent before encryption started and must not be trusted.
    if (this.buf.length) return Promise.reject(new ImapError('protocol', 'the mail server sent unexpected data before encryption started'));
    const plain = this.socket;
    plain.removeAllListeners('data');
    plain.removeAllListeners('error');
    plain.removeAllListeners('close');
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        plain.destroy();
        reject(new ImapError('timeout', `${this.opts.host} did not finish starting encryption`));
      }, patience(this.opts));
      const secure = tls.connect({ socket: plain, servername: net.isIP(this.opts.host) ? undefined : this.opts.host, rejectUnauthorized: this.opts.checkCertificate }, () => {
        clearTimeout(timer);
        secure.removeAllListeners('error');
        this.socket = secure;
        this.wire(secure);
        resolve();
      });
      secure.once('error', (e: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        plain.destroy();
        reject(describeSocketError(e, this.opts.host, this.opts.port));
      });
    });
  }

  private async login(): Promise<void> {
    const { user, password, host } = this.opts;
    const encrypted = this.opts.security !== 'none';
    let r: ImapResult;
    if (this.capabilities.has('AUTH=PLAIN')) {
      const token = Buffer.from(`\0${user}\0${password}`, 'utf8').toString('base64');
      r = this.capabilities.has('SASL-IR') ? await this.command(`AUTHENTICATE PLAIN ${token}`) : await this.command('AUTHENTICATE PLAIN', token);
    } else if (!this.capabilities.has('LOGINDISABLED')) {
      if (quotable(user) && quotable(password)) {
        r = await this.command(`LOGIN ${quote(user)} ${quote(password)}`);
      } else {
        const u = Buffer.from(user, 'utf8');
        const p = Buffer.from(password, 'utf8');
        r = await this.command(`LOGIN {${u.length}}`, Buffer.concat([u, Buffer.from(` {${p.length}}`)]), p);
      }
    } else {
      throw new ImapError(
        'unsupported',
        encrypted
          ? `${host} does not accept a password sign-in (it asks for a method such as OAuth, which JourneyGuard does not support)`
          : `${host} only accepts a password over an encrypted connection (set tls: true and the encrypted port, usually 993)`,
      );
    }
    if (r.status !== 'OK') {
      // The server's own words help ("Application-specific password required"); the password is cut out in case a server repeats it.
      throw refusedPassword(host, this.clean(r.text));
    }
  }

  async list(): Promise<ImapFolder[]> {
    const r = await this.command('LIST "" "*"');
    if (r.status !== 'OK') throw new ImapError('mailbox', `the mail server could not list its folders: ${r.text.slice(0, 120)}`);
    const folders: ImapFolder[] = [];
    for (const line of r.untagged) {
      const m = /^\* (?:LIST|XLIST) \(([^)]*)\) (NIL|"(?:[^"\\]|\\.)*") (.*)$/i.exec(line.text);
      if (!m) continue;
      const rest = m[3]!;
      let wire: string;
      if (rest === '{}') wire = line.literals[0]?.toString('latin1') ?? '';
      else if (rest.startsWith('"')) wire = rest.slice(1, -1).replace(/\\(.)/g, '$1');
      else wire = rest;
      const delimiter = m[2] === 'NIL' ? null : m[2]!.slice(1, -1).replace(/\\(.)/g, '$1');
      folders.push({ wire, name: decodeMailboxName(wire), flags: m[1]!.split(/\s+/).filter(Boolean), delimiter });
    }
    return folders;
  }

  /** UIDVALIDITY and UIDNEXT of a folder without opening it. */
  async status(wire: string): Promise<{ uidValidity: number; uidNext: number } | undefined> {
    const r = await this.command(`STATUS ${quote(wire)} (UIDNEXT UIDVALIDITY)`);
    if (r.status !== 'OK') return undefined;
    const line = r.untagged.find((l) => /^\* STATUS /i.test(l.text));
    const next = /UIDNEXT (\d+)/i.exec(line?.text ?? '');
    const validity = /UIDVALIDITY (\d+)/i.exec(line?.text ?? '');
    if (!next || !validity) return undefined;
    return { uidValidity: Number(validity[1]), uidNext: Number(next[1]) };
  }

  /** Opens a folder. readOnly uses EXAMINE, which changes nothing in the mailbox (not even \Recent). */
  async open(wire: string, readOnly: boolean): Promise<MailboxStatus> {
    const r = await this.command(`${readOnly ? 'EXAMINE' : 'SELECT'} ${quote(wire)}`);
    if (r.status !== 'OK') throw new ImapError('mailbox', `the folder "${decodeMailboxName(wire)}" could not be opened: ${r.text.replace(/\s+/g, ' ').slice(0, 120)}`);
    const all = r.untagged.map((l) => l.text).join('\n');
    const exists = /^\* (\d+) EXISTS/im.exec(all);
    const validity = /\[UIDVALIDITY (\d+)\]/i.exec(all);
    let next = /\[UIDNEXT (\d+)\]/i.exec(all)?.[1];
    if (next === undefined) {
      // UIDNEXT is optional in RFC 3501: fall back to the highest UID in the folder.
      const top = await this.command('UID FETCH * (UID)');
      const uids = top.untagged.map((l) => /\bUID (\d+)/i.exec(l.text)?.[1]).filter((u): u is string => !!u).map(Number);
      next = String(uids.length ? Math.max(...uids) + 1 : 1);
    }
    return { uidValidity: Number(validity?.[1] ?? 0), uidNext: Number(next), exists: Number(exists?.[1] ?? 0), readOnly: readOnly || /\[READ-ONLY\]/i.test(r.text) };
  }

  /** UIDs in the open folder that are >= from (ascending). */
  async uidsFrom(from: number): Promise<number[]> {
    const r = await this.command(`UID SEARCH UID ${from}:*`);
    if (r.status !== 'OK') throw new ImapError('mailbox', `the mail server could not search the folder: ${r.text.slice(0, 120)}`);
    const uids: number[] = [];
    for (const line of r.untagged) {
      const m = /^\* SEARCH\b(.*)$/i.exec(line.text);
      if (m) for (const n of m[1]!.trim().split(/\s+/)) if (/^\d+$/.test(n)) uids.push(Number(n));
    }
    // "n:*" always includes the newest message, even when its UID is below n.
    return [...new Set(uids)].filter((u) => u >= from).sort((a, b) => a - b);
  }

  /** UIDs of messages flagged \Deleted in the open folder. */
  async deletedUids(): Promise<number[]> {
    const r = await this.command('UID SEARCH DELETED');
    if (r.status !== 'OK') return [];
    return r.untagged.flatMap((l) => (/^\* SEARCH\b(.*)$/i.exec(l.text)?.[1] ?? '').trim().split(/\s+/).filter((n) => /^\d+$/.test(n)).map(Number));
  }

  /** The first maxBytes of a message, without marking it as read. undefined when it is gone. */
  async fetchStart(uid: number, maxBytes: number): Promise<Buffer | undefined> {
    const r = await this.command(`UID FETCH ${uid} (UID BODY.PEEK[]<0.${maxBytes}>)`);
    if (r.status !== 'OK') return undefined;
    for (const line of r.untagged) {
      if (!/^\* \d+ FETCH /i.test(line.text) || !new RegExp(`\\bUID ${uid}\\b`).test(line.text)) continue;
      if (line.literals[0]) return line.literals[0];
      const quoted = /BODY\[\](?:<\d+>)? "((?:[^"\\]|\\.)*)"/i.exec(line.text);
      if (quoted) return Buffer.from(quoted[1]!.replace(/\\(.)/g, '$1'), 'latin1');
    }
    return undefined;
  }

  /**
   * Removes exactly these messages from the open (read-write) folder.
   * Returns 'expunged', or 'flagged' when the server has no way to expunge only our message
   * without also expunging messages somebody else marked as deleted.
   */
  async remove(uids: number[], trashWire?: string): Promise<'expunged' | 'moved' | 'flagged'> {
    const set = uids.join(',');
    // Gmail keeps an expunged message in "All Mail"; moving it to the bin is its way of deleting.
    if (trashWire && this.capabilities.has('X-GM-EXT-1') && this.capabilities.has('MOVE')) {
      const moved = await this.command(`UID MOVE ${set} ${quote(trashWire)}`);
      if (moved.status === 'OK') return 'moved';
    }
    const stored = await this.command(`UID STORE ${set} +FLAGS.SILENT (\\Deleted)`);
    if (stored.status !== 'OK') throw new ImapError('mailbox', `the test message could not be deleted: ${stored.text.replace(/\s+/g, ' ').slice(0, 120)}`);
    if (this.capabilities.has('UIDPLUS') || this.capabilities.has('IMAP4REV2')) {
      const r = await this.command(`UID EXPUNGE ${set}`);
      if (r.status === 'OK') return 'expunged';
    }
    const flagged = await this.deletedUids();
    if (flagged.length && flagged.every((u) => uids.includes(u))) {
      const r = await this.command('EXPUNGE');
      if (r.status === 'OK') return 'expunged';
    }
    return 'flagged';
  }

  async logout(): Promise<void> {
    try {
      if (!this.closed) await this.command('LOGOUT');
    } catch {
      // Already gone: nothing to do.
    } finally {
      this.destroy();
    }
  }
}

function openSocket(opts: ImapOptions): Promise<net.Socket> {
  return new Promise<net.Socket>((resolve, reject) => {
    let settled = false;
    const done = (e?: ImapError, s?: net.Socket) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (e) {
        socket.destroy();
        reject(e);
      } else {
        socket.removeAllListeners('error');
        resolve(s!);
      }
    };
    const timer = setTimeout(() => done(new ImapError('unreachable', `${opts.host} did not answer on port ${opts.port}`)), patience(opts));
    const socket: net.Socket =
      opts.security === 'tls'
        ? tls.connect({ host: opts.host, port: opts.port, servername: net.isIP(opts.host) ? undefined : opts.host, rejectUnauthorized: opts.checkCertificate }, () => done(undefined, socket))
        : net.connect({ host: opts.host, port: opts.port }, () => done(undefined, socket));
    // Short question-and-answer lines: do not let the kernel hold them back.
    socket.setNoDelay(true);
    socket.once('error', (e: NodeJS.ErrnoException) => done(describeSocketError(e, opts.host, opts.port)));
  });
}

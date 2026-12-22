/**
 * A small scripted IMAP server for the tests. It keeps mailboxes in memory, records every
 * command it receives, and can be told to misbehave.
 */
import net from 'node:net';
import tls from 'node:tls';

export interface FakeMessage {
  uid: number;
  raw: Buffer;
  flags: Set<string>;
}

export interface FakeFolder {
  name: string;
  flags: string[];
  uidValidity: number;
  uidNext: number;
  messages: FakeMessage[];
}

export interface FakeOptions {
  users?: Record<string, string>;
  /** Extra capability words after sign-in, e.g. ['UIDPLUS'] or ['X-GM-EXT-1', 'MOVE']. */
  capabilities?: string[];
  authPlain?: boolean;
  saslIr?: boolean;
  loginDisabled?: boolean;
  /** Offer STARTTLS (needs key and cert). */
  starttls?: boolean;
  /** Implicit TLS on connect (needs key and cert). */
  implicitTls?: boolean;
  key?: string | Buffer;
  cert?: string | Buffer;
  greeting?: string;
  /** Leave [UIDNEXT] out of SELECT/EXAMINE answers and refuse STATUS, like a minimal RFC 3501 server. */
  omitUidNext?: boolean;
  /** Text of the NO answer to a failed sign-in. */
  loginError?: string;
  /** Called for every command; return 'drop' to cut the connection, 'hang' to stay silent, a string to answer with it instead. */
  intercept?: (command: string, server: FakeImap) => 'drop' | 'hang' | string | undefined;
}

export class FakeImap {
  readonly folders = new Map<string, FakeFolder>();
  /** Every command line received, in order (tags removed). */
  readonly log: string[] = [];
  port = 0;
  private server: net.Server | undefined;
  private readonly sockets = new Set<net.Socket>();
  readonly o: FakeOptions;

  constructor(options: FakeOptions = {}) {
    this.o = options;
    this.addFolder('INBOX');
  }

  addFolder(name: string, flags: string[] = []): FakeFolder {
    const f: FakeFolder = { name, flags, uidValidity: 1000 + this.folders.size, uidNext: 1, messages: [] };
    this.folders.set(name, f);
    return f;
  }

  deliver(folder: string, raw: string | Buffer): number {
    const f = this.folders.get(folder)!;
    const uid = f.uidNext++;
    f.messages.push({ uid, raw: Buffer.isBuffer(raw) ? raw : Buffer.from(raw.replace(/\r?\n/g, '\r\n'), 'utf8'), flags: new Set() });
    return uid;
  }

  /** Another program takes a message away. */
  take(folder: string, uid: number): void {
    const f = this.folders.get(folder)!;
    f.messages = f.messages.filter((m) => m.uid !== uid);
  }

  listen(): Promise<number> {
    const onConn = (socket: net.Socket) => this.session(socket);
    this.server = this.o.implicitTls ? tls.createServer({ key: this.o.key, cert: this.o.cert }, onConn) : net.createServer(onConn);
    return new Promise((resolve) => {
      this.server!.listen(0, '127.0.0.1', () => {
        this.port = (this.server!.address() as net.AddressInfo).port;
        resolve(this.port);
      });
    });
  }

  close(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    return new Promise((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
  }

  private caps(authed: boolean, secure: boolean): string {
    const words = ['IMAP4rev1'];
    if (!authed) {
      if (this.o.starttls && !secure) words.push('STARTTLS');
      if (this.o.loginDisabled) words.push('LOGINDISABLED');
      if (this.o.authPlain) words.push('AUTH=PLAIN');
      if (this.o.saslIr) words.push('SASL-IR');
    } else {
      words.push(...(this.o.capabilities ?? []));
    }
    return words.join(' ');
  }

  private session(first: net.Socket): void {
    let socket = first;
    let secure = !!this.o.implicitTls;
    let authed = false;
    let selected: FakeFolder | undefined;
    let readOnly = true;
    let buf = Buffer.alloc(0);
    // What the next raw line is for: a pending literal or an AUTHENTICATE answer.
    let pending: ((line: string) => void) | undefined;
    this.sockets.add(socket);
    socket.setNoDelay(true);
    const send = (line: string) => socket.write(`${line}\r\n`);
    const users = this.o.users ?? { 'info@shop.test': 'secret' };
    const signIn = (tag: string, user: string, pass: string) => {
      if (users[user] !== undefined && users[user] === pass) {
        authed = true;
        send(`${tag} OK Logged in`);
      } else send(`${tag} NO ${this.o.loginError ?? '[AUTHENTICATIONFAILED] Authentication failed.'}`);
    };
    const unquote = (s: string) => (s.startsWith('"') ? s.slice(1, -1).replace(/\\(.)/g, '$1') : s);

    const handle = (line: string) => {
      if (pending) {
        const p = pending;
        pending = undefined;
        p(line);
        return;
      }
      const sp = line.indexOf(' ');
      const tag = line.slice(0, sp);
      const rest = line.slice(sp + 1);
      this.log.push(rest);
      const hook = this.o.intercept?.(rest, this);
      if (hook === 'drop') {
        socket.destroy();
        return;
      }
      if (hook === 'hang') return;
      if (typeof hook === 'string') {
        send(`${tag} ${hook}`);
        return;
      }
      const upper = rest.toUpperCase();
      if (upper === 'CAPABILITY') {
        send(`* CAPABILITY ${this.caps(authed, secure)}`);
        send(`${tag} OK done`);
      } else if (upper === 'NOOP') {
        send(`${tag} OK done`);
      } else if (upper === 'LOGOUT') {
        send('* BYE bye');
        send(`${tag} OK done`);
        socket.end();
      } else if (upper === 'STARTTLS' && this.o.starttls && !secure) {
        send(`${tag} OK begin TLS`);
        const plain = socket;
        plain.removeAllListeners('data');
        const upgraded = new tls.TLSSocket(plain, { isServer: true, key: this.o.key, cert: this.o.cert });
        secure = true;
        socket = upgraded;
        this.sockets.add(upgraded);
        upgraded.on('data', onData);
        upgraded.on('error', () => undefined);
      } else if (upper.startsWith('LOGIN ')) {
        if (this.o.loginDisabled) return void send(`${tag} NO [PRIVACYREQUIRED] LOGIN is disabled`);
        const lit = /^LOGIN \{(\d+)\}$/i.exec(rest);
        if (lit) {
          // Synchronising literals: user, then " {n}", then password.
          send('+ go on');
          pending = (userLine) => {
            const m = /^(.*) \{(\d+)\}$/.exec(userLine);
            send('+ go on');
            pending = (pass) => signIn(tag, m ? m[1]! : userLine, pass);
          };
          return;
        }
        const m = /^LOGIN ("(?:[^"\\]|\\.)*"|\S+) ("(?:[^"\\]|\\.)*"|\S+)$/i.exec(rest);
        if (!m) return void send(`${tag} BAD parse error`);
        signIn(tag, unquote(m[1]!), unquote(m[2]!));
      } else if (upper.startsWith('AUTHENTICATE PLAIN')) {
        if (!this.o.authPlain) return void send(`${tag} NO unsupported mechanism`);
        const check = (b64: string) => {
          const [, user, pass] = Buffer.from(b64, 'base64').toString('utf8').split('\0');
          signIn(tag, user ?? '', pass ?? '');
        };
        const initial = rest.slice('AUTHENTICATE PLAIN'.length).trim();
        if (initial) check(initial);
        else {
          send('+ ');
          pending = check;
        }
      } else if (!authed) {
        send(`${tag} NO sign in first`);
      } else if (upper.startsWith('LIST ')) {
        for (const f of this.folders.values()) send(`* LIST (${['\\HasNoChildren', ...f.flags].join(' ')}) "/" ${/^[A-Za-z0-9]+$/.test(f.name) ? f.name : `"${f.name}"`}`);
        send(`${tag} OK done`);
      } else if (upper.startsWith('STATUS ')) {
        const m = /^STATUS ("(?:[^"\\]|\\.)*"|\S+) /i.exec(rest);
        const f = m && this.folders.get(unquote(m[1]!));
        if (!f || this.o.omitUidNext) return void send(`${tag} NO no such mailbox`);
        send(`* STATUS "${f.name}" (UIDNEXT ${f.uidNext} UIDVALIDITY ${f.uidValidity})`);
        send(`${tag} OK done`);
      } else if (upper.startsWith('SELECT ') || upper.startsWith('EXAMINE ')) {
        const f = this.folders.get(unquote(rest.slice(rest.indexOf(' ') + 1)));
        if (!f) return void send(`${tag} NO [NONEXISTENT] no such mailbox`);
        selected = f;
        readOnly = upper.startsWith('EXAMINE');
        send(`* ${f.messages.length} EXISTS`);
        send(`* OK [UIDVALIDITY ${f.uidValidity}] ok`);
        if (!this.o.omitUidNext) send(`* OK [UIDNEXT ${f.uidNext}] ok`);
        send(`${tag} OK [${readOnly ? 'READ-ONLY' : 'READ-WRITE'}] done`);
      } else if (!selected) {
        send(`${tag} BAD no mailbox selected`);
      } else if (upper.startsWith('UID SEARCH UID ')) {
        const from = Number(/UID SEARCH UID (\d+):\*/i.exec(rest)?.[1] ?? 1);
        const top = selected.messages.length ? Math.max(...selected.messages.map((m) => m.uid)) : 0;
        // Like a real server: "n:*" matches the newest message even when its UID is below n.
        const hits = selected.messages.filter((m) => m.uid >= Math.min(from, top)).map((m) => m.uid);
        send(`* SEARCH${hits.length ? ` ${hits.join(' ')}` : ''}`);
        send(`${tag} OK done`);
      } else if (upper === 'UID SEARCH DELETED') {
        const hits = selected.messages.filter((m) => m.flags.has('\\Deleted')).map((m) => m.uid);
        send(`* SEARCH${hits.length ? ` ${hits.join(' ')}` : ''}`);
        send(`${tag} OK done`);
      } else if (upper === 'UID FETCH * (UID)') {
        const top = selected.messages[selected.messages.length - 1];
        if (top) send(`* ${selected.messages.length} FETCH (UID ${top.uid})`);
        send(`${tag} OK done`);
      } else if (upper.startsWith('UID FETCH ')) {
        const m = /^UID FETCH (\d+) \(UID BODY\.PEEK\[\]<0\.(\d+)>\)$/i.exec(rest);
        if (!m) return void send(`${tag} BAD unsupported fetch`);
        const idx = selected.messages.findIndex((x) => x.uid === Number(m[1]));
        if (idx >= 0) {
          const part = selected.messages[idx]!.raw.subarray(0, Number(m[2]));
          socket.write(`* ${idx + 1} FETCH (UID ${m[1]} BODY[]<0> {${part.length}}\r\n`);
          socket.write(part);
          socket.write(')\r\n');
        }
        send(`${tag} OK done`);
      } else if (upper.startsWith('UID STORE ')) {
        if (readOnly) return void send(`${tag} NO mailbox is read-only`);
        const m = /^UID STORE ([\d,]+) \+FLAGS\.SILENT \(([^)]*)\)$/i.exec(rest);
        if (!m) return void send(`${tag} BAD unsupported store`);
        const uids = m[1]!.split(',').map(Number);
        for (const msg of selected.messages) if (uids.includes(msg.uid)) for (const fl of m[2]!.split(' ')) msg.flags.add(fl);
        send(`${tag} OK done`);
      } else if (upper.startsWith('UID EXPUNGE ')) {
        if (!(this.o.capabilities ?? []).includes('UIDPLUS')) return void send(`${tag} BAD unknown command`);
        const uids = rest.slice(12).split(',').map(Number);
        selected.messages = selected.messages.filter((x) => !(uids.includes(x.uid) && x.flags.has('\\Deleted')));
        send(`${tag} OK done`);
      } else if (upper === 'EXPUNGE') {
        selected.messages = selected.messages.filter((x) => !x.flags.has('\\Deleted'));
        send(`${tag} OK done`);
      } else if (upper.startsWith('UID MOVE ')) {
        const m = /^UID MOVE ([\d,]+) ("(?:[^"\\]|\\.)*"|\S+)$/i.exec(rest);
        const target = m && this.folders.get(unquote(m[2]!));
        if (!m || !target) return void send(`${tag} NO [TRYCREATE] no such mailbox`);
        const uids = m[1]!.split(',').map(Number);
        for (const msg of selected.messages.filter((x) => uids.includes(x.uid))) target.messages.push({ ...msg, uid: target.uidNext++ });
        selected.messages = selected.messages.filter((x) => !uids.includes(x.uid));
        send(`${tag} OK done`);
      } else {
        send(`${tag} BAD unknown command`);
      }
    };

    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        const eol = buf.indexOf('\r\n');
        if (eol < 0) return;
        const line = buf.toString('utf8', 0, eol);
        buf = buf.subarray(eol + 2);
        handle(line);
      }
    };
    socket.on('data', onData);
    socket.on('error', () => undefined);
    socket.on('close', () => this.sockets.delete(socket));
    send(this.o.greeting ?? `* OK [CAPABILITY ${this.caps(false, secure)}] fake IMAP ready`);
  }
}

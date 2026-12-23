/**
 * Reads the HTML of a page that was asked for without the browser. Such a page can be megabytes long, cut
 * off anywhere, or made to do harm, and while an expression runs over it nothing else does: no time limit
 * works and no other site is checked. So everything here goes over the text once, from start to end, and
 * expressions that look for a tag "up to its >" are not written anywhere else.
 */

export interface Tag {
  /** Lower case; "/select" for a closing tag. */
  name: string;
  /** Where the tag begins, and the place of the ">" (or of whatever ended a tag that was never closed). */
  at: number;
  end: number;
  /** From the "<" up to, but not including, the ">". */
  text: string;
}

const stop = /[<>"']/g;
/** The place where a tag ends: its ">", or the "<" of the next one. Both may stand inside a quoted value. */
function endOfTag(html: string, from: number): number {
  stop.lastIndex = from;
  for (let m = stop.exec(html); m; m = stop.exec(html)) {
    if (m[0] === '<' || m[0] === '>') return m.index;
    // A quotation mark anywhere else is a mistake in the page and holds nothing.
    const close = html[m.index - 1] === '=' ? html.indexOf(m[0], m.index + 1) : -1;
    if (close >= 0) stop.lastIndex = close + 1;
  }
  return html.length;
}

/** Every tag with one of these names, in page order. */
export function* tags(html: string, ...names: string[]): Generator<Tag> {
  const start = new RegExp(`<(${names.join('|')})(?=[\\s/>])`, 'gi');
  for (let m = start.exec(html); m; m = start.exec(html)) {
    const end = endOfTag(html, start.lastIndex);
    start.lastIndex = end;
    yield { name: m[1]!.toLowerCase(), at: m.index, end, text: html.slice(m.index, end) };
  }
}

/** The attributes of a tag as they are written, names in lower case. One without a value is there as "". */
export function attributes(tag: string): Record<string, string | undefined> {
  const found: Record<string, string | undefined> = Object.create(null) as Record<string, string | undefined>;
  // Most tags have none, and a page can have a million of them.
  if (!/\s\S/.test(tag)) return found;
  for (const [, name, double, single, bare] of tag.replace(/^<\/?[\w-]*/, '').matchAll(/([^\s=<>"'/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g)) {
    found[name!.toLowerCase()] ??= double ?? single ?? bare ?? '';
  }
  return found;
}

export function findTag(html: string, name: string, wanted: (attrs: Record<string, string | undefined>) => boolean): Tag | undefined {
  for (const tag of tags(html, name)) if (wanted(attributes(tag.text))) return tag;
  return undefined;
}

/** Says where the first such tag begins, or -1: for finishedByServer() and assertFinished(). */
export const tagPlace = (name: string, wanted: (attrs: Record<string, string | undefined>) => boolean) => (html: string): number => findTag(html, name, wanted)?.at ?? -1;

/** Whether a class attribute has this name in it. */
export const hasClass = (value: string | undefined, name: string): boolean => (value ?? '').split(/\s+/).includes(name);

/** What stands between the tags. */
export const withoutTags = (html: string, instead = ''): string => html.replace(/<[^<>]*>/g, instead);

/** The page without the elements of these names and what is in them. One that is never closed stays. */
export function without(html: string, ...names: string[]): string {
  const neverClosed = new Set<string>();
  let left = '';
  let from = 0;
  for (const tag of tags(html, ...names)) {
    if (tag.at < from || neverClosed.has(tag.name)) continue;
    const close = new RegExp(`</${tag.name}\\s*>`, 'gi');
    close.lastIndex = tag.end;
    if (!close.test(html)) neverClosed.add(tag.name);
    else {
      left += html.slice(from, tag.at);
      from = close.lastIndex;
    }
  }
  return left + html.slice(from);
}

/** Every element of this name that is closed again, with its tags. */
export function elements(html: string, name: string): string[] {
  const found: string[] = [];
  let open: number | undefined;
  for (const tag of tags(html, name, `/${name}`)) {
    if (tag.name === name) open ??= tag.at;
    else if (open !== undefined) {
      found.push(html.slice(open, tag.end + 1));
      open = undefined;
    }
  }
  return found;
}

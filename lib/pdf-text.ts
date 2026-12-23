// Reads the text of a script PDF (CLAUDE.md §21). Free and private: runs in the owner's browser (or Node in tests), with no
// package and no upload. Handles what script PDFs use: compressed or plain streams, object streams, merged files, the
// standard fonts, and embedded fonts that carry a Unicode map. A scanned (picture) PDF has no text and is refused.

/** One printed line, top to bottom. */
export interface PdfLine {
  page: number;
  text: string;
  /** Font size of its largest text. */
  size: number;
}

export class PdfError extends Error {}

type Obj = null | boolean | number | string | Name | Ref | Str | Obj[] | Dict;
class Name {
  readonly name: string;
  constructor(name: string) {
    this.name = name;
  }
}
class Ref {
  readonly id: number;
  constructor(id: number) {
    this.id = id;
  }
}
class Str {
  readonly bytes: string;
  constructor(bytes: string) {
    this.bytes = bytes;
  }
}
/** A bare word: an operator in a page's content. */
type Dict = { [key: string]: Obj };
interface Stored {
  value: Obj;
  /** Raw stream bytes, still encoded. */
  stream?: string;
}

const isDict = (v: Obj | undefined): v is Dict => typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Name) && !(v instanceof Ref) && !(v instanceof Str);
const SPACE = /[\0\t\n\f\r ]/;
const DELIM = /[()<>[\]{}/%]/;

/** Reads PDF values one after another from text where each character is one byte. */
class Reader {
  pos: number;
  readonly s: string;
  constructor(s: string, pos = 0) {
    this.s = s;
    this.pos = pos;
  }
  skip(): void {
    for (;;) {
      while (this.pos < this.s.length && SPACE.test(this.s[this.pos]!)) this.pos++;
      if (this.s[this.pos] !== "%") return;
      while (this.pos < this.s.length && !/[\r\n]/.test(this.s[this.pos]!)) this.pos++;
    }
  }
  /** The next value; a bare word comes back as a string; undefined at the end or at a closing bracket. */
  next(refs = true): Obj | undefined {
    this.skip();
    const { s } = this;
    const c = s[this.pos];
    if (c === undefined) return undefined;
    if (c === "/") {
      let e = this.pos + 1;
      while (e < s.length && !SPACE.test(s[e]!) && !DELIM.test(s[e]!)) e++;
      const name = s.slice(this.pos + 1, e).replace(/#([0-9a-f]{2})/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));
      this.pos = e;
      return new Name(name);
    }
    if (c === "(") return this.literal();
    if (c === "<" && s[this.pos + 1] === "<") {
      this.pos += 2;
      const d: Dict = {};
      for (;;) {
        this.skip();
        if (this.pos >= s.length) return d;
        if (s.startsWith(">>", this.pos)) {
          this.pos += 2;
          return d;
        }
        const key = this.next(refs);
        const value = this.next(refs);
        if (key === undefined || value === undefined) {
          this.pos++;
          continue;
        }
        if (key instanceof Name) d[key.name] = value;
      }
    }
    if (c === "<") {
      const e = s.indexOf(">", this.pos);
      const hex = s.slice(this.pos + 1, e < 0 ? s.length : e).replace(/[^0-9a-f]/gi, "");
      this.pos = e < 0 ? s.length : e + 1;
      return new Str((hex.length % 2 ? `${hex}0` : hex).replace(/../g, (h) => String.fromCharCode(parseInt(h, 16))));
    }
    if (c === "[") {
      this.pos++;
      const list: Obj[] = [];
      for (;;) {
        this.skip();
        if (this.pos >= s.length) return list;
        if (s[this.pos] === "]") {
          this.pos++;
          return list;
        }
        const v = this.next(refs);
        if (v === undefined) this.pos++;
        else list.push(v);
      }
    }
    if (DELIM.test(c)) return undefined;
    if (refs) {
      const r = /^(\d+)[\0\t\n\f\r ]+\d+[\0\t\n\f\r ]+R(?![\w])/.exec(s.slice(this.pos, this.pos + 40));
      if (r) {
        this.pos += r[0].length;
        return new Ref(Number(r[1]));
      }
    }
    let e = this.pos;
    while (e < s.length && !SPACE.test(s[e]!) && !DELIM.test(s[e]!)) e++;
    const word = s.slice(this.pos, e);
    this.pos = e;
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) return Number(word);
    return word === "true" ? true : word === "false" ? false : word === "null" ? null : word;
  }
  private literal(): Str {
    const { s } = this;
    let out = "";
    let depth = 1;
    let i = this.pos + 1;
    for (; i < s.length; i++) {
      const c = s[i]!;
      if (c === "\\") {
        const n = s[++i] ?? "";
        const oct = /^[0-7]{1,3}/.exec(s.slice(i, i + 3));
        if (oct) {
          out += String.fromCharCode(parseInt(oct[0], 8) & 255);
          i += oct[0].length - 1;
        } else if (n === "\r") {
          if (s[i + 1] === "\n") i++;
        } else if (n !== "\n") out += ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" } as Record<string, string>)[n] ?? n;
        continue;
      }
      if (c === "(") depth++;
      else if (c === ")" && --depth === 0) break;
      out += c;
    }
    this.pos = i + 1;
    return new Str(out);
  }
}

function toBinary(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 32_768) s += String.fromCharCode(...bytes.subarray(i, i + 32_768));
  return s;
}
function toBytes(s: string): Uint8Array<ArrayBuffer> {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
}

/** Unpacks zlib data; bytes after its end (common in PDFs) are ignored. */
async function inflate(data: string): Promise<string> {
  const ds = new DecompressionStream("deflate");
  const writer = ds.writable.getWriter();
  writer.write(toBytes(data)).catch(() => {});
  writer.close().catch(() => {});
  const reader = ds.readable.getReader();
  let out = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      out += toBinary(value);
    }
  } catch {
    if (!out) throw new PdfError("Part of this PDF is damaged.");
  }
  return out;
}

function ascii85(text: string): string {
  const s = text.replace(/^\s*<~/, "").replace(/~>[\s\S]*$/, "").replace(/\s+/g, "");
  let out = "";
  for (let i = 0; i < s.length; ) {
    if (s[i] === "z") {
      out += "\0\0\0\0";
      i++;
      continue;
    }
    const part = s.slice(i, i + 5);
    i += 5;
    let n = 0;
    for (const c of part.padEnd(5, "u")) n = n * 85 + (c.charCodeAt(0) - 33);
    out += String.fromCharCode((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255).slice(0, part.length - 1);
  }
  return out;
}

class Pdf {
  private readonly objects = new Map<number, Stored>();
  private trailer: Dict = {};

  static async open(bytes: Uint8Array): Promise<Pdf> {
    const pdf = new Pdf();
    const s = toBinary(bytes);
    if (!s.slice(0, 1024).includes("%PDF-")) throw new PdfError("This file is not a PDF.");
    await pdf.load(s);
    return pdf;
  }

  /** Every "N 0 obj" in the file; a later copy of an object replaces an earlier one, as in an updated PDF. */
  private async load(s: string): Promise<void> {
    const head = /(\d+)[\0\t\n\f\r ]+\d+[\0\t\n\f\r ]+obj(?![a-z])|\btrailer\b/g;
    const packed: Stored[] = [];
    for (let m = head.exec(s); m; m = head.exec(s)) {
      const r = new Reader(s, m.index + m[0].length);
      const value = r.next() ?? null;
      if (!m[1]) {
        if (isDict(value)) this.trailer = { ...this.trailer, ...value };
        continue;
      }
      const stored: Stored = { value };
      r.skip();
      if (isDict(value) && s.startsWith("stream", r.pos)) {
        let from = r.pos + 6;
        if (s[from] === "\r") from++;
        if (s[from] === "\n") from++;
        const len = value.Length;
        let to = typeof len === "number" && /^\s*endstream/.test(s.slice(from + len, from + len + 20)) ? from + len : s.indexOf("endstream", from);
        if (to < 0) to = s.length;
        stored.stream = s.slice(from, to);
        r.pos = to;
        const type = value.Type instanceof Name ? value.Type.name : "";
        if (type === "ObjStm") packed.push(stored);
        if (type === "XRef") this.trailer = { ...this.trailer, ...value };
      }
      this.objects.set(Number(m[1]), stored);
      head.lastIndex = Math.max(r.pos, head.lastIndex);
    }
    if (this.trailer.Encrypt) throw new PdfError("This PDF is protected with a password. Export it again without protection.");
    for (const p of packed) {
      const d = p.value as Dict;
      const text = await this.decode(p);
      const first = Number(this.get(d.First) ?? 0);
      const heads = text.slice(0, first).trim().split(/\s+/).map(Number);
      for (let i = 0; i + 1 < heads.length; i += 2) {
        if (!this.objects.has(heads[i]!)) this.objects.set(heads[i]!, { value: new Reader(text, first + heads[i + 1]!).next() ?? null });
      }
    }
  }

  get(v: Obj | undefined): Obj | undefined {
    let x = v;
    for (let n = 0; x instanceof Ref && n < 20; n++) x = this.objects.get(x.id)?.value;
    return x;
  }
  dict(v: Obj | undefined): Dict {
    const x = this.get(v);
    return isDict(x) ? x : {};
  }

  async decode(o: Stored): Promise<string> {
    let data = o.stream ?? "";
    const filter = this.get((o.value as Dict).Filter);
    for (const f of (Array.isArray(filter) ? filter : filter ? [filter] : []).map((x) => this.get(x))) {
      const name = f instanceof Name ? f.name : "";
      if (name === "FlateDecode" || name === "Fl") data = await inflate(data);
      else if (name === "ASCII85Decode" || name === "A85") data = ascii85(data);
      else if (name === "ASCIIHexDecode" || name === "AHx") data = (new Reader(`<${data.replace(/>[\s\S]*$/, "")}>`).next() as Str).bytes;
      else throw new PdfError(`This PDF uses a compression that can't be read here (${name}).`);
    }
    return data;
  }
  async stream(v: Obj | undefined): Promise<string> {
    if (Array.isArray(v)) return (await Promise.all(v.map((x) => this.stream(x)))).join("\n");
    if (!(v instanceof Ref)) return "";
    const o = this.objects.get(v.id);
    if (o && Array.isArray(o.value)) return this.stream(o.value);
    return o?.stream === undefined ? "" : this.decode(o);
  }

  pages(): Dict[] {
    const out: Dict[] = [];
    const seen = new Set<Obj>();
    const walk = (v: Obj | undefined, inherited: Dict) => {
      const d = this.dict(v);
      if (seen.has(d)) return;
      seen.add(d);
      const own = { ...inherited, ...(d.Resources !== undefined ? { Resources: d.Resources } : {}) };
      const kids = this.get(d.Kids);
      if (Array.isArray(kids)) for (const k of kids) walk(k, own);
      else if (d.Contents !== undefined) out.push({ ...own, ...d });
    };
    let root = this.dict(this.trailer.Root);
    if (root.Pages === undefined) root = [...this.objects.values()].map((o) => o.value).find((v): v is Dict => isDict(v) && v.Type instanceof Name && v.Type.name === "Catalog") ?? {};
    walk(root.Pages, {});
    return out;
  }
}

interface Font {
  text: (bytes: string) => string;
  /** Width in 1/1000 of the font size. */
  width: (bytes: string) => number;
}

const cp1252 = new TextDecoder("windows-1252");

/** A font's "code → text" map (ToUnicode). */
function unicodeMap(cmap: string): { map: Map<string, string>; bytes: number } {
  const map = new Map<string, string>();
  const utf16 = (b: string) => b.replace(/([\s\S])([\s\S])/g, (_m, h: string, l: string) => String.fromCharCode(h.charCodeAt(0) * 256 + l.charCodeAt(0)));
  const code = (b: string) => [...b].reduce((n, c) => n * 256 + c.charCodeAt(0), 0);
  const bytesOf = (n: number, len: number) => Array.from({ length: len }, (_, i) => String.fromCharCode((n >> (8 * (len - 1 - i))) & 255)).join("");
  let width = 1;
  for (const [, kind, body] of cmap.matchAll(/begin(bfchar|bfrange|codespacerange)([\s\S]*?)end\1/g)) {
    const r = new Reader(body!);
    for (let a = r.next(); a !== undefined; a = r.next()) {
      const b = r.next();
      if (!(a instanceof Str) || b === undefined) break;
      if (kind === "codespacerange") {
        width = Math.max(width, a.bytes.length);
        continue;
      }
      if (kind === "bfchar") {
        if (b instanceof Str) map.set(a.bytes, utf16(b.bytes));
        continue;
      }
      const to = r.next();
      if (!(b instanceof Str)) break;
      const [lo, hi] = [code(a.bytes), code(b.bytes)];
      for (let c = lo; c <= hi && c - lo < 65_536; c++) {
        const item = Array.isArray(to) ? to[c - lo] : to;
        if (!(item instanceof Str)) continue;
        const text = utf16(item.bytes);
        map.set(bytesOf(c, a.bytes.length), Array.isArray(to) ? text : text.slice(0, -1) + String.fromCharCode(text.charCodeAt(text.length - 1) + c - lo));
      }
    }
  }
  return { map, bytes: width };
}

async function readFont(pdf: Pdf, ref: Obj | undefined): Promise<Font> {
  const d = pdf.dict(ref);
  const type0 = d.Subtype instanceof Name && d.Subtype.name === "Type0";
  const size = type0 ? 2 : 1;
  const cmap = d.ToUnicode !== undefined ? unicodeMap(await pdf.stream(d.ToUnicode)) : null;
  const codes = (b: string) => b.match(new RegExp(`[\\s\\S]{1,${size}}`, "g")) ?? [];
  const widths = pdf.get(d.Widths);
  const first = Number(pdf.get(d.FirstChar) ?? 0);
  return {
    text: (b) => (cmap ? codes(b).map((c) => cmap.map.get(c) ?? (type0 ? "" : cp1252.decode(toBytes(c)))).join("") : type0 ? "" : cp1252.decode(toBytes(b))),
    width: (b) => codes(b).reduce((n, c) => {
      const w = Array.isArray(widths) ? pdf.get(widths[c.charCodeAt(0) - first]) : undefined;
      return n + (typeof w === "number" ? w : /[iljtfr.,;:'! ]/.test(c) ? 278 : /[mwMW]/.test(c) ? 830 : /[A-Z]/.test(c) ? 680 : 530);
    }, 0),
  };
}

type Matrix = [number, number, number, number, number, number];
const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
];

interface Piece {
  x: number;
  y: number;
  endX: number;
  size: number;
  text: string;
}

async function pagePieces(pdf: Pdf, page: Dict, fonts: Map<Obj, Font>): Promise<Piece[]> {
  const pageFonts = pdf.dict(pdf.dict(page.Resources).Font);
  const byName = new Map<string, Font>();
  for (const [name, ref] of Object.entries(pageFonts)) {
    const key = ref instanceof Ref ? pdf.get(ref)! : ref;
    if (!fonts.has(key)) fonts.set(key, await readFont(pdf, ref));
    byName.set(name, fonts.get(key)!);
  }
  const r = new Reader(await pdf.stream(page.Contents));
  const out: Piece[] = [];
  let ctm: Matrix = [1, 0, 0, 1, 0, 0];
  const saved: Matrix[] = [];
  let tm: Matrix = [1, 0, 0, 1, 0, 0];
  let line: Matrix = tm;
  let [size, lead, charSp, wordSp, scale] = [0, 0, 0, 0, 1];
  let font: Font | null = null;
  let args: Obj[] = [];
  const num = (i: number) => (typeof args[i] === "number" ? (args[i] as number) : 0);
  const newLine = (x: number, y: number) => {
    line = times([1, 0, 0, 1, x, y], line);
    tm = line;
  };
  const show = (b: string) => {
    if (!font) return;
    const text = font.text(b);
    const at = times(tm, ctm);
    const adv = ((font.width(b) / 1000) * size + b.length * charSp + (b.split(" ").length - 1) * wordSp) * scale;
    tm = times([1, 0, 0, 1, adv, 0], tm);
    if (text) out.push({ x: at[4], y: at[5], endX: times(tm, ctm)[4], size: Math.abs(size * at[3]) || Math.abs(size * at[1]), text });
  };
  for (;;) {
    const v = r.next(false);
    if (v === undefined) {
      if (r.pos >= r.s.length) break;
      r.pos++;
      continue;
    }
    if (typeof v !== "string") {
      args.push(v);
      continue;
    }
    if (v === "q") saved.push(ctm);
    else if (v === "Q") ctm = saved.pop() ?? ctm;
    else if (v === "cm") ctm = times([num(0), num(1), num(2), num(3), num(4), num(5)], ctm);
    else if (v === "BT") tm = line = [1, 0, 0, 1, 0, 0];
    else if (v === "Tf") {
      font = args[0] instanceof Name ? (byName.get(args[0].name) ?? null) : null;
      size = num(1);
    } else if (v === "Tm") tm = line = [num(0), num(1), num(2), num(3), num(4), num(5)];
    else if (v === "Td") newLine(num(0), num(1));
    else if (v === "TD") {
      lead = -num(1);
      newLine(num(0), num(1));
    } else if (v === "TL") lead = num(0);
    else if (v === "Tc") charSp = num(0);
    else if (v === "Tw") wordSp = num(0);
    else if (v === "Tz") scale = num(0) / 100;
    else if (v === "T*") newLine(0, -lead);
    else if (v === "Tj" && args[0] instanceof Str) show(args[0].bytes);
    else if (v === "'" || v === '"') {
      newLine(0, -lead);
      const t = args.at(-1);
      if (t instanceof Str) show(t.bytes);
    } else if (v === "TJ" && Array.isArray(args[0])) {
      for (const t of args[0]) {
        if (t instanceof Str) show(t.bytes);
        else if (typeof t === "number") tm = times([1, 0, 0, 1, (-t / 1000) * size * scale, 0], tm);
      }
    } else if (v === "ID") {
      const e = r.s.indexOf("EI", r.pos); // an inline picture: skipped
      r.pos = e < 0 ? r.s.length : e + 2;
    }
    args = [];
  }
  return out;
}

/** Joins the pieces printed at the same height into lines, top to bottom. */
function toLines(pieces: readonly Piece[], page: number): PdfLine[] {
  const rows: { y: number; pieces: Piece[] }[] = [];
  for (const p of pieces) {
    const row = rows.findLast((r) => Math.abs(r.y - p.y) < Math.max(2, p.size * 0.3));
    if (row) row.pieces.push(p);
    else rows.push({ y: p.y, pieces: [p] });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.flatMap(({ pieces: list }) => {
    const sorted = list.map((p, i) => ({ p, i })).sort((a, b) => (Math.abs(a.p.x - b.p.x) < 0.01 ? a.i - b.i : a.p.x - b.p.x)).map((x) => x.p);
    let text = "";
    let end = -Infinity;
    for (const p of sorted) {
      if (text && !text.endsWith(" ") && !p.text.startsWith(" ") && p.x - end > p.size * 0.2) text += " ";
      text += p.text;
      end = p.endX;
    }
    const clean = text.replace(/[\u00a0\s]+/g, " ").trim();
    return clean ? [{ page, text: clean, size: Math.max(...sorted.map((p) => p.size)) }] : [];
  });
}

/** Every printed line of a PDF, page by page. */
export async function pdfLines(bytes: Uint8Array, onPage?: (page: number, pages: number) => void): Promise<PdfLine[]> {
  const pdf = await Pdf.open(bytes);
  const pages = pdf.pages();
  if (pages.length === 0) throw new PdfError("No pages could be read in this PDF.");
  const fonts = new Map<Obj, Font>();
  const out: PdfLine[] = [];
  for (const [i, page] of pages.entries()) {
    out.push(...toLines(await pagePieces(pdf, page, fonts), i + 1));
    if (i % 20 === 19) onPage?.(i + 1, pages.length);
  }
  if (out.length === 0) throw new PdfError("This PDF has no text (it looks like a scan or a picture). Export it as a text PDF.");
  return out;
}

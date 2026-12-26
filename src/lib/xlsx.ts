/**
 * Reads the first sheet of an Excel .xlsx file into rows keyed by the header row, in the browser or
 * Node, with no library: an .xlsx is a zip of XML files. Handles text, numbers, true/false and
 * formulas' saved values. Dates come back as Excel's day numbers; old .xls files are not supported.
 */

type Entry = { name: string; method: number; size: number; offset: number };

const MAX_UNZIPPED = 60_000_000;

function entries(buf: Uint8Array): Entry[] {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("not a zip");
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const out: Entry[] = [];
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || v.getUint32(p, true) !== 0x02014b50) throw new Error("bad zip directory");
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extra = v.getUint16(p + 30, true);
    const comment = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    out.push({ name, method, size, offset: local });
    p += 46 + nameLen + extra + comment;
  }
  return out;
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_UNZIPPED) throw new Error("file too large");
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const x of parts) {
    out.set(x, o);
    o += x.length;
  }
  return out;
}

async function readFile(buf: Uint8Array, list: Entry[], name: string): Promise<string | null> {
  const e = list.find((x) => x.name === name);
  if (!e) return null;
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (v.getUint32(e.offset, true) !== 0x04034b50) throw new Error("bad zip entry");
  const start = e.offset + 30 + v.getUint16(e.offset + 26, true) + v.getUint16(e.offset + 28, true);
  const raw = buf.subarray(start, start + e.size);
  const bytes = e.method === 0 ? raw : e.method === 8 ? await inflate(raw) : null;
  if (!bytes) throw new Error("unsupported compression");
  return new TextDecoder().decode(bytes);
}

const unescape = (s: string) =>
  s.replace(/&(lt|gt|quot|apos|amp|#x[0-9a-f]+|#\d+);/gi, (_, k: string) => {
    const l = k.toLowerCase();
    if (l === "lt") return "<";
    if (l === "gt") return ">";
    if (l === "quot") return '"';
    if (l === "apos") return "'";
    if (l === "amp") return "&";
    const code = l.startsWith("#x") ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : "";
  });

/** All the text runs inside one <si> or <is> element. */
const textOf = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unescape(m[1])).join("");

const colIndex = (ref: string) => {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? "A";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

/** Numbers Excel stores like 9.81e9 or 98110000.000001 come back as plain digits. */
function numberText(v: string) {
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  if (Number.isInteger(n)) return Math.abs(n) >= 1e21 ? v : BigInt(n).toString();
  return String(Math.round(n * 1e9) / 1e9);
}

export async function readXlsx(data: ArrayBuffer): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  const buf = new Uint8Array(data);
  const list = entries(buf);
  const wb = await readFile(buf, list, "xl/workbook.xml");
  if (!wb) throw new Error("not an Excel workbook");
  // First sheet in the workbook's own order.
  const firstId = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(wb)?.[1];
  const rels = (await readFile(buf, list, "xl/_rels/workbook.xml.rels")) ?? "";
  let target = firstId ? new RegExp(`<Relationship\\b[^>]*Id="${firstId}"[^>]*Target="([^"]+)"`).exec(rels)?.[1] : undefined;
  target ??= firstId ? new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${firstId}"`).exec(rels)?.[1] : undefined;
  const sheetPath = target ? (target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`) : "xl/worksheets/sheet1.xml";
  const sheet = await readFile(buf, list, sheetPath);
  if (!sheet) throw new Error("sheet not found");
  const sst = await readFile(buf, list, "xl/sharedStrings.xml");
  const shared = sst ? [...sst.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1])) : [];

  const grid: string[][] = [];
  for (const row of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = [];
    let next = 0;
    for (const c of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1];
      const body = c[2] ?? "";
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const i = ref ? colIndex(ref) : next;
      next = i + 1;
      const t = /\bt="([^"]+)"/.exec(attrs)?.[1] ?? "n";
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let text = "";
      if (t === "s") text = shared[Number(v)] ?? "";
      else if (t === "inlineStr") text = textOf(/<is>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? "");
      else if (t === "b") text = v === "1" ? "TRUE" : v === "0" ? "FALSE" : "";
      else if (t === "str" || t === "e") text = v ? unescape(v) : "";
      else text = v ? numberText(v) : "";
      if (i < 20_000) cells[i] = text;
    }
    grid.push(Array.from(cells, (x) => x ?? ""));
  }
  const nonEmpty = grid.filter((r) => r.some((x) => x.trim() !== ""));
  if (!nonEmpty.length) return { headers: [], rows: [] };
  const [head, ...body] = nonEmpty;
  const headers = head.map((h, i) => h.trim() || `Column ${i + 1}`);
  const rows = body.map((r) => Object.fromEntries(headers.map((h, i) => [h, (r[i] ?? "").trim()])));
  return { headers: headers.filter((h, i) => head[i].trim() !== ""), rows };
}

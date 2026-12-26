import { createHash } from "node:crypto";
import { crc32, inflateRawSync } from "node:zlib";
import { z } from "zod";
import { shift, type target } from "../../src/data/reference/exchangeCalendar";
import { rateCsv } from "./rateCsv";
import { NoObservation, RateObservation } from "./sources";

type Week = ReturnType<typeof target>;
const url = "https://www150.statcan.gc.ca/n1/tbl/csv/10100139-eng.zip";
const csvName = "10100139.csv", metaName = "10100139_MetaData.csv";
const header = '"REF_DATE","GEO","DGUID","Financial market statistics","UOM","UOM_ID","SCALAR_FACTOR",' +
  '"SCALAR_ID","VECTOR","COORDINATE","VALUE","STATUS","SYMBOL","TERMINATED","DECIMALS"';

// Only accept this product's two deflated members. Nothing is written to disk.
// Bound the actual inflation as well as the declared sizes, and check both CRCs.
function unpack(zip: Buffer, batch: string) {
  const end = zip.length - 22;
  if (end < 0 || zip.readUInt32LE(end) !== 0x06054b50 || zip.readUInt32LE(end + 4) !== 0 ||
      zip.readUInt32LE(end + 8) !== 0x00020002 || zip.readUInt16LE(end + 20) !== 0)
    throw Error("CAD invalid ZIP directory");
  const start = zip.readUInt32LE(end + 16);
  if (start + zip.readUInt32LE(end + 12) !== end) throw Error("CAD invalid ZIP length");
  const files = new Map<string, Buffer>();
  const [year, month, day] = batch.split("-").map(Number);
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  let offset = start;
  for (let i = 0; i < 2; i++) {
    if (offset + 46 > end || zip.readUInt32LE(offset) !== 0x02014b50) throw Error("CAD invalid ZIP entry");
    const local = zip.readUInt32LE(offset + 42);
    const length = zip.readUInt16LE(offset + 28);
    const name = zip.toString("utf8", offset + 46, offset + 46 + length);
    const limit = name === csvName ? 128_000_000 : name === metaName ? 64_000 : 0;
    const size = zip.readUInt32LE(offset + 24);
    if (!limit || files.has(name) || !size || size > limit || zip.readUInt16LE(offset + 10) !== 8 ||
        zip.readUInt16LE(offset + 14) !== dosDate || local + 30 + length > start ||
        zip.readUInt32LE(local) !== 0x04034b50 || zip.readUInt16LE(local + 8) !== 8 ||
        zip.readUInt16LE(local + 12) !== dosDate || zip.readUInt16LE(local + 26) !== length ||
        zip.toString("utf8", local + 30, local + 30 + length) !== name)
      throw Error("CAD unexpected ZIP member, date or size");
    const from = local + 30 + length + zip.readUInt16LE(local + 28);
    const to = from + zip.readUInt32LE(offset + 20);
    if (to > start) throw Error("CAD truncated ZIP member");
    const data = inflateRawSync(zip.subarray(from, to), { maxOutputLength: size });
    if (data.length !== size || crc32(data) !== zip.readUInt32LE(offset + 16))
      throw Error("CAD corrupt ZIP member");
    files.set(name, data);
    offset += 46 + length + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32);
  }
  if (offset !== end) throw Error("CAD unexpected ZIP directory size");
  return { csv: files.get(csvName)!, meta: files.get(metaName)! };
}

function benchmark(csv: Buffer, meta: Buffer, batch: string, week: Week) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const product = decoder.decode(meta).split(/\r?\n/)[1] ?? "";
  const period = /,"Daily","\d{4}-\d{2}-\d{2}","([^"]+)","2",?$/.exec(product)?.[1];
  if (!product.startsWith('"Bank of Canada, money market and other interest rates","10100139","176-0048",') ||
      !period || !z.iso.date().safeParse(period).success ||
      period > shift(batch, -2) || decoder.decode(csv.subarray(0, csv.indexOf(10))).trimEnd() !== header)
    throw Error("CAD invalid table, period or schema");
  if (period < shift(week.friday, -4)) throw new NoObservation("CAD stale table period");

  // Scan the vector without converting the entire ~96 MB daily history to strings.
  const vector = Buffer.from('"v39055"');
  const prefix = '"' + period + '","Canada","2016A000011124","Government of Canada benchmark bond yields, 10 year",' +
    '"Percent","239","units","0","v39055","1.17",';
  let value: number | undefined;
  for (let i = csv.indexOf(vector); i >= 0; i = csv.indexOf(vector, i + vector.length)) {
    const start = csv.lastIndexOf(10, i) + 1;
    if (i - start > 512) throw Error("CAD invalid vector row");
    const date = csv.toString("utf8", start + 1, start + 11);
    if (date < period) continue;
    const line = decoder.decode(csv.subarray(start, start + 512)).split(/\r?\n/, 1)[0];
    const match = /^"(-?\d+\.\d{2})","","","","2"$/.exec(line.slice(prefix.length));
    if (date !== period || value !== undefined || !line.startsWith(prefix) || !match)
      throw Error("CAD invalid or ambiguous benchmark");
    value = Number(match[1]);
  }
  if (value === undefined) throw Error("CAD missing final benchmark");
  return { date: period, value };
}

export async function canadaTable(week: Week, get: typeof fetch, setBatch: (day: string) => void) {
  let modified = "";
  const bytes = await rateCsv(url, "CAD", 6_000_000, ["application/zip"], async (input, options) => {
    const response = await get(input, options);
    modified = response.headers.get("last-modified") ?? "";
    return response;
  });
  const retrieved = new Date().toISOString();
  // Last-Modified dates the archive only. It cannot establish an individual
  // vector's releaseTime. Reject later vintages, even for an older reference day.
  const stamp = Date.parse(modified);
  if (!Number.isFinite(stamp) || new Date(stamp).toUTCString() !== modified || stamp > Date.parse(retrieved))
    throw Error("CAD missing table release");
  if (stamp > Date.parse(week.cutoff)) throw new NoObservation("CAD late table release");
  const batch = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto" }).format(stamp);
  if (batch < week.session || batch > week.friday) throw new NoObservation("CAD stale table release");
  const { csv, meta } = unpack(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), batch);
  const row = benchmark(csv, meta, batch, week);
  setBatch(batch);
  return [RateObservation.parse({ currency: "CAD", series: "Statistics Canada v39055", unit: "percent",
    ...row, published: null, retrieved, digest: createHash("sha256").update(bytes).digest("hex") })];
}

import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { crc32, createDeflateRaw } from "node:zlib";
import { InvalidRequestError } from "../../errors.js";

export interface ZipEntry {
  /** Its path in the zip, with `/` between folders. */
  readonly name: string;
  /** The file itself: an absolute path, and not a link. */
  readonly path: string;
}

/** The zip format's own limits, without its extension for more. */
const MAX_ENTRIES = 0xffff - 1;
const MAX_BYTES = 0xffffffff - 1;

/** Bit 3: sizes come after the data. Bit 11: names are UTF-8. */
const FLAGS = 0x0808;
const DEFLATED = 8;
/** Version 2.0 of the format, which has folders and deflate; and the same, written on a Unix system, so files keep their modes. */
const NEEDS = 20;
const MADE_BY = (3 << 8) | NEEDS;

interface Written {
  readonly name: Buffer;
  readonly at: number;
  readonly crc: number;
  readonly size: number;
  readonly packed: number;
  readonly mode: number;
  readonly time: number;
  readonly date: number;
}

/**
 * The bytes of a zip archive of these files, made as they are read, so a
 * large folder never has to fit in memory.
 */
export async function* zipOf(entries: ReadonlyArray<ZipEntry>, signal?: AbortSignal): AsyncGenerator<Buffer> {
  if (entries.length > MAX_ENTRIES) throw tooMuch();
  const written: Written[] = [];
  let at = 0;
  for (const entry of entries) {
    signal?.throwIfAborted();
    const start = at;
    // A link put there since the files were chosen isn't followed.
    const handle = await open(entry.path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const found = await handle.stat();
      if (!found.isFile()) throw new InvalidRequestError(`${entry.name} isn't a file.`);
      const name = Buffer.from(entry.name, "utf8");
      const { time, date } = dosTime(found.mtime);
      const header = localHeader(name, time, date);
      yield header;
      at += header.length;

      let crc = 0;
      let size = 0;
      let packed = 0;
      const deflate = createDeflateRaw();
      const source = handle.createReadStream({ autoClose: false });
      source.on("data", (chunk) => {
        crc = crc32(chunk, crc);
        size += chunk.length;
      });
      source.once("error", (error) => deflate.destroy(error));
      source.pipe(deflate);
      for await (const chunk of deflate as AsyncIterable<Buffer>) {
        packed += chunk.length;
        if (at + packed > MAX_BYTES) throw tooMuch();
        yield chunk;
      }
      if (size > MAX_BYTES) throw tooMuch();
      const sizes = dataDescriptor(crc, packed, size);
      yield sizes;
      at += packed + sizes.length;
      written.push({ name, at: start, crc, size, packed, mode: found.mode, time, date });
    } finally {
      await handle.close();
    }
  }
  const directory = Buffer.concat(written.map(directoryEntry));
  if (at + directory.length > MAX_BYTES) throw tooMuch();
  yield directory;
  yield endOfDirectory(written.length, directory.length, at);
}

const tooMuch = () => new InvalidRequestError("That is too much for one zip: 4 GB or 65,000 files. Hand it over in parts.");

function localHeader(name: Buffer, time: number, date: number): Buffer {
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(NEEDS, 4);
  header.writeUInt16LE(FLAGS, 6);
  header.writeUInt16LE(DEFLATED, 8);
  header.writeUInt16LE(time, 10);
  header.writeUInt16LE(date, 12);
  // The checksum and sizes stay 0: they come after the data.
  header.writeUInt16LE(name.length, 26);
  return Buffer.concat([header, name]);
}

function dataDescriptor(crc: number, packed: number, size: number): Buffer {
  const sizes = Buffer.alloc(16);
  sizes.writeUInt32LE(0x08074b50, 0);
  sizes.writeUInt32LE(crc, 4);
  sizes.writeUInt32LE(packed, 8);
  sizes.writeUInt32LE(size, 12);
  return sizes;
}

function directoryEntry({ name, at, crc, size, packed, mode, time, date }: Written): Buffer {
  const entry = Buffer.alloc(46);
  entry.writeUInt32LE(0x02014b50, 0);
  entry.writeUInt16LE(MADE_BY, 4);
  entry.writeUInt16LE(NEEDS, 6);
  entry.writeUInt16LE(FLAGS, 8);
  entry.writeUInt16LE(DEFLATED, 10);
  entry.writeUInt16LE(time, 12);
  entry.writeUInt16LE(date, 14);
  entry.writeUInt32LE(crc, 16);
  entry.writeUInt32LE(packed, 20);
  entry.writeUInt32LE(size, 24);
  entry.writeUInt16LE(name.length, 28);
  // The mode sits in the upper half, so a script stays one that runs.
  entry.writeUInt32LE((mode & 0xffff) * 0x10000, 38);
  entry.writeUInt32LE(at, 42);
  return Buffer.concat([entry, name]);
}

function endOfDirectory(count: number, bytes: number, at: number): Buffer {
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(bytes, 12);
  end.writeUInt32LE(at, 16);
  return end;
}

/** A time as zip files hold it: this computer's own, to two seconds, from 1980 on. */
function dosTime(at: Date): { time: number; date: number } {
  const year = Math.min(Math.max(at.getFullYear(), 1980), 2107);
  return {
    time: (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(),
  };
}

// The files in a .zip, as far as subtitles need it.
import { inflateRawSync } from 'node:zlib';

const END = 0x06054b50;
const ENTRY = 0x02014b50;
const END_SIZE = 22;
const ENTRY_SIZE = 46;
const HEADER_SIZE = 30;
/** Larger than any text file worth opening. */
const LARGEST = 16 * 1024 * 1024;

/** @param {Buffer} zip @returns {{ name: string, read: () => Buffer }[]} none when it is no .zip */
export function unzip(zip) {
  let end = zip.length - END_SIZE;
  while (end >= 0 && zip.readUInt32LE(end) !== END) end--;
  if (end < 0) return [];
  const files = [];
  let at = zip.readUInt32LE(end + 16);
  for (let n = zip.readUInt16LE(end + 10); n > 0 && at + ENTRY_SIZE <= zip.length && zip.readUInt32LE(at) === ENTRY; n--) {
    const [method, packed, name, extra, comment, header] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20), zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32), zip.readUInt32LE(at + 42)];
    files.push({
      name: zip.toString('utf8', at + ENTRY_SIZE, at + ENTRY_SIZE + name),
      read() {
        const from = header + HEADER_SIZE + zip.readUInt16LE(header + 26) + zip.readUInt16LE(header + 28);
        const bytes = zip.subarray(from, from + packed);
        return method === 0 ? bytes : inflateRawSync(bytes, { maxOutputLength: LARGEST });
      },
    });
    at += ENTRY_SIZE + name + extra + comment;
  }
  return files;
}

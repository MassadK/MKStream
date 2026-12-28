// Subtitle files as timed lines the TV draws. Many Arabic files are in an old Windows encoding, not UTF-8.

/** The text of a subtitle file, whatever it was saved as. @param {Buffer} bytes */
export function decodeText(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder(looksArabic(bytes) ? 'windows-1256' : 'windows-1252').decode(bytes);
  }
}

/**
 * Western text has an accented letter here and there; Arabic text is nearly all bytes above 127.
 * @param {Buffer} bytes
 */
function looksArabic(bytes) {
  let high = 0;
  let latin = 0;
  for (const b of bytes) {
    if (b >= 0xc0) high++;
    else if ((b | 0x20) >= 0x61 && (b | 0x20) <= 0x7a) latin++;
  }
  return high > latin;
}

/** "00:01:02,500", "01:02.5" → ms (NaN when it isn't a time). @param {string} text */
export function timeMs(text) {
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(text.trim());
  if (!m) return NaN;
  return ((Number(m[1] ?? 0) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + Math.round(Number(`0.${m[4] ?? 0}`) * 1000);
}

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&nbsp;': ' ' };

/** Styling out of a cue's text: <i>, <font …>, {\an8}. @param {string} text */
export const plain = (text) =>
  text
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/&(amp|lt|gt|nbsp);/g, (e) => ENTITIES[/** @type {keyof typeof ENTITIES} */ (e)])
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');

/** The words of a line in an ASS file: what comes after its other columns, "" for a drawing. @param {string} line @param {number} columns how many come before them */
export function assText(line, columns) {
  const words = line.split(',').slice(columns).join(',');
  return /\\p[1-9]/.test(words) ? '' : plain(words.replace(/\\N/gi, '\n').replace(/\\h/g, ' ').replace(/\{[^}]*\}/g, ''));
}

/** @param {string} text an ASS or SSA file's */
function parseAss(text) {
  const lines = text.split(/\r?\n/);
  const columns = (lines.find((l) => /^Format:.*\bText\s*$/i.test(l)) ?? '').replace(/^Format:/i, '').split(',').map((c) => c.trim().toLowerCase());
  const [from, to] = [columns.indexOf('start'), columns.indexOf('end')];
  return lines.flatMap((line) => {
    const said = /^Dialogue:\s*(.*)$/.exec(line)?.[1];
    if (!said) return [];
    const parts = said.split(',');
    const [s, e, t] = [timeMs(parts[from] ?? ''), timeMs(parts[to] ?? ''), assText(said, columns.length - 1)];
    return e > s && t ? [{ s, e, t }] : [];
  });
}

/**
 * SRT, WebVTT or ASS text as timed lines, in order of start.
 * @param {string} text @returns {{ s: number, e: number, t: string }[]} ms, ms, text
 */
export function parseCues(text) {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  if (/^Dialogue:/m.test(text)) return parseAss(text).sort((a, b) => a.s - b.s || a.e - b.e);
  const cues = [];
  for (let i = 0; i < lines.length; i++) {
    const [from = '', to] = (lines[i] ?? '').split('-->');
    if (to === undefined) continue;
    const s = timeMs(from);
    const e = timeMs(to.trim().split(/\s+/)[0] ?? '');
    const body = [];
    while (i + 1 < lines.length && lines[i + 1]?.trim()) body.push(lines[++i]);
    const t = plain(body.join('\n'));
    if (e > s && t) cues.push({ s, e, t });
  }
  return cues.sort((a, b) => a.s - b.s || a.e - b.e);
}

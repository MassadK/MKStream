import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeText, parseCues, timeMs } from '../lib/subtitles.js';

test('times are read with commas, points and without hours', () => {
  assert.equal(timeMs('00:01:02,500'), 62_500);
  assert.equal(timeMs('01:02.5'), 62_500);
  assert.ok(Number.isNaN(timeMs('soon')));
});

test('an SRT is read: styling out, Windows line ends, empty cues dropped, sorted', () => {
  const srt = '\uFEFF2\r\n00:00:05,000 --> 00:00:06,000\r\n{\\an8}<i>Second</i> &amp; last\r\n\r\n1\r\n00:00:01,000 --> 00:00:02,000\r\nمرحبا\r\nيا صديقي\r\n\r\n3\r\n00:00:07,000 --> 00:00:08,000\r\n\r\n';
  assert.deepEqual(parseCues(srt), [
    { s: 1000, e: 2000, t: 'مرحبا\nيا صديقي' },
    { s: 5000, e: 6000, t: 'Second & last' },
  ]);
});

test('text that only looks like a tag stays', () => {
  assert.equal(parseCues('1\n00:00:01,000 --> 00:00:02,000\n2 < 3 > 1')[0]?.t, '2 < 3 > 1');
});

test('WebVTT settings after the time are ignored', () => {
  assert.deepEqual(parseCues('WEBVTT\n\n00:01.000 --> 00:02.000 align:start\nHi'), [{ s: 1000, e: 2000, t: 'Hi' }]);
});

test('old Windows Arabic, UTF-16 and accented Western files are decoded', () => {
  // "مرحبا" in windows-1256.
  assert.equal(decodeText(Buffer.from([0xe3, 0xd1, 0xcd, 0xc8, 0xc7])), 'مرحبا');
  assert.equal(decodeText(Buffer.from('\uFEFFسلام', 'utf16le')), 'سلام');
  assert.equal(decodeText(Buffer.from([0x63, 0x61, 0x66, 0xe9])), 'café');
  assert.equal(decodeText(Buffer.from('سلام')), 'سلام');
});

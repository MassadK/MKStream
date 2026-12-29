import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bestMedia, easierChosen } from '../lib/versions.js';

const sound = (codec, languageCode = 'jpn', channels = 2) => ({ streamType: 2, codec, languageCode, channels });
const text = (languageCode) => ({ streamType: 3, codec: 'srt', languageCode });
const file = (name, picture, others, more = {}) => ({ name, videoResolution: '1080', duration: 1_440_000, ...more, Part: [{ Stream: [{ streamType: 1, codec: 'h264', bitDepth: 8, bitrate: 5000, ...picture }, ...others] }] });
const best = (...Media) => bestMedia({ Media })?.name;

test('of two files as good, the one the TV plays as it is', () => {
  const ten = file('ten', { bitDepth: 10 }, [sound('flac'), text('eng')]);
  assert.equal(best(ten, file('plain', {}, [sound('aac'), text('eng')])), 'plain');
  assert.equal(best(ten, file('hevc', { codec: 'hevc', bitDepth: 10, bitrate: 2500 }, [sound('aac'), text('eng')])), 'hevc');
  // The picture counts before the sound.
  assert.equal(best(ten, file('sound', { bitDepth: 10 }, [sound('aac'), text('eng')]), file('picture', {}, [sound('flac'), text('eng')])), 'picture');
  const dts = file('dts', {}, [sound('dca', 'eng', 6)]);
  assert.equal(best(dts, file('dolby', {}, [sound('ac3', 'eng', 6)])), 'dolby');
});

test('but never one that has less', () => {
  const usual = file('usual', {}, [sound('flac', 'jpn', 6), text('eng')]);
  const good = [sound('ac3', 'jpn', 6), text('eng')];
  assert.equal(best(usual, file('good', {}, good)), 'good');
  for (const less of [
    file('smaller', {}, good, { videoResolution: '720' }),
    file('coarser', { bitrate: 1500 }, good),
    file('another cut', {}, good, { duration: 1_600_000 }),
    file('stereo', {}, [sound('aac', 'jpn', 2), text('eng')]),
    file('dubbed', {}, [sound('ac3', 'eng', 6), text('eng')]),
    file('no subtitles', {}, [sound('ac3', 'jpn', 6)]),
    { name: 'unknown', videoResolution: '1080', duration: 1_440_000, Part: [{}] },
  ]) assert.equal(best(usual, less), 'usual', less.name);
  const hdr = file('hdr', { codec: 'hevc', colorTrc: 'smpte2084' }, [sound('dca', 'eng', 6)]);
  assert.equal(best(hdr, file('without hdr', { codec: 'hevc' }, [sound('ac3', 'eng', 6)])), 'hdr');
});

test('the sharpest, and the first when both play as they are', () => {
  assert.equal(best(file('first', {}, [sound('aac')]), file('second', {}, [sound('ac3')])), 'first');
  assert.equal(best(file('first', {}, [sound('aac')]), file('4k', {}, [sound('dca')], { videoResolution: '4k' })), '4k');
  assert.equal(bestMedia({}), undefined);
  assert.equal(easierChosen({ Media: [file('dts', {}, [sound('dca')]), file('dolby', {}, [sound('ac3')])] }), true);
  assert.equal(easierChosen({ Media: [file('first', {}, [sound('aac')]), file('second', {}, [sound('ac3')])] }), false);
});

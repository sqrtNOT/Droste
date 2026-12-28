import test from 'node:test';
import assert from 'node:assert/strict';
import { ticks } from '../src/bytes.js';
import { Colors, GifWriter, Lzw } from '../src/gif.js';
import { animate } from '../src/webp.js';
import { codecsFor, writeMp4, writeWebm } from '../src/video.js';

/** A plain GIF decoder, to read back what the encoder wrote. */
function unpack(data) {
  assert.equal(data[0], 8);
  const bytes = [];
  let at = 1;
  while (data[at]) {
    bytes.push(...data.subarray(at + 1, at + 1 + data[at]));
    at += data[at] + 1;
  }
  assert.equal(at, data.length - 1);
  const out = [];
  let table;
  let size;
  let last = null;
  let bit = 0;
  for (;;) {
    let code = 0;
    for (let i = 0; i < size || (!size && i < 9); i++, bit++) code |= ((bytes[bit >> 3] >> (bit & 7)) & 1) << i;
    if (code === 256) {
      table = Array.from({ length: 258 }, (_, i) => [i]);
      size = 9;
      last = null;
    } else if (code === 257) {
      return out;
    } else {
      const entry = table[code] ?? [...last, last[0]];
      for (const v of entry) out.push(v);
      if (last && table.length < 4096) table.push([...last, entry[0]]);
      if (table.length === 1 << size && size < 12) size++;
      last = entry;
    }
  }
}

test('LZW reads back as it was written', () => {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const cases = {
    flat: new Uint8Array(70000).fill(9),
    noise: Uint8Array.from({ length: 30000 }, () => random() * 256),
    stripes: Uint8Array.from({ length: 50000 }, (_, i) => (i % 97) + (i % 13)),
    one: Uint8Array.of(3),
  };
  const lzw = new Lzw();
  for (const [name, pixels] of Object.entries(cases)) {
    assert.deepEqual(unpack(lzw.pack(pixels)), [...pixels], name);
  }
  // Every length near where the code size changes.
  for (let n = 250; n < 262; n++) {
    const pixels = cases.noise.subarray(0, n);
    assert.deepEqual(unpack(lzw.pack(pixels)), [...pixels]);
  }
});

test('frame times add up to the length of the loop', () => {
  const times = ticks(75, 100 / 30);
  assert.equal(times.reduce((a, b) => a + b), 250);
  assert.ok(times.every((t) => t === 3 || t === 4));
});

test('the palette keeps every colour of a simple picture', () => {
  const wanted = [[255, 0, 0], [0, 128, 0], [16, 24, 200], [250, 250, 240]];
  const colors = new Colors();
  colors.add(Uint8Array.from(wanted.flatMap((c) => [...c, 255])));
  const palette = colors.palette();
  for (const c of wanted) assert.ok(palette.some((p) => p.every((v, i) => v === c[i])));
  assert.ok(palette.length <= 256);
});

test('a GIF repeats without end', async () => {
  const gif = new GifWriter({ width: 2, height: 2, count: 2, perFrame: 5, palette: [[0, 0, 0], [255, 255, 255]] });
  for (let i = 0; i < 2; i++) gif.add(new Uint8Array(16).fill(i * 255));
  const data = Buffer.from(await gif.finish().arrayBuffer());
  assert.equal(data.subarray(0, 6).toString(), 'GIF89a');
  assert.deepEqual([...data.subarray(data.indexOf('NETSCAPE2.0') + 11).subarray(0, 5)], [3, 1, 0, 0, 0]);
  assert.equal(data.at(-1), 0x3b);
});

test('an animated WebP holds every frame and the right length', async () => {
  const still = Buffer.concat([Buffer.from('RIFF\x0e\0\0\0WEBPVP8 \x03\0\0\0', 'latin1'), Buffer.from([1, 2, 3, 0])]);
  const data = Buffer.from(await animate([still, still, still], { width: 300, height: 200, perFrame: 40 }).arrayBuffer());
  assert.equal(data.readUInt32LE(4), data.length - 8);
  assert.equal(data.toString('latin1').split('ANMF').length, 4);
});

const track = {
  samples: [{ data: Uint8Array.of(1, 2, 3), key: true, at: 0 }, { data: Uint8Array.of(4, 5), key: false, at: 1 }],
  color: { primaries: 1, transfer: 1, matrix: 1, full: 0 }, width: 64, height: 64, fps: 30,
};

test('an MP4 repeats by pointing at the same frames', () => {
  const file = (times) => Buffer.concat(writeMp4({ ...track, description: Uint8Array.of(1), times }));
  const data = file(3);
  const at = data.indexOf('stco');
  assert.equal(data.readUInt32BE(at + 8), 3);
  for (let i = 0; i < 3; i++) assert.deepEqual([...data.subarray(data.readUInt32BE(at + 12 + i * 4)).subarray(0, 5)], [1, 2, 3, 4, 5]);
  assert.ok(file(3).length - file(1).length < 60);
});

test('a WebM lists where each part starts', () => {
  const data = Buffer.concat(writeWebm({ ...track, codec: 'vp8', times: 2 }));
  const start = data.indexOf(Buffer.from([0x18, 0x53, 0x80, 0x67])) + 12;
  const cue = Buffer.from([0xf1, 1, 0, 0, 0, 0, 0, 0, 8]);
  let at = data.indexOf(cue);
  let found = 0;
  for (; at >= 0; at = data.indexOf(cue, at + 1), found++) {
    const cluster = start + Number(data.readBigUInt64BE(at + cue.length));
    assert.equal(data.readUInt32BE(cluster), 0x1f43b675);
  }
  assert.equal(found, 2);
});

test('the H.264 level suits the size and rate', () => {
  assert.equal(codecsFor(1080, 1080, 30)[0], 'avc1.640028');
  assert.equal(codecsFor(1920, 1080, 60)[0], 'avc1.64002a');
  assert.equal(codecsFor(3840, 2160, 60)[0], 'avc1.640034');
});

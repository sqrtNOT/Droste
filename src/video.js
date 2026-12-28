/**
 * Encodes a loop frame by frame with WebCodecs, and wraps it as MP4 (H.264) or,
 * where the browser has no encoder for that, WebM (VP9 or VP8).
 */

import { big, join, text } from './bytes.js';

/** H.264 levels: number, most 16 by 16 blocks a frame, and most a second. */
const LEVELS = [
  [0x1f, 3600, 108000], [0x28, 8192, 245760], [0x2a, 8704, 522240],
  [0x32, 22080, 589824], [0x33, 36864, 983040], [0x34, 36864, 2073600],
];

export function codecsFor(width, height, fps) {
  const blocks = Math.ceil(width / 16) * Math.ceil(height / 16);
  const [level] = LEVELS.find(([, most, rate]) => blocks <= most && blocks * fps <= rate) ?? LEVELS.at(-1);
  const h264 = ['6400', '4d00', '42e0'].map((profile) => `avc1.${profile}${level.toString(16)}`);
  return [...h264, 'vp09.00.51.08', 'vp8'];
}

export const canEncodeVideo = () => typeof VideoEncoder === 'function' && typeof VideoFrame === 'function';

/**
 * `draw(i)` shows frame i on the canvas; `step(i)` lets the page breathe and
 * throws if the export was called off. The loop is played `times` over.
 */
export async function encodeVideo(canvas, { count, fps, times = 1, draw, step }) {
  const { width, height } = canvas;
  let problem = null;
  for (const codec of codecsFor(width, height, fps)) {
    const config = {
      codec, width, height, framerate: fps, bitrateMode: 'variable', latencyMode: 'quality',
      bitrate: Math.round(Math.min(60e6, width * height * fps * 0.24)),
      ...(codec.startsWith('avc1') && { avc: { format: 'avc' } }),
    };
    const { supported } = await VideoEncoder.isConfigSupported(config).catch(() => ({}));
    if (!supported) continue;
    try {
      const track = await encode(canvas, config, { count, fps, draw, step });
      const mp4 = codec.startsWith('avc1');
      const bytes = (mp4 ? writeMp4 : writeWebm)({ ...track, codec, width, height, fps, times });
      return { blob: new Blob(bytes, { type: mp4 ? 'video/mp4' : 'video/webm' }), extension: mp4 ? 'mp4' : 'webm' };
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      problem = error; // some encoders only fail once they start
    }
  }
  throw new Error('This browser could not encode the video. Try a smaller size, or GIF.', { cause: problem });
}

async function encode(canvas, config, { count, fps, draw, step }) {
  const samples = [];
  let info = {};
  let failure = null;
  const encoder = new VideoEncoder({
    output(chunk, meta) {
      if (meta?.decoderConfig) info = meta.decoderConfig;
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, key: chunk.type === 'key', at: Math.round((chunk.timestamp * fps) / 1e6) });
    },
    error(e) { failure = e; },
  });
  try {
    encoder.configure(config);
    for (let i = 0; i < count; i++) {
      draw(i);
      const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
      encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();
      do {
        await step(i + 1);
        if (failure) throw failure;
      } while (encoder.encodeQueueSize > 4);
    }
    await encoder.flush();
    if (failure) throw failure;
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
  if (samples.length !== count) throw new Error('The encoder dropped frames.');
  const description = info.description && new Uint8Array(info.description.buffer ?? info.description, info.description.byteOffset ?? 0, info.description.byteLength);
  return { samples, description, color: colorOf(info.colorSpace) };
}

/** Colour description, as the numbers that both kinds of file use. */
function colorOf(space) {
  const pick = (table, name) => table[name] ?? 1;
  return {
    primaries: pick({ bt709: 1, bt470bg: 5, smpte170m: 6 }, space?.primaries),
    transfer: pick({ bt709: 1, smpte170m: 6, 'iec61966-2-1': 13 }, space?.transfer),
    matrix: pick({ bt709: 1, bt470bg: 5, smpte170m: 6 }, space?.matrix),
    full: space?.fullRange ? 1 : 0,
  };
}

// ---- MP4 ------------------------------------------------------------------

const box = (name, ...parts) => {
  const body = join(parts);
  return join([big(body.length + 8, 4), text(name), body]);
};
const full = (name, flags, ...parts) => box(name, big(flags, 4), ...parts);
const u16 = (v) => big(v, 2);
const u32 = (v) => big(v, 4);
const list = (items, write) => join([u32(items.length), ...items.map(write)]);
const MATRIX = join([0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].map(u32));

/** Neighbouring equal values as [how many, value]. */
function runs(values) {
  const out = [];
  for (const v of values) {
    if (out.at(-1)?.[1] === v) out.at(-1)[0]++;
    else out.push([1, v]);
  }
  return out;
}

/**
 * Repeats cost nothing here: the index just points at the same frames again.
 * It comes before the frames, so the file can start playing as it loads.
 */
export function writeMp4({ samples, description, color, width, height, fps, times }) {
  const TICK = 512;
  const count = samples.length * times;
  const length = count * TICK;
  const repeat = (items) => Array.from({ length: times }, () => items).flat();
  // Frames can be stored in another order than they are shown in.
  const late = Math.max(0, ...samples.map((s, i) => i - s.at));
  const shifts = samples.map((s, i) => (s.at - i + late) * TICK);
  const keys = repeat(samples.map((s) => s.key)).flatMap((key, i) => (key ? [i + 1] : []));
  const rate = fps * TICK;
  const { primaries, transfer, matrix, full: range } = color;

  const entry = box(
    'avc1', new Uint8Array(6), u16(1), new Uint8Array(16), u16(width), u16(height), u32(0x480000), u32(0x480000),
    u32(0), u16(1), new Uint8Array(32), u16(24), u16(0xffff), box('avcC', description),
    box('colr', text('nclx'), u16(primaries), u16(transfer), u16(matrix), Uint8Array.of(range << 7)),
  );
  const head = box('ftyp', text('isom'), u32(512), text('isomiso2avc1mp41'));
  const index = (offset) => box(
    'moov',
    full('mvhd', 0, u32(0), u32(0), u32(rate), u32(length), u32(0x10000), u16(0x100), new Uint8Array(10), MATRIX, new Uint8Array(24), u32(2)),
    box(
      'trak',
      full('tkhd', 3, u32(0), u32(0), u32(1), u32(0), u32(length), new Uint8Array(16), MATRIX, u32(width * 65536), u32(height * 65536)),
      ...(late ? [box('edts', full('elst', 0, u32(1), u32(length), u32(late * TICK), u32(0x10000)))] : []),
      box(
        'mdia',
        full('mdhd', 0, u32(0), u32(0), u32(rate), u32(length), u16(0x55c4), u16(0)),
        full('hdlr', 0, u32(0), text('vide'), new Uint8Array(12), text('Video\0')),
        box(
          'minf',
          full('vmhd', 1, new Uint8Array(8)),
          box('dinf', full('dref', 0, u32(1), full('url ', 1))),
          box(
            'stbl',
            full('stsd', 0, u32(1), entry),
            full('stts', 0, u32(1), u32(count), u32(TICK)),
            ...(shifts.some(Boolean) ? [full('ctts', 0, list(runs(repeat(shifts)), ([n, v]) => join([u32(n), u32(v)])))] : []),
            full('stss', 0, list(keys, u32)),
            full('stsc', 0, u32(1), u32(1), u32(samples.length), u32(1)),
            full('stsz', 0, u32(0), list(repeat(samples), (s) => u32(s.data.length))),
            full('stco', 0, list(repeat([offset]), u32)),
          ),
        ),
      ),
    ),
  );
  const before = head.length + index(0).length;
  const size = samples.reduce((n, s) => n + s.data.length, 8);
  return [head, index(before + 8), u32(size), text('mdat'), ...samples.map((s) => s.data)];
}

// ---- WebM -----------------------------------------------------------------

/** An element: its id as written, then how long it is, then what is in it. */
const element = (id, ...parts) => {
  const body = join(parts);
  const size = big(body.length, 8);
  size[0] = 1; // marks a length of eight bytes
  return join([big(id, Math.ceil(Math.log2(id + 1) / 8)), size, body]);
};
const number = (id, v, size = 4) => element(id, big(v, size));
const float = (id, v) => {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setFloat64(0, v);
  return element(id, out);
};

export function writeWebm({ samples, color, codec, width, height, fps, times }) {
  const ms = (i) => Math.round((i * 1000) / fps);
  const header = element(
    0x1a45dfa3, number(0x4286, 1), number(0x42f7, 1), number(0x42f2, 4), number(0x42f3, 8),
    element(0x4282, text('webm')), number(0x4287, 4), number(0x4285, 2),
  );
  const info = element(
    0x1549a966, number(0x2ad7b1, 1e6), float(0x4489, (samples.length * times * 1000) / fps),
    element(0x4d80, text('Droste Studio')), element(0x5741, text('Droste Studio')),
  );
  const tracks = element(0x1654ae6b, element(
    0xae, number(0xd7, 1), number(0x73c5, 1), number(0x9c, 0), number(0x83, 1),
    element(0x86, text(codec.startsWith('vp09') ? 'V_VP9' : 'V_VP8')),
    number(0x23e383, Math.round(1e9 / fps)),
    element(
      0xe0, number(0xb0, width), number(0xba, height),
      element(0x55b0, number(0x55b1, color.matrix), number(0x55b9, color.full ? 2 : 1), number(0x55ba, color.transfer), number(0x55bb, color.primaries)),
    ),
  ));
  // A cluster for every key frame, so that any of them can be jumped to.
  const clusters = [];
  for (let round = 0; round < times; round++) {
    for (const s of samples) {
      const at = ms(round * samples.length + s.at);
      if (s.key) clusters.push({ at, blocks: [] });
      const { at: start, blocks } = clusters.at(-1);
      blocks.push(element(0xa3, Uint8Array.of(0x81), u16((at - start) & 0xffff), Uint8Array.of(s.key ? 0x80 : 0), s.data));
    }
  }
  const written = clusters.map(({ at, blocks }) => element(0x1f43b675, number(0xe7, at), ...blocks));
  const cues = (first) => {
    let at = first;
    return element(0x1c53bb6b, ...clusters.map((c, i) => {
      const cue = element(0xbb, number(0xb3, c.at), element(0xb7, number(0xf7, 1), number(0xf1, at, 8)));
      at += written[i].length;
      return cue;
    }));
  };
  const before = info.length + tracks.length + cues(0).length;
  const length = before + written.reduce((n, c) => n + c.length, 0);
  const size = big(length, 8);
  size[0] = 1;
  return [header, big(0x18538067, 4), size, info, tracks, cues(before), ...written];
}

const { open } = require("node:fs/promises");

const mpeg1Bitrates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const mpeg2Bitrates = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const sampleRates = [44100, 48000, 32000];
const maxPreviewSeconds = 30;
const maxAudioBytes = 2 * 1024 * 1024;

function readFrame(bytes, offset) {
  if (offset + 4 > bytes.length) return null;
  const header = bytes.readUInt32BE(offset);
  const version = (header >>> 19) & 3;
  if (header >>> 21 !== 0x7ff || version === 1 || ((header >>> 17) & 3) !== 1) return null;
  const mpeg1 = version === 3;
  const bitrate = (mpeg1 ? mpeg1Bitrates : mpeg2Bitrates)[(header >>> 12) & 15];
  const rate = sampleRates[(header >>> 10) & 3] / (mpeg1 ? 1 : version === 2 ? 2 : 4);
  if (!bitrate || !rate) return null;

  const samples = mpeg1 ? 1152 : 576;
  const length = Math.floor(samples * bitrate * 1000 / (8 * rate)) + ((header >>> 9) & 1);
  if (offset + length > bytes.length) return null;
  const mono = ((header >>> 6) & 3) === 3;
  const crcBytes = (header >>> 16) & 1 ? 0 : 2;
  const sideInfoBytes = mpeg1 ? (mono ? 17 : 32) : (mono ? 9 : 17);
  return { length, rate, samples, xingOffset: offset + 4 + crcBytes + sideInfoBytes };
}

async function makeBeatPreview(filename, { custom = false } = {}) {
  const source = await open(filename, "r");
  try {
    const tag = Buffer.alloc(10);
    const header = await source.read(tag, 0, tag.length, 0);
    let audioOffset = 0;
    if (header.bytesRead === tag.length && tag.toString("ascii", 0, 3) === "ID3") {
      audioOffset = 10 + tag.subarray(6, 10).reduce((size, byte) => (size << 7) | (byte & 127), 0);
      if (tag[3] === 4 && (tag[5] & 16)) audioOffset += 10;
    }

    const buffer = Buffer.alloc(maxAudioBytes);
    const { bytesRead } = await source.read(buffer, 0, buffer.length, audioOffset);
    const bytes = buffer.subarray(0, bytesRead);
    const first = readFrame(bytes, 0);
    if (!first) return null;

    // Discard seek metadata that reports the duration and size of the original.
    const xing = bytes.toString("ascii", first.xingOffset, first.xingOffset + 4);
    const vbri = bytes.toString("ascii", 36, 40);
    const start = xing === "Xing" || xing === "Info" || vbri === "VBRI" ? first.length : 0;
    const ends = [];
    let samples = 0;
    let offset = start;
    for (let frame = readFrame(bytes, offset); frame?.rate === first.rate; frame = readFrame(bytes, offset)) {
      if (samples + frame.samples > first.rate * maxPreviewSeconds) return bytes.subarray(start, offset);
      samples += frame.samples;
      offset += frame.length;
      ends.push(offset);
    }

    if (custom && ends.length) return bytes.subarray(start, offset);

    // Keep part of the full beat private even if the original is shorter than 30 seconds.
    const shortEnd = ends[Math.floor(ends.length / 2) - 1];
    return shortEnd ? bytes.subarray(start, shortEnd) : null;
  } finally {
    await source.close();
  }
}

module.exports = { makeBeatPreview };

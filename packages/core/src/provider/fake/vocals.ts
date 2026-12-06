/** 1s 22050 Hz 16-bit mono 2000 Hz sine. Stem-split fixture, not a mix. */
export const FAKE_VOCALS_URL = "https://files.example/fake/vocals.wav";

const SAMPLE_RATE = 22050;
const HERTZ = 2000;
const AMP = 16000;

function wavPcm16(samples: Int16Array, sampleRate: number): Uint8Array {
  const dataSize = samples.byteLength;
  const out = new Uint8Array(44 + dataSize);
  const view = new DataView(out.buffer);
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) out[offset + i] = text.charCodeAt(i);
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, dataSize, true);
  out.set(new Uint8Array(samples.buffer, samples.byteOffset, dataSize), 44);
  return out;
}

let cached: Uint8Array | null = null;

export function fakeVocalsBytes(): Uint8Array {
  if (cached) return cached;
  const samples = new Int16Array(SAMPLE_RATE);
  for (let i = 0; i < samples.length; i++) {
    samples[i] = Math.round(Math.sin((2 * Math.PI * HERTZ * i) / SAMPLE_RATE) * AMP);
  }
  cached = wavPcm16(samples, SAMPLE_RATE);
  return cached;
}

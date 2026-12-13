export const VOICE_FRAME_AUDIO = 0x01;
export const VOICE_SAMPLE_RATE = 48_000;
export const VOICE_FRAME_SAMPLES = 960; // 20ms at 48 kHz
export const VOICE_OPUS_BITRATE = 20_000; // 20 kbit/s Opus -> well below 32 kbit/s total (R62)

export function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / samples.length);
}

export interface VadOptions {
  threshold?: number;
  hangoverFrames?: number;
}

/**
 * Simple RMS-based voice activity detector with short hangover so silence sends
 * zero packets (R62) while speech tails are not clipped.
 */
export class VoiceActivityDetector {
  private readonly threshold: number;
  private readonly hangoverFrames: number;
  private hangoverRemaining = 0;

  constructor(options: VadOptions = {}) {
    this.threshold = options.threshold ?? 0.015;
    this.hangoverFrames = options.hangoverFrames ?? 12; // ~240ms at 20ms frames
  }

  process(samples: Float32Array): boolean {
    const rms = computeRms(samples);
    if (rms >= this.threshold) {
      this.hangoverRemaining = this.hangoverFrames;
      return true;
    }
    if (this.hangoverRemaining > 0) {
      this.hangoverRemaining -= 1;
      return true;
    }
    return false;
  }

  reset(): void {
    this.hangoverRemaining = 0;
  }
}

export function encodeVoicePacket(seat: number, opusPayload: Uint8Array): Uint8Array {
  const out = new Uint8Array(2 + opusPayload.length);
  out[0] = VOICE_FRAME_AUDIO;
  out[1] = seat & 0x03;
  out.set(opusPayload, 2);
  return out;
}

export function decodeVoicePacket(packet: Uint8Array): { seat: number; payload: Uint8Array } | null {
  if (packet.length < 3) return null;
  if (packet[0] !== VOICE_FRAME_AUDIO) return null;
  const seat = packet[1] & 0x03;
  const payload = packet.subarray(2);
  return { seat, payload };
}

export function resampleMono(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate || samples.length === 0) return samples;
  const outLength = Math.max(1, Math.round((samples.length * toRate) / fromRate));
  const out = new Float32Array(outLength);
  const ratio = fromRate / toRate;
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = samples[Math.min(idx, samples.length - 1)];
    const s1 = samples[Math.min(idx + 1, samples.length - 1)];
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

import { describe, it, expect } from 'vitest';
import {
  VOICE_FRAME_AUDIO,
  computeRms,
  VoiceActivityDetector,
  encodeVoicePacket,
  decodeVoicePacket,
  resampleMono,
} from '../../src/client/voiceCodec.js';

describe('voiceCodec (R62 VAD, framing, resampling)', () => {
  it('computes RMS energy accurately', () => {
    expect(computeRms(new Float32Array(0))).toBe(0);
    expect(computeRms(new Float32Array(960))).toBe(0);
    const constHalf = new Float32Array(960).fill(0.5);
    expect(computeRms(constHalf)).toBeCloseTo(0.5, 5);
  });

  it('VoiceActivityDetector gates silence and keeps short hangover after speech (R62)', () => {
    const vad = new VoiceActivityDetector({ threshold: 0.015, hangoverFrames: 3 });

    const silence = new Float32Array(960);
    const lowNoise = new Float32Array(960).fill(0.003);
    const speech = new Float32Array(960);
    for (let i = 0; i < speech.length; i++) {
      speech[i] = 0.2 * Math.sin((2 * Math.PI * 440 * i) / 48000);
    }

    // Silence and low noise never trigger voice transmission
    expect(vad.process(silence)).toBe(false);
    expect(vad.process(lowNoise)).toBe(false);

    // Speech triggers immediately
    expect(vad.process(speech)).toBe(true);

    // Hangover holds for 3 frames then stops
    expect(vad.process(silence)).toBe(true);
    expect(vad.process(silence)).toBe(true);
    expect(vad.process(silence)).toBe(true);
    expect(vad.process(silence)).toBe(false);
    expect(vad.process(silence)).toBe(false);

    // Reset clears hangover immediately
    expect(vad.process(speech)).toBe(true);
    vad.reset();
    expect(vad.process(silence)).toBe(false);
  });

  it('encodes and decodes binary voice packets with 2-byte header', () => {
    const payload = new Uint8Array([0xfc, 0x01, 0x02, 0x03, 0x04]);
    const packet = encodeVoicePacket(2, payload);
    expect(packet.length).toBe(2 + payload.length);
    expect(packet[0]).toBe(VOICE_FRAME_AUDIO);
    expect(packet[1]).toBe(2);

    const decoded = decodeVoicePacket(packet);
    expect(decoded).not.toBeNull();
    expect(decoded!.seat).toBe(2);
    expect(Array.from(decoded!.payload)).toEqual(Array.from(payload));

    // Rejects invalid packets
    expect(decodeVoicePacket(new Uint8Array([0x01, 0x00]))).toBeNull();
    expect(decodeVoicePacket(new Uint8Array([0x99, 0x00, 0x01]))).toBeNull();
  });

  it('resamples mono audio to 48kHz when input sample rate differs', () => {
    const src48 = new Float32Array([0, 0.5, 1, 0.5]);
    expect(resampleMono(src48, 48000, 48000)).toBe(src48);

    // 24kHz -> 48kHz doubles sample count
    const src24 = new Float32Array(480);
    for (let i = 0; i < src24.length; i++) {
      src24[i] = Math.sin((2 * Math.PI * 440 * i) / 24000);
    }
    const resampled = resampleMono(src24, 24000, 48000);
    expect(resampled.length).toBe(960);
    expect(computeRms(resampled)).toBeCloseTo(computeRms(src24), 1);
  });
});

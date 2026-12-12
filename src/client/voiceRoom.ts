import {
  VOICE_FRAME_SAMPLES,
  VOICE_OPUS_BITRATE,
  VOICE_SAMPLE_RATE,
  VoiceActivityDetector,
  computeRms,
  decodeVoicePacket,
  encodeVoicePacket,
  resampleMono,
} from './voiceCodec.js';

export interface VoiceRoomSnapshot {
  tableId: string | null;
  connected: boolean;
  muted: boolean;
  volume: number;
}

export interface VoiceDebugSnapshot {
  connected: boolean;
  muted: boolean;
  volume: number;
  gainValue: number;
  sentPackets: number;
  sentBytes: number;
  receivedPacketsBySeat: Record<number, number>;
  decodedFramesBySeat: Record<number, number>;
  outputRms: number;
  peakOutputRms: number;
}

interface RemoteDecoderState {
  decoder: AudioDecoder;
  nextPlayTime: number;
  timestampUs: number;
}

const WORKLET_CODE = `
class VoiceCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(960);
    this.offset = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const ch0 = input[0];
    if (!ch0) return true;
    for (let i = 0; i < ch0.length; i++) {
      this.buf[this.offset++] = ch0[i];
      if (this.offset >= this.buf.length) {
        const copy = new Float32Array(this.buf);
        this.port.postMessage(copy, [copy.buffer]);
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('guandan-voice-capture', VoiceCaptureProcessor);
`;

function storageKey(tableId: string): string {
  return `guandan_voice_${tableId}`;
}

function loadTableVoicePrefs(tableId: string): { muted: boolean; volume: number } {
  try {
    const raw = window.sessionStorage.getItem(storageKey(tableId));
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        muted: Boolean(parsed.muted),
        volume:
          typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
            ? Math.min(100, Math.max(0, Math.round(parsed.volume)))
            : 100,
      };
    }
  } catch {
    // ignore storage errors
  }
  return { muted: false, volume: 100 };
}

function saveTableVoicePrefs(tableId: string, muted: boolean, volume: number): void {
  try {
    window.sessionStorage.setItem(storageKey(tableId), JSON.stringify({ muted, volume }));
  } catch {
    // ignore storage errors
  }
}

export class VoiceRoomController {
  private tableId: string | null = null;
  private seatToken: string | null = null;
  private seat = 0;
  private connected = false;
  private muted = false;
  private volume = 100;

  private audioCtx: AudioContext | null = null;
  private roomGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private mediaStream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private silentSink: GainNode | null = null;
  private workletRegistered = false;

  private encoder: AudioEncoder | null = null;
  private encodeTimestampUs = 0;
  private readonly vad = new VoiceActivityDetector({ threshold: 0.015, hangoverFrames: 12 });
  private readonly remoteDecoders = new Map<number, RemoteDecoderState>();

  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private sessionSeq = 0;

  // Diagnostic counters (read-only via __guandanVoiceDebug)
  private sentPackets = 0;
  private sentBytes = 0;
  private receivedPacketsBySeat: Record<number, number> = {};
  private decodedFramesBySeat: Record<number, number> = {};
  private lastOutputRms = 0;
  private peakOutputRms = 0;

  private readonly listeners = new Set<() => void>();
  private snapshot: VoiceRoomSnapshot = {
    tableId: null,
    connected: false,
    muted: false,
    volume: 100,
  };

  constructor() {
    if (typeof window !== 'undefined') {
      (window as any).__guandanVoiceDebug = () => this.getDebugSnapshot();
    }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): VoiceRoomSnapshot => {
    return this.snapshot;
  };

  private emit(): void {
    this.snapshot = {
      tableId: this.tableId,
      connected: this.connected,
      muted: this.muted,
      volume: this.volume,
    };
    for (const listener of this.listeners) {
      listener();
    }
  }

  private ensureAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const Ctor = window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctor) return null;
    if (!this.audioCtx || this.audioCtx.state === 'closed') {
      this.audioCtx = new Ctor({ sampleRate: VOICE_SAMPLE_RATE });
      this.roomGain = this.audioCtx.createGain();
      this.roomGain.gain.value = this.volume / 100;
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.roomGain.connect(this.analyser);
      this.analyser.connect(this.audioCtx.destination);
      this.workletRegistered = false;
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  /**
   * Called inside the user's click handler (R55) to unlock AudioContext and
   * request microphone access before creating or joining a room-voice table.
   */
  async acquireMicrophone(): Promise<boolean> {
    this.ensureAudioContext();
    if (this.mediaStream && this.mediaStream.getAudioTracks().some((t) => t.readyState === 'live')) {
      return true;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
        video: false,
      });
      this.mediaStream = stream;
      return true;
    } catch {
      return false;
    }
  }

  async joinRoom(tableId: string, seatToken: string, seat: number): Promise<void> {
    if (this.tableId === tableId && this.seatToken === seatToken) {
      // Already joining or connected to this room (e.g. moving from Home -> /tables/:id -> /play/:id)
      this.seat = seat;
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume().catch(() => {});
      }
      return;
    }

    // Leave any different previous room
    if (this.tableId !== null && this.tableId !== tableId) {
      this.leaveRoom();
    }

    const seq = ++this.sessionSeq;
    this.tableId = tableId;
    this.seatToken = seatToken;
    this.seat = seat;

    const prefs = loadTableVoicePrefs(tableId);
    this.muted = prefs.muted;
    this.volume = prefs.volume;
    this.sentPackets = 0;
    this.sentBytes = 0;
    this.receivedPacketsBySeat = {};
    this.decodedFramesBySeat = {};
    this.lastOutputRms = 0;
    this.peakOutputRms = 0;

    this.ensureAudioContext();
    if (this.roomGain && this.audioCtx) {
      this.roomGain.gain.setValueAtTime(this.volume / 100, this.audioCtx.currentTime);
    }
    this.emit();

    const hasMic = await this.acquireMicrophone();
    if (seq !== this.sessionSeq) return;
    if (!hasMic) return;

    await this.setupCapturePipeline(seq);
    if (seq !== this.sessionSeq) return;

    this.connectSocket(seq);
  }

  private async setupCapturePipeline(seq: number): Promise<void> {
    const ctx = this.ensureAudioContext();
    if (!ctx || !this.mediaStream) return;
    if (this.sourceNode) return; // already wired

    // Initialize WebCodecs Opus AudioEncoder
    if (typeof AudioEncoder !== 'undefined' && !this.encoder) {
      try {
        const encoder = new AudioEncoder({
          output: (chunk) => {
            if (seq !== this.sessionSeq) return;
            if (this.muted) return;
            const ws = this.ws;
            if (!ws || ws.readyState !== WebSocket.OPEN) return;
            const payload = new Uint8Array(chunk.byteLength);
            chunk.copyTo(payload);
            const packet = encodeVoicePacket(this.seat, payload);
            try {
              ws.send(packet);
              this.sentPackets += 1;
              // Include 6-byte WebSocket client frame header for accurate R62 bitrate accounting
              this.sentBytes += packet.byteLength + 6;
            } catch {
              // ignore transient send error
            }
          },
          error: () => {
            // ignore encoder errors
          },
        });
        encoder.configure({
          codec: 'opus',
          sampleRate: VOICE_SAMPLE_RATE,
          numberOfChannels: 1,
          bitrate: VOICE_OPUS_BITRATE,
          opus: {
            frameDuration: 20_000,
            application: 'voip',
          },
        } as AudioEncoderConfig);
        this.encoder = encoder;
      } catch {
        this.encoder = null;
      }
    }

    const source = ctx.createMediaStreamSource(this.mediaStream);
    this.sourceNode = source;
    const silentSink = ctx.createGain();
    silentSink.gain.value = 0;
    silentSink.connect(ctx.destination);
    this.silentSink = silentSink;

    const handlePcmFrame = (rawSamples: Float32Array) => {
      if (seq !== this.sessionSeq) return;
      if (this.muted) {
        this.vad.reset();
        return;
      }
      const samples =
        ctx.sampleRate !== VOICE_SAMPLE_RATE
          ? resampleMono(rawSamples, ctx.sampleRate, VOICE_SAMPLE_RATE)
          : rawSamples;

      // R62: Send nothing while the person is silent
      if (!this.vad.process(samples)) {
        return;
      }

      const enc = this.encoder;
      if (!enc || enc.state !== 'configured' || typeof AudioData === 'undefined') return;
      if (enc.encodeQueueSize > 8) return;

      try {
        const frame = new AudioData({
          format: 'f32',
          sampleRate: VOICE_SAMPLE_RATE,
          numberOfFrames: samples.length,
          numberOfChannels: 1,
          timestamp: this.encodeTimestampUs,
          data: samples,
        });
        this.encodeTimestampUs += Math.round((samples.length / VOICE_SAMPLE_RATE) * 1_000_000);
        enc.encode(frame);
        frame.close();
      } catch {
        // ignore encode errors
      }
    };

    if (ctx.audioWorklet) {
      try {
        if (!this.workletRegistered) {
          const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
          const url = URL.createObjectURL(blob);
          try {
            await ctx.audioWorklet.addModule(url);
            this.workletRegistered = true;
          } finally {
            URL.revokeObjectURL(url);
          }
        }
        if (seq !== this.sessionSeq) return;
        const worklet = new AudioWorkletNode(ctx, 'guandan-voice-capture');
        worklet.port.onmessage = (ev) => {
          if (ev.data instanceof Float32Array) {
            handlePcmFrame(ev.data);
          }
        };
        source.connect(worklet);
        worklet.connect(silentSink);
        this.workletNode = worklet;
        return;
      } catch {
        // Fall through to ScriptProcessorNode fallback
      }
    }

    // Fallback for environments without AudioWorklet
    const scriptNode = ctx.createScriptProcessor(1024, 1, 1);
    let accum = new Float32Array(VOICE_FRAME_SAMPLES);
    let offset = 0;
    scriptNode.onaudioprocess = (ev) => {
      const ch = ev.inputBuffer.getChannelData(0);
      for (let i = 0; i < ch.length; i++) {
        accum[offset++] = ch[i];
        if (offset >= accum.length) {
          handlePcmFrame(accum);
          accum = new Float32Array(VOICE_FRAME_SAMPLES);
          offset = 0;
        }
      }
    };
    source.connect(scriptNode);
    scriptNode.connect(silentSink);
    this.scriptNode = scriptNode;
  }

  private connectSocket(seq: number, targetCopy: string | null = null): void {
    if (seq !== this.sessionSeq || !this.seatToken) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const copyParam = targetCopy ? `&copy=${encodeURIComponent(targetCopy)}` : '';
    const ws = new WebSocket(
      `${proto}//${window.location.host}/ws/voice?token=${encodeURIComponent(this.seatToken)}${copyParam}`,
    );
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    let movedToCopy: string | null = null;

    ws.onopen = () => {
      if (seq !== this.sessionSeq) {
        ws.close();
        return;
      }
      this.reconnectAttempt = 0;
      this.connected = true;
      this.emit();
    };

    ws.onmessage = (event) => {
      if (seq !== this.sessionSeq) return;
      if (typeof event.data === 'string') {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'moved' && typeof msg.copy === 'string') {
            movedToCopy = msg.copy;
          }
        } catch {
          // ignore
        }
        return;
      }
      if (!(event.data instanceof ArrayBuffer)) return;
      const decoded = decodeVoicePacket(new Uint8Array(event.data));
      if (!decoded) return;
      // R56: Never play own voice back
      if (decoded.seat === this.seat) return;
      this.receivedPacketsBySeat[decoded.seat] = (this.receivedPacketsBySeat[decoded.seat] ?? 0) + 1;
      this.decodeRemoteAudio(decoded.seat, decoded.payload);
    };

    ws.onclose = (ev) => {
      if (seq !== this.sessionSeq) return;
      this.connected = false;
      this.emit();
      if (ev.code === 4000 || ev.code === 4001 || ev.code === 4003) return;
      if (ev.code === 4002 && movedToCopy) {
        this.reconnectAttempt = 0;
        const nextCopy = movedToCopy;
        this.reconnectTimer = window.setTimeout(() => {
          this.connectSocket(seq, nextCopy);
        }, 50);
        return;
      }
      this.reconnectAttempt += 1;
      const delay = Math.min(5000, 300 * Math.pow(1.6, this.reconnectAttempt)) + Math.random() * 250;
      this.reconnectTimer = window.setTimeout(() => {
        this.connectSocket(seq, null);
      }, delay);
    };
  }

  private getOrCreateRemoteDecoder(remoteSeat: number): RemoteDecoderState | null {
    const existing = this.remoteDecoders.get(remoteSeat);
    if (existing && existing.decoder.state === 'configured') return existing;
    if (typeof AudioDecoder === 'undefined') return null;

    try {
      const state: RemoteDecoderState = {
        decoder: new AudioDecoder({
          output: (audioData) => {
            this.playDecodedAudioData(remoteSeat, state, audioData);
          },
          error: () => {
            this.remoteDecoders.delete(remoteSeat);
          },
        }),
        nextPlayTime: 0,
        timestampUs: 0,
      };
      state.decoder.configure({
        codec: 'opus',
        sampleRate: VOICE_SAMPLE_RATE,
        numberOfChannels: 1,
      });
      this.remoteDecoders.set(remoteSeat, state);
      return state;
    } catch {
      return null;
    }
  }

  private decodeRemoteAudio(remoteSeat: number, opusPayload: Uint8Array): void {
    const remote = this.getOrCreateRemoteDecoder(remoteSeat);
    if (!remote || typeof EncodedAudioChunk === 'undefined') return;
    try {
      const chunk = new EncodedAudioChunk({
        type: 'key',
        timestamp: remote.timestampUs,
        data: opusPayload,
      });
      remote.timestampUs += 20_000;
      remote.decoder.decode(chunk);
    } catch {
      // ignore malformed packet
    }
  }

  private playDecodedAudioData(remoteSeat: number, remote: RemoteDecoderState, audioData: AudioData): void {
    try {
      const ctx = this.audioCtx;
      const gainNode = this.roomGain;
      if (!ctx || !gainNode || ctx.state === 'closed') return;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }

      const frames = audioData.numberOfFrames;
      const sampleRate = audioData.sampleRate;
      const pcm = new Float32Array(frames);
      try {
        audioData.copyTo(pcm, { planeIndex: 0, format: 'f32-planar' });
      } catch {
        audioData.copyTo(pcm, { planeIndex: 0, format: 'f32' });
      }

      const audioBuf = ctx.createBuffer(1, frames, sampleRate);
      audioBuf.copyToChannel(pcm, 0);

      const src = ctx.createBufferSource();
      src.buffer = audioBuf;
      src.connect(gainNode);

      const now = ctx.currentTime;
      if (remote.nextPlayTime < now || remote.nextPlayTime > now + 0.35) {
        remote.nextPlayTime = now + 0.04;
      }
      src.start(remote.nextPlayTime);
      remote.nextPlayTime += audioBuf.duration;

      this.decodedFramesBySeat[remoteSeat] = (this.decodedFramesBySeat[remoteSeat] ?? 0) + 1;
      const scaledRms = computeRms(pcm) * gainNode.gain.value;
      this.lastOutputRms = scaledRms;
      if (scaledRms > this.peakOutputRms) {
        this.peakOutputRms = scaledRms;
      }
    } finally {
      audioData.close();
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.vad.reset();
    }
    if (this.tableId) {
      saveTableVoicePrefs(this.tableId, this.muted, this.volume);
    }
    this.emit();
  }

  toggleMute(): void {
    this.setMuted(!this.muted);
  }

  setVolume(volume: number): void {
    const clamped = Math.min(100, Math.max(0, Math.round(volume)));
    this.volume = clamped;
    if (this.roomGain && this.audioCtx && this.audioCtx.state !== 'closed') {
      this.roomGain.gain.value = clamped / 100;
    }
    if (this.tableId) {
      saveTableVoicePrefs(this.tableId, this.muted, this.volume);
    }
    this.emit();
  }

  leaveRoom(): void {
    this.sessionSeq += 1;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    if (this.workletNode) {
      try {
        this.workletNode.disconnect();
      } catch {
        // ignore
      }
      this.workletNode = null;
    }
    if (this.scriptNode) {
      try {
        this.scriptNode.disconnect();
      } catch {
        // ignore
      }
      this.scriptNode = null;
    }
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // ignore
      }
      this.sourceNode = null;
    }
    if (this.silentSink) {
      try {
        this.silentSink.disconnect();
      } catch {
        // ignore
      }
      this.silentSink = null;
    }
    if (this.encoder) {
      try {
        if (this.encoder.state !== 'closed') this.encoder.close();
      } catch {
        // ignore
      }
      this.encoder = null;
    }
    for (const remote of this.remoteDecoders.values()) {
      try {
        if (remote.decoder.state !== 'closed') remote.decoder.close();
      } catch {
        // ignore
      }
    }
    this.remoteDecoders.clear();

    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      this.mediaStream = null;
    }

    this.vad.reset();
    this.tableId = null;
    this.seatToken = null;
    this.connected = false;
    this.emit();
  }

  getDebugSnapshot(): VoiceDebugSnapshot {
    return {
      connected: this.connected,
      muted: this.muted,
      volume: this.volume,
      gainValue: this.roomGain ? this.roomGain.gain.value : this.volume / 100,
      sentPackets: this.sentPackets,
      sentBytes: this.sentBytes,
      receivedPacketsBySeat: { ...this.receivedPacketsBySeat },
      decodedFramesBySeat: { ...this.decodedFramesBySeat },
      outputRms: this.lastOutputRms,
      peakOutputRms: this.peakOutputRms,
    };
  }
}

export const voiceRoom = new VoiceRoomController();

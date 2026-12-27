/**
 * Pure 16 kHz input / 24 kHz output PCM helpers and a gapless Web Audio
 * stream player for Gemini Live 1 over WebSocket (`output.audio.append`).
 */

type AudioContextWithSink = AudioContext & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

export function downsampleTo16kInt16(
  float32: Float32Array,
  inputSampleRate: number,
): Int16Array {
  if (float32.length === 0) return new Int16Array(0);
  const targetRate = 16000;

  if (inputSampleRate === targetRate) {
    const out = new Int16Array(float32.length);
    for (let i = 0; i < float32.length; i++) {
      const clamped = Math.max(-1, Math.min(1, float32[i]));
      out[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    }
    return out;
  }

  const ratio = inputSampleRate / targetRate;
  const outLen = Math.max(1, Math.floor(float32.length / ratio));
  const out = new Int16Array(outLen);

  for (let i = 0; i < outLen; i++) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const s0 = float32[idx] ?? 0;
    const s1 = float32[Math.min(idx + 1, float32.length - 1)] ?? s0;
    const interpolated = s0 + (s1 - s0) * frac;
    const clamped = Math.max(-1, Math.min(1, interpolated));
    out[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }

  return out;
}

export function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Decodes base64-encoded 24 kHz 16-bit little-endian mono PCM into Float32 samples.
 * Returns null for empty or tiny leading all-zero chunks (<= 4 bytes).
 */
export function base64Pcm24kToFloat32(base64: string): Float32Array<ArrayBuffer> | null {
  if (!base64) return null;
  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    return null;
  }
  const len = binary.length;
  if (len < 2) return null;

  // Discard tiny leading all-zero chunks per Gemini Live API best practices.
  if (len <= 4) {
    let allZero = true;
    for (let i = 0; i < len; i++) {
      if (binary.charCodeAt(i) !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) return null;
  }

  const sampleCount = Math.floor(len / 2);
  const view = new DataView(new ArrayBuffer(sampleCount * 2));
  const bytes = new Uint8Array(view.buffer);
  for (let i = 0; i < sampleCount * 2; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  const float32: Float32Array<ArrayBuffer> = new Float32Array(new ArrayBuffer(sampleCount * 4));
  for (let i = 0; i < sampleCount; i++) {
    float32[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return float32;
}

/**
 * Gapless 24 kHz PCM player powered by a single AudioContext + AudioBufferSourceNode
 * queue — uses the exact same multimedia speaker path as YouTube and the Chime Test,
 * bypassing Chrome's WebRTC <audio> / Communications-device silent audio bugs.
 */
export class PcmStreamPlayer {
  private ctx: AudioContextWithSink | null = null;
  private gain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private sources = new Set<AudioBufferSourceNode>();
  private nextStartTime = 0;
  private sampleRate = 24000;
  private sinkId = "";
  private rafId: number | null = null;
  private onLevel?: (level: number) => void;
  private onStateChange?: (state: string) => void;
  public packetsPlayed = 0;

  constructor(options?: {
    onLevel?: (level: number) => void;
    onStateChange?: (state: string) => void;
  }) {
    this.onLevel = options?.onLevel;
    this.onStateChange = options?.onStateChange;
  }

  unlock(sinkId?: string): AudioContextWithSink {
    if (sinkId !== undefined) this.sinkId = sinkId;

    if (!this.ctx || this.ctx.state === "closed") {
      this.ctx = new AudioContext() as AudioContextWithSink;
      this.gain = this.ctx.createGain();
      this.gain.gain.value = 1;
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.gain.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
      this.nextStartTime = 0;
      this.packetsPlayed = 0;

      this.ctx.addEventListener("statechange", () => {
        this.onStateChange?.(this.ctx?.state ?? "closed");
      });
    }

    if (this.sinkId && typeof this.ctx.setSinkId === "function") {
      this.ctx.setSinkId(this.sinkId).catch(() => {});
    }

    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }

    this.startMeter();
    this.onStateChange?.(this.ctx.state);
    return this.ctx;
  }

  async setSink(sinkId: string): Promise<void> {
    this.sinkId = sinkId;
    if (this.ctx && sinkId && typeof this.ctx.setSinkId === "function") {
      await this.ctx.setSinkId(sinkId).catch(() => {});
    }
  }

  setOutputSampleRate(mimeType?: string): void {
    if (!mimeType) return;
    const match = /rate=(\d+)/i.exec(mimeType);
    if (match) {
      const rate = Number(match[1]);
      if (Number.isFinite(rate) && rate >= 8000 && rate <= 48000) {
        this.sampleRate = rate;
      }
    }
  }

  enqueueBase64Pcm(base64: string): boolean {
    const samples = base64Pcm24kToFloat32(base64);
    if (!samples) return false;

    const ctx = this.unlock();
    if (!this.gain) return false;

    const buffer = ctx.createBuffer(1, samples.length, this.sampleRate);
    buffer.copyToChannel(samples, 0);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.gain);

    const now = ctx.currentTime;
    if (this.nextStartTime < now + 0.02) {
      // Slight 40 ms jitter buffer for smooth playback across Wi-Fi variance.
      this.nextStartTime = now + 0.04;
    }

    const startAt = this.nextStartTime;
    this.nextStartTime = startAt + buffer.duration;
    this.sources.add(source);
    this.packetsPlayed += 1;

    source.onended = () => {
      this.sources.delete(source);
    };

    try {
      source.start(startAt);
      return true;
    } catch {
      this.sources.delete(source);
      return false;
    }
  }

  /** Immediately cuts queued speech (used on output.interrupted barge-in). */
  flush(): void {
    for (const source of this.sources) {
      try {
        source.onended = null;
        source.stop();
        source.disconnect();
      } catch {
        // Ignore already-stopped nodes.
      }
    }
    this.sources.clear();
    if (this.ctx) {
      this.nextStartTime = this.ctx.currentTime;
    } else {
      this.nextStartTime = 0;
    }
    this.onLevel?.(0);
  }

  async resume(): Promise<string> {
    const ctx = this.unlock();
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    this.onStateChange?.(ctx.state);
    return ctx.state;
  }

  getState(): string {
    return this.ctx?.state ?? "idle";
  }

  private startMeter(): void {
    if (this.rafId !== null || !this.analyser || !this.onLevel) return;
    const analyser = this.analyser;
    const onLevel = this.onLevel;
    const data = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      analyser.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i];
      onLevel(Math.min(1, sum / data.length / 80));
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  dispose(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.flush();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.gain = null;
    this.analyser = null;
    this.packetsPlayed = 0;
    this.onStateChange?.("idle");
    this.onLevel?.(0);
  }
}

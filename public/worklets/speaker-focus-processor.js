/**
 * Off-main-thread Primary-Speaker Focus AudioWorkletProcessor.
 *
 * Uses an adaptive near-field RMS envelope + ambient noise floor to pass the
 * closest/primary speaker cleanly while smoothly attenuating quieter far-field
 * background voices (e.g., another person talking across the room).
 *
 * Deliberately lightweight (no ML download / no COOP-COEP required).
 * Cannot separate two equally loud overlapping voices at the exact same
 * distance from the mic — documented honestly in README.md.
 */
class SpeakerFocusProcessor extends AudioWorkletProcessor {
  constructor() {
    super();

    this.enabled = true;
    this.thresholdRatio = 0.42;
    this.minFloorRms = 0.022;
    this.attenuationGain = 0.08;
    this.attackCoeff = this._timeToCoeff(8);
    this.releaseCoeff = this._timeToCoeff(240);
    this.noiseMarginMultiplier = 2.2;

    this.noiseFloorRms = 0.004;
    this.adaptiveBaselineRms = 0;
    this.lockedBaselineRms = 0;
    this.currentGain = 1;
    this.lastHoldFrames = 0;
    this.statsCounter = 0;
    this.lastRms = 0;
    this.lastSuppressed = false;
    this.lastIsSpeech = false;
    this.emitPcm = false;
    this.pcmTargetSamples = Math.round(sampleRate * 0.064);
    this.pcmBuffer = new Float32Array(this.pcmTargetSamples);
    this.pcmOffset = 0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== "object") return;

      if (msg.type === "config") {
        this.enabled = Boolean(msg.enabled);
        if (typeof msg.emitPcm === "boolean") this.emitPcm = msg.emitPcm;
        if (typeof msg.thresholdRatio === "number") this.thresholdRatio = msg.thresholdRatio;
        if (typeof msg.minFloorRms === "number") this.minFloorRms = msg.minFloorRms;
        if (typeof msg.attenuationGain === "number") this.attenuationGain = msg.attenuationGain;
        if (typeof msg.attackMs === "number") this.attackCoeff = this._timeToCoeff(msg.attackMs);
        if (typeof msg.releaseMs === "number") this.releaseCoeff = this._timeToCoeff(msg.releaseMs);
        if (typeof msg.noiseMarginMultiplier === "number") {
          this.noiseMarginMultiplier = msg.noiseMarginMultiplier;
        }
      } else if (msg.type === "baseline") {
        const val = typeof msg.rms === "number" && Number.isFinite(msg.rms) ? msg.rms : 0;
        this.lockedBaselineRms = Math.max(0, Math.min(0.8, val));
      } else if (msg.type === "reset") {
        this.adaptiveBaselineRms = 0;
        this.noiseFloorRms = 0.004;
      }
    };
  }

  _timeToCoeff(ms) {
    if (!ms || ms <= 0) return 0;
    // Block duration at sampleRate (128 samples per quantum).
    const samplesPerMs = sampleRate / 1000;
    return Math.exp(-1 / (ms * samplesPerMs));
  }

  _computeThreshold() {
    const activeBaseline =
      this.lockedBaselineRms > 0 ? this.lockedBaselineRms : this.adaptiveBaselineRms;
    return Math.max(
      this.minFloorRms,
      activeBaseline * this.thresholdRatio,
      this.noiseFloorRms * this.noiseMarginMultiplier,
    );
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input[0] || !output || !output[0]) {
      return true;
    }

    const inChannel = input[0];
    const outChannel = output[0];
    const len = inChannel.length;

    let sumSq = 0;
    for (let i = 0; i < len; i++) {
      const s = inChannel[i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / len);
    this.lastRms = rms;

    if (!this.enabled) {
      for (let i = 0; i < len; i++) {
        outChannel[i] = inChannel[i];
      }
      this.currentGain = 1;
      this.lastIsSpeech = rms > 0.018;
      this.lastSuppressed = false;
    } else {
      const threshold = this._computeThreshold();
      const isStrongVoice = rms >= threshold;

      if (isStrongVoice) {
        // Hold gate open briefly (~180 ms) so short pauses between words don't clip.
        this.lastHoldFrames = Math.round((0.18 * sampleRate) / len);
        if (this.lockedBaselineRms === 0) {
          // Learn primary speaker peak quickly, decay very slowly so soft chatter stays below.
          this.adaptiveBaselineRms =
            rms > this.adaptiveBaselineRms
              ? this.adaptiveBaselineRms * 0.72 + rms * 0.28
              : this.adaptiveBaselineRms * 0.9992 + rms * 0.0008;
        }
      } else {
        if (this.lastHoldFrames > 0) this.lastHoldFrames -= 1;
        // Slowly adapt ambient noise floor only when clearly below speech.
        if (rms < threshold * 0.75) {
          this.noiseFloorRms = this.noiseFloorRms * 0.992 + rms * 0.008;
        }
      }

      const gateOpen = isStrongVoice || this.lastHoldFrames > 0;
      const targetGain = gateOpen ? 1 : this.attenuationGain;
      this.lastIsSpeech = isStrongVoice;
      this.lastSuppressed = !gateOpen && rms > this.noiseFloorRms * 1.6 && rms > 0.007;

      const coeff = targetGain > this.currentGain ? this.attackCoeff : this.releaseCoeff;
      // Smooth per-block gain ramp to avoid clicks/zipper noise.
      let g = this.currentGain;
      for (let i = 0; i < len; i++) {
        g = coeff * g + (1 - coeff) * targetGain;
        outChannel[i] = inChannel[i] * g;
      }
      this.currentGain = g;
    }

    // Mirror mono processed output to extra output channels if present.
    for (let ch = 1; ch < output.length; ch++) {
      output[ch].set(outChannel);
    }

    // Optional zero-copy ~64 ms PCM emission for WebSocket transport mode.
    if (this.emitPcm) {
      let readIdx = 0;
      while (readIdx < len) {
        const space = this.pcmTargetSamples - this.pcmOffset;
        const copyCount = Math.min(space, len - readIdx);
        this.pcmBuffer.set(outChannel.subarray(readIdx, readIdx + copyCount), this.pcmOffset);
        this.pcmOffset += copyCount;
        readIdx += copyCount;

        if (this.pcmOffset >= this.pcmTargetSamples) {
          const chunk = this.pcmBuffer.slice(0);
          this.port.postMessage(
            { type: "pcm", samples: chunk, sampleRate },
            [chunk.buffer],
          );
          this.pcmOffset = 0;
        }
      }
    }

    // Post lightweight telemetry every ~30 blocks (~80 ms at 48 kHz).
    this.statsCounter += 1;
    if (this.statsCounter >= 30) {
      this.statsCounter = 0;
      this.port.postMessage({
        type: "stats",
        rms: this.lastRms,
        gateGain: this.currentGain,
        isSpeech: this.lastIsSpeech,
        suppressed: this.lastSuppressed,
        threshold: this.enabled ? this._computeThreshold() : 0,
      });
    }

    return true;
  }
}

registerProcessor("speaker-focus-processor", SpeakerFocusProcessor);

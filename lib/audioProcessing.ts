export type FocusLevel = "off" | "balanced" | "strict";
export type AutoCutSeconds = 0 | 3 | 5;

export interface FocusPreset {
  id: FocusLevel;
  label: string;
  description: string;
  /** Fraction of primary-speaker baseline RMS required to keep the gate open. */
  thresholdRatio: number;
  /** Minimum absolute RMS cutoff when no speaker baseline is learned yet. */
  minFloorRms: number;
  /** Multiplier applied when background audio falls below the gate (soft suppression). */
  attenuationGain: number;
  /** Smoothing time constants in milliseconds. */
  attackMs: number;
  releaseMs: number;
  /** Margin above ambient noise floor required before speech can open the gate. */
  noiseMarginMultiplier: number;
}

export const FOCUS_PRESETS: Record<FocusLevel, FocusPreset> = {
  off: {
    id: "off",
    label: "Off",
    description: "Standard browser noise suppression only",
    thresholdRatio: 0,
    minFloorRms: 0,
    attenuationGain: 1,
    attackMs: 0,
    releaseMs: 0,
    noiseMarginMultiplier: 1,
  },
  balanced: {
    id: "balanced",
    label: "Balanced",
    description: "Suppresses softer far-field voices (-22 dB)",
    thresholdRatio: 0.42,
    minFloorRms: 0.022,
    attenuationGain: 0.08,
    attackMs: 8,
    releaseMs: 240,
    noiseMarginMultiplier: 2.2,
  },
  strict: {
    id: "strict",
    label: "Strict",
    description: "Aggressive near-field focus (-30 dB, best with mic close)",
    thresholdRatio: 0.62,
    minFloorRms: 0.036,
    attenuationGain: 0.03,
    attackMs: 6,
    releaseMs: 180,
    noiseMarginMultiplier: 2.8,
  },
};

export const FOCUS_OPTIONS: FocusPreset[] = [
  FOCUS_PRESETS.off,
  FOCUS_PRESETS.balanced,
  FOCUS_PRESETS.strict,
];

export const AUTO_CUT_OPTIONS: { seconds: AutoCutSeconds; label: string }[] = [
  { seconds: 0, label: "Off" },
  { seconds: 3, label: "3s" },
  { seconds: 5, label: "5s" },
];

export function resolveFocusLevel(raw: unknown): FocusLevel {
  if (raw === "off" || raw === "balanced" || raw === "strict") {
    return raw;
  }
  return "balanced";
}

export function resolveAutoCutSeconds(raw: unknown): AutoCutSeconds {
  if (raw === 0 || raw === 3 || raw === 5) return raw;
  if (raw === "0") return 0;
  if (raw === "3") return 3;
  if (raw === "5") return 5;
  return 5;
}

/**
 * Computes the adaptive near-field RMS gate threshold from the learned
 * primary-speaker baseline and the ambient room noise floor.
 */
export function computeAdaptiveGateThreshold(
  baselineRms: number,
  noiseFloorRms: number,
  level: FocusLevel,
): number {
  const preset = FOCUS_PRESETS[level];
  if (level === "off") return 0;

  const safeBaseline = Number.isFinite(baselineRms) && baselineRms > 0 ? baselineRms : 0;
  const safeNoise = Number.isFinite(noiseFloorRms) && noiseFloorRms > 0 ? noiseFloorRms : 0;

  const baselineCutoff = safeBaseline * preset.thresholdRatio;
  const noiseCutoff = safeNoise * preset.noiseMarginMultiplier;

  return Math.max(preset.minFloorRms, baselineCutoff, noiseCutoff);
}

export interface SilenceEvaluation {
  remainingSec: number | null;
  shouldCommit: boolean;
}

/**
 * Pure turn-end evaluator for the Silence Auto-Cut countdown.
 * Only starts counting after the primary speaker has spoken in the current turn.
 */
export function evaluateSilenceCountdown(params: {
  autoCutSeconds: AutoCutSeconds;
  turnHasSpeech: boolean;
  lastSpeechAtMs: number | null;
  nowMs: number;
  alreadyCommitted: boolean;
  isAgentBusy: boolean;
}): SilenceEvaluation {
  const {
    autoCutSeconds,
    turnHasSpeech,
    lastSpeechAtMs,
    nowMs,
    alreadyCommitted,
    isAgentBusy,
  } = params;

  if (
    autoCutSeconds === 0 ||
    !turnHasSpeech ||
    lastSpeechAtMs === null ||
    alreadyCommitted ||
    isAgentBusy
  ) {
    return { remainingSec: null, shouldCommit: false };
  }

  const elapsedMs = Math.max(0, nowMs - lastSpeechAtMs);
  const targetMs = autoCutSeconds * 1000;

  if (elapsedMs >= targetMs) {
    return { remainingSec: 0, shouldCommit: true };
  }

  const remainingMs = targetMs - elapsedMs;
  return {
    remainingSec: Math.ceil(remainingMs / 1000),
    shouldCommit: false,
  };
}

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeAdaptiveGateThreshold,
  evaluateSilenceCountdown,
  resolveAutoCutSeconds,
  resolveFocusLevel,
} from "./audioProcessing.ts";

describe("audioProcessing", () => {
  it("resolves focus level and auto-cut seconds safely", () => {
    assert.equal(resolveFocusLevel("strict"), "strict");
    assert.equal(resolveFocusLevel("invalid"), "balanced");
    assert.equal(resolveAutoCutSeconds(3), 3);
    assert.equal(resolveAutoCutSeconds("0"), 0);
    assert.equal(resolveAutoCutSeconds(99), 5);
  });

  it("computes adaptive gate threshold strictly higher in strict mode", () => {
    assert.equal(computeAdaptiveGateThreshold(0.12, 0.01, "off"), 0);

    const balanced = computeAdaptiveGateThreshold(0.15, 0.008, "balanced");
    const strict = computeAdaptiveGateThreshold(0.15, 0.008, "strict");

    assert.ok(balanced > 0.022);
    assert.ok(strict > balanced);

    // Falls back to minFloorRms when no voice baseline has been learned yet.
    assert.equal(computeAdaptiveGateThreshold(0, 0.001, "balanced"), 0.022);
    // Respects noisy rooms above the static floor.
    const noisy = computeAdaptiveGateThreshold(0.05, 0.03, "balanced");
    assert.ok(noisy >= 0.066);
  });

  it("evaluates 5s silence auto-cut countdown cleanly", () => {
    // Does not start before user has spoken.
    assert.deepEqual(
      evaluateSilenceCountdown({
        autoCutSeconds: 5,
        turnHasSpeech: false,
        lastSpeechAtMs: null,
        nowMs: 10000,
        alreadyCommitted: false,
        isAgentBusy: false,
      }),
      { remainingSec: null, shouldCommit: false },
    );

    // Counts down cleanly mid-silence.
    assert.deepEqual(
      evaluateSilenceCountdown({
        autoCutSeconds: 5,
        turnHasSpeech: true,
        lastSpeechAtMs: 10000,
        nowMs: 12100,
        alreadyCommitted: false,
        isAgentBusy: false,
      }),
      { remainingSec: 3, shouldCommit: false },
    );

    // Triggers commit once full 5s silence elapses.
    assert.deepEqual(
      evaluateSilenceCountdown({
        autoCutSeconds: 5,
        turnHasSpeech: true,
        lastSpeechAtMs: 10000,
        nowMs: 15050,
        alreadyCommitted: false,
        isAgentBusy: false,
      }),
      { remainingSec: 0, shouldCommit: true },
    );

    // Suppresses when already committed, disabled, or agent is busy.
    assert.deepEqual(
      evaluateSilenceCountdown({
        autoCutSeconds: 5,
        turnHasSpeech: true,
        lastSpeechAtMs: 10000,
        nowMs: 16000,
        alreadyCommitted: true,
        isAgentBusy: false,
      }),
      { remainingSec: null, shouldCommit: false },
    );
    assert.deepEqual(
      evaluateSilenceCountdown({
        autoCutSeconds: 0,
        turnHasSpeech: true,
        lastSpeechAtMs: 10000,
        nowMs: 16000,
        alreadyCommitted: false,
        isAgentBusy: false,
      }),
      { remainingSec: null, shouldCommit: false },
    );
  });
});

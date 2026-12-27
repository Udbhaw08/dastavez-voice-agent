import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  base64Pcm24kToFloat32,
  downsampleTo16kInt16,
  int16ToBase64,
} from "./pcmAudio.ts";

describe("pcmAudio", () => {
  it("downsamples 48kHz float audio to 16kHz Int16 PCM cleanly", () => {
    const input = new Float32Array(480);
    for (let i = 0; i < input.length; i++) {
      input[i] = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.5;
    }
    const pcm = downsampleTo16kInt16(input, 48000);
    assert.equal(pcm.length, 160);
    // Clamped within Int16 range and non-zero amplitude preserved.
    let peak = 0;
    for (let i = 0; i < pcm.length; i++) {
      peak = Math.max(peak, Math.abs(pcm[i]));
    }
    assert.ok(peak > 12000 && peak < 20000);
  });

  it("round-trips Int16 PCM through base64 accurately", () => {
    const original = new Int16Array([0, 1000, -1000, 16384, -16384, 32767, -32768]);
    const b64 = int16ToBase64(original);
    const decoded = base64Pcm24kToFloat32(b64);
    assert.ok(decoded !== null);
    assert.equal(decoded.length, original.length);
    for (let i = 0; i < original.length; i++) {
      assert.ok(Math.abs(decoded[i] - original[i] / 0x8000) < 0.001);
    }
  });

  it("discards empty or tiny leading all-zero chunks", () => {
    assert.equal(base64Pcm24kToFloat32(""), null);
    assert.equal(base64Pcm24kToFloat32("AAAA"), null); // 3 zero bytes
    assert.equal(base64Pcm24kToFloat32("AAAAAA=="), null); // 4 zero bytes
    // Non-zero 4-byte chunk is preserved.
    const valid = base64Pcm24kToFloat32(int16ToBase64(new Int16Array([500, -500])));
    assert.ok(valid !== null && valid.length === 2);
  });
});

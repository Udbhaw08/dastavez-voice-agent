"use client";

import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Mic,
  Volume2,
  AlertTriangle,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

export interface LiveAudioDiagnostics {
  transportMode: "websocket" | "webrtc";
  pcmPacketsPlayed: number;
  ctxState: string;
  trackState: string;
  trackMuted: boolean | null;
  remoteTrackCount: number;
  audioElPaused: boolean | null;
  audioElMuted: boolean | null;
  playbackMode: "webaudio" | "element";
}

interface AudioCheckPanelProps {
  isActive: boolean;
  micLevel: number;
  speakerLevel: number;
  diagnostics: LiveAudioDiagnostics;
  selectedOutputId: string;
  lockedBaselineRms: number;
  onSelectOutputId: (deviceId: string) => void;
  onTogglePlaybackMode: (mode: "webaudio" | "element") => void;
  onToggleTransportMode: (mode: "websocket" | "webrtc") => void;
  onLockVoiceBaseline: (rms: number) => void;
}

type AudioContextWithSink = AudioContext & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

export function AudioCheckPanel({
  isActive,
  micLevel,
  speakerLevel,
  diagnostics,
  selectedOutputId,
  lockedBaselineRms,
  onSelectOutputId,
  onTogglePlaybackMode,
  onToggleTransportMode,
  onLockVoiceBaseline,
}: AudioCheckPanelProps) {
  const [open, setOpen] = useState(true);
  const [speakerTestStatus, setSpeakerTestStatus] = useState<string | null>(null);
  const [micTestRunning, setMicTestRunning] = useState(false);
  const [lockRunning, setLockRunning] = useState(false);
  const [lockMessage, setLockMessage] = useState<string | null>(null);
  const [micTestLevel, setMicTestLevel] = useState(0);
  const [micTestPeak, setMicTestPeak] = useState(0);
  const [micTestLabel, setMicTestLabel] = useState<string | null>(null);
  const [micTestError, setMicTestError] = useState<string | null>(null);
  const [outputDevices, setOutputDevices] = useState<MediaDeviceInfo[]>([]);

  const testStreamRef = useRef<MediaStream | null>(null);
  const testCtxRef = useRef<AudioContext | null>(null);
  const testRafRef = useRef<number | null>(null);
  const testTimerRef = useRef<number | null>(null);

  const loadOutputDevices = useCallback(async () => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const devices = await navigator.mediaDevices.enumerateDevices();
      setOutputDevices(devices.filter((d) => d.kind === "audiooutput"));
    } catch {
      // Ignore if enumerateDevices is restricted.
    }
  }, []);

  useEffect(() => {
    loadOutputDevices();
  }, [loadOutputDevices]);

  const stopMicTest = useCallback(() => {
    if (testTimerRef.current !== null) {
      window.clearTimeout(testTimerRef.current);
      testTimerRef.current = null;
    }
    if (testRafRef.current !== null) {
      cancelAnimationFrame(testRafRef.current);
      testRafRef.current = null;
    }
    if (testCtxRef.current) {
      testCtxRef.current.close().catch(() => {});
      testCtxRef.current = null;
    }
    if (testStreamRef.current) {
      for (const track of testStreamRef.current.getTracks()) {
        track.stop();
      }
      testStreamRef.current = null;
    }
    setMicTestRunning(false);
    setLockRunning(false);
    setMicTestLevel(0);
  }, []);

  useEffect(() => {
    return () => {
      stopMicTest();
    };
  }, [stopMicTest]);

  const playSpeakerTestTone = async () => {
    setSpeakerTestStatus("Playing chime...");
    try {
      const ctx = new AudioContext() as AudioContextWithSink;
      if (selectedOutputId && typeof ctx.setSinkId === "function") {
        await ctx.setSinkId(selectedOutputId).catch(() => {});
      }
      if (ctx.state === "suspended") {
        await ctx.resume();
      }

      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(523.25, now); // C5
      osc.frequency.setValueAtTime(659.25, now + 0.22); // E5
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.28, now + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.6);

      window.setTimeout(() => {
        ctx.close().catch(() => {});
        setSpeakerTestStatus(
          "Chime sent (C5 → E5). If you heard it, your browser speaker output works!",
        );
      }, 650);
    } catch (err) {
      setSpeakerTestStatus(
        `Speaker test failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const startMicTest = async () => {
    if (micTestRunning) {
      stopMicTest();
      return;
    }
    setMicTestError(null);
    setMicTestPeak(0);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      testStreamRef.current = stream;
      const track = stream.getAudioTracks()[0];
      setMicTestLabel(track?.label || "Default microphone");
      loadOutputDevices();

      const ctx = new AudioContext();
      if (ctx.state === "suspended") await ctx.resume();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      testCtxRef.current = ctx;

      setMicTestRunning(true);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        const level = Math.min(1, sum / data.length / 80);
        setMicTestLevel(level);
        setMicTestPeak((prev) => Math.max(prev, level));
        testRafRef.current = requestAnimationFrame(tick);
      };
      testRafRef.current = requestAnimationFrame(tick);

      testTimerRef.current = window.setTimeout(() => {
        stopMicTest();
      }, 5000);
    } catch (err) {
      setMicTestError(
        err instanceof Error ? err.message : "Could not access microphone.",
      );
    }
  };

  const lockMyVoice = async () => {
    if (lockRunning || micTestRunning || isActive) return;
    setMicTestError(null);
    setLockMessage("Speak normally for 2 seconds...");
    setLockRunning(true);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: false,
        },
      });
      testStreamRef.current = stream;
      const ctx = new AudioContext();
      if (ctx.state === "suspended") await ctx.resume();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      testCtxRef.current = ctx;

      const samples: number[] = [];
      const buf = new Float32Array(analyser.fftSize);
      const tick = () => {
        analyser.getFloatTimeDomainData(buf);
        let sumSq = 0;
        for (let i = 0; i < buf.length; i++) sumSq += buf[i] * buf[i];
        const rms = Math.sqrt(sumSq / buf.length);
        if (rms > 0.01) samples.push(rms);
        setMicTestLevel(Math.min(1, rms * 8));
        testRafRef.current = requestAnimationFrame(tick);
      };
      testRafRef.current = requestAnimationFrame(tick);

      testTimerRef.current = window.setTimeout(() => {
        stopMicTest();
        if (samples.length < 3) {
          setLockMessage("Too quiet to lock — speak a bit closer to the mic and retry.");
          return;
        }
        samples.sort((a, b) => a - b);
        const medianRms = samples[Math.floor(samples.length * 0.65)];
        onLockVoiceBaseline(medianRms);
        setLockMessage(
          `Voice baseline locked (RMS ${medianRms.toFixed(3)}). Softer background voices will be attenuated.`,
        );
      }, 2200);
    } catch (err) {
      stopMicTest();
      setMicTestError(
        err instanceof Error ? err.message : "Could not capture voice baseline.",
      );
    }
  };

  const displayedMic = isActive ? micLevel : micTestLevel;

  return (
    <div className="border-t border-line bg-paper/60">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between px-5 py-2.5 text-xs font-medium text-muted hover:text-ink transition"
      >
        <span className="inline-flex items-center gap-1.5">
          <Volume2 className="h-3.5 w-3.5 text-accent" />
          Mic &amp; Speaker Check
        </span>
        {open ? (
          <ChevronUp className="h-4 w-4" />
        ) : (
          <ChevronDown className="h-4 w-4" />
        )}
      </button>

      {open ? (
        <div className="px-5 pb-4 space-y-3">
          {/* Quick self-test buttons (zero API quota used!) */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={playSpeakerTestTone}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-card px-3 py-1.5 text-xs font-medium text-ink hover:bg-paper transition"
            >
              <Volume2 className="h-3.5 w-3.5 text-accent" />
              Test Speaker (Chime)
            </button>
            <button
              type="button"
              disabled={isActive || lockRunning}
              onClick={startMicTest}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-card px-3 py-1.5 text-xs font-medium text-ink hover:bg-paper disabled:opacity-50 transition"
            >
              <Mic className="h-3.5 w-3.5 text-accent" />
              {micTestRunning ? "Stop Mic Test" : "Test Mic (5s)"}
            </button>
            <button
              type="button"
              disabled={isActive || micTestRunning || lockRunning}
              onClick={lockMyVoice}
              title="Measures your normal speaking volume for 2 seconds so quieter background voices are attenuated"
              className="inline-flex items-center gap-1.5 rounded-lg border border-accent/30 bg-accentSoft px-3 py-1.5 text-xs font-medium text-accent hover:bg-accent/15 disabled:opacity-50 transition"
            >
              {lockRunning
                ? "Speak now (2s)..."
                : lockedBaselineRms > 0
                  ? "Re-lock My Voice"
                  : "Lock My Voice (2s)"}
            </button>
          </div>

          {lockMessage ? (
            <p className="text-[11px] text-accent flex items-start gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span>{lockMessage}</span>
            </p>
          ) : null}

          {speakerTestStatus ? (
            <p className="text-[11px] text-muted flex items-start gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-accent mt-0.5" />
              <span>{speakerTestStatus}</span>
            </p>
          ) : null}

          {micTestError ? (
            <p className="text-[11px] text-dangerInk flex items-start gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span>{micTestError}</span>
            </p>
          ) : null}

          {/* Output device selector (if Chrome exposes multiple speakers/headsets) */}
          {outputDevices.length > 0 ? (
            <label htmlFor="audio-output-select" className="block">
              <span className="text-[10px] font-medium uppercase tracking-wider text-muted">
                Speaker Output Device
              </span>
              <select
                id="audio-output-select"
                name="audioOutputDevice"
                value={selectedOutputId}
                onChange={(e) => onSelectOutputId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-line bg-card px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
              >
                <option value="">System Default Speaker</option>
                {outputDevices.map((d, i) => (
                  <option key={d.deviceId || `out-${i}`} value={d.deviceId}>
                    {d.label || `Speaker ${i + 1}`}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          {/* Transport toggle (WebSocket PCM fixes Chrome WebRTC silent audio!) */}
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="text-muted">Transport:</span>
            <div className="inline-flex rounded-lg border border-line bg-card p-0.5">
              <button
                type="button"
                disabled={isActive}
                onClick={() => onToggleTransportMode("websocket")}
                title="Direct 24 kHz PCM over WebSocket (recommended for Chrome, mobile, and strict Wi-Fi)"
                className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition disabled:opacity-50 ${
                  diagnostics.transportMode === "websocket"
                    ? "bg-accent text-white"
                    : "text-muted hover:text-ink"
                }`}
              >
                WebSocket PCM
              </button>
              <button
                type="button"
                disabled={isActive}
                onClick={() => onToggleTransportMode("webrtc")}
                title="Legacy browser WebRTC track playback"
                className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition disabled:opacity-50 ${
                  diagnostics.transportMode === "webrtc"
                    ? "bg-accent text-white"
                    : "text-muted hover:text-ink"
                }`}
              >
                WebRTC
              </button>
            </div>
          </div>

          {/* Playback engine toggle (applies only to WebRTC fallback) */}
          {diagnostics.transportMode === "webrtc" ? (
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-muted">WebRTC audio engine:</span>
              <div className="inline-flex rounded-lg border border-line bg-card p-0.5">
                <button
                  type="button"
                  onClick={() => onTogglePlaybackMode("element")}
                  className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                    diagnostics.playbackMode === "element"
                      ? "bg-accent text-white"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  &lt;audio&gt;
                </button>
                <button
                  type="button"
                  onClick={() => onTogglePlaybackMode("webaudio")}
                  className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                    diagnostics.playbackMode === "webaudio"
                      ? "bg-accent text-white"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  Web Audio
                </button>
              </div>
            </div>
          ) : null}

          {/* Live diagnostic meters */}
          {(micTestRunning || micTestPeak > 0 || isActive) ? (
            <div className="rounded-lg border border-line bg-card p-2.5 space-y-1.5 text-[10px] font-mono">
              <div className="flex items-center gap-2">
                <span className="w-8 text-muted">MIC</span>
                <div className="h-1.5 flex-1 rounded-full bg-line overflow-hidden">
                  <div
                    className="h-full rounded-full bg-accent transition-all duration-75"
                    style={{ width: `${Math.round(displayedMic * 100)}%` }}
                  />
                </div>
                <span className="w-8 text-right text-muted">
                  {Math.round(displayedMic * 100)}%
                </span>
              </div>
              {isActive ? (
                <div className="flex items-center gap-2">
                  <span className="w-8 text-muted">SPK</span>
                  <div className="h-1.5 flex-1 rounded-full bg-line overflow-hidden">
                    <div
                      className="h-full rounded-full bg-ink transition-all duration-75"
                      style={{ width: `${Math.round(speakerLevel * 100)}%` }}
                    />
                  </div>
                  <span className="w-8 text-right text-muted">
                    {Math.round(speakerLevel * 100)}%
                  </span>
                </div>
              ) : null}
              {micTestLabel && !isActive ? (
                <div className="text-muted truncate">
                  Input: {micTestLabel} · peak {Math.round(micTestPeak * 100)}%
                </div>
              ) : null}
              {isActive ? (
                <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-muted pt-0.5 border-t border-line/60">
                  <span>
                    tx:{" "}
                    <strong className="text-ink">
                      {diagnostics.transportMode === "websocket" ? "ws-pcm" : "webrtc"}
                    </strong>
                  </span>
                  <span>ctx: <strong className="text-ink">{diagnostics.ctxState}</strong></span>
                  {diagnostics.transportMode === "websocket" ? (
                    <span>
                      pkts: <strong className="text-ink">{diagnostics.pcmPacketsPlayed}</strong>
                    </span>
                  ) : (
                    <>
                      <span>
                        el:{" "}
                        <strong className="text-ink">
                          {diagnostics.audioElPaused === null
                            ? "—"
                            : diagnostics.audioElPaused
                              ? "paused"
                              : "playing"}
                        </strong>
                      </span>
                      <span>
                        elMuted:{" "}
                        <strong className="text-ink">
                          {diagnostics.audioElMuted === null
                            ? "—"
                            : String(diagnostics.audioElMuted)}
                        </strong>
                      </span>
                      <span>tracks: <strong className="text-ink">{diagnostics.remoteTrackCount}</strong></span>
                      <span>track: <strong className="text-ink">{diagnostics.trackState}</strong></span>
                    </>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

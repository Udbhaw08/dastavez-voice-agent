"use client";

import { GoogleGenAI, InteractionWebRTCTransport } from "@google/genai";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LiveAudioDiagnostics } from "@/components/AudioCheckPanel";
import {
  type AutoCutSeconds,
  evaluateSilenceCountdown,
  FOCUS_PRESETS,
  type FocusLevel,
} from "@/lib/audioProcessing";
import {
  createToolLogEntry,
  executeToolCall,
} from "@/lib/packetReducer";
import {
  downsampleTo16kInt16,
  int16ToBase64,
  PcmStreamPlayer,
} from "@/lib/pcmAudio";
import type {
  DisputePacket,
  LanguageMode,
  SessionPhase,
  SessionTelemetry,
  ToolLogEntry,
  TranscriptLine,
} from "@/lib/types";

interface UseVoiceAgentOptions {
  packet: DisputePacket;
  onPacketChange: (next: DisputePacket) => void;
  languageMode: LanguageMode;
}

type LiveSessionHandle = Awaited<
  ReturnType<GoogleGenAI["interactions"]["connect"]>
>;

type AudioContextWithSink = AudioContext & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

type AudioElementWithSink = HTMLAudioElement & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

interface GenericLiveEvent {
  event_type?: string;
  status?: string;
  data?: string;
  mime_type?: string;
  transcript_id?: string;
  source?: "user" | "model";
  transcription_type?: "interim" | "final";
  text?: string;
  call_id?: string;
  name?: string;
  arguments?: unknown;
  error?: { code?: string; message?: string };
}

const EMPTY_TELEMETRY: SessionTelemetry = {
  startedAt: null,
  durationSeconds: 0,
  userTurns: 0,
  toolCalls: 0,
  bargeIns: 0,
  errors: 0,
};

function describeMicError(err: unknown): string {
  const name = err instanceof Error ? err.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Microphone permission blocked. Allow mic access in your browser bar and try again.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No microphone found. Plug in a headset or check your audio input settings.";
  }
  return err instanceof Error ? err.message : "Could not access microphone.";
}

export function useVoiceAgent({
  packet,
  onPacketChange,
  languageMode,
}: UseVoiceAgentOptions) {
  const [phase, setPhase] = useState<SessionPhase>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [remoteAudioConnected, setRemoteAudioConnected] = useState(false);
  const [speakerLevel, setSpeakerLevel] = useState(0);
  const [selectedOutputId, setSelectedOutputId] = useState("");
  const [transportMode, setTransportMode] = useState<"websocket" | "webrtc">("websocket");
  const [playbackMode, setPlaybackMode] = useState<"webaudio" | "element">("element");
  const [focusLevel, setFocusLevel] = useState<FocusLevel>("balanced");
  const [autoCutSeconds, setAutoCutSeconds] = useState<AutoCutSeconds>(5);
  const [lockedBaselineRms, setLockedBaselineRms] = useState<number>(0);
  const [backgroundSuppressed, setBackgroundSuppressed] = useState(false);
  const [workletActive, setWorkletActive] = useState(false);
  const [silenceRemainingSec, setSilenceRemainingSec] = useState<number | null>(null);
  const [pcmPacketsPlayed, setPcmPacketsPlayed] = useState(0);
  const [audioDiagnostics, setAudioDiagnostics] = useState<LiveAudioDiagnostics>({
    transportMode: "websocket",
    pcmPacketsPlayed: 0,
    ctxState: "idle",
    trackState: "none",
    trackMuted: null,
    remoteTrackCount: 0,
    audioElPaused: null,
    audioElMuted: null,
    playbackMode: "element",
  });
  const [transcript, setTranscript] = useState<TranscriptLine[]>([]);
  const [toolLogs, setToolLogs] = useState<ToolLogEntry[]>([]);
  const [telemetry, setTelemetry] = useState<SessionTelemetry>(EMPTY_TELEMETRY);
  const [sessionMeta, setSessionMeta] = useState<{
    model: string;
    voice: string;
  } | null>(null);

  const packetRef = useRef<DisputePacket>(packet);
  const sessionRef = useRef<LiveSessionHandle | null>(null);
  const transportRef = useRef<InteractionWebRTCTransport | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const rawMicStreamRef = useRef<MediaStream | null>(null);
  const workletCtxRef = useRef<AudioContext | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const pcmPlayerRef = useRef<PcmStreamPlayer | null>(null);
  const transportModeRef = useRef<"websocket" | "webrtc">("websocket");
  const focusLevelRef = useRef<FocusLevel>("balanced");
  const autoCutSecondsRef = useRef<AutoCutSeconds>(5);
  const lockedBaselineRef = useRef<number>(0);
  const isMutedRef = useRef(false);
  const phaseRef = useRef<SessionPhase>("idle");
  const turnHasSpeechRef = useRef(false);
  const speechStreakStartRef = useRef<number | null>(null);
  const lastSpeechAtRef = useRef<number | null>(null);
  const turnCommittedRef = useRef(false);
  const suppressedDecayTimerRef = useRef<number | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const remoteAudioCtxRef = useRef<AudioContextWithSink | null>(null);
  const remoteSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const remoteGainRef = useRef<GainNode | null>(null);
  const remoteRafRef = useRef<number | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const playbackModeRef = useRef<"webaudio" | "element">("element");
  const selectedOutputIdRef = useRef("");
  const closingRef = useRef(false);
  const reconnectAttemptsRef = useRef(0);
  const finalizedTranscriptIdsRef = useRef<Set<string>>(new Set());
  const transcriptStateRef = useRef<
    Map<string, { source: "user" | "model"; committed: string; interim: string }>
  >(new Map());

  useEffect(() => {
    packetRef.current = packet;
  }, [packet]);

  useEffect(() => {
    phaseRef.current = phase;
    if (phase === "thinking" || phase === "speaking") {
      // Agent started responding — reset turn silence tracker.
      turnHasSpeechRef.current = false;
      speechStreakStartRef.current = null;
      lastSpeechAtRef.current = null;
      turnCommittedRef.current = false;
      setSilenceRemainingSec(null);
    }
  }, [phase]);

  useEffect(() => {
    isMutedRef.current = isMuted;
    if (isMuted) {
      setSilenceRemainingSec(null);
    }
  }, [isMuted]);

  const sendWorkletConfig = useCallback((level: FocusLevel) => {
    const node = workletNodeRef.current;
    if (!node) return;
    const preset = FOCUS_PRESETS[level];
    node.port.postMessage({
      type: "config",
      enabled: level !== "off",
      emitPcm: transportModeRef.current === "websocket",
      thresholdRatio: preset.thresholdRatio,
      minFloorRms: preset.minFloorRms,
      attenuationGain: preset.attenuationGain,
      attackMs: preset.attackMs,
      releaseMs: preset.releaseMs,
      noiseMarginMultiplier: preset.noiseMarginMultiplier,
    });
  }, []);

  const handleSetTransportMode = useCallback((mode: "websocket" | "webrtc") => {
    transportModeRef.current = mode;
    setTransportMode(mode);
    setAudioDiagnostics((prev) => ({ ...prev, transportMode: mode }));
  }, []);

  const handleSetFocusLevel = useCallback(
    (level: FocusLevel) => {
      focusLevelRef.current = level;
      setFocusLevel(level);
      sendWorkletConfig(level);
    },
    [sendWorkletConfig],
  );

  const handleSetAutoCutSeconds = useCallback((seconds: AutoCutSeconds) => {
    autoCutSecondsRef.current = seconds;
    setAutoCutSeconds(seconds);
    if (seconds === 0) {
      setSilenceRemainingSec(null);
    }
  }, []);

  const handleLockVoiceBaseline = useCallback((rms: number) => {
    const clean = Number.isFinite(rms) && rms > 0 ? Math.min(0.6, rms) : 0;
    lockedBaselineRef.current = clean;
    setLockedBaselineRms(clean);
    if (workletNodeRef.current) {
      workletNodeRef.current.port.postMessage({
        type: "baseline",
        rms: clean,
      });
    }
  }, []);

  // Keep live duration ticking + evaluate 5s silence auto-cut while listening.
  useEffect(() => {
    if (
      !telemetry.startedAt ||
      phase === "idle" ||
      phase === "ended" ||
      phase === "error"
    ) {
      setSilenceRemainingSec(null);
      return;
    }
    const timer = window.setInterval(() => {
      const now = Date.now();
      setTelemetry((prev) => ({
        ...prev,
        durationSeconds: prev.startedAt
          ? Math.max(0, Math.round((now - prev.startedAt) / 1000))
          : 0,
      }));

      const ev = evaluateSilenceCountdown({
        autoCutSeconds: autoCutSecondsRef.current,
        turnHasSpeech: turnHasSpeechRef.current,
        lastSpeechAtMs: lastSpeechAtRef.current,
        nowMs: now,
        alreadyCommitted: turnCommittedRef.current,
        isAgentBusy:
          isMutedRef.current ||
          phaseRef.current !== "listening",
      });

      setSilenceRemainingSec(ev.remainingSec === 0 ? null : ev.remainingSec);

      if (ev.shouldCommit && sessionRef.current && !closingRef.current) {
        turnCommittedRef.current = true;
        setSilenceRemainingSec(null);
        setPhase("thinking");
        // Safety commit: if Gemini's server-side VAD hasn't started replying after
        // the full silence window (e.g. room hum kept VAD open), nudge it cleanly.
        sessionRef.current
          .send({
            event_type: "input",
            content: [
              {
                type: "text",
                text: "I paused for a few seconds and finished speaking my turn. Please respond briefly and naturally to what I just said.",
              },
            ],
            mode: "immediate",
          })
          .catch((err) => {
            console.warn("[useVoiceAgent] Silence auto-cut commit failed:", err);
          });
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [telemetry.startedAt, phase]);

  const stopMeter = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setMicLevel(0);
  }, []);

  const startMeter = useCallback((stream: MediaStream) => {
    try {
      const ctx = new AudioContext();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      audioCtxRef.current = ctx;

      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        const avg = sum / data.length;
        setMicLevel(Math.min(1, avg / 90));
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      // Meter is purely cosmetic; ignore if AudioContext is unavailable.
    }
  }, []);

  const stopRemoteMeter = useCallback(() => {
    if (remoteRafRef.current !== null) {
      cancelAnimationFrame(remoteRafRef.current);
      remoteRafRef.current = null;
    }
    try {
      remoteSourceRef.current?.disconnect();
    } catch {
      // ignore
    }
    remoteSourceRef.current = null;
    try {
      remoteGainRef.current?.disconnect();
    } catch {
      // ignore
    }
    remoteGainRef.current = null;
    remoteStreamRef.current = null;
    if (remoteAudioCtxRef.current) {
      remoteAudioCtxRef.current.close().catch(() => {});
      remoteAudioCtxRef.current = null;
    }
    setSpeakerLevel(0);
    setRemoteAudioConnected(false);
    setAudioDiagnostics((prev) => ({
      ...prev,
      ctxState: "idle",
      trackState: "none",
      trackMuted: null,
      remoteTrackCount: 0,
    }));
  }, []);

  const applyPlaybackRouting = useCallback(
    async (mode: "webaudio" | "element", sinkId: string) => {
      const el = audioElRef.current as AudioElementWithSink | null;
      const gain = remoteGainRef.current;
      const ctx = remoteAudioCtxRef.current;

      // IMPORTANT: Never call setSinkId("") when no explicit device is chosen —
      // calling setSinkId with an empty string on an active WebRTC graph can
      // orphan/silence the audio output sink in Chrome.
      if (sinkId) {
        if (ctx && typeof ctx.setSinkId === "function") {
          await ctx.setSinkId(sinkId).catch(() => {});
        }
        if (el && typeof el.setSinkId === "function") {
          await el.setSinkId(sinkId).catch(() => {});
        }
      }

      if (mode === "webaudio") {
        // Web Audio outputs straight to the OS multimedia speaker.
        // Keep the <audio> element muted so Chrome pumps WebRTC RTP frames without double-echo.
        if (gain) gain.gain.value = 1;
        if (el) {
          el.muted = true;
          el.play().catch(() => {});
        }
        if (ctx && ctx.state === "suspended") {
          ctx
            .resume()
            .then(() => setAudioBlocked(false))
            .catch(() => setAudioBlocked(true));
        }
      } else {
        // Native <audio> playback path (default, most reliable across Chrome/Brave/Safari/Mobile).
        // Keep Web Audio gain at 0 so the analyser still drives the SPK meter without double-echo.
        if (gain) gain.gain.value = 0;
        if (el) {
          el.muted = false;
          el.volume = 1;
          el.play()
            .then(() => setAudioBlocked(false))
            .catch((err) => {
              console.warn("[useVoiceAgent] <audio>.play() blocked:", err);
              setAudioBlocked(true);
            });
        }
      }

      setAudioDiagnostics((prev) => ({
        ...prev,
        playbackMode: mode,
        ctxState: ctx?.state ?? "idle",
        audioElPaused: el ? el.paused : null,
        audioElMuted: el ? el.muted : null,
      }));
    },
    [],
  );

  const attachRemoteAudioPipeline = useCallback(
    (stream: MediaStream) => {
      remoteStreamRef.current = stream;
      setRemoteAudioConnected(true);
      const track = stream.getAudioTracks()[0];

      try {
        if (remoteRafRef.current !== null) {
          cancelAnimationFrame(remoteRafRef.current);
          remoteRafRef.current = null;
        }
        try {
          remoteSourceRef.current?.disconnect();
        } catch {
          // ignore
        }

        // Reuse the AudioContext unlocked synchronously inside the Start Talking click.
        let ctx = remoteAudioCtxRef.current;
        if (!ctx || ctx.state === "closed") {
          ctx = new AudioContext() as AudioContextWithSink;
          remoteAudioCtxRef.current = ctx;
        }

        // Only update speaker meter via analyser; in default "element" mode, native
        // <audio> plays Gemini's voice directly with zero setSinkId/WebAudio races.
        // Keep the node graph connected with gain=0 in "element" mode so users can
        // toggle between Web Audio and <audio> live mid-call without double-echo.
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        const gain = ctx.createGain();
        gain.gain.value = playbackModeRef.current === "webaudio" ? 1 : 0;

        source.connect(analyser);
        analyser.connect(gain);
        gain.connect(ctx.destination);

        remoteSourceRef.current = source;
        remoteGainRef.current = gain;

        if (ctx.state === "suspended") {
          ctx.resume().catch(() => {
            if (playbackModeRef.current === "webaudio") {
              setAudioBlocked(true);
            }
          });
        }

        void applyPlaybackRouting(playbackModeRef.current, selectedOutputIdRef.current);

        setAudioDiagnostics((prev) => ({
          ...prev,
          ctxState: ctx.state,
          trackState: track?.readyState ?? "unknown",
          trackMuted: track ? track.muted : null,
          remoteTrackCount: stream.getAudioTracks().length,
          audioElPaused: audioElRef.current ? audioElRef.current.paused : null,
          audioElMuted: audioElRef.current ? audioElRef.current.muted : null,
          playbackMode: playbackModeRef.current,
        }));

        const data = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) sum += data[i];
          setSpeakerLevel(Math.min(1, sum / data.length / 80));
          remoteRafRef.current = requestAnimationFrame(tick);
        };
        remoteRafRef.current = requestAnimationFrame(tick);
      } catch (err) {
        console.warn("[useVoiceAgent] Web Audio remote pipeline failed:", err);
        setAudioBlocked(true);
      }
    },
    [applyPlaybackRouting],
  );

  const stopTracks = useCallback(() => {
    stopMeter();
    stopRemoteMeter();
    if (suppressedDecayTimerRef.current !== null) {
      window.clearTimeout(suppressedDecayTimerRef.current);
      suppressedDecayTimerRef.current = null;
    }
    try {
      workletNodeRef.current?.disconnect();
    } catch {
      // ignore
    }
    workletNodeRef.current = null;
    if (workletCtxRef.current) {
      workletCtxRef.current.close().catch(() => {});
      workletCtxRef.current = null;
    }
    if (pcmPlayerRef.current) {
      pcmPlayerRef.current.dispose();
      pcmPlayerRef.current = null;
    }
    setPcmPacketsPlayed(0);
    setWorkletActive(false);
    setBackgroundSuppressed(false);
    setSilenceRemainingSec(null);
    turnHasSpeechRef.current = false;
    speechStreakStartRef.current = null;
    lastSpeechAtRef.current = null;
    turnCommittedRef.current = false;

    if (rawMicStreamRef.current) {
      for (const track of rawMicStreamRef.current.getTracks()) {
        track.stop();
      }
      rawMicStreamRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
  }, [stopMeter, stopRemoteMeter]);

  const renderTranscriptEntry = useCallback(
    (id: string, source: "user" | "model", text: string, isFinal: boolean) => {
      if (!text) return;
      const now = new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      });

      setTranscript((prev) => {
        const idx = prev.findIndex((line) => line.id === id);
        if (idx === -1) {
          // Deduplicate consecutive identical bubbles (Gemini Live can occasionally
          // emit a duplicate transcript_id carrying the same finalized text).
          const normalize = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
          const lastSame = [...prev].reverse().find((l) => l.source === source);
          if (lastSame && normalize(lastSame.text) === normalize(text)) {
            if (isFinal && !lastSame.isFinal) {
              return prev.map((l) =>
                l.id === lastSame.id ? { ...l, isFinal: true } : l,
              );
            }
            return prev;
          }
          return [...prev, { id, source, text, isFinal, timestamp: now }];
        }
        const updated = [...prev];
        updated[idx] = {
          ...updated[idx],
          source,
          text,
          isFinal: updated[idx].isFinal || isFinal,
        };
        return updated;
      });

      if (
        source === "user" &&
        isFinal &&
        !finalizedTranscriptIdsRef.current.has(id)
      ) {
        finalizedTranscriptIdsRef.current.add(id);
        setTelemetry((prev) => ({ ...prev, userTurns: prev.userTurns + 1 }));
      }
    },
    [],
  );

  const runEventLoop = useCallback(
    async (
      session: LiveSessionHandle,
      interactionId: string,
      authToken: string,
    ) => {
      for await (const rawEvent of session.receive()) {
        if (closingRef.current) break;
        const event = rawEvent as unknown as GenericLiveEvent;
        const type = event.event_type;

        if (type === "interaction.connected") {
          setPhase("listening");
          continue;
        }

        if (type === "interaction.status_update") {
          if (event.status === "idle") {
            setPhase("listening");
          } else if (event.status === "requires_action") {
            setPhase("thinking");
          } else if (event.status === "completed") {
            setPhase("ended");
          } else if (event.status === "failed") {
            setPhase("error");
            setTelemetry((prev) => ({ ...prev, errors: prev.errors + 1 }));
          }
          continue;
        }

        if (type === "output.audio.start") {
          setPhase("speaking");
          if (transportModeRef.current === "websocket" && pcmPlayerRef.current) {
            pcmPlayerRef.current.setOutputSampleRate(event.mime_type);
            setRemoteAudioConnected(true);
          }
          continue;
        }

        if (type === "output.audio.append") {
          if (
            transportModeRef.current === "websocket" &&
            event.data &&
            pcmPlayerRef.current
          ) {
            const played = pcmPlayerRef.current.enqueueBase64Pcm(event.data);
            if (played) {
              setPhase("speaking");
              setRemoteAudioConnected(true);
              setPcmPacketsPlayed(pcmPlayerRef.current.packetsPlayed);
            }
          }
          continue;
        }

        if (type === "output.audio.stop") {
          setPhase("listening");
          continue;
        }

        if (type === "output.interrupted") {
          // Immediately flush queued 24 kHz PCM buffers on barge-in.
          pcmPlayerRef.current?.flush();
          setPhase("interrupted");
          setTelemetry((prev) => ({ ...prev, bargeIns: prev.bargeIns + 1 }));
          window.setTimeout(() => {
            setPhase((curr) => (curr === "interrupted" ? "listening" : curr));
          }, 900);
          continue;
        }

        if (type === "output.transcript.start") {
          const id = event.transcript_id || `tr-${Date.now()}`;
          const source = event.source === "model" ? "model" : "user";
          transcriptStateRef.current.set(id, {
            source,
            committed: "",
            interim: "",
          });
          continue;
        }

        if (type === "output.transcript.delta") {
          const id = event.transcript_id;
          if (!id) continue;
          const entry = transcriptStateRef.current.get(id) ?? {
            source: event.source === "model" ? "model" : "user",
            committed: "",
            interim: "",
          };
          const chunk = typeof event.text === "string" ? event.text : "";
          if (event.transcription_type === "interim") {
            entry.interim = chunk;
          } else {
            entry.committed += chunk;
            entry.interim = "";
          }
          transcriptStateRef.current.set(id, entry);
          const display = (entry.committed + entry.interim).trim();
          renderTranscriptEntry(id, entry.source, display, false);
          continue;
        }

        if (type === "output.transcript.stop") {
          const id = event.transcript_id;
          if (!id) continue;
          const entry = transcriptStateRef.current.get(id);
          if (entry) {
            const display = (entry.committed || entry.interim).trim();
            renderTranscriptEntry(id, entry.source, display, true);
          }
          continue;
        }

        if (type === "function_call" && event.call_id && event.name) {
          setPhase("thinking");
          const { nextState, toolResult, isError } = executeToolCall(
            packetRef.current,
            event.name,
            event.arguments,
          );
          packetRef.current = nextState;
          onPacketChange(nextState);

          setToolLogs((prev) => [
            createToolLogEntry(event.name!, event.arguments, toolResult, isError),
            ...prev,
          ]);
          setTelemetry((prev) => ({ ...prev, toolCalls: prev.toolCalls + 1 }));

          try {
            await session.send({
              event_type: "function_result",
              call_id: event.call_id,
              name: event.name,
              is_error: isError,
              result: toolResult,
            });
          } catch (sendErr) {
            console.error("[useVoiceAgent] Failed sending function_result:", sendErr);
          }
          continue;
        }

        if (type === "interaction.requires_reconnection") {
          if (closingRef.current || reconnectAttemptsRef.current >= 2) {
            setErrorMessage(
              "Live connection dropped and could not be resumed. Your extracted facts are safe on the right panel.",
            );
            setPhase("error");
            break;
          }
          reconnectAttemptsRef.current += 1;
          setPhase("reconnecting");
          try {
            session.detach();
            const clientAi = new GoogleGenAI({
              apiKey: authToken,
              apiVersion: "v1beta",
            });
            const nextSession =
              transportModeRef.current === "websocket"
                ? await clientAi.interactions.connect(
                    interactionId,
                    { transport: "websocket", api_version: "v1beta" },
                    { timeout_ms: 30_000 },
                  )
                : transportRef.current
                  ? await clientAi.interactions.connect(
                      interactionId,
                      { transport: transportRef.current, api_version: "v1beta" },
                      { timeout_ms: 30_000 },
                    )
                  : null;
            if (!nextSession) break;
            sessionRef.current = nextSession;
            setPhase("listening");
            await runEventLoop(nextSession, interactionId, authToken);
          } catch (recErr) {
            console.error("[useVoiceAgent] Reconnect failed:", recErr);
            setErrorMessage(
              "Connection lost during reconnect. Your packet draft is saved locally.",
            );
            setPhase("error");
          }
          break;
        }

        if (type === "interaction.completed" || type === "interaction.cancelled") {
          setPhase("ended");
          break;
        }

        if (type === "error") {
          const msg =
            event.error?.message ||
            event.error?.code ||
            "Unexpected live session error.";
          setErrorMessage(msg);
          setPhase("error");
          setTelemetry((prev) => ({ ...prev, errors: prev.errors + 1 }));
          break;
        }
      }
    },
    [onPacketChange, renderTranscriptEntry],
  );

  const startSession = useCallback(async () => {
    if (
      phase === "connecting" ||
      phase === "listening" ||
      phase === "thinking" ||
      phase === "speaking" ||
      phase === "reconnecting"
    ) {
      return;
    }

    closingRef.current = false;
    reconnectAttemptsRef.current = 0;
    finalizedTranscriptIdsRef.current = new Set();
    transcriptStateRef.current = new Map();
    setErrorMessage(null);
    setIsMuted(false);
    setAudioBlocked(false);
    setRemoteAudioConnected(false);
    setPcmPacketsPlayed(0);
    setTranscript([]);
    setToolLogs([]);
    setTelemetry({
      ...EMPTY_TELEMETRY,
      startedAt: Date.now(),
    });
    setPhase("connecting");

    const activeTransport = transportModeRef.current;

    if (activeTransport === "websocket") {
      // Unlock a single AudioContext synchronously inside the click gesture —
      // identical multimedia output path as YouTube and the Chime Test!
      const player = new PcmStreamPlayer({
        onLevel: setSpeakerLevel,
        onStateChange: (state) => {
          setAudioDiagnostics((prev) => ({
            ...prev,
            transportMode: "websocket",
            ctxState: state,
          }));
          if (state === "suspended") {
            setAudioBlocked(true);
          } else if (state === "running") {
            setAudioBlocked(false);
          }
        },
      });
      player.unlock(selectedOutputIdRef.current || undefined);
      pcmPlayerRef.current = player;
      setRemoteAudioConnected(true);
    } else if (audioElRef.current) {
      // Clean WebRTC fallback: native <audio> playback without tapping remoteStream
      // through AudioContext (which causes silent audio on some Chrome setups).
      audioElRef.current.muted = playbackModeRef.current === "webaudio";
      audioElRef.current.volume = 1;
    }

    let rawStream: MediaStream;
    try {
      rawStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          // Disable AGC when Primary-Speaker Focus is active so distant background
          // voices are NOT boosted up to match the primary speaker's loudness.
          autoGainControl: focusLevelRef.current === "off",
        },
      });
    } catch (err) {
      setErrorMessage(describeMicError(err));
      setPhase("error");
      return;
    }

    rawMicStreamRef.current = rawStream;

    // Route mic through our off-main-thread Primary-Speaker Focus AudioWorklet.
    // Falls back seamlessly to rawStream if AudioWorklet is unavailable.
    let outboundStream: MediaStream = rawStream;
    try {
      if (typeof AudioContext !== "undefined" && typeof AudioWorkletNode !== "undefined") {
        const wCtx = new AudioContext();
        await wCtx.audioWorklet.addModule("/worklets/speaker-focus-processor.js");
        if (wCtx.state === "suspended") {
          await wCtx.resume().catch(() => {});
        }
        const source = wCtx.createMediaStreamSource(rawStream);
        const node = new AudioWorkletNode(wCtx, "speaker-focus-processor");
        const dest = wCtx.createMediaStreamDestination();
        source.connect(node);
        node.connect(dest);

        // In WebSocket mode there is no WebRTC peer pulling from `dest`, so route
        // through a muted GainNode into destination to keep Chrome pumping process().
        if (activeTransport === "websocket") {
          const silentKeepAlive = wCtx.createGain();
          silentKeepAlive.gain.value = 0;
          node.connect(silentKeepAlive);
          silentKeepAlive.connect(wCtx.destination);
        }

        workletCtxRef.current = wCtx;
        workletNodeRef.current = node;
        sendWorkletConfig(focusLevelRef.current);
        if (lockedBaselineRef.current > 0) {
          node.port.postMessage({
            type: "baseline",
            rms: lockedBaselineRef.current,
          });
        }

        node.port.onmessage = (evt) => {
          const data = evt.data as {
            type?: string;
            isSpeech?: boolean;
            suppressed?: boolean;
            samples?: Float32Array;
            sampleRate?: number;
          };
          if (!data) return;

          if (data.type === "pcm" && data.samples && activeTransport === "websocket") {
            const activeSession = sessionRef.current;
            if (activeSession && !closingRef.current && !isMutedRef.current) {
              const pcm16 = downsampleTo16kInt16(
                data.samples,
                data.sampleRate || wCtx.sampleRate,
              );
              const b64 = int16ToBase64(pcm16);
              void activeSession
                .send({ event_type: "input.audio.append", data: b64 })
                .catch(() => {});
            }
            return;
          }

          if (data.type !== "stats") return;

          if (data.suppressed) {
            setBackgroundSuppressed(true);
            if (suppressedDecayTimerRef.current !== null) {
              window.clearTimeout(suppressedDecayTimerRef.current);
            }
            suppressedDecayTimerRef.current = window.setTimeout(() => {
              setBackgroundSuppressed(false);
            }, 650);
          }

          if (phaseRef.current === "listening" && !isMutedRef.current) {
            const now = Date.now();
            if (data.isSpeech) {
              lastSpeechAtRef.current = now;
              turnCommittedRef.current = false;
              if (speechStreakStartRef.current === null) {
                speechStreakStartRef.current = now;
              } else if (now - speechStreakStartRef.current >= 250) {
                turnHasSpeechRef.current = true;
              }
            } else {
              speechStreakStartRef.current = null;
            }
          }
        };

        outboundStream = dest.stream;
        setWorkletActive(true);
      }
    } catch (workletErr) {
      console.warn("[useVoiceAgent] AudioWorklet focus gate unavailable, using raw mic:", workletErr);
      setWorkletActive(false);
      outboundStream = rawStream;
    }

    mediaStreamRef.current = outboundStream;
    startMeter(outboundStream);

    try {
      const res = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          languageMode,
          focusLevel: focusLevelRef.current,
          autoCutSeconds: autoCutSecondsRef.current,
        }),
      });
      const payload = (await res.json()) as {
        interactionId?: string;
        authToken?: string;
        model?: string;
        voice?: string;
        error?: string;
      };

      if (!res.ok || !payload.interactionId || !payload.authToken) {
        throw new Error(payload.error || "Failed to initialize voice session.");
      }

      setSessionMeta({
        model: payload.model || "gemini-live-1",
        voice: payload.voice || "Fola",
      });

      const clientAi = new GoogleGenAI({
        apiKey: payload.authToken,
        apiVersion: "v1beta",
      });

      let session: LiveSessionHandle;

      if (activeTransport === "websocket") {
        // Default Chrome-safe transport: WSS /v1beta/interactions/live?auth_token=...
        // Streams 16 kHz PCM up and 24 kHz PCM down straight into AudioContext.
        session = await clientAi.interactions.connect(
          payload.interactionId,
          { transport: "websocket", api_version: "v1beta" },
          { timeout_ms: 30_000 },
        );
      } else {
        const audioElement = audioElRef.current;
        if (!audioElement) {
          throw new Error("Audio output element is not ready.");
        }

        const transport = new InteractionWebRTCTransport({
          mediaStream: outboundStream,
          audioElement,
          onPeerConnection: (pc) => {
            pc.addEventListener("track", (evt) => {
              if (evt.track.kind !== "audio") return;
              const remoteStream =
                evt.streams && evt.streams[0]
                  ? evt.streams[0]
                  : new MediaStream([evt.track]);
              const track = remoteStream.getAudioTracks()[0];

              // In default WebRTC <audio> element mode, do NOT tap remoteStream via
              // createMediaStreamSource — Chrome can silence the <audio> element!
              if (playbackModeRef.current === "webaudio") {
                attachRemoteAudioPipeline(remoteStream);
              } else {
                setRemoteAudioConnected(true);
                setAudioDiagnostics((prev) => ({
                  ...prev,
                  transportMode: "webrtc",
                  trackState: track?.readyState ?? "unknown",
                  trackMuted: track ? track.muted : null,
                  remoteTrackCount: remoteStream.getAudioTracks().length,
                }));
              }

              queueMicrotask(() => {
                const el = audioElement as AudioElementWithSink;
                if (playbackModeRef.current === "webaudio") {
                  el.muted = true;
                  el.play().catch(() => {});
                } else {
                  el.muted = false;
                  el.volume = 1;
                  el.play()
                    .then(() => setAudioBlocked(false))
                    .catch((playErr) => {
                      console.warn("[useVoiceAgent] Audio autoplay blocked:", playErr);
                      setAudioBlocked(true);
                    });
                }
                setAudioDiagnostics((prev) => ({
                  ...prev,
                  audioElPaused: el.paused,
                  audioElMuted: el.muted,
                }));
              });
            });
          },
        });
        transportRef.current = transport;

        session = await clientAi.interactions.connect(
          payload.interactionId,
          { transport, api_version: "v1beta" },
          { timeout_ms: 30_000 },
        );
      }

      sessionRef.current = session;
      setPhase("listening");

      // Fire and monitor event loop
      runEventLoop(session, payload.interactionId, payload.authToken).catch(
        (loopErr) => {
          if (closingRef.current) return;
          console.error("[useVoiceAgent] Event loop error:", loopErr);
          setErrorMessage(
            loopErr instanceof Error
              ? loopErr.message
              : "Live voice stream interrupted.",
          );
          setPhase("error");
          setTelemetry((prev) => ({ ...prev, errors: prev.errors + 1 }));
        },
      );
    } catch (err) {
      stopTracks();
      setErrorMessage(
        err instanceof Error ? err.message : "Could not connect to Gemini Live.",
      );
      setPhase("error");
      setTelemetry((prev) => ({ ...prev, errors: prev.errors + 1 }));
    }
  }, [attachRemoteAudioPipeline, languageMode, phase, runEventLoop, sendWorkletConfig, startMeter, stopTracks]);

  const toggleMute = useCallback(() => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    try {
      if (transportRef.current) {
        transportRef.current.setAudioEnabled(!nextMuted);
      } else if (mediaStreamRef.current) {
        for (const track of mediaStreamRef.current.getAudioTracks()) {
          track.enabled = !nextMuted;
        }
      }
    } catch (err) {
      console.error("[useVoiceAgent] Failed toggling mute:", err);
    }
  }, [isMuted]);

  const triggerDraftNow = useCallback(async () => {
    const session = sessionRef.current;
    if (!session) return;
    setPhase("thinking");
    try {
      // mode: "immediate" performs text barge-in on gemini-live-1
      await session.send({
        event_type: "input",
        content: [
          {
            type: "text",
            text: "Please stop asking follow-ups now and immediately call draft_final_packet using every factual detail collected so far. Mark unknown fields clearly with [placeholder] brackets and do not invent legal sections or amounts. Then briefly tell me my draft is ready to review.",
          },
        ],
        mode: "immediate",
      });
    } catch (err) {
      console.error("[useVoiceAgent] Failed triggering draft_final_packet:", err);
      setErrorMessage(
        "Could not request final draft over the live session. You can try again or end and copy the collected facts.",
      );
    }
  }, []);

  const endSession = useCallback(async () => {
    closingRef.current = true;
    const session = sessionRef.current;
    sessionRef.current = null;
    transportRef.current = null;

    try {
      if (session) {
        await session.complete();
      }
    } catch {
      // Session may already be closed by server.
    } finally {
      stopTracks();
      setIsMuted(false);
      setPhase("ended");
    }
  }, [stopTracks]);

  /**
   * Offline sample replay for inspecting the live tool-call pipeline,
   * right-pane updates, inline editing, and exporters without burning API quota.
   */
  const runSampleReplay = useCallback(() => {
    setErrorMessage(null);
    setTranscript([]);
    setToolLogs([]);
    setPhase("thinking");

    const steps: {
      delay: number;
      line?: { source: "user" | "model"; text: string };
      tool?: { name: string; args: Record<string, unknown> };
    }[] = [
      {
        delay: 150,
        line: {
          source: "user",
          text: "[Sample Replay] Bro mera Sharma PG wala pandrah hazaar deposit wapas nahi kar raha, 2 Dec ko room chhod diya tha.",
        },
        tool: {
          name: "update_case_details",
          args: {
            category: "deposit",
            counterparty_name: "Sharma PG",
            amount_inr: 15000,
            incident_date_text: "2 December 2026",
            summary_one_line:
              "PG owner withheld the ₹15,000 security deposit after room move-out on 2 December 2026.",
          },
        },
      },
      {
        delay: 800,
        tool: {
          name: "add_timeline_event",
          args: {
            when: "2 December 2026",
            what: "Vacated room and handed over keys at Sharma PG.",
            source: "In person",
          },
        },
      },
      {
        delay: 1300,
        line: {
          source: "model",
          text: "Samajh gaya — ₹15,000 deposit aur 2 Dec move-out note kar liya. Kya aapke paas UPI payment screenshot aur move-out ke time ka photo/video hai?",
        },
      },
      {
        delay: 2000,
        line: {
          source: "user",
          text: "Haan UPI screenshot hai, WhatsApp pe 3 baar message kiya tha seen karke chhod diya. Room handover video nahi banaya.",
        },
        tool: {
          name: "record_evidence_item",
          args: { item: "UPI security deposit payment screenshot", status: "have" },
        },
      },
      {
        delay: 2500,
        tool: {
          name: "record_evidence_item",
          args: { item: "WhatsApp follow-up chat screenshots (seen, no reply)", status: "to_capture" },
        },
      },
      {
        delay: 2900,
        tool: {
          name: "record_evidence_item",
          args: { item: "Written move-out acknowledgment / handover video", status: "missing" },
        },
      },
      {
        delay: 3300,
        tool: {
          name: "update_case_details",
          args: {
            desired_resolution: "Full refund of ₹15,000 via UPI within 7 days",
          },
        },
      },
      {
        delay: 3800,
        tool: {
          name: "draft_final_packet",
          args: {
            email_subject: "Request for Refund of ₹15,000 Security Deposit — Vacated 2 December 2026",
            email_body:
              "Dear Sharma PG Management,\n\nI am writing to formally request the refund of my security deposit of ₹15,000. I vacated the room and handed over the keys on 2 December 2026.\n\nFollowing move-out, I sent three follow-up messages on WhatsApp which have been read without a response or refund timeline. I have retained my UPI payment proof for the deposit.\n\nI kindly request that you transfer the full amount of ₹15,000 to my UPI ID ([Your UPI ID]) within 7 days of this email, or share a written breakdown of any proposed deductions before then.\n\nRegards,\n[Your Name]\n[Room Number / Phone Number]",
            whatsapp_message:
              "Hi Sharma PG, I vacated the room on 2 Dec 2026 and handed over the keys. My ₹15,000 security deposit is still pending despite follow-ups. I have sent a formal email with payment details — please confirm the refund date within 7 days.",
            escalation_step:
              "If there is no reply in 7 days, send one calm written reminder referencing your email date. You can also explore filing a grievance with the National Consumer Helpline (1915) with your UPI receipt and WhatsApp screenshots. (General information, not legal advice.)",
          },
        },
      },
      {
        delay: 4200,
        line: {
          source: "model",
          text: "Sample packet ready hai right panel pe! Names, dates aur ₹15,000 verify karke copy ya mailto use kar sakte ho.",
        },
      },
    ];

    let working = packetRef.current;
    steps.forEach((step, index) => {
      window.setTimeout(() => {
        if (step.line) {
          renderTranscriptEntry(
            `sample-${index}`,
            step.line.source,
            step.line.text,
            true,
          );
        }
        if (step.tool) {
          const { nextState, toolResult, isError } = executeToolCall(
            working,
            step.tool.name,
            step.tool.args,
          );
          working = nextState;
          packetRef.current = nextState;
          onPacketChange(nextState);
          setToolLogs((prev) => [
            createToolLogEntry(step.tool!.name, step.tool!.args, toolResult, isError),
            ...prev,
          ]);
          setTelemetry((prev) => ({ ...prev, toolCalls: prev.toolCalls + 1 }));
        }
        if (index === steps.length - 1) {
          setPhase("ended");
        }
      }, step.delay);
    });
  }, [onPacketChange, renderTranscriptEntry]);

  useEffect(() => {
    return () => {
      closingRef.current = true;
      sessionRef.current?.detach?.();
      stopTracks();
    };
  }, [stopTracks]);

  const resumeAudio = useCallback(async () => {
    try {
      if (transportModeRef.current === "websocket" && pcmPlayerRef.current) {
        await pcmPlayerRef.current.resume();
        setAudioBlocked(false);
        return;
      }
      if (remoteAudioCtxRef.current?.state === "suspended") {
        await remoteAudioCtxRef.current.resume();
      }
      await applyPlaybackRouting(playbackModeRef.current, selectedOutputIdRef.current);
      setAudioBlocked(false);
    } catch (err) {
      console.error("[useVoiceAgent] Manual audio resume failed:", err);
      setAudioBlocked(true);
    }
  }, [applyPlaybackRouting]);

  const handleSelectOutputId = useCallback(
    (deviceId: string) => {
      selectedOutputIdRef.current = deviceId;
      setSelectedOutputId(deviceId);
      if (pcmPlayerRef.current) {
        void pcmPlayerRef.current.setSink(deviceId);
      }
      void applyPlaybackRouting(playbackModeRef.current, deviceId);
    },
    [applyPlaybackRouting],
  );

  const handleTogglePlaybackMode = useCallback(
    (mode: "webaudio" | "element") => {
      playbackModeRef.current = mode;
      setPlaybackMode(mode);
      void applyPlaybackRouting(mode, selectedOutputIdRef.current);
    },
    [applyPlaybackRouting],
  );

  const isActive =
    phase === "connecting" ||
    phase === "listening" ||
    phase === "thinking" ||
    phase === "speaking" ||
    phase === "interrupted" ||
    phase === "reconnecting";

  return {
    phase,
    isActive,
    isMuted,
    micLevel,
    speakerLevel,
    remoteAudioConnected,
    audioBlocked,
    audioDiagnostics: {
      ...audioDiagnostics,
      transportMode,
      pcmPacketsPlayed,
      playbackMode,
    },
    selectedOutputId,
    transportMode,
    focusLevel,
    autoCutSeconds,
    lockedBaselineRms,
    backgroundSuppressed,
    workletActive,
    silenceRemainingSec,
    errorMessage,
    transcript,
    toolLogs,
    telemetry,
    sessionMeta,
    audioElRef,
    startSession,
    toggleMute,
    resumeAudio,
    setSelectedOutputId: handleSelectOutputId,
    setTransportMode: handleSetTransportMode,
    setPlaybackMode: handleTogglePlaybackMode,
    setFocusLevel: handleSetFocusLevel,
    setAutoCutSeconds: handleSetAutoCutSeconds,
    lockVoiceBaseline: handleLockVoiceBaseline,
    triggerDraftNow,
    endSession,
    runSampleReplay,
  };
}

"use client";

import { GoogleGenAI, InteractionWebRTCTransport } from "@google/genai";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LiveAudioDiagnostics } from "@/components/AudioCheckPanel";
import {
  createToolLogEntry,
  executeToolCall,
} from "@/lib/packetReducer";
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
  const [playbackMode, setPlaybackMode] = useState<"webaudio" | "element">("element");
  const [audioDiagnostics, setAudioDiagnostics] = useState<LiveAudioDiagnostics>({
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

  // Keep live duration ticking while connected
  useEffect(() => {
    if (
      !telemetry.startedAt ||
      phase === "idle" ||
      phase === "ended" ||
      phase === "error"
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      setTelemetry((prev) => ({
        ...prev,
        durationSeconds: prev.startedAt
          ? Math.max(0, Math.round((Date.now() - prev.startedAt) / 1000))
          : 0,
      }));
    }, 1000);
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

        setAudioDiagnostics({
          ctxState: ctx.state,
          trackState: track?.readyState ?? "unknown",
          trackMuted: track ? track.muted : null,
          remoteTrackCount: stream.getAudioTracks().length,
          audioElPaused: audioElRef.current ? audioElRef.current.paused : null,
          audioElMuted: audioElRef.current ? audioElRef.current.muted : null,
          playbackMode: playbackModeRef.current,
        });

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
          continue;
        }

        if (type === "output.audio.stop") {
          setPhase("listening");
          continue;
        }

        if (type === "output.interrupted") {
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
            const transport = transportRef.current;
            if (!transport) break;
            const clientAi = new GoogleGenAI({
              apiKey: authToken,
              apiVersion: "v1beta",
            });
            const nextSession = await clientAi.interactions.connect(
              interactionId,
              { transport, api_version: "v1beta" },
              { timeout_ms: 30_000 },
            );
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
    setTranscript([]);
    setToolLogs([]);
    setTelemetry({
      ...EMPTY_TELEMETRY,
      startedAt: Date.now(),
    });
    setPhase("connecting");

    // Unlock Web Audio playback synchronously inside the user-gesture click handler
    // so Chrome never suspends Gemini's incoming WebRTC voice stream.
    try {
      if (!remoteAudioCtxRef.current || remoteAudioCtxRef.current.state === "closed") {
        remoteAudioCtxRef.current = new AudioContext() as AudioContextWithSink;
      }
      if (remoteAudioCtxRef.current.state === "suspended") {
        remoteAudioCtxRef.current.resume().catch(() => {});
      }
      if (selectedOutputIdRef.current && typeof remoteAudioCtxRef.current.setSinkId === "function") {
        remoteAudioCtxRef.current.setSinkId(selectedOutputIdRef.current).catch(() => {});
      }
    } catch {
      // Will fallback to <audio> element.
    }

    if (audioElRef.current) {
      // Keep <audio> muted when Web Audio routing is active to avoid double-echo;
      // Chrome still requires it attached & playing to pump WebRTC RTP packets.
      audioElRef.current.muted = playbackModeRef.current === "webaudio";
      audioElRef.current.volume = 1;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      setErrorMessage(describeMicError(err));
      setPhase("error");
      return;
    }

    mediaStreamRef.current = stream;
    startMeter(stream);

    try {
      const res = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ languageMode }),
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

      const audioElement = audioElRef.current;
      if (!audioElement) {
        throw new Error("Audio output element is not ready.");
      }

      const transport = new InteractionWebRTCTransport({
        mediaStream: stream,
        audioElement,
        onPeerConnection: (pc) => {
          pc.addEventListener("track", (evt) => {
            if (evt.track.kind !== "audio") return;
            const remoteStream =
              evt.streams && evt.streams[0]
                ? evt.streams[0]
                : new MediaStream([evt.track]);
            attachRemoteAudioPipeline(remoteStream);
            // Keep <audio> element playing (muted in webaudio mode to pump RTP packets
            // without double-echo; unmuted in native element mode).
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
                ctxState: remoteAudioCtxRef.current?.state ?? prev.ctxState,
              }));
            });
          });
        },
      });
      transportRef.current = transport;

      const clientAi = new GoogleGenAI({
        apiKey: payload.authToken,
        apiVersion: "v1beta",
      });

      const session = await clientAi.interactions.connect(
        payload.interactionId,
        { transport, api_version: "v1beta" },
        { timeout_ms: 30_000 },
      );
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
  }, [attachRemoteAudioPipeline, languageMode, phase, runEventLoop, startMeter, stopTracks]);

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
    audioDiagnostics: { ...audioDiagnostics, playbackMode },
    selectedOutputId,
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
    setPlaybackMode: handleTogglePlaybackMode,
    triggerDraftNow,
    endSession,
    runSampleReplay,
  };
}

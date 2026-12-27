"use client";

import {
  ChevronDown,
  ChevronUp,
  FileCheck2,
  Mic,
  MicOff,
  Play,
  Square,
  Shield,
  Terminal,
  Timer,
  Volume2,
  Zap,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  AudioCheckPanel,
  type LiveAudioDiagnostics,
} from "@/components/AudioCheckPanel";
import { STARTER_SCENARIOS } from "@/lib/agentConfig";
import {
  AUTO_CUT_OPTIONS,
  type AutoCutSeconds,
  FOCUS_OPTIONS,
  type FocusLevel,
} from "@/lib/audioProcessing";
import type {
  SessionPhase,
  SessionTelemetry,
  ToolLogEntry,
  TranscriptLine,
} from "@/lib/types";

interface VoiceConsoleProps {
  phase: SessionPhase;
  isActive: boolean;
  isMuted: boolean;
  micLevel: number;
  speakerLevel: number;
  remoteAudioConnected: boolean;
  audioBlocked: boolean;
  audioDiagnostics: LiveAudioDiagnostics;
  selectedOutputId: string;
  focusLevel: FocusLevel;
  autoCutSeconds: AutoCutSeconds;
  lockedBaselineRms: number;
  backgroundSuppressed: boolean;
  workletActive: boolean;
  silenceRemainingSec: number | null;
  errorMessage: string | null;
  transcript: TranscriptLine[];
  toolLogs: ToolLogEntry[];
  telemetry: SessionTelemetry;
  sessionMeta: { model: string; voice: string } | null;
  onStart: () => void;
  onToggleMute: () => void;
  onResumeAudio: () => void;
  onSelectOutputId: (deviceId: string) => void;
  onToggleTransportMode: (mode: "websocket" | "webrtc") => void;
  onTogglePlaybackMode: (mode: "webaudio" | "element") => void;
  onSetFocusLevel: (level: FocusLevel) => void;
  onSetAutoCutSeconds: (seconds: AutoCutSeconds) => void;
  onLockVoiceBaseline: (rms: number) => void;
  onDraftNow: () => void;
  onEnd: () => void;
  onRunSample: () => void;
}

const PHASE_COPY: Record<SessionPhase, { label: string; sub: string; dot: string }> = {
  idle: {
    label: "Ready when you are",
    sub: "Click Start Talking and just vent in Hinglish or English.",
    dot: "bg-muted",
  },
  connecting: {
    label: "Connecting live audio...",
    sub: "Minting ephemeral WebRTC session token.",
    dot: "bg-amberInk animate-pulse",
  },
  listening: {
    label: "Listening",
    sub: "Speak naturally. Interrupt anytime — I'll follow your lead.",
    dot: "bg-accent animate-pulse",
  },
  thinking: {
    label: "Extracting facts...",
    sub: "Updating your dispute packet in the background.",
    dot: "bg-amberInk animate-pulse",
  },
  speaking: {
    label: "Dastavez speaking",
    sub: "Feel free to cut in mid-sentence if I got something wrong.",
    dot: "bg-accent",
  },
  interrupted: {
    label: "Barge-in detected",
    sub: "Stopped speaking — go ahead!",
    dot: "bg-dangerInk",
  },
  reconnecting: {
    label: "Reconnecting...",
    sub: "Keeping your collected facts safe.",
    dot: "bg-amberInk animate-pulse",
  },
  ended: {
    label: "Session finished",
    sub: "Review & export your packet on the right, or start another call.",
    dot: "bg-accent",
  },
  error: {
    label: "Session paused",
    sub: "Check the message below — your collected facts are still saved.",
    dot: "bg-dangerInk",
  },
};

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function VoiceConsole({
  phase,
  isActive,
  isMuted,
  micLevel,
  speakerLevel,
  remoteAudioConnected,
  audioBlocked,
  audioDiagnostics,
  selectedOutputId,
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
  onStart,
  onToggleMute,
  onResumeAudio,
  onSelectOutputId,
  onToggleTransportMode,
  onTogglePlaybackMode,
  onSetFocusLevel,
  onSetAutoCutSeconds,
  onLockVoiceBaseline,
  onDraftNow,
  onEnd,
  onRunSample,
}: VoiceConsoleProps) {
  const [showTools, setShowTools] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const info = PHASE_COPY[phase];

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [transcript]);

  const pulseScale = isActive && !isMuted ? 1 + micLevel * 0.22 : 1;

  return (
    <section className="flex flex-col rounded-2xl border border-line bg-card shadow-paper overflow-hidden">
      {/* Status Header */}
      <div className="flex items-center justify-between border-b border-line px-5 py-3.5 bg-paper/60">
        <div className="flex items-center gap-2.5">
          <span className={`h-2.5 w-2.5 rounded-full ${info.dot}`} />
          <span className="text-sm font-semibold text-ink">{info.label}</span>
        </div>
        <div className="flex items-center gap-3 text-xs text-muted font-mono">
          {telemetry.startedAt ? <span>{formatDuration(telemetry.durationSeconds)}</span> : null}
          {telemetry.toolCalls > 0 ? (
            <span className="rounded-full bg-accentSoft px-2 py-0.5 text-accent font-medium">
              {telemetry.toolCalls} tool{telemetry.toolCalls === 1 ? "" : "s"}
            </span>
          ) : null}
          {telemetry.bargeIns > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-amberSoft px-2 py-0.5 text-amberInk font-medium">
              <Zap className="h-3 w-3" /> {telemetry.bargeIns}
            </span>
          ) : null}
        </div>
      </div>

      {/* Main Voice Orb + Controls */}
      <div className="flex flex-col items-center px-6 py-7 border-b border-line">
        <div className="relative flex h-28 w-28 items-center justify-center mb-4">
          <div
            style={{ transform: `scale(${pulseScale})` }}
            className={`absolute inset-0 rounded-full transition-transform duration-100 ${
              phase === "speaking"
                ? "bg-accent/15 ring-2 ring-accent/40"
                : phase === "listening"
                  ? "bg-accentSoft ring-2 ring-accent/25"
                  : phase === "interrupted"
                    ? "bg-dangerSoft ring-2 ring-dangerInk/40"
                    : phase === "thinking" || phase === "connecting" || phase === "reconnecting"
                      ? "bg-amberSoft ring-2 ring-amberInk/30"
                      : "bg-paper ring-1 ring-line"
            }`}
          />
          <button
            type="button"
            onClick={isActive ? onToggleMute : onStart}
            disabled={phase === "connecting" || phase === "reconnecting"}
            aria-label={isActive ? (isMuted ? "Unmute mic" : "Mute mic") : "Start talking"}
            className={`relative z-10 flex h-16 w-16 items-center justify-center rounded-full shadow-sm transition-colors disabled:opacity-60 ${
              !isActive
                ? "bg-accent text-white hover:bg-accent/90"
                : isMuted
                  ? "bg-dangerSoft text-dangerInk hover:bg-dangerSoft/80"
                  : "bg-accent text-white hover:bg-accent/90"
            }`}
          >
            {isActive && isMuted ? (
              <MicOff className="h-7 w-7" />
            ) : (
              <Mic className="h-7 w-7" />
            )}
          </button>
        </div>

        <p className="text-center text-sm text-muted max-w-sm">{info.sub}</p>

        {/* Mic & Speaker level bars */}
        {isActive ? (
          <div className="mt-3 flex flex-col items-center gap-1.5 w-52">
            <div className="flex items-center gap-2 w-full">
              <span className="w-7 text-[10px] font-mono text-muted">MIC</span>
              <div className="h-1.5 flex-1 rounded-full bg-line overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-75 ${
                    isMuted ? "bg-dangerInk/40" : "bg-accent"
                  }`}
                  style={{ width: `${isMuted ? 0 : Math.max(4, Math.round(micLevel * 100))}%` }}
                />
              </div>
            </div>
            <div className="flex items-center gap-2 w-full">
              <span className="w-7 text-[10px] font-mono text-muted">SPK</span>
              <div className="h-1.5 flex-1 rounded-full bg-line overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-75 ${
                    remoteAudioConnected ? "bg-ink" : "bg-amberInk/40"
                  }`}
                  style={{
                    width: `${remoteAudioConnected ? Math.max(4, Math.round(speakerLevel * 100)) : 0}%`,
                  }}
                />
              </div>
            </div>
            {audioBlocked ? (
              <button
                type="button"
                onClick={onResumeAudio}
                className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-amberInk/30 bg-amberSoft px-3 py-1 text-xs font-medium text-amberInk hover:bg-amberSoft/80 transition"
              >
                <Volume2 className="h-3.5 w-3.5" />
                Tap to Enable Speaker Audio
              </button>
            ) : null}
          </div>
        ) : null}

        {/* Live Background Voice Suppression & 5s Auto-Cut Indicators */}
        {isActive && (backgroundSuppressed || silenceRemainingSec !== null) ? (
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            {backgroundSuppressed ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-accentSoft px-2.5 py-1 text-[11px] font-medium text-accent">
                <Shield className="h-3 w-3" />
                Filtering background voice
              </span>
            ) : null}
            {silenceRemainingSec !== null ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amberSoft px-2.5 py-1 text-[11px] font-medium text-amberInk font-mono">
                <Timer className="h-3 w-3" />
                Sending turn in {silenceRemainingSec}s...
              </span>
            ) : null}
          </div>
        ) : null}

        {/* Voice Focus & Silence Auto-Cut Controls */}
        <div className="mt-4 w-full rounded-xl border border-line bg-paper/60 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-1.5">
            <Shield className="h-3.5 w-3.5 text-accent" />
            <span className="text-[11px] font-medium text-muted">Voice Focus:</span>
            <div className="inline-flex rounded-lg border border-line bg-card p-0.5">
              {FOCUS_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onSetFocusLevel(opt.id)}
                  title={opt.description}
                  className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                    focusLevel === opt.id
                      ? "bg-accent text-white"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {isActive && focusLevel !== "off" && workletActive ? (
              <span className="text-[10px] font-mono text-accent">ON</span>
            ) : null}
          </div>

          <div className="flex items-center gap-1.5">
            <Timer className="h-3.5 w-3.5 text-amberInk" />
            <span className="text-[11px] font-medium text-muted">Auto-Reply:</span>
            <div className="inline-flex rounded-lg border border-line bg-card p-0.5">
              {AUTO_CUT_OPTIONS.map((opt) => (
                <button
                  key={opt.seconds}
                  type="button"
                  onClick={() => onSetAutoCutSeconds(opt.seconds)}
                  disabled={isActive}
                  className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition disabled:opacity-50 ${
                    autoCutSeconds === opt.seconds
                      ? "bg-ink text-white"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          {!isActive ? (
            <>
              <button
                type="button"
                onClick={onStart}
                className="inline-flex items-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-accent/90 transition"
              >
                <Mic className="h-4 w-4" />
                Start Talking
              </button>
              <button
                type="button"
                onClick={onRunSample}
                title="Runs a pre-recorded tool replay locally without using your API quota"
                className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-paper px-3.5 py-2.5 text-xs font-medium text-ink hover:bg-line/40 transition"
              >
                <Play className="h-3.5 w-3.5" />
                Replay Sample (No Quota)
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onToggleMute}
                className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-card px-3.5 py-2 text-sm font-medium text-ink hover:bg-paper transition"
              >
                {isMuted ? <MicOff className="h-4 w-4 text-dangerInk" /> : <Mic className="h-4 w-4" />}
                {isMuted ? "Unmute" : "Mute"}
              </button>
              <button
                type="button"
                onClick={onDraftNow}
                className="inline-flex items-center gap-1.5 rounded-xl bg-accentSoft px-3.5 py-2 text-sm font-medium text-accent hover:bg-accent/15 transition"
              >
                <FileCheck2 className="h-4 w-4" />
                Finish &amp; Draft
              </button>
              <button
                type="button"
                onClick={onEnd}
                className="inline-flex items-center gap-1.5 rounded-xl border border-dangerInk/25 bg-dangerSoft px-3.5 py-2 text-sm font-medium text-dangerInk hover:bg-dangerSoft/80 transition"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                End
              </button>
            </>
          )}
        </div>

        {/* Error Box */}
        {errorMessage ? (
          <div className="mt-4 w-full rounded-xl border border-dangerInk/20 bg-dangerSoft px-4 py-3 text-xs text-dangerInk">
            <strong className="font-semibold">Heads up:</strong> {errorMessage}
          </div>
        ) : null}

        {/* Starter Scenarios for first-time real users */}
        {!isActive && transcript.length === 0 ? (
          <div className="mt-6 w-full">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted mb-2">
              Not sure what to say? Try one of these out loud:
            </p>
            <div className="grid gap-2">
              {STARTER_SCENARIOS.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-line bg-paper/70 px-3.5 py-2.5 text-left"
                >
                  <div className="text-xs font-semibold text-ink">{item.title}</div>
                  <div className="text-xs text-muted mt-0.5 italic">
                    &ldquo;{item.prompt}&rdquo;
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {/* Live Transcript */}
      <div className="flex flex-col flex-1 min-h-[200px] max-h-[300px]">
        <div className="flex items-center justify-between px-5 py-2.5 border-b border-line/60 bg-paper/40">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
            Live Transcript
          </span>
          {sessionMeta ? (
            <span className="text-[11px] font-mono text-muted">
              {sessionMeta.model} · {sessionMeta.voice}
            </span>
          ) : null}
        </div>
        <div ref={scrollRef} className="flex-1 overflow-y-auto px-5 py-3.5 space-y-3">
          {transcript.length === 0 ? (
            <p className="text-xs text-muted italic">
              Your spoken conversation will appear here in real time.
            </p>
          ) : (
            transcript.map((line) => (
              <div
                key={line.id}
                className={`flex flex-col ${
                  line.source === "user" ? "items-end" : "items-start"
                }`}
              >
                <div
                  className={`max-w-[88%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed ${
                    line.source === "user"
                      ? "bg-ink text-white rounded-br-sm"
                      : "bg-accentSoft text-ink rounded-bl-sm"
                  } ${line.isFinal ? "" : "opacity-80"}`}
                >
                  {line.text}
                </div>
                <span className="mt-0.5 text-[10px] text-muted px-1">
                  {line.source === "user" ? "You" : "Dastavez"} · {line.timestamp}
                </span>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Built-in Mic & Speaker Self-Check (zero API quota used) */}
      <AudioCheckPanel
        isActive={isActive}
        micLevel={micLevel}
        speakerLevel={speakerLevel}
        diagnostics={audioDiagnostics}
        selectedOutputId={selectedOutputId}
        lockedBaselineRms={lockedBaselineRms}
        onSelectOutputId={onSelectOutputId}
        onToggleTransportMode={onToggleTransportMode}
        onTogglePlaybackMode={onTogglePlaybackMode}
        onLockVoiceBaseline={onLockVoiceBaseline}
      />

      {/* Collapsible Live Agent Tool Trace (for live walkthrough!) */}
      <div className="border-t border-line bg-paper/50">
        <button
          type="button"
          onClick={() => setShowTools((prev) => !prev)}
          className="flex w-full items-center justify-between px-5 py-2.5 text-xs font-medium text-muted hover:text-ink transition"
        >
          <span className="inline-flex items-center gap-1.5">
            <Terminal className="h-3.5 w-3.5" />
            Live Tool Calls ({toolLogs.length})
          </span>
          {showTools ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </button>
        {showTools ? (
          <div className="max-h-52 overflow-y-auto px-5 pb-4 space-y-2">
            {toolLogs.length === 0 ? (
              <p className="text-[11px] text-muted italic">
                Function calls executed by Gemini Live will show up here as you talk.
              </p>
            ) : (
              toolLogs.map((log) => (
                <div
                  key={log.id}
                  className={`rounded-lg border px-3 py-2 text-[11px] font-mono ${
                    log.isError
                      ? "border-dangerInk/30 bg-dangerSoft text-dangerInk"
                      : "border-line bg-card text-ink"
                  }`}
                >
                  <div className="flex items-center justify-between font-semibold">
                    <span>{log.name}()</span>
                    <span className="text-muted font-normal">{log.timestamp}</span>
                  </div>
                  <pre className="mt-1 whitespace-pre-wrap break-words text-[10px] text-muted">
                    {JSON.stringify(log.args, null, 2)}
                  </pre>
                </div>
              ))
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
}

"use client";

import { FileText, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { PacketPanel } from "@/components/PacketPanel";
import { VoiceConsole } from "@/components/VoiceConsole";
import { useVoiceAgent } from "@/hooks/useVoiceAgent";
import { LANGUAGE_OPTIONS } from "@/lib/agentConfig";
import { createEmptyPacket } from "@/lib/packetReducer";
import type { DisputePacket, LanguageMode } from "@/lib/types";

const STORAGE_KEY = "dastavez.activePacket.v1";

export default function HomePage() {
  const [languageMode, setLanguageMode] = useState<LanguageMode>("hinglish");
  const [packet, setPacket] = useState<DisputePacket>(createEmptyPacket);
  const [hydrated, setHydrated] = useState(false);

  // Restore draft from localStorage so a refresh or Wi-Fi hiccup never wipes facts.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as DisputePacket;
        if (parsed && typeof parsed === "object" && "timeline" in parsed) {
          setPacket(parsed);
        }
      }
    } catch {
      // Ignore corrupt storage
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(packet));
    } catch {
      // Ignore storage quota errors
    }
  }, [packet, hydrated]);

  const agent = useVoiceAgent({
    packet,
    onPacketChange: setPacket,
    languageMode,
  });

  const handleReset = () => {
    const empty = createEmptyPacket();
    setPacket(empty);
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore
    }
  };

  return (
    <main className="min-h-screen px-4 py-6 sm:px-6 lg:px-10 max-w-7xl mx-auto">
      {/* Non-hidden WebRTC output audio element (display:none can block playback in some browsers) */}
      <audio ref={agent.audioElRef} autoPlay playsInline className="sr-only" />

      {/* Top Header */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between pb-6 border-b border-line">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full bg-accentSoft px-3 py-1 text-xs font-medium text-accent mb-2.5">
            <FileText className="h-3.5 w-3.5" />
            Real-time Voice Intake · Hinglish &amp; English
          </div>
          <h1 className="font-serif text-3xl sm:text-4xl font-semibold tracking-tight text-ink">
            Dastavez
          </h1>
          <p className="mt-1 text-sm text-muted max-w-xl">
            Just vent what went wrong. Dastavez calms the mess into facts, asks only
            what&rsquo;s missing, and builds a ready-to-send dispute email, WhatsApp
            follow-up, and proof checklist while you speak.
          </p>
        </div>

        {/* Language selector (setup-time) */}
        <div className="flex flex-col items-start sm:items-end gap-2">
          <div
            role="radiogroup"
            aria-label="Conversation language"
            className="inline-flex rounded-xl border border-line bg-card p-1 shadow-sm"
          >
            {LANGUAGE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={languageMode === opt.id}
                disabled={agent.isActive}
                onClick={() => setLanguageMode(opt.id)}
                title={opt.hint}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition disabled:opacity-50 ${
                  languageMode === opt.id
                    ? "bg-ink text-white"
                    : "text-muted hover:text-ink"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
            <ShieldCheck className="h-3.5 w-3.5 text-accent" />
            Organizes your facts — not legal advice. Review before sending.
          </span>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5">
          <VoiceConsole
            phase={agent.phase}
            isActive={agent.isActive}
            isMuted={agent.isMuted}
            micLevel={agent.micLevel}
            speakerLevel={agent.speakerLevel}
            remoteAudioConnected={agent.remoteAudioConnected}
            audioBlocked={agent.audioBlocked}
            audioDiagnostics={agent.audioDiagnostics}
            selectedOutputId={agent.selectedOutputId}
            focusLevel={agent.focusLevel}
            autoCutSeconds={agent.autoCutSeconds}
            lockedBaselineRms={agent.lockedBaselineRms}
            backgroundSuppressed={agent.backgroundSuppressed}
            workletActive={agent.workletActive}
            silenceRemainingSec={agent.silenceRemainingSec}
            errorMessage={agent.errorMessage}
            transcript={agent.transcript}
            toolLogs={agent.toolLogs}
            telemetry={agent.telemetry}
            sessionMeta={agent.sessionMeta}
            onStart={agent.startSession}
            onToggleMute={agent.toggleMute}
            onResumeAudio={agent.resumeAudio}
            onSelectOutputId={agent.setSelectedOutputId}
            onToggleTransportMode={agent.setTransportMode}
            onTogglePlaybackMode={agent.setPlaybackMode}
            onSetFocusLevel={agent.setFocusLevel}
            onSetAutoCutSeconds={agent.setAutoCutSeconds}
            onLockVoiceBaseline={agent.lockVoiceBaseline}
            onDraftNow={agent.triggerDraftNow}
            onEnd={agent.endSession}
            onRunSample={agent.runSampleReplay}
          />
        </div>
        <div className="lg:col-span-7">
          <PacketPanel packet={packet} onChange={setPacket} onReset={handleReset} />
        </div>
      </div>

      {/* Footer note */}
      <footer className="mt-8 pt-4 border-t border-line flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-[11px] text-muted">
        <span>
          Powered by Gemini Live 1 (WebRTC + interaction-scoped ephemeral token ·{" "}
          <code className="font-mono">store: false</code>). Your API key never leaves
          the server.
        </span>
        <span>Drafts persist only in your browser&rsquo;s localStorage.</span>
      </footer>
    </main>
  );
}

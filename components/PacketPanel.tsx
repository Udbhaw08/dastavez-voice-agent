"use client";

import {
  Check,
  CheckCircle2,
  CircleAlert,
  Clock3,
  Copy,
  Download,
  FileCode2,
  Loader2,
  Mail,
  MessageCircle,
  Printer,
  RotateCcw,
} from "lucide-react";
import { useState } from "react";
import {
  buildLatexPacket,
  buildMailtoHref,
  buildMarkdownPacket,
  buildPrintableHtml,
  buildWhatsAppUrl,
} from "@/lib/exporters";
import {
  formatCategoryLabel,
  formatMissingFieldLabel,
  getCompletenessScore,
  getMissingFields,
} from "@/lib/packetReducer";
import type { DisputePacket, EvidenceStatus } from "@/lib/types";

interface PacketPanelProps {
  packet: DisputePacket;
  onChange: (next: DisputePacket) => void;
  onReset: () => void;
}

type DraftTab = "email" | "whatsapp" | "next";

const STATUS_STYLE: Record<EvidenceStatus, { label: string; className: string }> = {
  have: { label: "Have", className: "bg-accentSoft text-accent" },
  missing: { label: "Missing", className: "bg-dangerSoft text-dangerInk" },
  to_capture: { label: "To capture", className: "bg-amberSoft text-amberInk" },
};

const NEXT_STATUS: Record<EvidenceStatus, EvidenceStatus> = {
  have: "to_capture",
  to_capture: "missing",
  missing: "have",
};

export function PacketPanel({ packet, onChange, onReset }: PacketPanelProps) {
  const [activeTab, setActiveTab] = useState<DraftTab>("email");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const missingFields = getMissingFields(packet);
  const score = getCompletenessScore(packet);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard API may be blocked on non-HTTPS origins.
    }
  };

  const downloadMarkdown = () => {
    const content = buildMarkdownPacket(packet);
    const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "dastavez-dispute-packet.md";
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadLatex = () => {
    const content = buildLatexPacket(packet);
    const blob = new Blob([content], { type: "application/x-tex;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "dastavez-dispute-packet.tex";
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadLatexPdf = async () => {
    setPdfLoading(true);
    setPdfError(null);
    try {
      const res = await fetch("/api/export-pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ packet }),
      });

      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || "Could not compile LaTeX PDF.");
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "dastavez-dispute-packet.pdf";
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setPdfError(
        err instanceof Error ? err.message : "LaTeX PDF generation failed.",
      );
    } finally {
      setPdfLoading(false);
    }
  };

  const openPrintableView = () => {
    const html = buildPrintableHtml(packet);
    // Note: do NOT pass "noopener" to window.open — per HTML spec it returns null,
    // which prevents writing the generated document.
    const win = window.open("", "_blank");
    if (!win) {
      setPdfError("Popup blocked. Allow popups for localhost or use PDF (LaTeX).");
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
    try {
      win.opener = null;
    } catch {
      // ignore
    }
  };

  const toggleEvidence = (id: string) => {
    onChange({
      ...packet,
      evidence: packet.evidence.map((item) =>
        item.id === id ? { ...item, status: NEXT_STATUS[item.status] } : item,
      ),
      updatedAt: new Date().toISOString(),
    });
  };

  const updateField = <K extends keyof DisputePacket>(
    key: K,
    value: DisputePacket[K],
  ) => {
    onChange({
      ...packet,
      [key]: value,
      updatedAt: new Date().toISOString(),
    });
  };

  return (
    <section className="flex flex-col rounded-2xl border border-line bg-card shadow-paper overflow-hidden">
      {/* Header + Progress */}
      <div className="border-b border-line px-5 py-3.5 bg-paper/60">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-ink">Live Dispute Packet</h2>
              <span className="rounded-full bg-paper border border-line px-2 py-0.5 text-[11px] font-medium text-muted">
                {formatCategoryLabel(packet.category)}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono font-semibold text-accent">
              {score}%
            </span>
            <button
              type="button"
              onClick={onReset}
              title="Clear packet and start fresh"
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-card px-2.5 py-1 text-[11px] font-medium text-muted hover:text-dangerInk hover:border-dangerInk/30 transition"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          </div>
        </div>
        <div className="mt-2.5 h-1.5 w-full rounded-full bg-line overflow-hidden">
          <div
            className="h-full rounded-full bg-accent transition-all duration-300"
            style={{ width: `${score}%` }}
          />
        </div>
        {missingFields.length > 0 ? (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-muted">Still needed:</span>
            {missingFields.map((field) => (
              <span
                key={field}
                className="rounded-md bg-amberSoft px-2 py-0.5 text-[11px] font-medium text-amberInk"
              >
                {formatMissingFieldLabel(field)}
              </span>
            ))}
          </div>
        ) : (
          <p className="mt-2 inline-flex items-center gap-1.5 text-[11px] font-medium text-accent">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Core facts gathered — review numbers carefully before sending.
          </p>
        )}
      </div>

      {/* Inline-Editable Core Facts */}
      <div className="p-5 space-y-5 overflow-y-auto">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label htmlFor="field-counterparty" className="block">
            <span className="text-[11px] font-medium uppercase tracking-wider text-muted">
              Counterparty
            </span>
            <input
              id="field-counterparty"
              name="counterpartyName"
              type="text"
              value={packet.counterpartyName}
              onChange={(e) => updateField("counterpartyName", e.target.value)}
              placeholder="e.g. Sharma PG / Swiggy"
              className="mt-1 w-full rounded-lg border border-line bg-paper/60 px-3 py-1.5 text-sm text-ink placeholder:text-muted/60 focus:border-accent focus:bg-card focus:outline-none"
            />
          </label>
          <label htmlFor="field-amount" className="block">
            <span className="text-[11px] font-medium uppercase tracking-wider text-muted">
              Amount (₹ INR)
            </span>
            <input
              id="field-amount"
              name="amountInr"
              type="number"
              min={0}
              value={packet.amountInr ?? ""}
              onChange={(e) => {
                const raw = e.target.value.trim();
                updateField("amountInr", raw === "" ? null : Number(raw));
              }}
              placeholder="Verify spoken number"
              className="mt-1 w-full rounded-lg border border-line bg-paper/60 px-3 py-1.5 text-sm font-mono text-ink placeholder:text-muted/60 focus:border-accent focus:bg-card focus:outline-none"
            />
          </label>
          <label htmlFor="field-date" className="block">
            <span className="text-[11px] font-medium uppercase tracking-wider text-muted">
              Date / Timeframe
            </span>
            <input
              id="field-date"
              name="incidentDateText"
              type="text"
              value={packet.incidentDateText}
              onChange={(e) => updateField("incidentDateText", e.target.value)}
              placeholder="e.g. 2 December 2026"
              className="mt-1 w-full rounded-lg border border-line bg-paper/60 px-3 py-1.5 text-sm text-ink placeholder:text-muted/60 focus:border-accent focus:bg-card focus:outline-none"
            />
          </label>
          <label htmlFor="field-contact" className="block">
            <span className="text-[11px] font-medium uppercase tracking-wider text-muted">
              Email / Phone (Optional)
            </span>
            <input
              id="field-contact"
              name="counterpartyContact"
              type="text"
              value={packet.counterpartyContact}
              onChange={(e) => updateField("counterpartyContact", e.target.value)}
              placeholder="For mailto: or wa.me"
              className="mt-1 w-full rounded-lg border border-line bg-paper/60 px-3 py-1.5 text-sm text-ink placeholder:text-muted/60 focus:border-accent focus:bg-card focus:outline-none"
            />
          </label>
        </div>

        <label htmlFor="field-summary" className="block">
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted">
            One-Line Summary
          </span>
          <input
            id="field-summary"
            name="summaryOneLine"
            type="text"
            value={packet.summaryOneLine}
            onChange={(e) => updateField("summaryOneLine", e.target.value)}
            placeholder="Will fill automatically while you talk..."
            className="mt-1 w-full rounded-lg border border-line bg-paper/60 px-3 py-1.5 text-sm text-ink placeholder:text-muted/60 focus:border-accent focus:bg-card focus:outline-none"
          />
        </label>

        <label htmlFor="field-resolution" className="block">
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted">
            Requested Resolution
          </span>
          <input
            id="field-resolution"
            name="desiredResolution"
            type="text"
            value={packet.desiredResolution}
            onChange={(e) => updateField("desiredResolution", e.target.value)}
            placeholder="e.g. Full refund of ₹15,000 within 7 days"
            className="mt-1 w-full rounded-lg border border-line bg-paper/60 px-3 py-1.5 text-sm text-ink placeholder:text-muted/60 focus:border-accent focus:bg-card focus:outline-none"
          />
        </label>

        {/* Timeline & Evidence */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
          <div className="rounded-xl border border-line bg-paper/50 p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-ink mb-2">
              <Clock3 className="h-3.5 w-3.5 text-accent" />
              Timeline ({packet.timeline.length})
            </div>
            {packet.timeline.length === 0 ? (
              <p className="text-xs text-muted italic">Events appear as you narrate dates.</p>
            ) : (
              <ul className="space-y-2">
                {packet.timeline.map((evt) => (
                  <li key={evt.id} className="text-xs border-l-2 border-accent/40 pl-2.5">
                    <div className="font-semibold text-ink">{evt.when}</div>
                    <div className="text-muted">
                      {evt.what}
                      {evt.source ? <span className="opacity-75"> ({evt.source})</span> : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-xl border border-line bg-paper/50 p-3.5">
            <div className="flex items-center justify-between mb-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                <CircleAlert className="h-3.5 w-3.5 text-amberInk" />
                Evidence ({packet.evidence.length})
              </span>
              {packet.evidence.length > 0 ? (
                <span className="text-[10px] text-muted">Click badge to toggle</span>
              ) : null}
            </div>
            {packet.evidence.length === 0 ? (
              <p className="text-xs text-muted italic">Proof checklist fills as we talk.</p>
            ) : (
              <ul className="space-y-2">
                {packet.evidence.map((ev) => {
                  const st = STATUS_STYLE[ev.status];
                  return (
                    <li key={ev.id} className="flex items-start gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => toggleEvidence(ev.id)}
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${st.className}`}
                      >
                        {st.label}
                      </button>
                      <span className="text-ink leading-snug">{ev.item}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        {/* Ready-to-Send Drafts */}
        <div className="rounded-xl border border-line overflow-hidden">
          <div className="flex items-center gap-1 border-b border-line bg-paper/60 px-2 pt-2">
            {(
              [
                { id: "email", label: "Formal Email" },
                { id: "whatsapp", label: "WhatsApp Notice" },
                { id: "next", label: "Next Step" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-2 text-xs font-medium rounded-t-lg border-b-2 transition ${
                  activeTab === tab.id
                    ? "border-accent text-accent bg-card"
                    : "border-transparent text-muted hover:text-ink"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="p-4 bg-card">
            {activeTab === "email" ? (
              packet.emailBody || packet.emailSubject ? (
                <div className="space-y-2.5">
                  <div className="text-xs">
                    <span className="text-muted font-medium">Subject: </span>
                    <span className="font-semibold text-ink">{packet.emailSubject}</span>
                  </div>
                  <textarea
                    id="field-email-body"
                    name="emailBody"
                    rows={9}
                    aria-label="Formal email body"
                    value={packet.emailBody}
                    onChange={(e) => updateField("emailBody", e.target.value)}
                    className="w-full rounded-lg border border-line bg-paper/40 p-3 text-xs leading-relaxed text-ink focus:border-accent focus:bg-card focus:outline-none"
                  />
                </div>
              ) : (
                <p className="text-xs text-muted italic py-4">
                  Keep talking or click &ldquo;Finish &amp; Draft&rdquo; to generate a crisp, formal email from your facts.
                </p>
              )
            ) : null}

            {activeTab === "whatsapp" ? (
              packet.whatsappMessage ? (
                <textarea
                  id="field-whatsapp-body"
                  name="whatsappMessage"
                  rows={5}
                  aria-label="WhatsApp follow-up message"
                  value={packet.whatsappMessage}
                  onChange={(e) => updateField("whatsappMessage", e.target.value)}
                  className="w-full rounded-lg border border-line bg-paper/40 p-3 text-xs leading-relaxed text-ink focus:border-accent focus:bg-card focus:outline-none"
                />
              ) : (
                <p className="text-xs text-muted italic py-4">
                  A short, calm WhatsApp follow-up will appear here once drafted.
                </p>
              )
            ) : null}

            {activeTab === "next" ? (
              packet.escalationStep ? (
                <p className="text-xs leading-relaxed text-ink bg-paper/60 rounded-lg border border-line p-3">
                  {packet.escalationStep}
                </p>
              ) : (
                <p className="text-xs text-muted italic py-4">
                  Practical next escalation guidance (general info, not legal advice) will appear here.
                </p>
              )
            ) : null}
          </div>
        </div>

        {/* Action Export Bar */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={
              activeTab === "email"
                ? !packet.emailBody
                : activeTab === "whatsapp"
                  ? !packet.whatsappMessage
                  : !packet.escalationStep
            }
            onClick={() => {
              if (activeTab === "email") {
                copyText(
                  "email",
                  `Subject: ${packet.emailSubject}\n\n${packet.emailBody}`,
                );
              } else if (activeTab === "whatsapp") {
                copyText("whatsapp", packet.whatsappMessage);
              } else {
                copyText("next", packet.escalationStep);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-2 text-xs font-medium text-white hover:bg-accent/90 disabled:opacity-40 transition"
          >
            {copiedKey === activeTab ? (
              <Check className="h-3.5 w-3.5" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            {copiedKey === activeTab
              ? "Copied!"
              : activeTab === "email"
                ? "Copy Email"
                : activeTab === "whatsapp"
                  ? "Copy WhatsApp"
                  : "Copy Next Step"}
          </button>

          <a
            href={packet.emailBody ? buildMailtoHref(packet) : undefined}
            aria-disabled={!packet.emailBody}
            className={`inline-flex items-center gap-1.5 rounded-lg border border-line bg-card px-3 py-2 text-xs font-medium text-ink hover:bg-paper transition ${
              !packet.emailBody ? "pointer-events-none opacity-40" : ""
            }`}
          >
            <Mail className="h-3.5 w-3.5" />
            Open Mail App
          </a>

          <a
            href={packet.whatsappMessage ? buildWhatsAppUrl(packet) : undefined}
            target="_blank"
            rel="noreferrer"
            aria-disabled={!packet.whatsappMessage}
            className={`inline-flex items-center gap-1.5 rounded-lg border border-line bg-card px-3 py-2 text-xs font-medium text-ink hover:bg-paper transition ${
              !packet.whatsappMessage ? "pointer-events-none opacity-40" : ""
            }`}
          >
            <MessageCircle className="h-3.5 w-3.5" />
            Share WhatsApp
          </a>

          <button
            type="button"
            onClick={downloadMarkdown}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-card px-3 py-2 text-xs font-medium text-ink hover:bg-paper transition"
          >
            <Download className="h-3.5 w-3.5" />
            .md
          </button>

          <button
            type="button"
            onClick={downloadLatex}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-card px-3 py-2 text-xs font-medium text-ink hover:bg-paper transition"
          >
            <FileCode2 className="h-3.5 w-3.5" />
            .tex
          </button>

          <button
            type="button"
            disabled={pdfLoading}
            onClick={downloadLatexPdf}
            className="inline-flex items-center gap-1.5 rounded-lg border border-accent/30 bg-accentSoft px-3 py-2 text-xs font-medium text-accent hover:bg-accent/15 disabled:opacity-50 transition"
          >
            {pdfLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            {pdfLoading ? "Compiling..." : "PDF (LaTeX)"}
          </button>

          <button
            type="button"
            onClick={openPrintableView}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-card px-3 py-2 text-xs font-medium text-ink hover:bg-paper transition"
          >
            <Printer className="h-3.5 w-3.5" />
            Print View
          </button>
        </div>

        {pdfError ? (
          <div className="rounded-lg border border-dangerInk/25 bg-dangerSoft px-3 py-2 text-[11px] text-dangerInk">
            {pdfError}
          </div>
        ) : null}
      </div>
    </section>
  );
}

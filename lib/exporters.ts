import { formatCategoryLabel } from "./packetReducer.ts";
import type { DisputePacket } from "./types.ts";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatAmount(amountInr: number | null): string {
  if (amountInr === null) return "Not specified";
  return `₹${amountInr.toLocaleString("en-IN")}`;
}

export function buildMarkdownPacket(packet: DisputePacket): string {
  const lines: string[] = [
    "# Dastavez — Formal Dispute & Evidence Packet",
    "",
    `> Generated on ${new Date().toLocaleString("en-IN")} · Review all names, dates, and rupee amounts before sending. Not legal advice.`,
    "",
    "## Case Summary",
    `- **Category:** ${formatCategoryLabel(packet.category)}`,
    `- **Counterparty:** ${packet.counterpartyName || "Not specified"}${packet.counterpartyContact ? ` (${packet.counterpartyContact})` : ""}`,
    `- **Amount:** ${formatAmount(packet.amountInr)}`,
    `- **Incident Date / Window:** ${packet.incidentDateText || "Not specified"}`,
    `- **Summary:** ${packet.summaryOneLine || "Not specified"}`,
    `- **Requested Resolution:** ${packet.desiredResolution || "Not specified"}`,
    "",
    "## Timeline",
  ];

  if (packet.timeline.length === 0) {
    lines.push("- No timeline events recorded yet.");
  } else {
    for (const evt of packet.timeline) {
      lines.push(`- **${evt.when}** — ${evt.what}${evt.source ? ` _(${evt.source})_` : ""}`);
    }
  }

  lines.push("", "## Evidence Checklist");
  if (packet.evidence.length === 0) {
    lines.push("- No evidence items recorded yet.");
  } else {
    for (const ev of packet.evidence) {
      const box = ev.status === "have" ? "[x]" : "[ ]";
      const label =
        ev.status === "have"
          ? "Have"
          : ev.status === "missing"
            ? "Missing"
            : "To capture";
      lines.push(`- ${box} **${label}:** ${ev.item}`);
    }
  }

  if (packet.emailSubject || packet.emailBody) {
    lines.push(
      "",
      "## Formal Email Draft",
      `**Subject:** ${packet.emailSubject}`,
      "",
      packet.emailBody,
    );
  }

  if (packet.whatsappMessage) {
    lines.push("", "## WhatsApp Follow-Up", "", packet.whatsappMessage);
  }

  if (packet.escalationStep) {
    lines.push("", "## Next Escalation Step", "", packet.escalationStep);
  }

  return lines.join("\n") + "\n";
}

export function buildMailtoHref(packet: DisputePacket): string {
  const recipient = packet.counterpartyContact.includes("@")
    ? packet.counterpartyContact.trim()
    : "";
  const subject = encodeURIComponent(packet.emailSubject || "Formal Dispute Notice");
  const body = encodeURIComponent(packet.emailBody || "");
  return `mailto:${recipient}?subject=${subject}&body=${body}`;
}

export function buildWhatsAppUrl(packet: DisputePacket): string {
  const text = encodeURIComponent(packet.whatsappMessage || packet.emailBody || "");
  const digits = packet.counterpartyContact.replace(/[^0-9]/g, "");
  if (digits.length === 10) {
    return `https://wa.me/91${digits}?text=${text}`;
  }
  if (digits.length >= 11 && digits.length <= 15) {
    return `https://wa.me/${digits}?text=${text}`;
  }
  return `https://wa.me/?text=${text}`;
}

export function buildPrintableHtml(packet: DisputePacket): string {
  const timelineHtml = packet.timeline.length
    ? packet.timeline
        .map(
          (evt) =>
            `<li><strong>${escapeHtml(evt.when)}:</strong> ${escapeHtml(evt.what)}${
              evt.source ? ` <span class="muted">(${escapeHtml(evt.source)})</span>` : ""
            }</li>`,
        )
        .join("")
    : `<li class="muted">No timeline events recorded.</li>`;

  const evidenceHtml = packet.evidence.length
    ? packet.evidence
        .map((ev) => {
          const badge =
            ev.status === "have"
              ? "HAVE"
              : ev.status === "missing"
                ? "MISSING"
                : "TO CAPTURE";
          return `<li><span class="badge badge-${ev.status}">${badge}</span> ${escapeHtml(ev.item)}</li>`;
        })
        .join("")
    : `<li class="muted">No evidence items recorded.</li>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Dastavez Dispute Packet</title>
  <style>
    body { font-family: Georgia, serif; color: #171A1F; max-width: 760px; margin: 36px auto; padding: 0 24px; line-height: 1.55; }
    h1 { font-size: 24px; margin-bottom: 4px; }
    h2 { font-size: 14px; font-family: system-ui, sans-serif; text-transform: uppercase; letter-spacing: 0.08em; color: #0F5E4B; margin-top: 28px; border-bottom: 1px solid #E5DFD5; padding-bottom: 6px; }
    .meta { font-family: system-ui, sans-serif; font-size: 12px; color: #5B6470; margin-bottom: 24px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; background: #FBF9F4; border: 1px solid #E5DFD5; padding: 14px 16px; border-radius: 8px; font-family: system-ui, sans-serif; font-size: 13px; }
    .label { color: #5B6470; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; }
    .pre { white-space: pre-wrap; background: #FFFFFF; border: 1px solid #E5DFD5; border-radius: 8px; padding: 16px; font-family: system-ui, sans-serif; font-size: 13px; }
    .badge { display: inline-block; font-family: system-ui, sans-serif; font-size: 10px; font-weight: 600; padding: 2px 6px; border-radius: 4px; margin-right: 6px; }
    .badge-have { background: #E6F2EE; color: #0F5E4B; }
    .badge-missing { background: #FDECEC; color: #9E2A2B; }
    .badge-to_capture { background: #FEF3D8; color: #8A5400; }
    .muted { color: #5B6470; }
    ul { padding-left: 18px; }
    li { margin-bottom: 6px; font-family: system-ui, sans-serif; font-size: 13px; }
    @media print { body { margin: 12px auto; } button { display: none; } }
  </style>
</head>
<body>
  <button onclick="window.print()" style="float:right;padding:8px 14px;background:#0F5E4B;color:#fff;border:none;border-radius:6px;cursor:pointer;font-family:system-ui,sans-serif;">Print / Save as PDF</button>
  <h1>Dastavez — Dispute &amp; Evidence Packet</h1>
  <div class="meta">Generated ${escapeHtml(new Date().toLocaleString("en-IN"))} · Verify all facts, dates, and rupee amounts before sending. Organized from your spoken facts — not legal advice.</div>

  <div class="grid">
    <div><div class="label">Category</div><div>${escapeHtml(formatCategoryLabel(packet.category))}</div></div>
    <div><div class="label">Amount</div><div><strong>${escapeHtml(formatAmount(packet.amountInr))}</strong></div></div>
    <div><div class="label">Counterparty</div><div>${escapeHtml(packet.counterpartyName || "Not specified")}${packet.counterpartyContact ? ` (${escapeHtml(packet.counterpartyContact)})` : ""}</div></div>
    <div><div class="label">Date / Window</div><div>${escapeHtml(packet.incidentDateText || "Not specified")}</div></div>
    <div style="grid-column:span 2;"><div class="label">Summary</div><div>${escapeHtml(packet.summaryOneLine || "Not specified")}</div></div>
    <div style="grid-column:span 2;"><div class="label">Requested Resolution</div><div>${escapeHtml(packet.desiredResolution || "Not specified")}</div></div>
  </div>

  <h2>Timeline</h2>
  <ul>${timelineHtml}</ul>

  <h2>Evidence Checklist</h2>
  <ul>${evidenceHtml}</ul>

  ${
    packet.emailSubject || packet.emailBody
      ? `<h2>Formal Email Draft</h2><p style="font-family:system-ui,sans-serif;font-size:13px;"><strong>Subject:</strong> ${escapeHtml(packet.emailSubject)}</p><div class="pre">${escapeHtml(packet.emailBody)}</div>`
      : ""
  }

  ${
    packet.whatsappMessage
      ? `<h2>WhatsApp Follow-Up</h2><div class="pre">${escapeHtml(packet.whatsappMessage)}</div>`
      : ""
  }

  ${
    packet.escalationStep
      ? `<h2>Next Escalation Step</h2><div class="pre">${escapeHtml(packet.escalationStep)}</div>`
      : ""
  }
</body>
</html>`;
}

function escapeLatex(value: string): string {
  // Replace common Unicode punctuation & Rupee symbol so PDFLaTeX/Tectonic renders cleanly
  // even without specialized Indic fonts installed.
  const normalized = value
    .replaceAll("₹", "Rs. ")
    .replaceAll("–", "--")
    .replaceAll("—", "---")
    .replaceAll("’", "'")
    .replaceAll("‘", "'")
    .replaceAll("“", '"')
    .replaceAll("”", '"')
    .replaceAll("…", "...");

  return normalized
    .replaceAll("\\", "\\textbackslash{}")
    .replaceAll("{", "\\{")
    .replaceAll("}", "\\}")
    .replaceAll("$", "\\$")
    .replaceAll("&", "\\&")
    .replaceAll("%", "\\%")
    .replaceAll("#", "\\#")
    .replaceAll("_", "\\_")
    .replaceAll("~", "\\textasciitilde{}")
    .replaceAll("^", "\\textasciicircum{}");
}

function formatAmountLatex(amountInr: number | null): string {
  if (amountInr === null) return "Not specified";
  return `Rs.\\ ${amountInr.toLocaleString("en-IN")}`;
}

export function buildLatexPacket(packet: DisputePacket): string {
  const generatedAt = escapeLatex(new Date().toLocaleString("en-IN"));
  const category = escapeLatex(formatCategoryLabel(packet.category));
  const counterparty = escapeLatex(
    `${packet.counterpartyName || "Not specified"}${
      packet.counterpartyContact ? ` (${packet.counterpartyContact})` : ""
    }`,
  );
  const amount = formatAmountLatex(packet.amountInr);
  const dateWindow = escapeLatex(packet.incidentDateText || "Not specified");
  const summary = escapeLatex(packet.summaryOneLine || "Not specified");
  const resolution = escapeLatex(packet.desiredResolution || "Not specified");

  const timelineItems = packet.timeline.length
    ? packet.timeline
        .map(
          (evt) =>
            `  \\item \\textbf{${escapeLatex(evt.when)}:} ${escapeLatex(evt.what)}${
              evt.source ? ` \\textit{(${escapeLatex(evt.source)})}` : ""
            }`,
        )
        .join("\n")
    : "  \\item \\textit{No timeline events recorded.}";

  const evidenceItems = packet.evidence.length
    ? packet.evidence
        .map((ev) => {
          const badge =
            ev.status === "have"
              ? "\\textcolor{accent}{\\textbf{[HAVE]}}"
              : ev.status === "missing"
                ? "\\textcolor{danger}{\\textbf{[MISSING]}}"
                : "\\textcolor{amber}{\\textbf{[TO CAPTURE]}}";
          return `  \\item ${badge}\\ ${escapeLatex(ev.item)}`;
        })
        .join("\n")
    : "  \\item \\textit{No evidence items recorded.}";

  const emailParagraphs = (packet.emailBody || "")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => escapeLatex(p).replaceAll("\n", " \\\\{}\n"))
    .join("\n\n");

  const emailSection =
    packet.emailSubject || packet.emailBody
      ? [
          "\\packetsection{Formal Email Draft}",
          `\\textbf{Subject:} ${escapeLatex(packet.emailSubject || "Formal Dispute Notice")}`,
          "",
          "\\vspace{6pt}",
          "\\noindent\\fcolorbox{line}{paper}{%",
          "  \\parbox{\\dimexpr\\linewidth-2\\fboxsep-2\\fboxrule}{%",
          `    \\small ${emailParagraphs || "\\textit{No email body drafted yet.}"}`,
          "  }%",
          "}",
        ].join("\n")
      : "";

  const whatsappSection = packet.whatsappMessage
    ? [
        "\\packetsection{WhatsApp Follow-Up}",
        "\\noindent\\fcolorbox{line}{paper}{%",
        "  \\parbox{\\dimexpr\\linewidth-2\\fboxsep-2\\fboxrule}{%",
        `    \\small ${escapeLatex(packet.whatsappMessage).replaceAll("\n", " \\\\{}\n")}`,
        "  }%",
        "}",
      ].join("\n")
    : "";

  const escalationSection = packet.escalationStep
    ? [
        "\\packetsection{Next Escalation Step}",
        escapeLatex(packet.escalationStep).replaceAll("\n", " \\\\{}\n"),
      ].join("\n")
    : "";

  return [
    "\\documentclass[11pt,a4paper]{article}",
    "\\usepackage[margin=0.75in]{geometry}",
    "\\usepackage{lmodern}",
    "\\usepackage{xcolor}",
    "\\usepackage{tabularx}",
    "\\usepackage{parskip}",
    "",
    "\\definecolor{paper}{HTML}{FBF9F4}",
    "\\definecolor{ink}{HTML}{171A1F}",
    "\\definecolor{muted}{HTML}{5B6470}",
    "\\definecolor{line}{HTML}{DDD5C8}",
    "\\definecolor{accent}{HTML}{0F5E4B}",
    "\\definecolor{amber}{HTML}{8A5400}",
    "\\definecolor{danger}{HTML}{9E2A2B}",
    "",
    "\\color{ink}",
    "\\pagestyle{empty}",
    "\\setlength{\\fboxsep}{9pt}",
    "\\setlength{\\fboxrule}{0.6pt}",
    "\\newcommand{\\packetsection}[1]{%",
    "  \\par\\vspace{12pt}{\\small\\bfseries\\color{accent}\\MakeUppercase{#1}}%",
    "  \\par\\vspace{2pt}{\\color{line}\\hrule height 0.6pt}\\vspace{6pt}%",
    "}",
    "",
    "\\begin{document}",
    "",
    "{\\LARGE\\bfseries Dastavez --- Formal Dispute \\& Evidence Packet}\\par",
    `{\\footnotesize\\color{muted}Generated on ${generatedAt} $\\cdot$ Verify all names, dates, and rupee amounts before sending. Not legal advice.}\\par`,
    "\\vspace{10pt}",
    "",
    "\\noindent\\fcolorbox{line}{paper}{%",
    "  \\parbox{\\dimexpr\\linewidth-2\\fboxsep-2\\fboxrule}{%",
    "    \\begin{tabularx}{\\linewidth}{@{}l X@{}}",
    `      \\textbf{Category:} & ${category} \\\\`,
    `      \\textbf{Counterparty:} & ${counterparty} \\\\`,
    `      \\textbf{Amount:} & \\textbf{${amount}} \\\\`,
    `      \\textbf{Date / Window:} & ${dateWindow} \\\\`,
    `      \\textbf{Summary:} & ${summary} \\\\`,
    `      \\textbf{Requested Resolution:} & ${resolution} \\\\`,
    "    \\end{tabularx}",
    "  }%",
    "}",
    "",
    "\\packetsection{Timeline}",
    "\\begin{itemize}",
    timelineItems,
    "\\end{itemize}",
    "",
    "\\packetsection{Evidence Checklist}",
    "\\begin{itemize}",
    evidenceItems,
    "\\end{itemize}",
    "",
    emailSection,
    "",
    whatsappSection,
    "",
    escalationSection,
    "",
    "\\vfill",
    "{\\scriptsize\\color{muted}\\centering Generated by Dastavez Voice Agent $\\cdot$ Review before sending.\\par}",
    "\\end{document}",
    "",
  ].join("\n");
}

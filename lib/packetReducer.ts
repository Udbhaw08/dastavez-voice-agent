import type {
  DisputeCategory,
  DisputePacket,
  EvidenceStatus,
  ToolLogEntry,
} from "./types.ts";

const VALID_CATEGORIES = new Set<DisputeCategory>([
  "deposit",
  "delivery_refund",
  "hostel_pg",
  "billing_overcharge",
  "service_failure",
  "other",
]);

const VALID_EVIDENCE_STATUS = new Set<EvidenceStatus>([
  "have",
  "missing",
  "to_capture",
]);

export function createEmptyPacket(): DisputePacket {
  return {
    category: null,
    counterpartyName: "",
    counterpartyContact: "",
    amountInr: null,
    incidentDateText: "",
    summaryOneLine: "",
    desiredResolution: "",
    timeline: [],
    evidence: [],
    emailSubject: "",
    emailBody: "",
    whatsappMessage: "",
    escalationStep: "",
    draftReady: false,
    updatedAt: null,
  };
}

function cleanString(value: unknown, maxLen = 2000): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLen);
}

function cleanAmount(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.round(value);
  }
  if (typeof value === "string") {
    const digits = value.replace(/[^0-9.]/g, "");
    if (!digits) return null;
    const parsed = Number(digits);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.round(parsed);
  }
  return null;
}

function makeId(prefix: string, seed: string): string {
  const normalized = seed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);
  return `${prefix}-${normalized || "item"}`;
}

export function getMissingFields(packet: DisputePacket): string[] {
  const missing: string[] = [];
  if (!packet.counterpartyName) missing.push("counterparty_name");
  if (!packet.incidentDateText && packet.timeline.length === 0) {
    missing.push("incident_date_text");
  }
  if (packet.amountInr === null) missing.push("amount_inr");
  if (!packet.desiredResolution) missing.push("desired_resolution");
  if (packet.evidence.length === 0) missing.push("evidence_check");
  return missing;
}

export function getCompletenessScore(packet: DisputePacket): number {
  const checks = [
    Boolean(packet.counterpartyName),
    Boolean(packet.summaryOneLine),
    Boolean(packet.incidentDateText || packet.timeline.length > 0),
    packet.amountInr !== null,
    Boolean(packet.desiredResolution),
    packet.evidence.length > 0,
    packet.draftReady,
  ];
  const passed = checks.filter(Boolean).length;
  return Math.round((passed / checks.length) * 100);
}

export interface ToolExecutionResult {
  nextState: DisputePacket;
  toolResult: Record<string, unknown>;
  isError: boolean;
}

/**
 * Pure, defensive handler for every function_call coming from Gemini Live.
 * Never throws on partial or malformed model arguments.
 */
export function executeToolCall(
  current: DisputePacket,
  name: string,
  rawArgs: unknown,
): ToolExecutionResult {
  const args =
    rawArgs && typeof rawArgs === "object"
      ? (rawArgs as Record<string, unknown>)
      : {};
  const now = new Date().toISOString();

  if (name === "update_case_details") {
    const next: DisputePacket = { ...current, updatedAt: now };

    if (typeof args.category === "string" && VALID_CATEGORIES.has(args.category as DisputeCategory)) {
      next.category = args.category as DisputeCategory;
    }
    const counterparty = cleanString(args.counterparty_name, 120);
    if (counterparty) next.counterpartyName = counterparty;

    const contact = cleanString(args.counterparty_contact, 160);
    if (contact) next.counterpartyContact = contact;

    if (args.amount_inr !== undefined && args.amount_inr !== null) {
      const amount = cleanAmount(args.amount_inr);
      if (amount !== null) next.amountInr = amount;
    }

    const incidentDate = cleanString(args.incident_date_text, 100);
    if (incidentDate) next.incidentDateText = incidentDate;

    const summary = cleanString(args.summary_one_line, 300);
    if (summary) next.summaryOneLine = summary;

    const resolution = cleanString(args.desired_resolution, 240);
    if (resolution) next.desiredResolution = resolution;

    const missingFields = getMissingFields(next);
    return {
      nextState: next,
      toolResult: {
        ok: true,
        missing_fields: missingFields,
        completeness_pct: getCompletenessScore(next),
      },
      isError: false,
    };
  }

  if (name === "add_timeline_event") {
    const when = cleanString(args.when, 80);
    const what = cleanString(args.what, 260);
    const source = cleanString(args.source, 60);

    if (!when || !what) {
      return {
        nextState: current,
        toolResult: { ok: false, error: "Both 'when' and 'what' are required." },
        isError: true,
      };
    }

    const id = makeId("evt", `${when}-${what}`);
    const exists = current.timeline.some(
      (e) => e.id === id || (e.when.toLowerCase() === when.toLowerCase() && e.what.toLowerCase() === what.toLowerCase()),
    );

    const timeline = exists
      ? current.timeline
      : [...current.timeline, { id, when, what, source: source || undefined }];

    const next: DisputePacket = {
      ...current,
      timeline,
      updatedAt: now,
    };

    return {
      nextState: next,
      toolResult: {
        ok: true,
        timeline_count: next.timeline.length,
        deduplicated: exists,
        missing_fields: getMissingFields(next),
      },
      isError: false,
    };
  }

  if (name === "record_evidence_item") {
    const item = cleanString(args.item, 140);
    const rawStatus = cleanString(args.status, 30) as EvidenceStatus;
    const status: EvidenceStatus = VALID_EVIDENCE_STATUS.has(rawStatus)
      ? rawStatus
      : "to_capture";

    if (!item) {
      return {
        nextState: current,
        toolResult: { ok: false, error: "'item' is required." },
        isError: true,
      };
    }

    const id = makeId("ev", item);
    const existingIdx = current.evidence.findIndex(
      (e) => e.id === id || e.item.toLowerCase() === item.toLowerCase(),
    );

    const evidence = [...current.evidence];
    if (existingIdx >= 0) {
      evidence[existingIdx] = { ...evidence[existingIdx], status };
    } else {
      evidence.push({ id, item, status });
    }

    const next: DisputePacket = {
      ...current,
      evidence,
      updatedAt: now,
    };

    return {
      nextState: next,
      toolResult: {
        ok: true,
        evidence_count: next.evidence.length,
        missing_fields: getMissingFields(next),
      },
      isError: false,
    };
  }

  if (name === "draft_final_packet") {
    const emailSubject = cleanString(args.email_subject, 200);
    const emailBody = cleanString(args.email_body, 5000);
    const whatsappMessage = cleanString(args.whatsapp_message, 1200);
    const escalationStep = cleanString(args.escalation_step, 500);

    if (!emailSubject || !emailBody) {
      return {
        nextState: current,
        toolResult: {
          ok: false,
          error: "Both 'email_subject' and 'email_body' are required to draft the packet.",
        },
        isError: true,
      };
    }

    const next: DisputePacket = {
      ...current,
      emailSubject,
      emailBody,
      whatsappMessage:
        whatsappMessage ||
        `Hi${current.counterpartyName ? ` ${current.counterpartyName}` : ""}, regarding ${current.summaryOneLine || "my pending issue"}${current.amountInr !== null ? ` (₹${current.amountInr.toLocaleString("en-IN")})` : ""} — I have sent a detailed email. Requesting an update within 7 days.`,
      escalationStep:
        escalationStep ||
        "If there is no response in 7 days, send a polite follow-up referencing your email date and consider escalating to the platform grievance officer or India's National Consumer Helpline (1915). (General info, not legal advice.)",
      draftReady: true,
      updatedAt: now,
    };

    return {
      nextState: next,
      toolResult: {
        ok: true,
        draft_ready: true,
        missing_fields: getMissingFields(next),
      },
      isError: false,
    };
  }

  return {
    nextState: current,
    toolResult: { ok: false, error: `Unknown tool: ${name}` },
    isError: true,
  };
}

export function createToolLogEntry(
  name: string,
  rawArgs: unknown,
  result: Record<string, unknown>,
  isError: boolean,
): ToolLogEntry {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    args: rawArgs && typeof rawArgs === "object" ? (rawArgs as Record<string, unknown>) : {},
    result,
    timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
    isError,
  };
}

export function formatMissingFieldLabel(field: string): string {
  switch (field) {
    case "counterparty_name":
      return "Who it's with";
    case "incident_date_text":
      return "When it happened";
    case "amount_inr":
      return "Amount (₹)";
    case "desired_resolution":
      return "What you want";
    case "evidence_check":
      return "Proof check";
    default:
      return field;
  }
}

export function formatCategoryLabel(category: DisputeCategory | null): string {
  switch (category) {
    case "deposit":
      return "Security Deposit";
    case "delivery_refund":
      return "Order / Refund";
    case "hostel_pg":
      return "Hostel / PG";
    case "billing_overcharge":
      return "Billing Overcharge";
    case "service_failure":
      return "Service Failure";
    case "other":
      return "General Dispute";
    default:
      return "Unclassified";
  }
}

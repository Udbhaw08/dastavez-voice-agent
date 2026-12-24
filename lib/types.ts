export type LanguageMode = "hinglish" | "en-IN" | "hi-IN";

export type DisputeCategory =
  | "deposit"
  | "delivery_refund"
  | "hostel_pg"
  | "billing_overcharge"
  | "service_failure"
  | "other";

export type EvidenceStatus = "have" | "missing" | "to_capture";

export type SessionPhase =
  | "idle"
  | "connecting"
  | "listening"
  | "thinking"
  | "speaking"
  | "interrupted"
  | "reconnecting"
  | "ended"
  | "error";

export interface TimelineEvent {
  id: string;
  when: string;
  what: string;
  source?: string;
}

export interface EvidenceItem {
  id: string;
  item: string;
  status: EvidenceStatus;
}

export interface DisputePacket {
  category: DisputeCategory | null;
  counterpartyName: string;
  counterpartyContact: string;
  amountInr: number | null;
  incidentDateText: string;
  summaryOneLine: string;
  desiredResolution: string;
  timeline: TimelineEvent[];
  evidence: EvidenceItem[];
  emailSubject: string;
  emailBody: string;
  whatsappMessage: string;
  escalationStep: string;
  draftReady: boolean;
  updatedAt: string | null;
}

export interface TranscriptLine {
  id: string;
  source: "user" | "model";
  text: string;
  isFinal: boolean;
  timestamp: string;
}

export interface ToolLogEntry {
  id: string;
  name: string;
  args: Record<string, unknown>;
  result: Record<string, unknown>;
  timestamp: string;
  isError?: boolean;
}

export interface SessionTelemetry {
  startedAt: number | null;
  durationSeconds: number;
  userTurns: number;
  toolCalls: number;
  bargeIns: number;
  errors: number;
}

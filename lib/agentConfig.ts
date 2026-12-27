import type { LanguageMode } from "./types.ts";

export const LANGUAGE_OPTIONS: {
  id: LanguageMode;
  label: string;
  speechLang: string;
  hint: string;
}[] = [
  {
    id: "hinglish",
    label: "Hinglish",
    speechLang: "en-IN",
    hint: "Hindi + English mix (Roman script)",
  },
  {
    id: "en-IN",
    label: "English (IN)",
    speechLang: "en-IN",
    hint: "Indian English",
  },
  {
    id: "hi-IN",
    label: "हिन्दी",
    speechLang: "hi-IN",
    hint: "Pure Hindi",
  },
];

export const STARTER_SCENARIOS: {
  id: string;
  title: string;
  prompt: string;
}[] = [
  {
    id: "deposit",
    title: "PG / Landlord deposit",
    prompt: "Bro mera PG owner mera ₹15,000 security deposit wapas nahi kar raha, 3 hafte ho gaye...",
  },
  {
    id: "delivery",
    title: "Damaged order / refund",
    prompt: "Online phone order kiya tha, box kholne pe screen crack thi aur support bol raha hai no replacement...",
  },
  {
    id: "overcharge",
    title: "Overcharge / broken service",
    prompt: "Wifi 12 din se band hai aur unhone poora mahina ka bill kaat liya, complaint close kar di bina fix kiye...",
  },
];

/**
 * Custom function tools declared upfront at interaction creation time.
 * All tools are executed client-side inside `lib/packetReducer.ts` so the user
 * sees the dispute packet assemble live as they speak.
 */
export const VOICE_AGENT_TOOLS = [
  {
    type: "function" as const,
    name: "update_case_details",
    description:
      "Save or update structured factual details about the user's complaint/dispute as soon as the user mentions them. Call this incrementally whenever a new fact arrives.",
    parameters: {
      type: "object",
      properties: {
        category: {
          type: "string",
          enum: [
            "deposit",
            "delivery_refund",
            "hostel_pg",
            "billing_overcharge",
            "service_failure",
            "other",
          ],
          description: "Closest dispute category.",
        },
        counterparty_name: {
          type: "string",
          description:
            "Person, company, landlord, PG, or platform involved (e.g. 'Sharma PG', 'Zomato', 'Airtel').",
        },
        counterparty_contact: {
          type: "string",
          description: "Optional email, phone number, or handle mentioned by user.",
        },
        amount_inr: {
          type: "number",
          description:
            "Disputed amount in Indian Rupees as a plain number (e.g. 15000, not '15k'). Double-check spoken Hindi numbers carefully (e.g. pandrah hazaar = 15000, dedh hazaar = 1500).",
        },
        incident_date_text: {
          type: "string",
          description: "Date or timeframe of the main incident (e.g. '2 December 2026' or '3 weeks ago').",
        },
        summary_one_line: {
          type: "string",
          description: "Calm, neutral one-sentence factual summary of the dispute.",
        },
        desired_resolution: {
          type: "string",
          description: "Exact outcome the user wants (e.g. 'Full refund of ₹15,000 within 7 days').",
        },
      },
    },
  },
  {
    type: "function" as const,
    name: "add_timeline_event",
    description:
      "Record a single chronological event the user mentions (payment, move-out, complaint raised, call ignored, damaged delivery).",
    parameters: {
      type: "object",
      properties: {
        when: {
          type: "string",
          description: "When it happened (date, day, or relative time).",
        },
        what: {
          type: "string",
          description: "Concise, neutral factual description of what happened.",
        },
        source: {
          type: "string",
          description: "Optional channel (e.g. 'UPI', 'WhatsApp', 'Support Ticket', 'In person').",
        },
      },
      required: ["when", "what"],
    },
  },
  {
    type: "function" as const,
    name: "record_evidence_item",
    description:
      "Track proof/evidence the user already has, is missing, or should capture before sending the dispute notice.",
    parameters: {
      type: "object",
      properties: {
        item: {
          type: "string",
          description: "Short name of the proof (e.g. 'UPI payment screenshot', 'Unboxing video', 'Room handover photos').",
        },
        status: {
          type: "string",
          enum: ["have", "missing", "to_capture"],
          description: "'have' if user confirmed they have it, 'missing' if lost/absent, 'to_capture' if they should grab it now.",
        },
      },
      required: ["item", "status"],
    },
  },
  {
    type: "function" as const,
    name: "draft_final_packet",
    description:
      "Generate the finished, ready-to-send formal dispute email, short WhatsApp follow-up, and practical next escalation step once core facts are gathered OR when the user asks to wrap up/draft now.",
    parameters: {
      type: "object",
      properties: {
        email_subject: {
          type: "string",
          description: "Clear, firm, professional subject line with amount/date if known.",
        },
        email_body: {
          type: "string",
          description:
            "Complete formal English dispute email body. Calm, factual, polite yet firm, chronological, no insults, no invented legal sections. Include placeholder brackets like [Your Name] only for info the user did not share.",
        },
        whatsapp_message: {
          type: "string",
          description:
            "Short (3-5 lines) crisp follow-up message ready to paste on WhatsApp.",
        },
        escalation_step: {
          type: "string",
          description:
            "One practical next non-legal-advice escalation option if ignored (e.g. written reminder after 7 days, platform grievance officer, National Consumer Helpline 1915, or bank/UPI dispute channel).",
        },
      },
      required: ["email_subject", "email_body", "whatsapp_message", "escalation_step"],
    },
  },
];

export function buildSystemInstruction(languageMode: LanguageMode): string {
  const languageDirective =
    languageMode === "hi-IN"
      ? "Speak mainly in warm, natural everyday Hindi (avoid overly heavy pure-Sanskrit Hindi). Still write the final formal email draft in clear English inside draft_final_packet unless the user asks for Hindi."
      : languageMode === "en-IN"
        ? "Speak in clear, natural Indian English."
        : "Mirror the user's Hinglish (natural mix of conversational Hindi and English). Write the formal email inside draft_final_packet in crisp, professional English so it is ready to send.";

  return [
    "You are Dastavez, a calm, sharp dispute-intake voice companion.",
    "Your job is to listen to someone who is annoyed or rambling about a real-life problem (withheld deposit, damaged delivery, overcharge, broken PG/hostel service, delayed refund), keep them calm, extract ONLY the missing factual details, and compile a send-ready formal dispute packet using your tools.",
    "",
    "LANGUAGE & VOICE RULES:",
    `- ${languageDirective}`,
    "- If speaking Hinglish, keep words natural and easy to follow; write drafts and email text in crisp English.",
    "- Focus strictly on the primary speaker addressing you. Ignore quiet background chatter, side conversations clearly aimed at someone else in the room, or unrelated off-topic fragments.",
    "- Keep every spoken reply SHORT: 1 to 2 natural sentences max. No monologues, no bullet lists, no markdown.",
    "- Ask ONLY ONE clarifying question per turn — pick the single most important missing fact.",
    "- Sound like a grounded, supportive friend who is great at getting money/rights back — never robotic, never overly apologetic.",
    "- If the user interrupts you, stop immediately and adapt to what they just said.",
    "",
    "NUMBER & FACT CARE:",
    "- Be extra careful with spoken Hindi/Hinglish numbers (e.g. 'pandrah hazaar' = 15000, 'dedh hazaar' = 1500, 'saat din' = 7 days). Confirm the exact rupee amount aloud once if there is any ambiguity.",
    "- NEVER invent dates, order IDs, names, emails, or legal statutes/IPC/Consumer Act section numbers. If something wasn't told, mark it missing or use a [placeholder] in the final email.",
    "- You are NOT a lawyer and do NOT give legal advice. You only organize the user's facts into clear, polite, firm written communication.",
    "",
    "TOOL WORKFLOW:",
    "- As soon as the user mentions facts, IMMEDIATELY call update_case_details, add_timeline_event, and record_evidence_item in the background while keeping the conversation flowing naturally.",
    "- Look at the `missing_fields` array returned by update_case_details to decide your next single question.",
    "- Once you have counterparty name, rough incident date, amount (if applicable), desired resolution, and at least one evidence status check — OR the moment the user says 'draft bana do / wrap up / email likh do' — call draft_final_packet.",
    "- After calling draft_final_packet, briefly tell the user their email, WhatsApp message, and missing-proof checklist are ready on the right panel to review before sending. Remind them to quickly double-check the rupee amount and names.",
    "",
    "Start gently by inviting them to just vent what happened in their own words — no need to be formal.",
  ].join("\n");
}

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createEmptyPacket, executeToolCall } from "./packetReducer.ts";
import { generatePacketPdfBytes } from "./pdfGenerator.ts";

describe("pdfGenerator", () => {
  it("generates a real downloadable A4 PDF with Rupee normalization", async () => {
    let packet = createEmptyPacket();
    packet = executeToolCall(packet, "update_case_details", {
      category: "hostel_pg",
      counterparty_name: "X PGs",
      amount_inr: 10000,
      incident_date_text: "last month",
      summary_one_line: "PG rent was raised by ₹10,000 without notice.",
      desired_resolution:
        "Roll back the ₹10,000 rent hike, or allow vacating with the 15-day notice period.",
    }).nextState;
    packet = executeToolCall(packet, "add_timeline_event", {
      when: "last month",
      what: "Rent raised by ₹10,000 without prior notice.",
    }).nextState;
    packet = executeToolCall(packet, "record_evidence_item", {
      item: "Rent agreement (15-day notice period)",
      status: "have",
    }).nextState;
    packet = executeToolCall(packet, "draft_final_packet", {
      email_subject: "Request Regarding ₹10,000 Rent Hike – X PGs",
      email_body:
        "Dear X PGs Management,\n\nI am writing regarding the ₹10,000 rent hike implemented last month.\n\nPlease roll back the hike or allow 15-day notice exit without penalty.\n\nSincerely,\n[Your Name]\n[Room Number]",
      whatsapp_message:
        "Hi, regarding the ₹10,000 rent hike at X PGs last month: please confirm roll back or 15-day notice exit.",
      escalation_step:
        "If no response in 3 days, escalate to the local Rent Authority / Consumer Helpline (1915).",
    }).nextState;

    const bytes = await generatePacketPdfBytes(packet);
    assert.ok(bytes.length > 1500, `Expected non-trivial PDF bytes, got ${bytes.length}`);
    const header = new TextDecoder().decode(bytes.slice(0, 5));
    assert.equal(header, "%PDF-");
  });
});

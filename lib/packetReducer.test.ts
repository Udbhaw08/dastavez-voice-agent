import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildLatexPacket,
  buildMailtoHref,
  buildMarkdownPacket,
  buildPrintableHtml,
  buildWhatsAppUrl,
} from "./exporters.ts";
import {
  createEmptyPacket,
  executeToolCall,
  getCompletenessScore,
  getMissingFields,
} from "./packetReducer.ts";

describe("packetReducer", () => {
  it("tracks missing fields and completeness incrementally", () => {
    const initial = createEmptyPacket();
    assert.equal(getCompletenessScore(initial), 0);
    assert.deepEqual(getMissingFields(initial), [
      "counterparty_name",
      "incident_date_text",
      "amount_inr",
      "desired_resolution",
      "evidence_check",
    ]);

    const step1 = executeToolCall(initial, "update_case_details", {
      category: "deposit",
      counterparty_name: "Sharma PG",
      amount_inr: "₹15,000",
      incident_date_text: "2 December 2026",
      summary_one_line: "Deposit withheld after move-out.",
    });

    assert.equal(step1.isError, false);
    assert.equal(step1.nextState.amountInr, 15000);
    assert.equal(step1.nextState.counterpartyName, "Sharma PG");
    assert.deepEqual(step1.toolResult.missing_fields, [
      "desired_resolution",
      "evidence_check",
    ]);
  });

  it("deduplicates timeline events and rejects incomplete ones", () => {
    let state = createEmptyPacket();
    const bad = executeToolCall(state, "add_timeline_event", { when: "Today" });
    assert.equal(bad.isError, true);

    const first = executeToolCall(state, "add_timeline_event", {
      when: "2 Dec",
      what: "Vacated room and handed over keys.",
      source: "In person",
    });
    assert.equal(first.isError, false);
    state = first.nextState;

    const dup = executeToolCall(state, "add_timeline_event", {
      when: "2 Dec",
      what: "Vacated room and handed over keys.",
    });
    assert.equal(dup.nextState.timeline.length, 1);
    assert.equal(dup.toolResult.deduplicated, true);
  });

  it("updates existing evidence status instead of duplicating items", () => {
    let state = createEmptyPacket();
    state = executeToolCall(state, "record_evidence_item", {
      item: "UPI payment screenshot",
      status: "to_capture",
    }).nextState;
    state = executeToolCall(state, "record_evidence_item", {
      item: "UPI payment screenshot",
      status: "have",
    }).nextState;

    assert.equal(state.evidence.length, 1);
    assert.equal(state.evidence[0].status, "have");
  });

  it("handles draft_final_packet and reaches 100% when all fields present", () => {
    let state = createEmptyPacket();
    state = executeToolCall(state, "update_case_details", {
      category: "deposit",
      counterparty_name: "Sharma PG",
      counterparty_contact: "owner@sharmapg.example",
      amount_inr: 15000,
      incident_date_text: "2 December 2026",
      summary_one_line: "Security deposit not refunded.",
      desired_resolution: "Refund within 7 days",
    }).nextState;
    state = executeToolCall(state, "record_evidence_item", {
      item: "UPI receipt",
      status: "have",
    }).nextState;
    const drafted = executeToolCall(state, "draft_final_packet", {
      email_subject: "Security deposit refund request",
      email_body: "Dear Sharma PG,\nPlease refund ₹15,000.",
      whatsapp_message: "Hi, sent email regarding ₹15,000 deposit.",
      escalation_step: "Send follow-up in 7 days or contact NCH 1915.",
    });

    assert.equal(drafted.isError, false);
    assert.equal(drafted.nextState.draftReady, true);
    assert.equal(getCompletenessScore(drafted.nextState), 100);
  });

  it("fails gracefully on malformed args or unknown tool names", () => {
    const state = createEmptyPacket();
    const res = executeToolCall(state, "nonexistent_tool", null);
    assert.equal(res.isError, true);
    assert.equal(res.nextState, state);

    const badDraft = executeToolCall(state, "draft_final_packet", {});
    assert.equal(badDraft.isError, true);
  });
});

describe("exporters", () => {
  it("escapes HTML safely and formats mailto/whatsapp/markdown", () => {
    let packet = createEmptyPacket();
    packet = executeToolCall(packet, "update_case_details", {
      category: "billing_overcharge",
      counterparty_name: "NetFast <ISP>",
      counterparty_contact: "9876543210",
      amount_inr: 1200,
      incident_date_text: "10 Dec",
      summary_one_line: "Charged despite outage",
      desired_resolution: "Pro-rata refund",
    }).nextState;
    packet = executeToolCall(packet, "draft_final_packet", {
      email_subject: "Billing Refund",
      email_body: "Please refund <script>alert(1)</script> Rs 1200.",
      whatsapp_message: "Hi, sent email about ₹1200 refund.",
      escalation_step: "Escalate to nodal officer.",
    }).nextState;

    const md = buildMarkdownPacket(packet);
    assert.match(md, /₹1,200/);
    assert.match(md, /Billing Refund/);

    const html = buildPrintableHtml(packet);
    assert.doesNotMatch(html, /<script>/);
    assert.match(html, /&lt;script&gt;/);

    const mailto = buildMailtoHref(packet);
    assert.match(mailto, /^mailto:\?subject=Billing%20Refund/);

    const wa = buildWhatsAppUrl(packet);
    assert.match(wa, /^https:\/\/wa\.me\/919876543210\?text=/);

    const tex = buildLatexPacket(packet);
    assert.match(tex, /\\documentclass/);
    assert.match(tex, /Rs\.\\ 1,200/);
    assert.match(tex, /\\packetsection\{Formal Email Draft\}/);
  });
});

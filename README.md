# Dastavez — Voice Rant to Formal Dispute Packet

> **Live Demo:** https://dastavez-voice-agent-nine.vercel.app  
> Speak casually in **Hinglish, Hindi, or Indian English** about a real-life annoyance (withheld PG deposit, damaged delivery, overcharged bill, broken Wi-Fi). **Dastavez** listens, asks *only* the missing factual questions, and builds a send-ready formal email, WhatsApp follow-up, chronological timeline, and missing-proof checklist **live while you talk**.

---

## 1. Why This Use Case (and Why Talking Wins)

When someone's ₹15,000 security deposit is stuck or a delivery arrives smashed, they are frustrated and rambling — nobody wants to fill out a 12-field complaint form or stare at a blank email composer.

- **Not a mock interview / support bot / booking bot:** Most voice agent demos are clones of the same Q&A loop. Dastavez turns messy, emotional **spoken venting** into a calm, structured, **ready-to-send document packet**.
- **Talking is genuinely better than typing here:** People naturally remember details out of order when speaking ("oh wait, I also sent 3 WhatsApps on Tuesday"). The agent handles non-linear narration, filters noise, tracks what's still missing, and asks one targeted question at a time.
- **Does something useful at the end (not just chat):** Four live tool calls assemble a packet you can immediately inspect, inline-edit (to fix misheard amounts/names), copy, launch in your mail app (`mailto:`), share on WhatsApp (`wa.me`), download as `.md`, or print to PDF.

---

## 2. How It Works (Architecture)

```text
Browser Mic (WebRTC: echoCancel + noiseSuppress)
        │
        ▼
Next.js Client (hooks/useVoiceAgent.ts)
  ├── POST /api/session ──► Server mints Gemini Live 1 interaction (store: false)
  │                          + ephemeral auth_token (API key never leaves server)
  └── Direct WebRTC RTP + DataChannel ("events") ◄──► Gemini Live 1 (v1beta)
        ├── Live transcripts (output.transcript.*)
        ├── Native barge-in (output.interrupted)
        └── function_call ──► lib/packetReducer.ts ──► Live Packet UI + localStorage
                              └── function_result (returns remaining missing_fields!)
```

**Why this stack?**
- **One Next.js app (`npm run dev`):** No Python sidecar, no database, no auth boilerplate — easy to run, understand, and modify live on a screen share.
- **`gemini-live-1` over WebRTC (`v1beta`):** Stable, Free Tier supported (`5 RPM`, `20 RPD`, `5 concurrent`), native **70+ language code-switching (Hinglish)**, native interruption handling, and `mode: "immediate"` text barge-in for the **"Finish & Draft"** button.
- **Deterministic tool reducer (`lib/packetReducer.ts`):** Pure TypeScript function with unit tests. Returning `missing_fields` back to the model after every tool call is what keeps the conversation laser-focused instead of rambling.

---

## 3. Run Locally (2 Minutes)

**Prerequisites:** Node.js `>= 20` (tested on Node `22.22.0`) and a free `GEMINI_API_KEY` from [Google AI Studio](https://aistudio.google.com/apikey).

```bash
npm install
cp .env.example .env.local
# Add your GEMINI_API_KEY inside .env.local
npm run dev
```

Open `http://localhost:3000` in Chrome/Edge, pick **Hinglish / English (IN) / हिन्दी**, and click **Start Talking**.

*(Want to inspect the live tool-call pipeline, packet assembly, and exporters without spending your daily API quota? Click **Replay Sample (No Quota)** on the left panel.)*

### Commands
```bash
npm test       # Runs pure unit tests on packetReducer & exporters
npm run build  # Type-checks and builds production Next.js bundle
```

---

## 4. Key Files to Know (Walkthrough Map)

| File | Responsibility |
| :--- | :--- |
| `app/api/session/route.ts` | Server-only route that creates the `gemini-live-1` interaction (`store: false`, `audio_config` VAD sensitivity & silence duration) and returns an interaction-scoped ephemeral `auth_token`. |
| `lib/pdfGenerator.ts` | Pure-JS client-side A4 PDF generator (`pdf-lib`) — works identically on Vercel, localhost, and mobile browsers with zero server binary required. |
| `lib/agentConfig.ts` | System prompt (with primary-speaker focus guardrail), Hinglish/Hindi/English directives, starter scenarios, and the 4 tool JSON Schemas (`update_case_details`, `add_timeline_event`, `record_evidence_item`, `draft_final_packet`). |
| `lib/audioProcessing.ts` | Pure, unit-tested DSP gate thresholds (`Off / Balanced / Strict`) and 5-second silence auto-cut evaluator. |
| `public/worklets/speaker-focus-processor.js` | Off-main-thread `AudioWorkletProcessor` near-field RMS gate that smoothly attenuates softer far-field background voices before WebRTC transmission. |
| `lib/packetReducer.ts` | Defensive, pure state machine for all 4 tool calls, deduplication, `missing_fields`, and completeness scoring. |
| `hooks/useVoiceAgent.ts` | Full WebRTC lifecycle, `AudioWorklet` focus pipeline, 5s silence auto-cut timer, mic/speaker meters, transcript deduplication, barge-in handling, reconnection guard, and tool-call roundtrip. |
| `components/VoiceConsole.tsx` | Left pane: voice orb, **Voice Focus** & **Auto-Reply (3s/5s)** controls, live filtering & countdown badges, transcript, collapsible live tool-call trace. |
| `components/AudioCheckPanel.tsx` | Built-in **Mic & Speaker Check** (zero API quota): chime test, mic test, **Lock My Voice (2s)** baseline capture, speaker output selector, live playback diagnostics. |
| `components/PacketPanel.tsx` | Right pane: inline-editable facts, timeline, toggleable evidence checklist, Email / WhatsApp / Next Step tabs, export bar (`.md`, `Download PDF`, `Print View`, `mailto:`, `wa.me`). |
| `lib/exporters.ts` | Pure builders for Markdown, LaTeX (`.tex`), HTML-escaped Printable View, `mailto:`, and `wa.me` links. |

---

## 5. New Features (Added Directly From Friend Testing)

1. **Primary-Speaker Focus Mode (Background Voice Suppression):**
   - When my friend tested Dastavez, his father was talking nearby and that background voice leaked into the transcript.
   - Implemented a **free, zero-dependency 3-layer browser pipeline**:
     - Disables `autoGainControl` when Focus is ON so Chrome doesn't boost distant voices up to match the user.
     - Runs an off-main-thread **`AudioWorkletNode`** (`public/worklets/speaker-focus-processor.js`) with an adaptive near-field RMS gate (`Off` / **`Balanced -22 dB`** / `Strict -30 dB`) and optional 2-second **Lock My Voice** calibration.
     - Configures `gemini-live-1` with **`start_of_speech_sensitivity: "low"`** and a system-prompt instruction to ignore side chatter.
   - Shows a live **"Filtering background voice"** badge when attenuation kicks in.
2. **5-Second Silence Auto-Cut (Automatic Turn Commit):**
   - Users wanted the agent to reliably stop listening and reply after a short pause without needing to tap a button.
   - Combines **native `audio_config.silence_duration_ms: 5000`** (`Off` / `3s` / **`5s`**) with a visible live countdown chip (**`Sending turn in 4s… 3s…`**) and a client-side safety commit (`mode: "immediate"`) if ambient room noise keeps server VAD open.
3. **Cross-Platform PDF Download (`pdf-lib`) & Built-in Mic/Speaker Check:**
   - Replaced the server-side Tectonic compiler (which failed on Vercel serverless with `No LaTeX compiler configured`) with a **pure-JS client-side A4 PDF generator (`lib/pdfGenerator.ts`)** styled with Dastavez's warm-paper + forest-green typography — works instantaneously online, on mobile, and offline!
   - Added a zero-quota **Mic & Speaker Check** panel showing live playback diagnostics (`tx: ws-pcm`, `ctx: running`, `pkts`).

---

## 6. Deliberate Trade-Offs (What I Left Out on Purpose)

- **No paid/heavy neural voiceprint SDK (Krisp / DeepFilterNet3):** Free browser DSP (`autoGainControl: false` + `AudioWorklet` near-field gate + low VAD sensitivity) loads instantaneously with zero extra MB and works great when background speakers are farther from the mic. True separation of two *equally loud overlapping voices at the same distance* requires commercial/heavy ML models — deliberately left out of this 4–6 hour build.
- **No database or login:** Drafts persist only in `localStorage`. Real testers can open the link and start speaking in 5 seconds, and a Wi-Fi hiccup doesn't wipe collected facts.
- **No auto-sending email or WhatsApp API:** In a real money dispute, you *must* review names, dates, and rupee amounts before sending. `mailto:` and `wa.me` keep the human in the loop and avoid hallucinated-claim risk.
- **No legal advice or statutory citations:** The system prompt explicitly forbids inventing IPC / Consumer Protection Act section numbers — it organizes *your* facts and points only to standard escalation channels.
- **No `gemini-live-duplex-1`:** Duplex 1 is preview-only, English-optimized, and limited to 5 RPD free. `gemini-live-1` is stable, handles Hinglish naturally, and offers 20 RPD free.

---

## 7. Real-Person Test Log

> Tested live by a **friend** on the deployed Vercel app (`https://dastavez-voice-agent-nine.vercel.app`) without coaching.

| # | Issue / Feedback From Friend | Status & Fix Applied |
| :--- | :--- | :--- |
| **1** | **Silent agent audio in Chrome (worked in Brave):** On both Chrome locally and friend's Vercel test, the `SPK` bar moved but no voice came out. | **Fixed permanently:** Switched default transport to **Gemini Live 1 WebSocket (`24 kHz PCM` → direct `AudioBufferSourceNode` queue)** — identical multimedia audio path as YouTube and the Chime Test, completely bypassing Chrome's WebRTC `<audio>` / Communications-device / `createMediaStreamSource` silent bugs! Kept cleaned-up `WebRTC` as an optional toggle inside `Mic & Speaker Check`. |
| **2** | **Background voice captured (father talking nearby):** His father's voice in the same room leaked into the conversation while testing. | **Implemented:** 3-layer **Primary-Speaker Focus Mode** (`Off / Balanced / Strict`), `autoGainControl: false`, off-main-thread `AudioWorklet` near-field gate, optional **Lock My Voice (2s)** baseline, and `start_of_speech_sensitivity: "low"`. |
| **3** | **Auto-cut & reply after 5s silence:** Wanted the agent to automatically commit the turn and reply after pausing for 5 seconds. | **Implemented:** Native `silence_duration_ms: 5000` + live visual countdown (`5s → 1s`) + client-side safety commit (`mode: "immediate"`). |

---

## 8. Honest "What Broke" & Known Limitations

1. **Chrome WebRTC silent audio (`setSinkId("")` & `webaudio` mode):** Originally worked on Brave while staying silent on Chrome. Fixed in `0345302` by removing unconditional `setSinkId("")` and defaulting to native `<audio>` playback.
2. **Same-volume / same-distance overlapping speech:** Browser near-field gating reliably attenuates *quieter/distant* background voices (someone across the room), but **cannot** separate two people speaking at the exact same volume right into the same mic without a paid neural voiceprint SDK. Headphones with an inline mic help a lot.
3. **Free-tier session cap (`20 RPD` / `5 RPM`):** Clicking Start Talking repeatedly during development burns the daily quota quickly. Added a local **Replay Sample (No Quota)** mode and capped automatic reconnects at 2 attempts.
4. **Hinglish ASR script bias:** Passing `language: "hi-IN"` biased user transcripts into Devanagari even for English words; switched `"hinglish"` mode to `en-IN` so transcripts render cleanly in Roman script while still understanding Hindi.
5. **Duplicate `transcript_id` bubbles:** Gemini Live occasionally emitted the same finalized sentence under two `transcript_id` values; added consecutive same-speaker text deduplication in `hooks/useVoiceAgent.ts`.
6. **`window.open` + `noopener` broke Print View & LaTeX `\\[` quirk:** Passing `noopener` made `window.open()` return `null` in Chrome (fixed by setting `win.opener = null` after writing). In LaTeX export, `Sincerely,\\` followed by `[Your Name]` triggered `! Missing number` (fixed by emitting `\\{}`).
7. **Tectonic binary unavailable on Vercel serverless:** Clicking PDF online originally returned `No LaTeX compiler configured`. Fixed permanently by switching `Download PDF` to pure-JS client-side **`pdf-lib`** (`lib/pdfGenerator.ts`) and removing the `.tex` button and dead `/api/export-pdf` route.
8. **Spoken Hinglish numbers & placeholder fields:** Phrases like *"pandrah hazaar"* can still be misparsed in noisy rooms, so the ₹ Amount input stays inline-editable. Unknown personal fields remain `[Your Name]` / `[Your UPI ID]` placeholders so the agent never fabricates data.

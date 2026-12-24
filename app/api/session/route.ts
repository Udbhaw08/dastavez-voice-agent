import { GoogleGenAI } from "@google/genai";
import { NextResponse } from "next/server";
import {
  buildSystemInstruction,
  LANGUAGE_OPTIONS,
  VOICE_AGENT_TOOLS,
} from "@/lib/agentConfig";
import type { LanguageMode } from "@/lib/types";

export const runtime = "nodejs";

function resolveLanguageMode(raw: unknown): LanguageMode {
  if (raw === "en-IN" || raw === "hi-IN" || raw === "hinglish") {
    return raw;
  }
  return "hinglish";
}

function getFriendlyError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (lower.includes("429") || lower.includes("quota") || lower.includes("rate_limit") || lower.includes("resource_exhausted")) {
    return {
      status: 429,
      message:
        "Gemini Live free-tier rate limit hit (5 RPM / 20 sessions per day). Wait a minute or try again tomorrow.",
    };
  }
  if (lower.includes("api key") || lower.includes("401") || lower.includes("403") || lower.includes("permission")) {
    return {
      status: 401,
      message:
        "GEMINI_API_KEY was rejected. Double-check your .env.local key from Google AI Studio.",
    };
  }
  return {
    status: 500,
    message: `Could not create live voice session: ${raw}`,
  };
}

export async function POST(request: Request) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          "Missing GEMINI_API_KEY on server. Add it to .env.local (see .env.example) and restart npm run dev.",
        code: "MISSING_API_KEY",
      },
      { status: 503 },
    );
  }

  let body: { languageMode?: unknown } = {};
  try {
    body = (await request.json()) as { languageMode?: unknown };
  } catch {
    body = {};
  }

  const languageMode = resolveLanguageMode(body.languageMode);
  const langConfig =
    LANGUAGE_OPTIONS.find((opt) => opt.id === languageMode) ?? LANGUAGE_OPTIONS[0];
  const model = process.env.GEMINI_LIVE_MODEL?.trim() || "gemini-live-1";
  const voice = process.env.GEMINI_LIVE_VOICE?.trim() || "Fola";

  try {
    const serverAi = new GoogleGenAI({
      apiKey,
      apiVersion: "v1beta",
    });

    const interaction = await serverAi.interactions.create({
      model,
      store: false,
      system_instruction: buildSystemInstruction(languageMode),
      tools: VOICE_AGENT_TOOLS,
      generation_config: {
        // Lowercase is required on Live Interactions API.
        thinking_level: "low",
        // speech_config must be an array on Live Interactions API.
        speech_config: [{ voice, language: langConfig.speechLang }],
      },
      api_version: "v1beta",
    });

    const tokenResponse = await serverAi.interactions.authTokens.create(
      interaction.id,
      { api_version: "v1beta" },
    );

    const authToken = tokenResponse.auth_token;
    if (!authToken) {
      throw new Error("Server did not receive an ephemeral auth_token.");
    }

    return NextResponse.json({
      interactionId: interaction.id,
      authToken,
      model,
      voice,
      languageMode,
    });
  } catch (err) {
    const mapped = getFriendlyError(err);
    console.error("[/api/session] Failed:", err);
    return NextResponse.json({ error: mapped.message }, { status: mapped.status });
  }
}

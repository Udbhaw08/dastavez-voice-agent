import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { buildLatexPacket } from "@/lib/exporters";
import type { DisputePacket } from "@/lib/types";

export const runtime = "nodejs";

const execFileAsync = promisify(execFile);

function resolveLatexCompiler(): { bin: string; kind: "tectonic" | "pdflatex" } | null {
  const configured = process.env.TECTONIC_PATH?.trim();
  if (configured && existsSync(/*turbopackIgnore: true*/ configured)) {
    return { bin: configured, kind: "tectonic" };
  }
  return null;
}

export async function POST(request: Request) {
  let packet: DisputePacket | null = null;
  try {
    const body = (await request.json()) as { packet?: DisputePacket };
    if (body && body.packet && typeof body.packet === "object") {
      packet = body.packet;
    }
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!packet) {
    return NextResponse.json({ error: "Missing packet data." }, { status: 400 });
  }

  const tex = buildLatexPacket(packet);
  const compiler = resolveLatexCompiler();

  if (!compiler) {
    return NextResponse.json(
      {
        error:
          "No LaTeX compiler configured (set TECTONIC_PATH in .env.local). Download the .tex file or use Print View.",
        tex,
      },
      { status: 503 },
    );
  }

  const workDir = await mkdtemp(path.join(tmpdir(), "dastavez-pdf-"));
  const texPath = path.join(workDir, "dastavez-dispute-packet.tex");
  const pdfPath = path.join(workDir, "dastavez-dispute-packet.pdf");

  try {
    await writeFile(texPath, tex, "utf8");

    const args =
      compiler.kind === "tectonic"
        ? [texPath, "--outdir", workDir]
        : ["-interaction=nonstopmode", "-output-directory", workDir, texPath];

    await execFileAsync(compiler.bin, args, {
      timeout: 30_000,
      maxBuffer: 1024 * 1024 * 4,
    });

    const pdfBytes = await readFile(pdfPath);
    return new NextResponse(new Uint8Array(pdfBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'attachment; filename="dastavez-dispute-packet.pdf"',
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("[/api/export-pdf] LaTeX compile failed:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? `LaTeX compilation failed: ${err.message}`
            : "LaTeX compilation failed.",
        tex,
      },
      { status: 500 },
    );
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

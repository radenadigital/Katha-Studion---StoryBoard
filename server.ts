import "dotenv/config";
import express, { type Request, type Response } from "express";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { GoogleGenAI } from "@google/genai";
import {
  GenerateStoryboardRequestSchema,
  MetadataPackSchema,
  ProjectV1Schema,
  RefineSceneRequestSchema,
  RenderJobSnapshotSchema,
  RenderWebhookPayloadSchema,
  SafeHttpUrlSchema,
  StartRenderRequestSchema,
  normalizeProjectHashes,
  type AspectRatio,
  type ProjectV1,
  type RenderJobSnapshot,
} from "./src/shared/schema.ts";

interface RawBodyRequest extends Request {
  rawBody?: string;
}

const PROJECT_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

function getRenderBackendUrl(): URL | null {
  const raw = process.env.RENDER_BACKEND_URL?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed;
  } catch {
    return null;
  }
}

function verifyRenderWebhookSignature(
  rawBody: string,
  timestampHeader: string,
  signatureHeader: string,
  secret: string
): boolean {
  const tsNum = Number(timestampHeader);
  if (!Number.isFinite(tsNum)) return false;
  const ageSec = Math.abs(Math.floor(Date.now() / 1000) - tsNum);
  if (ageSec > 300) return false;

  const expectedHex = crypto
    .createHmac("sha256", secret)
    .update(`${timestampHeader}.${rawBody}`)
    .digest("hex");
  const expected = Buffer.from(`sha256=${expectedHex}`, "utf8");
  const received = Buffer.from(signatureHeader, "utf8");
  if (expected.length !== received.length) return false;
  return crypto.timingSafeEqual(expected, received);
}

function normalizeRemoteStatus(
  projectId: string,
  aspectHint: AspectRatio,
  payload: unknown
): RenderJobSnapshot | null {
  if (!payload || typeof payload !== "object") return null;
  const obj = payload as Record<string, unknown>;

  let candidate: Record<string, unknown> | null = null;
  if (Array.isArray(obj.targets)) {
    const match =
      obj.targets.find((t) => t && typeof t === "object" && (t as Record<string, unknown>).aspect === aspectHint) ??
      obj.targets[0];
    if (match && typeof match === "object") {
      candidate = match as Record<string, unknown>;
    }
  } else if (obj.job && typeof obj.job === "object") {
    candidate = obj.job as Record<string, unknown>;
  } else if ("state" in obj || "status" in obj) {
    candidate = obj;
  }
  if (!candidate) return null;

  const rawState = String(candidate.state ?? candidate.status ?? "queued").toLowerCase();
  const mappedState =
    rawState === "completed" ||
    rawState === "processing" ||
    rawState === "queued" ||
    rawState === "failed" ||
    rawState === "cancelled"
      ? rawState
      : "processing";

  const totalScenes = Math.max(0, Math.round(Number(candidate.total_scenes ?? 0) || 0));
  const completedScenes = Math.max(0, Math.round(Number(candidate.completed_scenes ?? 0) || 0));
  const computedPct =
    mappedState === "completed"
      ? 100
      : typeof candidate.progress_pct === "number"
        ? Math.min(100, Math.max(0, candidate.progress_pct))
        : totalScenes > 0
          ? Math.min(99, Math.round((completedScenes / totalScenes) * 100))
          : mappedState === "processing"
            ? 25
            : 0;

  const rawOut = typeof candidate.output_url === "string" ? candidate.output_url : null;
  const safeOut = rawOut && SafeHttpUrlSchema.safeParse(rawOut).success ? rawOut : null;

  const parsed = RenderJobSnapshotSchema.safeParse({
    job_id: String(candidate.latest_job_id ?? candidate.job_id ?? "unknown"),
    project_id: projectId,
    aspect: candidate.aspect === "16:9" ? "16:9" : aspectHint,
    manifest_hash: typeof candidate.manifest_hash === "string" ? candidate.manifest_hash : "",
    state: mappedState,
    progress_pct: computedPct,
    stage_label:
      typeof candidate.stage_label === "string" && candidate.stage_label
        ? candidate.stage_label
        : mappedState === "completed"
          ? "Render selesai"
          : mappedState === "failed"
            ? "Render gagal"
            : mappedState === "processing"
              ? "Sedang memproses video"
              : "Dalam antrean worker",
    completed_scenes: completedScenes,
    total_scenes: totalScenes,
    output_url: safeOut,
    error_message:
      typeof candidate.error_message === "string"
        ? candidate.error_message.slice(0, 400)
        : typeof candidate.error === "string"
          ? candidate.error.slice(0, 400)
          : null,
    is_stale: Boolean(candidate.is_stale),
    updated_at:
      typeof candidate.updated_at === "string"
        ? candidate.updated_at
        : new Date().toISOString(),
  });

  return parsed.success ? parsed.data : null;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === "production";

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes("API_KEY_INVALID") || raw.includes("PERMISSION_DENIED") || raw.includes("403")) {
    return {
      status: 403,
      message: "Kunci Gemini API tidak valid atau tidak memiliki izin. Periksa panel Settings > Secrets.",
    };
  }
  if (raw.includes("RESOURCE_EXHAUSTED") || raw.includes("429")) {
    return {
      status: 429,
      message: "Kuota Gemini API sedang penuh (rate limit). Coba beberapa saat lagi atau cek panel Settings > Secrets.",
    };
  }
  return {
    status: 502,
    message: `Gagal menghubungi layanan Gemini: ${raw}`,
  };
}

function slugifyId(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 24) || "item";
}

async function startServer() {
  const app = express();
  app.use(
    express.json({
      limit: "1mb",
      verify: (req, _res, buf) => {
        (req as RawBodyRequest).rawBody = buf.toString("utf8");
      },
    })
  );

  // Authoritative server-side render status store + live SSE subscribers
  const renderJobs = new Map<string, RenderJobSnapshot>();
  const sseSubscribers = new Map<string, Set<Response>>();

  function broadcastRenderJob(snapshot: RenderJobSnapshot): void {
    renderJobs.set(snapshot.project_id, snapshot);
    const clients = sseSubscribers.get(snapshot.project_id);
    if (!clients || clients.size === 0) return;
    const frame = `event: render:status\ndata: ${JSON.stringify(snapshot)}\n\n`;
    for (const client of clients) {
      try {
        client.write(frame);
      } catch {
        clients.delete(client);
      }
    }
  }

  // Health check
  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(getGeminiClient()),
      renderBackendConfigured: Boolean(getRenderBackendUrl()),
      renderWebhookConfigured: Boolean(process.env.RENDER_WEBHOOK_SECRET?.trim()),
    });
  });

  // GET /api/render/config — Exposes integration readiness (never exposes secrets/URLs)
  app.get("/api/render/config", (_req: Request, res: Response) => {
    const backendUrl = getRenderBackendUrl();
    const appUrlRaw = process.env.APP_URL?.trim();
    let pointsToSelf = false;
    let isLoopback = false;
    if (backendUrl) {
      isLoopback = ["localhost", "127.0.0.1", "0.0.0.0"].includes(backendUrl.hostname);
      if (appUrlRaw) {
        try {
          pointsToSelf = new URL(appUrlRaw).origin === backendUrl.origin;
        } catch {
          pointsToSelf = false;
        }
      }
    }
    res.json({
      backendConfigured: Boolean(backendUrl),
      webhookSecretConfigured: Boolean(process.env.RENDER_WEBHOOK_SECRET?.trim()),
      pointsToSelf,
      isLoopback,
    });
  });

  function resolveRenderTargetUrl(backendUrl: URL, routePath: string): URL {
    const basePath = backendUrl.pathname.replace(/\/+$/, "");
    const cleanRoute = routePath.startsWith("/") ? routePath : `/${routePath}`;
    return new URL(`${basePath}${cleanRoute}`, backendUrl.origin);
  }

  function isSameOriginAsApp(backendUrl: URL): boolean {
    const appUrlRaw = process.env.APP_URL?.trim();
    if (!appUrlRaw) return false;
    try {
      return new URL(appUrlRaw).origin === backendUrl.origin;
    } catch {
      return false;
    }
  }

  // GET /api/render/stream/:projectId — Real Server-Sent Events stream for render progress
  app.get("/api/render/stream/:projectId", (req: Request, res: Response) => {
    const projectId = String(req.params.projectId ?? "");
    if (!PROJECT_ID_RE.test(projectId)) {
      res.status(400).json({ error: "ID proyek tidak valid." });
      return;
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    let clients = sseSubscribers.get(projectId);
    if (!clients) {
      clients = new Set<Response>();
      sseSubscribers.set(projectId, clients);
    }
    clients.add(res);

    const existing = renderJobs.get(projectId);
    if (existing) {
      res.write(`event: render:status\ndata: ${JSON.stringify(existing)}\n\n`);
    } else {
      res.write(`event: render:ready\ndata: ${JSON.stringify({ project_id: projectId })}\n\n`);
    }

    const keepAlive = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch {
        clearInterval(keepAlive);
      }
    }, 25_000);

    req.on("close", () => {
      clearInterval(keepAlive);
      const set = sseSubscribers.get(projectId);
      if (set) {
        set.delete(res);
        if (set.size === 0) sseSubscribers.delete(projectId);
      }
    });
  });

  // GET /api/render/status/:projectId — Pull authoritative status (syncs with RENDER_BACKEND_URL when configured)
  app.get("/api/render/status/:projectId", async (req: Request, res: Response) => {
    const projectId = String(req.params.projectId ?? "");
    if (!PROJECT_ID_RE.test(projectId)) {
      res.status(400).json({ error: "ID proyek tidak valid." });
      return;
    }
    const aspectHint: AspectRatio = req.query.aspect === "16:9" ? "16:9" : "9:16";
    const backendUrl = getRenderBackendUrl();

    if (backendUrl && !isSameOriginAsApp(backendUrl)) {
      try {
        const target = resolveRenderTargetUrl(
          backendUrl,
          `/api/projects/${encodeURIComponent(projectId)}/render/status`
        );
        const headers: Record<string, string> = {};
        const token = process.env.RENDER_BACKEND_TOKEN?.trim();
        if (token) headers.Authorization = `Bearer ${token}`;

        const upstream = await fetch(target, {
          headers,
          signal: AbortSignal.timeout(6000),
        });
        if (upstream.ok) {
          const data = await upstream.json();
          const snapshot = normalizeRemoteStatus(projectId, aspectHint, data);
          if (snapshot) {
            broadcastRenderJob(snapshot);
            res.json({ job: snapshot, backendConfigured: true });
            return;
          }
        }
      } catch {
        // Return last known snapshot with unreachable flag instead of crashing UI
        res.json({
          job: renderJobs.get(projectId) ?? null,
          backendConfigured: true,
          backendReachable: false,
        });
        return;
      }
    }

    res.json({
      job: renderJobs.get(projectId) ?? null,
      backendConfigured: Boolean(backendUrl),
    });
  });

  // POST /api/render/start — Dispatches job to configured RENDER_BACKEND_URL or registers waiting_backend state
  app.post("/api/render/start", async (req: Request, res: Response) => {
    const parsedReq = StartRenderRequestSchema.safeParse(req.body);
    if (!parsedReq.success) {
      res.status(400).json({ error: parsedReq.error.issues[0]?.message ?? "Payload render tidak valid." });
      return;
    }

    const { project_id, aspect, manifest_hash, scene_count, force } = parsedReq.data;
    const backendUrl = getRenderBackendUrl();

    if (!backendUrl) {
      const waitingSnapshot: RenderJobSnapshot = {
        job_id: `wait_${Date.now().toString(36)}`,
        project_id,
        aspect,
        manifest_hash,
        state: "waiting_backend",
        progress_pct: 0,
        stage_label: "Menunggu RENDER_BACKEND_URL atau webhook worker",
        completed_scenes: 0,
        total_scenes: scene_count,
        output_url: null,
        error_message: null,
        is_stale: false,
        updated_at: new Date().toISOString(),
      };
      broadcastRenderJob(waitingSnapshot);
      res.status(202).json({
        job: waitingSnapshot,
        backendConfigured: false,
        message:
          "Server render eksternal belum dihubungkan. Atur RENDER_BACKEND_URL dan RENDER_WEBHOOK_SECRET di Secrets untuk mulai render langsung.",
      });
      return;
    }

    if (isSameOriginAsApp(backendUrl)) {
      res.status(400).json({
        error:
          "RENDER_BACKEND_URL mengarah ke alamat Katha Studio sendiri. Isi dengan alamat server backend render/Docker milikmu (bukan URL aplikasi ini).",
      });
      return;
    }

    try {
      const target = resolveRenderTargetUrl(
        backendUrl,
        `/api/projects/${encodeURIComponent(project_id)}/render`
      );
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      const token = process.env.RENDER_BACKEND_TOKEN?.trim();
      if (token) headers.Authorization = `Bearer ${token}`;

      const appUrl = process.env.APP_URL?.trim();
      const webhookUrl =
        appUrl && SafeHttpUrlSchema.safeParse(appUrl).success
          ? new URL("/api/webhooks/render", appUrl).toString()
          : undefined;

      const upstream = await fetch(target, {
        method: "POST",
        headers,
        body: JSON.stringify({
          aspect,
          force,
          manifest_hash,
          ...(webhookUrl ? { webhook_url: webhookUrl } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      const data = await upstream.json().catch(() => ({}));
      if (!upstream.ok) {
        let msg =
          typeof data?.error === "string"
            ? data.error
            : `Backend render menolak permintaan (HTTP ${upstream.status}).`;
        if (upstream.status === 404 && typeof data?.error !== "string") {
          msg = `Endpoint /api/projects/${project_id}/render tidak ditemukan (HTTP 404). Cek apakah RENDER_BACKEND_URL sudah benar dan project_id "${project_id}" sudah ada di database backend render.`;
        }
        res.status(upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502).json({
          error: msg,
        });
        return;
      }

      const jobId =
        typeof data?.job_id === "string" && data.job_id.trim()
          ? data.job_id.trim()
          : `job_${Date.now().toString(36)}`;
      const queuedSnapshot: RenderJobSnapshot = {
        job_id: jobId,
        project_id,
        aspect,
        manifest_hash,
        state: "queued",
        progress_pct: 0,
        stage_label: "Job dikirim ke antrean render worker",
        completed_scenes: 0,
        total_scenes: scene_count,
        output_url: null,
        error_message: null,
        is_stale: false,
        updated_at: new Date().toISOString(),
      };
      broadcastRenderJob(queuedSnapshot);
      res.status(202).json({ job: queuedSnapshot, backendConfigured: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal menghubungi server render.";
      res.status(502).json({ error: `Gagal mengirim job render: ${msg}` });
    }
  });

  // POST /api/webhooks/render — HMAC-SHA256 verified webhook endpoint for live worker progress updates
  app.post("/api/webhooks/render", (req: Request, res: Response) => {
    const secret = process.env.RENDER_WEBHOOK_SECRET?.trim();
    if (!secret) {
      res.status(503).json({
        error: "RENDER_WEBHOOK_SECRET belum dikonfigurasi di server.",
      });
      return;
    }

    const rawBody = (req as RawBodyRequest).rawBody ?? JSON.stringify(req.body ?? {});
    const ts = req.header("x-render-timestamp") ?? "";
    const sig = req.header("x-render-signature-256") ?? "";
    if (!verifyRenderWebhookSignature(rawBody, ts, sig, secret)) {
      res.status(401).json({ error: "Signature webhook tidak valid atau kadaluarsa." });
      return;
    }

    const parsed = RenderWebhookPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Payload webhook tidak valid." });
      return;
    }

    const p = parsed.data;
    const prev = renderJobs.get(p.project_id);
    const total = p.total_scenes || prev?.total_scenes || 0;
    const completed = p.completed_scenes || prev?.completed_scenes || 0;
    const pct =
      p.state === "completed"
        ? 100
        : typeof p.progress_pct === "number"
          ? Math.min(100, Math.max(0, p.progress_pct))
          : total > 0
            ? Math.min(99, Math.round((completed / total) * 100))
            : prev?.progress_pct ?? 0;

    const snapshot: RenderJobSnapshot = {
      job_id: p.job_id,
      project_id: p.project_id,
      aspect: p.aspect,
      manifest_hash: p.manifest_hash || prev?.manifest_hash || "",
      state: p.state,
      progress_pct: pct,
      stage_label:
        p.stage_label ||
        (p.state === "completed"
          ? "Render selesai"
          : p.state === "failed"
            ? "Render gagal"
            : p.state === "processing"
              ? "Sedang merender adegan"
              : "Dalam antrean"),
      completed_scenes: completed,
      total_scenes: total,
      output_url: p.output_url ?? null,
      error_message: p.error_message ?? null,
      is_stale: p.is_stale,
      updated_at: p.updated_at || new Date().toISOString(),
    };

    broadcastRenderJob(snapshot);
    res.json({ ok: true });
  });

  // POST /api/storyboard/generate — Idea to validated project.v1.json
  app.post("/api/storyboard/generate", async (req: Request, res: Response) => {
    const parsedReq = GenerateStoryboardRequestSchema.safeParse(req.body);
    if (!parsedReq.success) {
      res.status(400).json({
        error: parsedReq.error.issues.map((i) => i.message).join(" "),
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: "GEMINI_API_KEY belum terpasang di server. Atur di panel Settings > Secrets terlebih dahulu.",
      });
      return;
    }

    const { premise, genre, tone, targetDurationSec, aspect, artStyle, language } = parsedReq.data;
    const targetScenes = Math.max(4, Math.min(8, Math.round(targetDurationSec / 10)));
    const avgDur = Math.max(4, Math.round(targetDurationSec / targetScenes));

    try {
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        store: false,
        system_instruction:
          language === "id"
            ? `Kamu adalah sutradara micro-film & penulis naskah storytelling profesional untuk TikTok, Reels, Shorts, Facebook, dan YouTube.
Susun storyboard JSON yang tajam dengan retensi tinggi: Hook 3 detik kuat, eskalasi konflik rapi, twist atau klimaks emosional, dan outro menggugah.
- Semua narasi, judul, beat, dan catatan SFX ditulis dalam Bahasa Indonesia yang alami dan enak dibacakan voiceover.
- Visual prompt ditulis dalam Bahasa Inggris yang sinematik, konsisten gaya visualnya, tanpa teks/watermark di dalam gambar.
- Setiap scene wajib menyebut character_ids yang memang ada di array characters.
- Pastikan total durasi mendekati target.`
            : `You are a micro-film director and viral storytelling scriptwriter for TikTok, Reels, Shorts, Facebook, and YouTube.
Build a tight storyboard JSON with a strong 3-second hook, rising conflict, memorable twist or emotional climax, and crisp outro.
- Keep narration natural for voiceover.
- Write cinematic visual prompts in English matching the global art style with no text or watermarks.
- Every scene character_ids must reference ids defined in characters.`,
        input: `Premis cerita: ${premise}
Genre: ${genre}
Tone: ${tone}
Target durasi total: ${targetDurationSec} detik (${targetScenes} adegan, rata-rata ~${avgDur} detik per adegan)
Aspect ratio utama: ${aspect}
Gaya visual: ${artStyle}`,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              title: { type: "string", description: "Judul cerita pendek yang memikat." },
              color_palette: { type: "string", description: "Deskripsi palet warna utama." },
              camera_language: { type: "string", description: "Karakter kamera dan lensa." },
              bgm_mood: { type: "string", description: "Suasana musik latar." },
              characters: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    id: { type: "string", description: "ID pendek huruf kecil tanpa spasi, contoh: raka." },
                    name: { type: "string" },
                    role: { type: "string" },
                    anchor_prompt: {
                      type: "string",
                      description: "Deskripsi konsistensi wajah, rambut, usia, pakaian dalam Bahasa Inggris.",
                    },
                  },
                  required: ["id", "name", "role", "anchor_prompt"],
                },
              },
              scenes: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    beat: { type: "string", description: "Label beat singkat: Hook, Konflik, Escalation, Twist, Outro." },
                    duration_sec: { type: "number", description: "Durasi adegan antara 4 dan 16 detik." },
                    narration_text: { type: "string", description: "Kalimat voiceover siap baca." },
                    visual_prompt: { type: "string", description: "Prompt gambar sinematik dalam Bahasa Inggris." },
                    visual_mode: { type: "string", enum: ["ken_burns", "video_clip"] },
                    motion: { type: "string", enum: ["zoom_in", "zoom_out", "pan_left", "pan_right", "static"] },
                    character_ids: { type: "array", items: { type: "string" } },
                    sfx_cue: { type: "string", description: "Petunjuk efek suara singkat." },
                  },
                  required: [
                    "beat",
                    "duration_sec",
                    "narration_text",
                    "visual_prompt",
                    "visual_mode",
                    "motion",
                    "character_ids",
                    "sfx_cue",
                  ],
                },
              },
            },
            required: ["title", "color_palette", "camera_language", "bgm_mood", "characters", "scenes"],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: "Model tidak mengembalikan teks JSON. Silakan coba lagi." });
        return;
      }

      const llmData = JSON.parse(rawText) as {
        title: string;
        color_palette: string;
        camera_language: string;
        bgm_mood: string;
        characters: Array<{ id: string; name: string; role: string; anchor_prompt: string }>;
        scenes: Array<{
          beat: string;
          duration_sec: number;
          narration_text: string;
          visual_prompt: string;
          visual_mode: "ken_burns" | "video_clip";
          motion: "zoom_in" | "zoom_out" | "pan_left" | "pan_right" | "static";
          character_ids: string[];
          sfx_cue: string;
        }>;
      };

      const characters = (llmData.characters ?? []).slice(0, 5).map((c, idx) => ({
        id: slugifyId(c.id || c.name || `char_${idx + 1}`),
        name: c.name || `Karakter ${idx + 1}`,
        role: c.role || "Tokoh",
        anchor_prompt: c.anchor_prompt || "Authentic cinematic character portrait, natural lighting",
        reference_image_url: null,
        locked: true,
      }));
      const validCharIds = new Set(characters.map((c) => c.id));

      const rawProject: ProjectV1 = {
        schema_version: "project.v1",
        project_id: `prj_${slugifyId(llmData.title)}_${Date.now().toString(36).slice(-4)}`,
        title: llmData.title,
        genre,
        tone,
        language,
        visual_guide: {
          art_style: artStyle,
          color_palette: llmData.color_palette,
          camera_language: llmData.camera_language,
          negative_prompt: "text, watermark, subtitle, logo, distorted anatomy, extra limbs",
        },
        audio_bed: {
          bgm_mood: llmData.bgm_mood,
          bgm_key: "assets/bgm/default.mp3",
          ducking_db: -16,
        },
        characters,
        scenes: (llmData.scenes ?? []).map((s, idx) => ({
          id: `sc_${String(idx + 1).padStart(2, "0")}`,
          beat: s.beat,
          duration_sec: Math.min(20, Math.max(3, Math.round(Number(s.duration_sec) || avgDur))),
          narration: {
            text: s.narration_text,
            voice_id: language === "id" ? "id_narrator_warm" : "en_narrator_cinematic",
            audio_url: null,
            words: [],
          },
          visual: {
            mode: s.visual_mode === "video_clip" ? "video_clip" : "ken_burns",
            motion: s.motion || "zoom_in",
            prompt: s.visual_prompt,
            character_ids: (s.character_ids ?? [])
              .map((id) => slugifyId(id))
              .filter((id) => validCharIds.has(id)),
            image_url: null,
          },
          sfx_cue: s.sfx_cue || "",
          asset_status: "pending",
          render_hash: "",
        })),
        export_presets: {
          active_aspect: aspect,
          presets: {
            "9:16": {
              aspect: "9:16",
              fps: 30,
              crf: 20,
              subtitle_highlight_hex: "#F59E0B",
              subtitle_text_hex: "#FFFFFF",
              subtitle_scale: 1,
              subtitle_bottom_pct: 23,
            },
            "16:9": {
              aspect: "16:9",
              fps: 30,
              crf: 20,
              subtitle_highlight_hex: "#F59E0B",
              subtitle_text_hex: "#FFFFFF",
              subtitle_scale: 1,
              subtitle_bottom_pct: 10,
            },
          },
        },
        last_rendered_manifest: { "9:16": null, "16:9": null },
        metadata_pack: null,
        updated_at: new Date().toISOString(),
      };

      const validated = ProjectV1Schema.safeParse(rawProject);
      if (!validated.success) {
        res.status(502).json({
          error: `Output storyboard tidak lolos validasi skema: ${validated.error.issues[0]?.message ?? "invalid"}`,
        });
        return;
      }

      const normalized = normalizeProjectHashes(validated.data);
      res.json({ project: normalized });
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  // POST /api/storyboard/refine-scene — Polish a single scene keeping character anchors
  app.post("/api/storyboard/refine-scene", async (req: Request, res: Response) => {
    const parsedReq = RefineSceneRequestSchema.safeParse(req.body);
    if (!parsedReq.success) {
      res.status(400).json({ error: parsedReq.error.issues.map((i) => i.message).join(" ") });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: "GEMINI_API_KEY belum terpasang di server. Atur di panel Settings > Secrets terlebih dahulu.",
      });
      return;
    }

    const { projectTitle, artStyle, tone, scene, characterAnchors, instruction } = parsedReq.data;
    const anchorContext =
      characterAnchors.length > 0
        ? characterAnchors
            .map((c) => `- ${c.name} (${c.locked ? "DIKUNCI" : "bebas"}): ${c.anchorPrompt}`)
            .join("\n")
        : "- Tidak ada tokoh spesifik di adegan ini.";

    try {
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        store: false,
        system_instruction:
          "Kamu adalah editor skrip dan visual director micro-film. Perhalus satu adegan sesuai instruksi user tanpa merusak konsistensi karakter yang dikunci. Narasi dalam Bahasa Indonesia alami untuk voiceover, visual prompt dalam Bahasa Inggris sinematik tanpa teks/watermark.",
        input: `Judul Proyek: ${projectTitle}
Gaya Visual: ${artStyle}
Tone: ${tone}
Beat: ${scene.beat}
Durasi saat ini: ${scene.durationSec} detik
Narasi saat ini: ${scene.narrationText}
Visual prompt saat ini: ${scene.visualPrompt}
Referensi karakter:
${anchorContext}

Instruksi revisi user: ${instruction}`,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              narration_text: { type: "string" },
              visual_prompt: { type: "string" },
              duration_sec: { type: "number" },
              sfx_cue: { type: "string" },
            },
            required: ["narration_text", "visual_prompt", "duration_sec", "sfx_cue"],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: "Model tidak mengembalikan hasil revisi." });
        return;
      }

      const data = JSON.parse(rawText) as {
        narration_text: string;
        visual_prompt: string;
        duration_sec: number;
        sfx_cue: string;
      };

      res.json({
        narration_text: data.narration_text,
        visual_prompt: data.visual_prompt,
        duration_sec: Math.min(25, Math.max(2, Math.round(Number(data.duration_sec) || scene.durationSec))),
        sfx_cue: data.sfx_cue || "",
      });
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  // POST /api/storyboard/metadata — Generate optimized multi-platform metadata pack
  app.post("/api/storyboard/metadata", async (req: Request, res: Response) => {
    const parsedProject = ProjectV1Schema.safeParse(req.body?.project);
    if (!parsedProject.success) {
      res.status(400).json({ error: "Data proyek tidak valid untuk membuat metadata." });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: "GEMINI_API_KEY belum terpasang di server. Atur di panel Settings > Secrets terlebih dahulu.",
      });
      return;
    }

    const p = parsedProject.data;
    let cursor = 0;
    const timelineSummary = p.scenes
      .map((s) => {
        const mm = String(Math.floor(cursor / 60)).padStart(2, "0");
        const ss = String(Math.floor(cursor % 60)).padStart(2, "0");
        cursor += s.duration_sec;
        return `${mm}:${ss} [${s.beat}] ${s.narration.text}`;
      })
      .join("\n");

    const platformSchema = {
      type: "object",
      properties: {
        title: { type: "string" },
        hook_3s: { type: "string" },
        caption: { type: "string" },
        hashtags: { type: "array", items: { type: "string" } },
      },
      required: ["title", "hook_3s", "caption", "hashtags"],
    };

    try {
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        store: false,
        system_instruction:
          "Kamu adalah strategist distribusi video storytelling lintas platform (TikTok, IG Reels, YT Shorts, Facebook Reels, YouTube long-form). Tulis judul, hook 3 detik, caption natural, hashtag relevan (tanpa spasi), dan chapter timestamp YouTube akurat dalam Bahasa Indonesia.",
        input: `Judul: ${p.title}\nGenre: ${p.genre}\nTone: ${p.tone}\nAlur timeline:\n${timelineSummary}`,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              tiktok: platformSchema,
              reels: platformSchema,
              shorts: platformSchema,
              facebook: platformSchema,
              youtube: {
                type: "object",
                properties: {
                  title: { type: "string" },
                  hook_3s: { type: "string" },
                  caption: { type: "string" },
                  hashtags: { type: "array", items: { type: "string" } },
                  chapters: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: {
                        time: { type: "string" },
                        label: { type: "string" },
                      },
                      required: ["time", "label"],
                    },
                  },
                },
                required: ["title", "hook_3s", "caption", "hashtags", "chapters"],
              },
            },
            required: ["tiktok", "reels", "shorts", "facebook", "youtube"],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: "Model tidak mengembalikan metadata." });
        return;
      }

      const validated = MetadataPackSchema.safeParse(JSON.parse(rawText));
      if (!validated.success) {
        res.status(502).json({ error: "Format metadata dari model tidak valid." });
        return;
      }

      res.json({ metadata_pack: validated.data });
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, "index.html");
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send("Build not found");
      }
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Katha Studio server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});

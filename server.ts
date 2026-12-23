import "dotenv/config";
import express, { type Request, type Response } from "express";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { GoogleGenAI } from "@google/genai";
import {
  GenerateStoryboardRequestSchema,
  MetadataPackSchema,
  ProjectV1Schema,
  RefineSceneRequestSchema,
  normalizeProjectHashes,
  type ProjectV1,
} from "./src/shared/schema.ts";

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
  app.use(express.json({ limit: "1mb" }));

  // Health check
  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ ok: true, geminiConfigured: Boolean(getGeminiClient()) });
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
            "9:16": { aspect: "9:16", fps: 30, crf: 20, subtitle_highlight_hex: "#F59E0B" },
            "16:9": { aspect: "16:9", fps: 30, crf: 20, subtitle_highlight_hex: "#F59E0B" },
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

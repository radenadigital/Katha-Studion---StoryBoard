import { z } from "zod";

export const AspectRatioSchema = z.enum(["9:16", "16:9"]);
export type AspectRatio = z.infer<typeof AspectRatioSchema>;

export const VisualModeSchema = z.enum(["ken_burns", "video_clip"]);
export type VisualMode = z.infer<typeof VisualModeSchema>;

export const MotionTypeSchema = z.enum([
  "zoom_in",
  "zoom_out",
  "pan_left",
  "pan_right",
  "static",
]);
export type MotionType = z.infer<typeof MotionTypeSchema>;

export const AssetStatusSchema = z.enum(["pending", "generating", "ready", "error"]);
export type AssetStatus = z.infer<typeof AssetStatusSchema>;

export const WordTimestampSchema = z.object({
  w: z.string().min(1),
  start: z.number().min(0),
  end: z.number().min(0),
});
export type WordTimestamp = z.infer<typeof WordTimestampSchema>;

export const CharacterSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  role: z.string().default("Karakter"),
  anchor_prompt: z.string().min(1),
  reference_image_url: z.string().nullable().default(null),
  locked: z.boolean().default(true),
});
export type Character = z.infer<typeof CharacterSchema>;

export const SceneSchema = z.object({
  id: z.string().min(1),
  beat: z.string().min(1),
  duration_sec: z.number().min(2).max(30),
  narration: z.object({
    text: z.string().min(1),
    voice_id: z.string().min(1),
    audio_url: z.string().nullable().default(null),
    words: z.array(WordTimestampSchema).default([]),
  }),
  visual: z.object({
    mode: VisualModeSchema.default("ken_burns"),
    motion: MotionTypeSchema.default("zoom_in"),
    prompt: z.string().min(1),
    character_ids: z.array(z.string()).default([]),
    image_url: z.string().nullable().default(null),
  }),
  sfx_cue: z.string().default(""),
  asset_status: AssetStatusSchema.default("pending"),
  render_hash: z.string().default(""),
});
export type Scene = z.infer<typeof SceneSchema>;

export const ExportPresetSchema = z.object({
  aspect: AspectRatioSchema,
  fps: z.number().int().min(24).max(60).default(30),
  crf: z.number().int().min(16).max(28).default(20),
  subtitle_highlight_hex: z.string().default("#F59E0B"),
  subtitle_text_hex: z.string().default("#FFFFFF"),
  subtitle_scale: z.number().min(0.7).max(1.5).default(1),
  subtitle_bottom_pct: z.number().min(5).max(48).optional(),
});
export type ExportPreset = z.infer<typeof ExportPresetSchema>;

export interface ResolvedSubtitleStyle {
  highlightHex: string;
  textHex: string;
  scale: number;
  bottomPct: number;
}

export function getResolvedSubtitleStyle(
  preset: ExportPreset,
  aspect: AspectRatio
): ResolvedSubtitleStyle {
  const defaultBottom = aspect === "9:16" ? 23 : 10;
  return {
    highlightHex: preset.subtitle_highlight_hex || "#F59E0B",
    textHex: preset.subtitle_text_hex || "#FFFFFF",
    scale: Math.min(1.5, Math.max(0.7, preset.subtitle_scale ?? 1)),
    bottomPct: Math.min(48, Math.max(5, preset.subtitle_bottom_pct ?? defaultBottom)),
  };
}

export const PlatformMetadataSchema = z.object({
  title: z.string(),
  hook_3s: z.string(),
  caption: z.string(),
  hashtags: z.array(z.string()),
});
export type PlatformMetadata = z.infer<typeof PlatformMetadataSchema>;

export const MetadataPackSchema = z.object({
  tiktok: PlatformMetadataSchema,
  reels: PlatformMetadataSchema,
  shorts: PlatformMetadataSchema,
  facebook: PlatformMetadataSchema,
  youtube: PlatformMetadataSchema.extend({
    chapters: z.array(
      z.object({
        time: z.string(),
        label: z.string(),
      })
    ),
  }),
});
export type MetadataPack = z.infer<typeof MetadataPackSchema>;

export const ProjectV1Schema = z
  .object({
    schema_version: z.literal("project.v1"),
    project_id: z.string().min(1),
    title: z.string().min(1),
    genre: z.string().min(1),
    tone: z.string().min(1),
    language: z.string().default("id"),
    visual_guide: z.object({
      art_style: z.string().min(1),
      color_palette: z.string().default(""),
      camera_language: z.string().default(""),
      negative_prompt: z.string().default(""),
    }),
    audio_bed: z.object({
      bgm_mood: z.string().default("Ambient cinematic suspense"),
      bgm_key: z.string().default("assets/bgm/default.mp3"),
      ducking_db: z.number().default(-16),
    }),
    characters: z.array(CharacterSchema).default([]),
    scenes: z.array(SceneSchema).min(1),
    export_presets: z.object({
      active_aspect: AspectRatioSchema.default("9:16"),
      presets: z.object({
        "9:16": ExportPresetSchema,
        "16:9": ExportPresetSchema,
      }),
    }),
    last_rendered_manifest: z
      .object({
        "9:16": z.string().nullable().default(null),
        "16:9": z.string().nullable().default(null),
      })
      .default({ "9:16": null, "16:9": null }),
    metadata_pack: MetadataPackSchema.nullable().default(null),
    updated_at: z.string().default(() => new Date().toISOString()),
  })
  .superRefine((project, ctx) => {
    const validIds = new Set(project.characters.map((c) => c.id));
    project.scenes.forEach((scene, sIdx) => {
      scene.visual.character_ids.forEach((cid, cIdx) => {
        if (!validIds.has(cid)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["scenes", sIdx, "visual", "character_ids", cIdx],
            message: `Character ID "${cid}" tidak ditemukan di daftar characters.`,
          });
        }
      });
    });
  });

export type ProjectV1 = z.infer<typeof ProjectV1Schema>;

export const GenerateStoryboardRequestSchema = z.object({
  premise: z.string().min(8, "Ceritakan ide minimal 8 karakter.").max(1200),
  genre: z.string().min(1).max(80),
  tone: z.string().min(1).max(80),
  targetDurationSec: z.number().int().min(20).max(240),
  aspect: AspectRatioSchema.default("9:16"),
  artStyle: z.string().min(2).max(200),
  language: z.enum(["id", "en"]).default("id"),
});
export type GenerateStoryboardRequest = z.infer<typeof GenerateStoryboardRequestSchema>;

export const RefineSceneRequestSchema = z.object({
  projectTitle: z.string().min(1),
  artStyle: z.string().min(1),
  tone: z.string().min(1),
  scene: z.object({
    beat: z.string().min(1),
    narrationText: z.string().min(1),
    visualPrompt: z.string().min(1),
    durationSec: z.number().min(2).max(30),
  }),
  characterAnchors: z.array(
    z.object({
      name: z.string(),
      anchorPrompt: z.string(),
      locked: z.boolean(),
    })
  ),
  instruction: z.string().min(2).max(400),
});
export type RefineSceneRequest = z.infer<typeof RefineSceneRequestSchema>;

export const RenderJobStateSchema = z.enum([
  "idle",
  "waiting_backend",
  "queued",
  "processing",
  "completed",
  "failed",
  "cancelled",
]);
export type RenderJobState = z.infer<typeof RenderJobStateSchema>;

export const SafeHttpUrlSchema = z
  .string()
  .url()
  .refine((val) => {
    try {
      const u = new URL(val);
      return u.protocol === "https:" || u.protocol === "http:";
    } catch {
      return false;
    }
  }, "URL harus menggunakan protokol http atau https.");

export const RenderJobSnapshotSchema = z.object({
  job_id: z.string().min(1).max(120),
  project_id: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  aspect: AspectRatioSchema,
  manifest_hash: z.string().max(64).default(""),
  state: RenderJobStateSchema,
  progress_pct: z.number().min(0).max(100),
  stage_label: z.string().max(160).default(""),
  completed_scenes: z.number().int().min(0).default(0),
  total_scenes: z.number().int().min(0).default(0),
  output_url: SafeHttpUrlSchema.nullable().default(null),
  error_message: z.string().max(400).nullable().default(null),
  is_stale: z.boolean().default(false),
  updated_at: z.string(),
});
export type RenderJobSnapshot = z.infer<typeof RenderJobSnapshotSchema>;

export const StartRenderRequestSchema = z.object({
  project_id: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  aspect: AspectRatioSchema,
  manifest_hash: z.string().min(1).max(64),
  scene_count: z.number().int().min(1).max(200),
  force: z.boolean().optional().default(false),
});
export type StartRenderRequest = z.infer<typeof StartRenderRequestSchema>;

export const RenderWebhookPayloadSchema = z.object({
  job_id: z.string().min(1).max(120),
  project_id: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  aspect: AspectRatioSchema.default("9:16"),
  manifest_hash: z.string().max(64).optional().default(""),
  state: z.enum(["queued", "processing", "completed", "failed", "cancelled"]),
  progress_pct: z.number().min(0).max(100).optional(),
  stage_label: z.string().max(160).optional().default(""),
  completed_scenes: z.number().int().min(0).optional().default(0),
  total_scenes: z.number().int().min(0).optional().default(0),
  output_url: SafeHttpUrlSchema.nullable().optional().default(null),
  error_message: z.string().max(400).nullable().optional().default(null),
  is_stale: z.boolean().optional().default(false),
  updated_at: z.string().optional(),
});
export type RenderWebhookPayload = z.infer<typeof RenderWebhookPayloadSchema>;

/**
 * Deterministic 16-hex digest (FNV-1a 64-bit split) so browser and server
 * compute identical render_hash & manifest_hash without Node-only crypto imports.
 */
export function deterministicHash16(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const p1 = (h1 >>> 0).toString(16).padStart(8, "0");
  const p2 = (h2 >>> 0).toString(16).padStart(8, "0");
  return `${p1}${p2}`;
}

export function computeSceneRenderHash(
  project: Pick<ProjectV1, "visual_guide" | "characters">,
  scene: Scene
): string {
  const charSignatures = scene.visual.character_ids
    .map((id) => {
      const ch = project.characters.find((c) => c.id === id);
      if (!ch) return "";
      return `${ch.id}:${ch.locked ? ch.reference_image_url ?? "" : "unlocked"}:${ch.anchor_prompt}`;
    })
    .sort()
    .join("|");

  const payload = JSON.stringify({
    text: scene.narration.text.trim(),
    voice_id: scene.narration.voice_id,
    mode: scene.visual.mode,
    motion: scene.visual.motion,
    prompt: scene.visual.prompt.trim(),
    duration_sec: Number(scene.duration_sec.toFixed(2)),
    art_style: project.visual_guide.art_style.trim(),
    charSignatures,
  });

  return deterministicHash16(payload);
}

export function computeManifestHash(
  project: ProjectV1,
  aspect: AspectRatio
): string {
  const preset = project.export_presets.presets[aspect];
  const sceneHashes = project.scenes.map((s) => ({
    id: s.id,
    d: Number(s.duration_sec.toFixed(2)),
    h: computeSceneRenderHash(project, s),
  }));
  return deterministicHash16(
    JSON.stringify({
      aspect,
      fps: preset.fps,
      crf: preset.crf,
      highlight: preset.subtitle_highlight_hex,
      bgm_key: project.audio_bed.bgm_key,
      ducking_db: project.audio_bed.ducking_db,
      scenes: sceneHashes,
    })
  );
}

export function estimateWordsFromNarration(
  text: string,
  durationSec: number
): WordTimestamp[] {
  const rawWords = text
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);
  if (rawWords.length === 0) return [];
  const leadIn = 0.25;
  const tailOut = Math.min(0.45, durationSec * 0.08);
  const usable = Math.max(0.8, durationSec - leadIn - tailOut);

  // Weight slightly by word length so longer words linger naturally
  const weights = rawWords.map((w) => Math.max(2, Math.min(12, w.length)));
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  let cursor = leadIn;
  return rawWords.map((w, idx) => {
    const seg = (weights[idx] / totalWeight) * usable;
    const start = Number(cursor.toFixed(2));
    cursor += seg;
    const end = Number(Math.min(durationSec, cursor).toFixed(2));
    return { w, start, end };
  });
}

export function normalizeProjectHashes(project: ProjectV1): ProjectV1 {
  const nextScenes = project.scenes.map((s) => {
    const words =
      s.narration.words.length > 0
        ? s.narration.words
        : estimateWordsFromNarration(s.narration.text, s.duration_sec);
    const updated: Scene = {
      ...s,
      narration: { ...s.narration, words },
    };
    return {
      ...updated,
      render_hash: computeSceneRenderHash(project, updated),
    };
  });
  return {
    ...project,
    scenes: nextScenes,
  };
}

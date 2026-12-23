import { normalizeProjectHashes, type ProjectV1 } from "../shared/schema.ts";
import { buildDeterministicMetadataPack } from "./subtitleExport.ts";

export function createStarterProject(): ProjectV1 {
  const base: ProjectV1 = {
    schema_version: "project.v1",
    project_id: "prj_mercusuar_sunyi_01",
    title: "Rahasia Mercusuar Pulau Sunyi",
    genre: "Misteri Urban",
    tone: "Tegang, atmosferik, sinematik",
    language: "id",
    visual_guide: {
      art_style: "Cinematic 35mm anamorphic film frame, coastal Indonesian atmosphere, moody teal and warm amber tungsten palette",
      color_palette: "Slate blue (#1F3340), volcanic charcoal (#14181E), warm beacon amber (#F59E0B)",
      camera_language: "Slow push-in dolly, shallow depth of field, subtle organic film grain",
      negative_prompt: "text, watermark, subtitle, logo, neon cyberpunk, cartoon, plastic skin",
    },
    audio_bed: {
      bgm_mood: "Ambient low strings & distant ocean wind",
      bgm_key: "assets/bgm/coastal_suspense.mp3",
      ducking_db: -16,
    },
    characters: [
      {
        id: "nadia",
        name: "Nadia",
        role: "Peneliti Pesisir",
        anchor_prompt:
          "Young Indonesian female coastal investigator, dark hair tied back, weathered dark olive canvas rain jacket, navy backpack, holding a glowing brass hurricane lantern",
        reference_image_url: "/src/assets/images/scene_lantern_stairs_1798007240214.jpg",
        locked: true,
      },
      {
        id: "raka",
        name: "Raka",
        role: "Penjaga Terakhir",
        anchor_prompt:
          "28-year-old Indonesian maritime researcher, short tousled dark hair, subtle stubble, weathered dark olive canvas rain jacket over charcoal knit sweater, overcast coastal light",
        reference_image_url: "/src/assets/images/character_raka_anchor_1798007242919.jpg",
        locked: true,
      },
    ],
    scenes: [
      {
        id: "sc_01",
        beat: "Hook",
        duration_sec: 7,
        narration: {
          text: "Setiap tengah malam saat badai datang, mercusuar kosong ini selalu menyala sendiri.",
          voice_id: "id_narrator_warm",
          audio_url: null,
          words: [],
        },
        visual: {
          mode: "ken_burns",
          motion: "zoom_in",
          prompt:
            "Old weathered white stone lighthouse on a jagged dark volcanic cliff above stormy midnight waves in eastern Indonesia, warm amber beacon slicing through sea fog and rain, 35mm film grain",
          character_ids: [],
          image_url: "/src/assets/images/scene_lighthouse_hook_1798007239572.jpg",
        },
        sfx_cue: "Ombak menghantam karang, angin kencang, dengung lampu suar",
        asset_status: "ready",
        render_hash: "",
      },
      {
        id: "sc_02",
        beat: "Konflik",
        duration_sec: 8,
        narration: {
          text: "Nadia memutuskan naik menembus tangga besi berkarat untuk mencari tahu siapa yang memutar tuas lampu.",
          voice_id: "id_narrator_warm",
          audio_url: null,
          words: [],
        },
        visual: {
          mode: "ken_burns",
          motion: "pan_right",
          prompt:
            "Inside a spiral iron staircase of an abandoned maritime lighthouse, Nadia wearing dark olive canvas rain jacket holding a glowing brass hurricane lantern, chiaroscuro shadows on damp plaster walls",
          character_ids: ["nadia"],
          image_url: "/src/assets/images/scene_lantern_stairs_1798007240214.jpg",
        },
        sfx_cue: "Derit tangga besi basah, napas berat, detak lentera minyak",
        asset_status: "ready",
        render_hash: "",
      },
      {
        id: "sc_03",
        beat: "Twist",
        duration_sec: 9,
        narration: {
          text: "Di ruang jaga tidak ada siapa pun. Hanya radio tua yang masih menyala dan catatan bertanggal besok pagi.",
          voice_id: "id_narrator_warm",
          audio_url: null,
          words: [],
        },
        visual: {
          mode: "video_clip",
          motion: "zoom_in",
          prompt:
            "Vintage lighthouse watchroom at night, antique brass telescope and analog shortwave radio glowing faintly green beside open handwritten sea logbooks, rain streaming down arched windows with distant lightning",
          character_ids: ["raka"],
          image_url: "/src/assets/images/scene_radio_room_1798007240629.jpg",
        },
        sfx_cue: "Static radio gelombang pendek, guntur jauh, halaman buku terbuka",
        asset_status: "pending",
        render_hash: "",
      },
      {
        id: "sc_04",
        beat: "Outro",
        duration_sec: 8,
        narration: {
          text: "Saat fajar tiba, nama kapal yang tercatat di buku itu baru saja masuk pelabuhan dengan selamat.",
          voice_id: "id_narrator_warm",
          audio_url: null,
          words: [],
        },
        visual: {
          mode: "ken_burns",
          motion: "zoom_out",
          prompt:
            "Dawn breaking over a quiet misty Indonesian harbor seen from a lighthouse balcony, calm slate-blue sea reflecting pale gold sunlight, single traditional wooden fishing boat anchored below",
          character_ids: [],
          image_url: "/src/assets/images/scene_dawn_harbor_1798007238667.jpg",
        },
        sfx_cue: "Burung laut jauh, ombak pelan, piano hangat fade out",
        asset_status: "ready",
        render_hash: "",
      },
    ],
    export_presets: {
      active_aspect: "9:16",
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

  const normalized = normalizeProjectHashes(base);
  normalized.metadata_pack = buildDeterministicMetadataPack(normalized);
  return normalized;
}

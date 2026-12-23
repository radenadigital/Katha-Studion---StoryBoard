import {
  getResolvedSubtitleStyle,
  type AspectRatio,
  type MetadataPack,
  type ProjectV1,
} from "../shared/schema.ts";

function formatAssTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = Math.floor(clamped % 60);
  const cs = Math.round((clamped - Math.floor(clamped)) * 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(
    Math.min(99, cs)
  ).padStart(2, "0")}`;
}

function formatSrtTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = Math.floor(clamped % 60);
  const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(
    s
  ).padStart(2, "0")},${String(Math.min(999, ms)).padStart(3, "0")}`;
}

function hexToAssBgr(hex: string): string {
  const clean = hex.replace("#", "").padEnd(6, "F");
  const r = clean.slice(0, 2);
  const g = clean.slice(2, 4);
  const b = clean.slice(4, 6);
  return `&H00${b}${g}${r}&`.toUpperCase();
}

function escapeAssText(text: string): string {
  return text.replace(/[{}\\]/g, "");
}

export function generateAssFromProject(
  project: ProjectV1,
  aspect: AspectRatio
): string {
  const isVertical = aspect === "9:16";
  const playResX = isVertical ? 1080 : 1920;
  const playResY = isVertical ? 1920 : 1080;
  const subStyle = getResolvedSubtitleStyle(
    project.export_presets.presets[aspect],
    aspect
  );
  const baseFontSize = isVertical ? 66 : 46;
  const fontSize = Math.round(baseFontSize * subStyle.scale);
  const marginV = Math.round((subStyle.bottomPct / 100) * playResY);
  const maxWords = isVertical ? 3 : 6;
  const primaryAss = hexToAssBgr(subStyle.textHex);
  const highlightAss = hexToAssBgr(subStyle.highlightHex);

  const header = `[Script Info]
Title: ${escapeAssText(project.title)}
ScriptType: v4.00+
PlayResX: ${playResX}
PlayResY: ${playResY}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Montserrat,${fontSize},${primaryAss},${highlightAss},&H000C0D10&,&H80000000&,-1,0,0,0,100,100,0,0,1,4,2,2,80,80,${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;

  const lines: string[] = [];
  let offset = 0;

  for (const scene of project.scenes) {
    const words = scene.narration.words;
    for (let i = 0; i < words.length; i += maxWords) {
      const chunk = words.slice(i, i + maxWords);
      if (chunk.length === 0) continue;
      for (let activeIdx = 0; activeIdx < chunk.length; activeIdx++) {
        const start = offset + chunk[activeIdx].start;
        const end =
          activeIdx < chunk.length - 1
            ? offset + chunk[activeIdx + 1].start
            : offset + chunk[activeIdx].end;
        const formattedText = chunk
          .map((item, idx) =>
            idx === activeIdx
              ? `{\\c${highlightAss}}${escapeAssText(item.w)}{\\c${primaryAss}}`
              : escapeAssText(item.w)
          )
          .join(" ");
        lines.push(
          `Dialogue: 0,${formatAssTime(start)},${formatAssTime(
            Math.max(start + 0.08, end)
          )},Default,,0,0,0,,${formattedText}`
        );
      }
    }
    offset += scene.duration_sec;
  }

  return `${header}\n${lines.join("\n")}\n`;
}

export function generateSrtFromProject(
  project: ProjectV1,
  aspect: AspectRatio
): string {
  const maxWords = aspect === "9:16" ? 5 : 8;
  const blocks: string[] = [];
  let idx = 1;
  let offset = 0;

  for (const scene of project.scenes) {
    const words = scene.narration.words;
    for (let i = 0; i < words.length; i += maxWords) {
      const chunk = words.slice(i, i + maxWords);
      if (chunk.length === 0) continue;
      const start = offset + chunk[0].start;
      const end = offset + chunk[chunk.length - 1].end;
      const text = chunk.map((w) => w.w).join(" ");
      blocks.push(`${idx++}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${text}`);
    }
    offset += scene.duration_sec;
  }

  return blocks.join("\n\n") + "\n";
}

export interface CostEstimate {
  sceneCount: number;
  ttsChars: number;
  imageCount: number;
  videoClipCount: number;
  totalDurationSec: number;
  estimatedRenderSec: number;
  estimatedCredits: number;
  estimatedIdr: number;
  estimatedUsd: number;
}

export function estimateProjectCost(
  project: ProjectV1,
  scope: "all" | "pending",
  includeFinalRender = true
): CostEstimate {
  const targetScenes =
    scope === "pending"
      ? project.scenes.filter((s) => s.asset_status !== "ready")
      : project.scenes;

  const ttsChars = targetScenes.reduce((sum, s) => sum + s.narration.text.length, 0);
  const imageCount = targetScenes.filter((s) => s.visual.mode === "ken_burns").length;
  const videoClipCount = targetScenes.filter((s) => s.visual.mode === "video_clip").length;
  const totalDurationSec = project.scenes.reduce((sum, s) => sum + s.duration_sec, 0);

  // Realistic cost weights per unit
  const ttsCredits = Math.ceil(ttsChars / 100);
  const imgCredits = imageCount * 4;
  const vidCredits = videoClipCount * 18;
  const renderCredits = includeFinalRender ? Math.max(2, Math.ceil(totalDurationSec / 20)) : 0;
  const estimatedCredits = ttsCredits + imgCredits + vidCredits + renderCredits;

  // Approximate USD & IDR conversion (illustrative unit rate: $0.01/credit)
  const estimatedUsd = Number((estimatedCredits * 0.012).toFixed(2));
  const estimatedIdr = Math.round(estimatedUsd * 16200);
  const estimatedRenderSec = includeFinalRender
    ? Math.round(targetScenes.length * 4 + totalDurationSec * 0.85)
    : Math.round(targetScenes.length * 3);

  return {
    sceneCount: targetScenes.length,
    ttsChars,
    imageCount,
    videoClipCount,
    totalDurationSec,
    estimatedRenderSec,
    estimatedCredits,
    estimatedIdr,
    estimatedUsd,
  };
}

export function buildDeterministicMetadataPack(project: ProjectV1): MetadataPack {
  const firstLine = project.scenes[0]?.narration.text ?? project.title;
  const hook =
    firstLine.length > 90 ? `${firstLine.slice(0, 87).trim()}...` : firstLine;
  const baseTag = project.genre
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 18);

  let cursor = 0;
  const chapters = project.scenes.map((s) => {
    const mm = String(Math.floor(cursor / 60)).padStart(2, "0");
    const ss = String(Math.floor(cursor % 60)).padStart(2, "0");
    cursor += s.duration_sec;
    return { time: `${mm}:${ss}`, label: `${s.beat} — ${s.narration.text.slice(0, 36).trim()}...` };
  });

  const shortTags = [
    `#${baseTag || "storytelling"}`,
    "#ceritapendek",
    "#microfilm",
    "#storytime",
    "#fypindonesia",
  ];

  return {
    tiktok: {
      title: `${project.title} | Cerita Pendek ${Math.round(cursor)} Detik`,
      hook_3s: hook,
      caption: `${hook}\n\nMenurutmu apa yang sebenarnya terjadi di akhir cerita ini? Tulis teorimu di komentar.`,
      hashtags: shortTags,
    },
    reels: {
      title: project.title,
      hook_3s: hook,
      caption: `${project.title}.\n${hook}\n\nSimpan dulu biar bisa ditonton ulang saat waktu luang.`,
      hashtags: [...shortTags.slice(0, 4), "#reelsindonesia"],
    },
    shorts: {
      title: `${project.title} #Shorts`,
      hook_3s: hook,
      caption: `${hook} Saksikan sampai detik terakhir untuk mengetahui twist-nya.`,
      hashtags: ["#shorts", "#storytelling", `#${baseTag || "kisah"}`],
    },
    facebook: {
      title: `${project.title} — Kisah ${project.genre}`,
      hook_3s: hook,
      caption: `${project.title}\n\n${hook}\n\nTonton sampai habis dan bagikan ke teman yang suka genre ${project.genre.toLowerCase()}.`,
      hashtags: ["#StorytellingIndonesia", `#${baseTag || "CeritaPendek"}`, "#FilmPendek"],
    },
    youtube: {
      title: `${project.title} — Film Pendek ${project.genre}`,
      hook_3s: hook,
      caption: `${project.title}\n\n${hook}\n\nDibuat dengan gaya visual ${project.visual_guide.art_style} dan pacing naratif untuk retensi penuh.`,
      hashtags: ["#FilmPendek", "#Storytelling", `#${baseTag || "Misteri"}`, "#KaryaNusantara"],
      chapters,
    },
  };
}

export function triggerFileDownload(filename: string, content: string, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

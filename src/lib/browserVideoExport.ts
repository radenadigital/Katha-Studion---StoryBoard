import {
  getResolvedSubtitleStyle,
  type AspectRatio,
  type MotionType,
  type ProjectV1,
  type ResolvedSubtitleStyle,
  type Scene,
} from "../shared/schema.ts";
import type { ProjectLocalMedia } from "./localMediaStore.ts";

export interface BrowserExportProgress {
  pct: number;
  sceneIndex: number;
  totalScenes: number;
  sceneBeat: string;
  elapsedSec: number;
  totalDurationSec: number;
}

export interface BrowserExportResult {
  blob: Blob;
  url: string;
  filename: string;
  mimeType: string;
  extension: "mp4" | "webm";
  sizeBytes: number;
  durationSec: number;
  hasAudio: boolean;
}

type LoadedSceneVisual =
  | { kind: "image"; el: HTMLImageElement }
  | { kind: "video"; el: HTMLVideoElement }
  | { kind: "none" };

function pickSupportedMimeType(hasAudio: boolean): {
  mimeType: string;
  extension: "mp4" | "webm";
} {
  const candidates: Array<{ mimeType: string; extension: "mp4" | "webm" }> = hasAudio
    ? [
        { mimeType: "video/mp4;codecs=avc1.42E01E,mp4a.40.2", extension: "mp4" },
        { mimeType: "video/mp4", extension: "mp4" },
        { mimeType: "video/webm;codecs=vp9,opus", extension: "webm" },
        { mimeType: "video/webm;codecs=vp8,opus", extension: "webm" },
        { mimeType: "video/webm", extension: "webm" },
      ]
    : [
        { mimeType: "video/mp4;codecs=avc1.42E01E", extension: "mp4" },
        { mimeType: "video/mp4", extension: "mp4" },
        { mimeType: "video/webm;codecs=vp9", extension: "webm" },
        { mimeType: "video/webm;codecs=vp8", extension: "webm" },
        { mimeType: "video/webm", extension: "webm" },
      ];

  for (const c of candidates) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return { mimeType: "", extension: "webm" };
}

function loadSceneImage(url: string | null): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    if (!url.startsWith("blob:") && !url.startsWith("data:")) {
      img.crossOrigin = "anonymous";
    }
    const timer = window.setTimeout(() => resolve(null), 6000);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

function loadSceneVideo(url: string): Promise<HTMLVideoElement | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.src = url;
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.preload = "auto";
    if (!url.startsWith("blob:") && !url.startsWith("data:")) {
      video.crossOrigin = "anonymous";
    }
    const timer = window.setTimeout(() => resolve(null), 8000);
    video.onloadeddata = () => {
      window.clearTimeout(timer);
      resolve(video);
    };
    video.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    video.load();
  });
}

async function loadSceneVisual(
  scene: Scene,
  localMedia: ProjectLocalMedia
): Promise<LoadedSceneVisual> {
  const uploaded = localMedia.sceneVisuals[scene.id];
  if (uploaded) {
    if (uploaded.kind === "video") {
      const vid = await loadSceneVideo(uploaded.url);
      if (vid) return { kind: "video", el: vid };
    } else {
      const img = await loadSceneImage(uploaded.url);
      if (img) return { kind: "image", el: img };
    }
  }
  const fallbackImg = await loadSceneImage(scene.visual.image_url);
  if (fallbackImg) return { kind: "image", el: fallbackImg };
  return { kind: "none" };
}

function drawCoverSource(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement | HTMLVideoElement,
  srcW: number,
  srcH: number,
  canvasW: number,
  canvasH: number,
  motion: MotionType,
  progress: number,
  isVideo: boolean
): void {
  const p = Math.min(1, Math.max(0, progress));
  const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;

  let scale = 1.0;
  let offsetX = 0;
  let offsetY = 0;

  if (!isVideo) {
    if (motion === "zoom_in") {
      scale = 1.0 + 0.14 * eased;
    } else if (motion === "zoom_out") {
      scale = 1.14 - 0.14 * eased;
    } else if (motion === "pan_left") {
      scale = 1.12;
      offsetX = (0.5 - eased) * canvasW * 0.08;
    } else if (motion === "pan_right") {
      scale = 1.12;
      offsetX = (eased - 0.5) * canvasW * 0.08;
    } else {
      scale = 1.02;
    }
  }

  const srcRatio = srcW / srcH;
  const canvasRatio = canvasW / canvasH;
  let drawW = canvasW;
  let drawH = canvasH;

  if (srcRatio > canvasRatio) {
    drawH = canvasH;
    drawW = drawH * srcRatio;
  } else {
    drawW = canvasW;
    drawH = drawW / srcRatio;
  }

  drawW *= scale;
  drawH *= scale;

  const dx = (canvasW - drawW) / 2 + offsetX;
  const dy = (canvasH - drawH) / 2 + offsetY;
  ctx.drawImage(source, dx, dy, drawW, drawH);
}

function drawVisualFrame(
  ctx: CanvasRenderingContext2D,
  visual: LoadedSceneVisual,
  canvasW: number,
  canvasH: number,
  motion: MotionType,
  progress: number,
  sceneIndex: number
): void {
  ctx.fillStyle = "#0C0D10";
  ctx.fillRect(0, 0, canvasW, canvasH);

  if (visual.kind === "image" && visual.el.naturalWidth > 0 && visual.el.naturalHeight > 0) {
    drawCoverSource(
      ctx,
      visual.el,
      visual.el.naturalWidth,
      visual.el.naturalHeight,
      canvasW,
      canvasH,
      motion,
      progress,
      false
    );
    return;
  }

  if (visual.kind === "video" && visual.el.videoWidth > 0 && visual.el.videoHeight > 0) {
    drawCoverSource(
      ctx,
      visual.el,
      visual.el.videoWidth,
      visual.el.videoHeight,
      canvasW,
      canvasH,
      motion,
      progress,
      true
    );
    return;
  }

  // Fallback gradient card when a scene has no image/video yet
  const palettes: Array<[string, string]> = [
    ["#162032", "#0C0D10"],
    ["#241C16", "#0C0D10"],
    ["#142126", "#0C0D10"],
    ["#1F1926", "#0C0D10"],
  ];
  const [c1, c2] = palettes[sceneIndex % palettes.length];
  const grad = ctx.createRadialGradient(
    canvasW * 0.5,
    canvasH * 0.38,
    canvasW * 0.08,
    canvasW * 0.5,
    canvasH * 0.5,
    Math.max(canvasW, canvasH) * 0.78
  );
  grad.addColorStop(0, c1);
  grad.addColorStop(1, c2);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvasW, canvasH);
}

function drawVignette(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const bottomGrad = ctx.createLinearGradient(0, h * 0.5, 0, h);
  bottomGrad.addColorStop(0, "rgba(12, 13, 16, 0)");
  bottomGrad.addColorStop(0.65, "rgba(12, 13, 16, 0.55)");
  bottomGrad.addColorStop(1, "rgba(12, 13, 16, 0.85)");
  ctx.fillStyle = bottomGrad;
  ctx.fillRect(0, h * 0.5, w, h * 0.5);
}

function getActiveWordChunk(
  scene: Scene,
  sceneElapsedSec: number,
  maxWords: number
): Array<{ w: string; isActive: boolean }> {
  const words = scene.narration.words;
  if (words.length === 0) {
    const raw = scene.narration.text.trim().split(/\s+/).filter(Boolean).slice(0, maxWords);
    return raw.map((w) => ({ w, isActive: false }));
  }

  let activeIdx = 0;
  for (let i = 0; i < words.length; i++) {
    if (sceneElapsedSec >= words[i].start) {
      activeIdx = i;
    } else {
      break;
    }
  }

  const chunkStart = Math.floor(activeIdx / maxWords) * maxWords;
  const slice = words.slice(chunkStart, chunkStart + maxWords);
  return slice.map((item, idx) => ({
    w: item.w,
    isActive: chunkStart + idx === activeIdx && sceneElapsedSec <= item.end + 0.25,
  }));
}

function drawKaraokeSubtitle(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  sceneElapsedSec: number,
  w: number,
  h: number,
  aspect: AspectRatio,
  subStyle: ResolvedSubtitleStyle
): void {
  const maxWords = aspect === "9:16" ? 3 : 6;
  const tokens = getActiveWordChunk(scene, sceneElapsedSec, maxWords);
  if (tokens.length === 0) return;

  const baseFontSize = aspect === "9:16" ? 44 : 40;
  const fontSize = Math.round(baseFontSize * subStyle.scale);
  const maxWidth = w * (aspect === "9:16" ? 0.84 : 0.8);
  const lineHeight = fontSize * 1.28;
  ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", "DM Sans", system-ui, sans-serif`;
  ctx.textBaseline = "middle";

  const spaceW = ctx.measureText(" ").width;
  const lines: Array<Array<{ w: string; isActive: boolean; width: number }>> = [[]];
  let currentLineW = 0;

  for (const token of tokens) {
    const tw = ctx.measureText(token.w).width;
    const needed = lines[lines.length - 1].length === 0 ? tw : spaceW + tw;
    if (lines[lines.length - 1].length > 0 && currentLineW + needed > maxWidth) {
      lines.push([{ ...token, width: tw }]);
      currentLineW = tw;
    } else {
      lines[lines.length - 1].push({ ...token, width: tw });
      currentLineW += needed;
    }
  }

  const totalBlockH = lines.length * lineHeight;
  const bottomMargin = h * (subStyle.bottomPct / 100);
  const startY = h - bottomMargin - totalBlockH + lineHeight / 2;

  lines.forEach((line, lineIdx) => {
    const totalLineW =
      line.reduce((acc, t) => acc + t.width, 0) + spaceW * Math.max(0, line.length - 1);
    let x = (w - totalLineW) / 2;
    const y = startY + lineIdx * lineHeight;

    const padX = Math.round(16 * subStyle.scale);
    const padY = Math.round(8 * subStyle.scale);
    ctx.fillStyle = "rgba(12, 13, 16, 0.54)";
    ctx.beginPath();
    ctx.roundRect(
      x - padX,
      y - fontSize * 0.62 - padY * 0.5,
      totalLineW + padX * 2,
      fontSize * 1.24 + padY,
      12
    );
    ctx.fill();

    ctx.lineJoin = "round";
    for (const token of line) {
      ctx.lineWidth = Math.max(4, Math.round(6 * subStyle.scale));
      ctx.strokeStyle = "rgba(0, 0, 0, 0.72)";
      ctx.strokeText(token.w, x, y);

      ctx.fillStyle = token.isActive ? subStyle.highlightHex : subStyle.textHex;
      ctx.fillText(token.w, x, y);
      x += token.width + spaceW;
    }
  });
}

async function decodeAudioFile(
  ctx: AudioContext,
  file: File
): Promise<AudioBuffer | null> {
  try {
    const buf = await file.arrayBuffer();
    return await ctx.decodeAudioData(buf);
  } catch {
    return null;
  }
}

export function canExportVideoInBrowser(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof HTMLCanvasElement !== "undefined" &&
    typeof MediaRecorder !== "undefined" &&
    "captureStream" in HTMLCanvasElement.prototype
  );
}

export async function exportProjectVideoInBrowser(options: {
  project: ProjectV1;
  aspect: AspectRatio;
  localMedia: ProjectLocalMedia;
  signal: AbortSignal;
  onProgress: (progress: BrowserExportProgress) => void;
}): Promise<BrowserExportResult> {
  if (!canExportVideoInBrowser()) {
    throw new Error(
      "Browser ini belum mendukung perekaman video (MediaRecorder / Canvas captureStream)."
    );
  }

  const { project, aspect, localMedia, signal, onProgress } = options;
  const preset = project.export_presets.presets[aspect];
  const fps = Math.min(30, Math.max(24, preset.fps || 30));
  const width = aspect === "9:16" ? 720 : 1280;
  const height = aspect === "9:16" ? 1280 : 720;
  const subStyle = getResolvedSubtitleStyle(preset, aspect);

  const scenes = project.scenes;
  if (scenes.length === 0) {
    throw new Error("Proyek belum memiliki adegan untuk diekspor.");
  }

  const totalDurationSec = scenes.reduce((sum, s) => sum + s.duration_sec, 0);
  const sceneStarts: number[] = [];
  let cursor = 0;
  for (const sc of scenes) {
    sceneStarts.push(cursor);
    cursor += sc.duration_sec;
  }

  // Preload visuals (images + uploaded short video clips)
  const visuals = await Promise.all(
    scenes.map((sc) => loadSceneVisual(sc, localMedia))
  );
  if (signal.aborted) {
    throw new DOMException("Ekspor dibatalkan.", "AbortError");
  }

  // Prepare optional Web Audio mix (scene VOs + global BGM with automatic ducking)
  const hasAnyVo = scenes.some((sc) => Boolean(localMedia.sceneAudios[sc.id]));
  const hasBgm = Boolean(localMedia.bgm);
  const shouldMixAudio = hasAnyVo || hasBgm;

  let audioCtx: AudioContext | null = null;
  let audioDest: MediaStreamAudioDestinationNode | null = null;
  let bgmBuffer: AudioBuffer | null = null;
  const voBuffers: Array<AudioBuffer | null> = [];
  let hasDecodedAudio = false;

  if (shouldMixAudio && typeof AudioContext !== "undefined") {
    audioCtx = new AudioContext();
    if (audioCtx.state === "suspended") {
      await audioCtx.resume().catch(() => {});
    }
    if (localMedia.bgm) {
      bgmBuffer = await decodeAudioFile(audioCtx, localMedia.bgm.file);
      if (bgmBuffer) hasDecodedAudio = true;
    }
    for (const sc of scenes) {
      const voEntry = localMedia.sceneAudios[sc.id];
      if (voEntry) {
        const decoded = await decodeAudioFile(audioCtx, voEntry.file);
        voBuffers.push(decoded);
        if (decoded) hasDecodedAudio = true;
      } else {
        voBuffers.push(null);
      }
    }
    if (hasDecodedAudio) {
      audioDest = audioCtx.createMediaStreamDestination();
    } else {
      await audioCtx.close().catch(() => {});
      audioCtx = null;
    }
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    if (audioCtx) await audioCtx.close().catch(() => {});
    throw new Error("Gagal membuat konteks grafis Canvas 2D.");
  }

  const canvasStream = canvas.captureStream(fps);
  const combinedTracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];
  if (audioDest) {
    combinedTracks.push(...audioDest.stream.getAudioTracks());
  }
  const combinedStream = new MediaStream(combinedTracks);

  const { mimeType, extension } = pickSupportedMimeType(Boolean(audioDest));
  const recorder = new MediaRecorder(combinedStream, {
    ...(mimeType ? { mimeType } : {}),
    videoBitsPerSecond: aspect === "9:16" ? 3_500_000 : 4_200_000,
    ...(audioDest ? { audioBitsPerSecond: 128_000 } : {}),
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (evt) => {
    if (evt.data && evt.data.size > 0) chunks.push(evt.data);
  };

  let activeVideoIdx = -1;
  const syncActiveVideo = (idx: number) => {
    if (idx === activeVideoIdx) return;
    if (activeVideoIdx >= 0) {
      const prev = visuals[activeVideoIdx];
      if (prev && prev.kind === "video") {
        prev.el.pause();
      }
    }
    activeVideoIdx = idx;
    const next = visuals[idx];
    if (next && next.kind === "video") {
      try {
        next.el.currentTime = 0;
        next.el.play().catch(() => {});
      } catch {
        // Ignore play errors
      }
    }
  };

  const renderFrameAt = (elapsedSec: number) => {
    let idx = 0;
    for (let i = 0; i < scenes.length; i++) {
      if (elapsedSec >= sceneStarts[i]) idx = i;
    }
    syncActiveVideo(idx);

    const sc = scenes[idx];
    const sceneElapsed = Math.max(0, elapsedSec - sceneStarts[idx]);
    const progress = sc.duration_sec > 0 ? Math.min(1, sceneElapsed / sc.duration_sec) : 0;

    drawVisualFrame(ctx, visuals[idx], width, height, sc.visual.motion, progress, idx);
    drawVignette(ctx, width, height);
    drawKaraokeSubtitle(ctx, sc, sceneElapsed, width, height, aspect, subStyle);

    // Subtle fade-in / fade-out between scenes (0.28s)
    const fadeWindow = Math.min(0.28, sc.duration_sec * 0.12);
    let fadeAlpha = 0;
    if (sceneElapsed < fadeWindow) {
      fadeAlpha = 1 - sceneElapsed / fadeWindow;
    } else if (sc.duration_sec - sceneElapsed < fadeWindow) {
      fadeAlpha = 1 - (sc.duration_sec - sceneElapsed) / fadeWindow;
    }
    if (fadeAlpha > 0.01) {
      ctx.fillStyle = `rgba(12, 13, 16, ${Math.min(0.85, fadeAlpha * 0.85)})`;
      ctx.fillRect(0, 0, width, height);
    }

    return { idx, sc };
  };

  // Paint initial frame so stream has valid pixels immediately
  renderFrameAt(0);

  return new Promise<BrowserExportResult>((resolve, reject) => {
    let rafId = 0;
    let settled = false;

    const cleanup = () => {
      if (rafId) cancelAnimationFrame(rafId);
      visuals.forEach((v) => {
        if (v.kind === "video") {
          v.el.pause();
        }
      });
      canvasStream.getTracks().forEach((t) => t.stop());
      combinedStream.getTracks().forEach((t) => t.stop());
      if (audioCtx) {
        audioCtx.close().catch(() => {});
      }
      signal.removeEventListener("abort", onAbort);
    };

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onAbort = () => {
      try {
        if (recorder.state !== "inactive") recorder.stop();
      } catch {
        // Ignore stop errors
      }
      fail(new DOMException("Ekspor dibatalkan.", "AbortError"));
    };

    signal.addEventListener("abort", onAbort, { once: true });

    recorder.onerror = () => {
      fail(new Error("Perekaman video gagal di browser."));
    };

    recorder.onstop = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const finalMime = recorder.mimeType || mimeType || "video/webm";
      const blob = new Blob(chunks, { type: finalMime });
      if (blob.size === 0) {
        reject(new Error("Hasil video kosong. Coba gunakan browser Chrome atau Safari terbaru."));
        return;
      }
      const safeProjectId = project.project_id.replace(/[^A-Za-z0-9_-]/g, "_");
      const filename = `${safeProjectId}_${aspect.replace(":", "x")}.${extension}`;
      const url = URL.createObjectURL(blob);
      onProgress({
        pct: 100,
        sceneIndex: scenes.length - 1,
        totalScenes: scenes.length,
        sceneBeat: scenes[scenes.length - 1].beat,
        elapsedSec: totalDurationSec,
        totalDurationSec,
      });
      resolve({
        blob,
        url,
        filename,
        mimeType: finalMime,
        extension,
        sizeBytes: blob.size,
        durationSec: totalDurationSec,
        hasAudio: Boolean(audioDest),
      });
    };

    recorder.start(250);

    // Schedule Web Audio tracks synced to recorder start
    if (audioCtx && audioDest) {
      const t0 = audioCtx.currentTime + 0.04;
      if (bgmBuffer) {
        const bgmSource = audioCtx.createBufferSource();
        bgmSource.buffer = bgmBuffer;
        bgmSource.loop = true;
        const bgmGain = audioCtx.createGain();
        const baseVol = Math.max(0, Math.min(1, localMedia.bgmVolume));
        const duckVol = baseVol * 0.32;
        bgmGain.gain.setValueAtTime(baseVol, t0);

        // Duck BGM volume during scenes that have uploaded VO
        scenes.forEach((sc, idx) => {
          const sStart = t0 + sceneStarts[idx];
          const sEnd = sStart + sc.duration_sec;
          const targetVol = voBuffers[idx] ? duckVol : baseVol;
          bgmGain.gain.setTargetAtTime(targetVol, sStart, 0.12);
          if (voBuffers[idx]) {
            bgmGain.gain.setTargetAtTime(baseVol, Math.max(sStart + 0.2, sEnd - 0.15), 0.18);
          }
        });

        bgmSource.connect(bgmGain);
        bgmGain.connect(audioDest);
        bgmSource.start(t0);
        bgmSource.stop(t0 + totalDurationSec + 0.1);
      }

      voBuffers.forEach((buf, idx) => {
        if (!buf || !audioCtx || !audioDest) return;
        const voSrc = audioCtx.createBufferSource();
        voSrc.buffer = buf;
        const voGain = audioCtx.createGain();
        voGain.gain.value = 1.0;
        voSrc.connect(voGain);
        voGain.connect(audioDest);
        const startAt = t0 + sceneStarts[idx];
        const playDur = Math.min(buf.duration, scenes[idx].duration_sec);
        if (playDur > 0.05) {
          voSrc.start(startAt, 0, playDur);
        }
      });
    }

    const startMs = performance.now();
    let lastProgressReportMs = 0;

    const tick = (nowMs: number) => {
      if (settled) return;
      const elapsedSec = Math.min(totalDurationSec, (nowMs - startMs) / 1000);
      const { idx, sc } = renderFrameAt(elapsedSec);

      if (nowMs - lastProgressReportMs > 120 || elapsedSec >= totalDurationSec) {
        lastProgressReportMs = nowMs;
        onProgress({
          pct: Math.min(99, Math.round((elapsedSec / totalDurationSec) * 100)),
          sceneIndex: idx,
          totalScenes: scenes.length,
          sceneBeat: sc.beat,
          elapsedSec,
          totalDurationSec,
        });
      }

      if (elapsedSec >= totalDurationSec) {
        if (recorder.state !== "inactive") {
          recorder.stop();
        }
        return;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
  });
}

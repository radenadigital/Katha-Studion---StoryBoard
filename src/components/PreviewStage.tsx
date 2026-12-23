import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Film,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  getResolvedSubtitleStyle,
  type AspectRatio,
  type ProjectV1,
  type Scene,
} from "../shared/schema.ts";
import type { ProjectLocalMedia } from "../lib/localMediaStore.ts";

export type SafeZoneOverlay = "none" | "tiktok" | "reels" | "shorts";

interface PreviewStageProps {
  project: ProjectV1;
  localMedia: ProjectLocalMedia;
  activeSceneIndex: number;
  onSelectSceneIndex: (index: number) => void;
  aspect: AspectRatio;
  onChangeAspect: (aspect: AspectRatio) => void;
}

const MOTION_KEYFRAME_MAP: Record<Scene["visual"]["motion"], string> = {
  zoom_in: "kb-zoom-in",
  zoom_out: "kb-zoom-out",
  pan_left: "kb-pan-left",
  pan_right: "kb-pan-right",
  static: "",
};

function formatTimecode(sec: number): string {
  const s = Math.max(0, sec);
  const mm = Math.floor(s / 60);
  const ss = Math.floor(s % 60);
  const d = Math.floor((s - Math.floor(s)) * 10);
  return `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}.${d}`;
}

export default function PreviewStage({
  project,
  localMedia,
  activeSceneIndex,
  onSelectSceneIndex,
  aspect,
  onChangeAspect,
}: PreviewStageProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [safeZone, setSafeZone] = useState<SafeZoneOverlay>("tiktok");
  const [voicePreview, setVoicePreview] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("katha_studio_voice_preview_v1");
      if (saved === "false") return false;
      if (saved === "true") return true;
    } catch {
      // Ignore storage errors
    }
    return true;
  });
  const [sceneElapsed, setSceneElapsed] = useState(0);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const lastSpokenRef = useRef<string | null>(null);
  const elapsedRef = useRef(0);
  const pendingScrubElapsedRef = useRef<number | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const voAudioElRef = useRef<HTMLAudioElement | null>(null);
  const bgmAudioElRef = useRef<HTMLAudioElement | null>(null);

  const scenes = project.scenes;
  const safeIndex = Math.min(Math.max(0, activeSceneIndex), Math.max(0, scenes.length - 1));
  const activeScene = scenes[safeIndex];
  const uploadedVisual = activeScene ? localMedia.sceneVisuals[activeScene.id] : undefined;
  const uploadedVo = activeScene ? localMedia.sceneAudios[activeScene.id] : undefined;
  const uploadedBgm = localMedia.bgm;

  const totalDuration = useMemo(
    () => scenes.reduce((sum, s) => sum + s.duration_sec, 0),
    [scenes]
  );

  const sceneOffsets = useMemo(() => {
    let cursor = 0;
    return scenes.map((s) => {
      const start = cursor;
      cursor += s.duration_sec;
      return { start, end: cursor };
    });
  }, [scenes]);

  const globalElapsed = (sceneOffsets[safeIndex]?.start ?? 0) + sceneElapsed;

  // Reset elapsed when user manually switches scene (unless jumping via scrubber)
  useEffect(() => {
    const nextElapsed = pendingScrubElapsedRef.current ?? 0;
    pendingScrubElapsedRef.current = null;
    elapsedRef.current = nextElapsed;
    setSceneElapsed(nextElapsed);
    lastSpokenRef.current = null;
    if (videoElRef.current) {
      try {
        videoElRef.current.currentTime = nextElapsed;
      } catch {
        // Ignore seek errors before metadata loads
      }
    }
    if (voAudioElRef.current) {
      try {
        voAudioElRef.current.currentTime = nextElapsed;
      } catch {
        // Ignore seek errors
      }
    }
  }, [safeIndex, project.project_id]);

  // Sync uploaded video clip play/pause
  useEffect(() => {
    const vid = videoElRef.current;
    if (!vid || uploadedVisual?.kind !== "video") return;
    if (isPlaying) {
      vid.play().catch(() => {});
    } else {
      vid.pause();
    }
  }, [isPlaying, uploadedVisual?.url, uploadedVisual?.kind]);

  // Playback loop via requestAnimationFrame (no side-effects inside state updaters)
  useEffect(() => {
    if (!isPlaying || !activeScene) return;
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const delta = (now - lastTs) / 1000;
      lastTs = now;
      const next = elapsedRef.current + delta;

      if (next >= activeScene.duration_sec) {
        if (safeIndex < scenes.length - 1) {
          elapsedRef.current = 0;
          setSceneElapsed(0);
          onSelectSceneIndex(safeIndex + 1);
          return;
        }
        elapsedRef.current = activeScene.duration_sec;
        setSceneElapsed(activeScene.duration_sec);
        setIsPlaying(false);
        return;
      }

      elapsedRef.current = next;
      setSceneElapsed(next);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, activeScene, safeIndex, scenes.length, onSelectSceneIndex]);

  // Persist manual voice preview preference
  useEffect(() => {
    try {
      localStorage.setItem("katha_studio_voice_preview_v1", String(voicePreview));
    } catch {
      // Ignore storage errors
    }
  }, [voicePreview]);

  // Sync uploaded VO audio file OR fall back to browser TTS preview
  useEffect(() => {
    const voEl = voAudioElRef.current;
    if (uploadedVo && voEl) {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      lastSpokenRef.current = null;
      if (isPlaying && voicePreview) {
        voEl.play().catch(() => {});
      } else {
        voEl.pause();
      }
      return;
    }

    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    if (!isPlaying || !voicePreview || !activeScene) {
      lastSpokenRef.current = null;
      window.speechSynthesis.cancel();
      return;
    }
    const key = `${project.project_id}:${activeScene.id}:${activeScene.narration.text}`;
    if (lastSpokenRef.current === key) return;
    lastSpokenRef.current = key;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(activeScene.narration.text);
    const targetLang = project.language === "en" ? "en" : "id";
    utter.lang = targetLang === "en" ? "en-US" : "id-ID";
    const voices = window.speechSynthesis.getVoices();
    const preferredVoice =
      voices.find((v) => v.lang.toLowerCase() === utter.lang.toLowerCase()) ??
      voices.find((v) => v.lang.toLowerCase().startsWith(targetLang));
    if (preferredVoice) {
      utter.voice = preferredVoice;
    }
    utter.rate = 1.02;
    window.speechSynthesis.speak(utter);
  }, [
    isPlaying,
    voicePreview,
    activeScene,
    project.project_id,
    project.language,
    uploadedVo,
  ]);

  // Sync uploaded global BGM with automatic ducking during VO playback
  useEffect(() => {
    const bgmEl = bgmAudioElRef.current;
    if (!bgmEl || !uploadedBgm) return;
    const baseVol = Math.max(0, Math.min(1, localMedia.bgmVolume));
    bgmEl.volume = uploadedVo ? baseVol * 0.35 : baseVol;
    if (isPlaying && voicePreview) {
      bgmEl.play().catch(() => {});
    } else {
      bgmEl.pause();
    }
  }, [isPlaying, voicePreview, uploadedBgm, uploadedVo, localMedia.bgmVolume]);

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  if (!activeScene) return null;

  // Compute active word chunk (3 words on 9:16, 6 words on 16:9)
  const maxWords = aspect === "9:16" ? 3 : 6;
  const words = activeScene.narration.words;
  let activeWordIdx = words.findIndex(
    (w) => sceneElapsed >= w.start && sceneElapsed <= w.end
  );
  if (activeWordIdx === -1) {
    activeWordIdx = sceneElapsed <= 0.25 ? 0 : Math.max(0, words.length - 1);
    for (let i = words.length - 1; i >= 0; i--) {
      if (sceneElapsed >= words[i].start) {
        activeWordIdx = i;
        break;
      }
    }
  }
  const chunkStart = Math.floor(activeWordIdx / maxWords) * maxWords;
  const visibleChunk = words.slice(chunkStart, chunkStart + maxWords);

  const subStyle = getResolvedSubtitleStyle(
    project.export_presets.presets[aspect],
    aspect
  );
  const displayVisualUrl = uploadedVisual?.url ?? activeScene.visual.image_url;
  const isUploadedVideo = uploadedVisual?.kind === "video";
  const showImage = Boolean(
    !isUploadedVideo && displayVisualUrl && !failedImages[displayVisualUrl]
  );
  const motionName = MOTION_KEYFRAME_MAP[activeScene.visual.motion];

  const handleTogglePlay = () => {
    if (
      !isPlaying &&
      safeIndex === scenes.length - 1 &&
      elapsedRef.current >= activeScene.duration_sec - 0.1
    ) {
      elapsedRef.current = 0;
      setSceneElapsed(0);
      if (bgmAudioElRef.current) {
        try {
          bgmAudioElRef.current.currentTime = 0;
        } catch {
          // Ignore
        }
      }
      if (safeIndex !== 0) {
        pendingScrubElapsedRef.current = 0;
        onSelectSceneIndex(0);
      }
    }
    setIsPlaying((p) => !p);
  };

  const handleScrub = (nextGlobalSec: number) => {
    const clamped = Math.min(totalDuration, Math.max(0, nextGlobalSec));
    for (let i = 0; i < sceneOffsets.length; i++) {
      if (clamped <= sceneOffsets[i].end || i === sceneOffsets.length - 1) {
        const localSec = Math.max(0, clamped - sceneOffsets[i].start);
        elapsedRef.current = localSec;
        setSceneElapsed(localSec);
        lastSpokenRef.current = null;
        if (videoElRef.current && uploadedVisual?.kind === "video" && i === safeIndex) {
          try {
            videoElRef.current.currentTime = localSec;
          } catch {
            // Ignore
          }
        }
        if (voAudioElRef.current && i === safeIndex) {
          try {
            voAudioElRef.current.currentTime = localSec;
          } catch {
            // Ignore
          }
        }
        if (i !== safeIndex) {
          pendingScrubElapsedRef.current = localSec;
          onSelectSceneIndex(i);
        }
        break;
      }
    }
  };

  const frameSizeClass =
    aspect === "9:16"
      ? "aspect-[9/16] h-[460px] xl:h-[520px] max-w-full"
      : "aspect-[16/9] w-full max-w-[660px]";

  const baseSubtitlePx = aspect === "9:16" ? 19 : 22;
  const computedSubtitlePx = Math.round(baseSubtitlePx * subStyle.scale);

  return (
    <div className="flex h-full flex-col justify-between gap-4 p-5">
      {/* Hidden audio elements for uploaded VO & BGM preview */}
      {uploadedVo && (
        <audio ref={voAudioElRef} src={uploadedVo.url} preload="auto" className="hidden" />
      )}
      {uploadedBgm && (
        <audio
          ref={bgmAudioElRef}
          src={uploadedBgm.url}
          loop
          preload="auto"
          className="hidden"
        />
      )}

      {/* Stage Controls Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-lg bg-[#161920] p-1 border border-[#262A34]">
          {(["9:16", "16:9"] as AspectRatio[]).map((ratio) => (
            <button
              key={ratio}
              type="button"
              onClick={() => onChangeAspect(ratio)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                aspect === ratio
                  ? "bg-[#242936] text-[#F4F5F7]"
                  : "text-[#8E96A8] hover:text-[#F4F5F7]"
              }`}
            >
              {ratio === "9:16" ? "9:16 Vertikal" : "16:9 Lanskap"}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-[#161920] p-1 border border-[#262A34]">
          {(
            [
              { id: "none", label: "Polos" },
              { id: "tiktok", label: "TikTok" },
              { id: "reels", label: "Reels" },
              { id: "shorts", label: "Shorts" },
            ] as const
          ).map((z) => (
            <button
              key={z.id}
              type="button"
              onClick={() => setSafeZone(z.id)}
              className={`rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                safeZone === z.id
                  ? "bg-[#242936] text-[#F59E0B]"
                  : "text-[#8E96A8] hover:text-[#F4F5F7]"
              }`}
            >
              {z.label}
            </button>
          ))}
        </div>
      </div>

      {/* Centered Cinema Frame */}
      <div className="flex flex-1 items-center justify-center min-h-[340px]">
        <div
          className={`relative overflow-hidden rounded-xl border border-[#2C313E] bg-[#08090C] shadow-2xl transition-all duration-200 ${frameSizeClass}`}
        >
          {/* Visual Layer: uploaded video clip, uploaded/starter image, or gradient card */}
          {isUploadedVideo && uploadedVisual ? (
            <video
              ref={videoElRef}
              key={uploadedVisual.url}
              src={uploadedVisual.url}
              muted
              loop
              playsInline
              className="h-full w-full object-cover select-none"
            />
          ) : showImage && displayVisualUrl ? (
            <img
              key={`${activeScene.id}-${displayVisualUrl}-${activeScene.visual.motion}-${isPlaying}`}
              src={displayVisualUrl}
              alt={activeScene.visual.prompt}
              referrerPolicy="no-referrer"
              onError={() =>
                setFailedImages((prev) => ({ ...prev, [displayVisualUrl]: true }))
              }
              className="h-full w-full object-cover select-none"
              style={
                motionName
                  ? {
                      animationName: motionName,
                      animationDuration: `${activeScene.duration_sec}s`,
                      animationTimingFunction: "linear",
                      animationFillMode: "forwards",
                      animationPlayState: isPlaying ? "running" : "paused",
                    }
                  : undefined
              }
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#161B24] via-[#10131A] to-[#1E1A15] p-6 text-center">
              <Film className="mb-3 h-8 w-8 text-[#F59E0B]/80" />
              <p className="font-display text-sm font-semibold text-[#F4F5F7]">
                {activeScene.beat}
              </p>
              <p className="mt-2 max-w-[26ch] text-xs leading-relaxed text-[#9BA3B4] line-clamp-4">
                {activeScene.visual.prompt}
              </p>
            </div>
          )}

          {/* Readability Scrim */}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-black/30" />

          {/* Top quiet scene caption */}
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between px-3.5 py-3 text-[11px] text-[#E5E7EB]/90">
            <span className="font-medium">
              {String(safeIndex + 1).padStart(2, "0")}. {activeScene.beat}
            </span>
            <span className="font-mono tabular-nums text-[#E5E7EB]/75">
              {isUploadedVideo
                ? "Klip Lokal"
                : activeScene.visual.mode === "video_clip"
                  ? "Klip"
                  : activeScene.visual.motion.replace("_", " ")}
            </span>
          </div>

          {/* Safe Zone Guides */}
          {safeZone !== "none" && aspect === "9:16" && (
            <div className="pointer-events-none absolute inset-0">
              <div className="absolute inset-x-0 top-0 h-[11%] border-b border-dashed border-[#F59E0B]/45 bg-[#F59E0B]/[0.04]" />
              <div
                className={`absolute right-0 bottom-[18%] h-[42%] border-l border-dashed border-[#F59E0B]/45 bg-[#F59E0B]/[0.05] ${
                  safeZone === "tiktok" ? "w-[17%]" : "w-[15%]"
                } flex flex-col items-center justify-end gap-3 pb-4`}
              >
                <div className="h-5 w-5 rounded-full border border-white/30" />
                <div className="h-5 w-5 rounded-full border border-white/30" />
                <div className="h-5 w-5 rounded-full border border-white/30" />
              </div>
              <div
                className={`absolute inset-x-0 bottom-0 border-t border-dashed border-[#F59E0B]/55 bg-[#F59E0B]/[0.07] px-3 pt-2 ${
                  safeZone === "tiktok"
                    ? "h-[20%]"
                    : safeZone === "reels"
                      ? "h-[18%]"
                      : "h-[16%]"
                }`}
              >
                <span className="text-[10px] font-medium text-[#FCD34D]/85">
                  Zona UI {safeZone === "tiktok" ? "TikTok" : safeZone === "reels" ? "Reels" : "Shorts"}
                </span>
              </div>
            </div>
          )}

          {safeZone !== "none" && aspect === "16:9" && (
            <div className="pointer-events-none absolute inset-0">
              <div className="absolute inset-x-6 inset-y-5 border border-dashed border-[#F59E0B]/40 rounded-sm">
                <span className="absolute top-1.5 left-2 text-[10px] font-medium text-[#FCD34D]/80">
                  Title safe 16:9
                </span>
              </div>
            </div>
          )}

          {/* Synchronized Karaoke Subtitle Overlay (uses customized colors, scale & vertical position) */}
          <div
            className={`pointer-events-none absolute inset-x-4 flex justify-center text-center ${
              aspect === "9:16" ? "px-4" : "px-10"
            }`}
            style={{ bottom: `${subStyle.bottomPct}%` }}
          >
            <p
              className="font-display font-bold leading-tight tracking-tight drop-shadow-[0_2px_8px_rgba(0,0,0,0.95)]"
              style={{
                fontSize: `${computedSubtitlePx}px`,
                textWrap: "balance",
              }}
            >
              {visibleChunk.map((wordObj, idx) => {
                const absIdx = chunkStart + idx;
                const isActive = absIdx === activeWordIdx;
                return (
                  <span
                    key={`${absIdx}-${wordObj.w}`}
                    className="mx-1 inline-block transition-colors duration-100"
                    style={{
                      color: isActive ? subStyle.highlightHex : subStyle.textHex,
                      transform: isActive ? "scale(1.06)" : "scale(1)",
                    }}
                  >
                    {wordObj.w}
                  </span>
                );
              })}
            </p>
          </div>
        </div>
      </div>

      {/* Transport & Timeline Scrubber */}
      <div className="rounded-xl border border-[#262A34] bg-[#13151A] px-4 py-3">
        <div className="mb-2.5 flex items-center gap-1">
          {scenes.map((sc, idx) => {
            const pct = totalDuration > 0 ? (sc.duration_sec / totalDuration) * 100 : 25;
            const offset = sceneOffsets[idx];
            const fillPct =
              globalElapsed <= offset.start
                ? 0
                : globalElapsed >= offset.end
                  ? 100
                  : ((globalElapsed - offset.start) / sc.duration_sec) * 100;
            return (
              <button
                key={sc.id}
                type="button"
                title={`${sc.beat} (${sc.duration_sec}s)`}
                onClick={() => handleScrub(offset.start)}
                style={{ width: `${pct}%` }}
                className="group relative h-2 overflow-hidden rounded-full bg-[#242833] transition-opacity hover:opacity-100"
              >
                <div
                  className="h-full bg-[#F59E0B] transition-all duration-75"
                  style={{ width: `${fillPct}%` }}
                />
              </button>
            );
          })}
        </div>

        <input
          type="range"
          aria-label="Geser posisi waktu"
          min={0}
          max={Math.max(1, totalDuration)}
          step={0.1}
          value={Math.min(totalDuration, globalElapsed)}
          onChange={(e) => handleScrub(Number(e.target.value))}
          className="mb-2 h-1 w-full cursor-pointer appearance-none rounded-full bg-transparent accent-[#F59E0B]"
        />

        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onSelectSceneIndex(Math.max(0, safeIndex - 1))}
              disabled={safeIndex === 0}
              aria-label="Adegan sebelumnya"
              className="rounded-lg p-2 text-[#9BA3B4] hover:bg-[#1E222B] hover:text-[#F4F5F7] disabled:opacity-35 transition-colors"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleTogglePlay}
              className="flex items-center gap-2 rounded-lg bg-[#F59E0B] px-4 py-1.5 text-xs font-semibold text-[#0C0D10] hover:bg-[#FBBF24] transition-colors whitespace-nowrap shrink-0"
            >
              {isPlaying ? (
                <>
                  <Pause className="h-3.5 w-3.5" />
                  Jeda
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
                  Putar
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() =>
                onSelectSceneIndex(Math.min(scenes.length - 1, safeIndex + 1))
              }
              disabled={safeIndex === scenes.length - 1}
              aria-label="Adegan berikutnya"
              className="rounded-lg p-2 text-[#9BA3B4] hover:bg-[#1E222B] hover:text-[#F4F5F7] disabled:opacity-35 transition-colors"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="font-mono text-xs tabular-nums text-[#9BA3B4]">
            <span className="text-[#F4F5F7]">{formatTimecode(globalElapsed)}</span>
            <span className="mx-1.5 text-[#525A6B]">/</span>
            <span>{formatTimecode(totalDuration)}</span>
          </div>

          <button
            type="button"
            aria-pressed={voicePreview}
            onClick={() => setVoicePreview((v) => !v)}
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              voicePreview
                ? "border-[#F59E0B]/50 bg-[#F59E0B]/10 text-[#FCD34D]"
                : "border-[#262A34] text-[#9BA3B4] hover:text-[#F4F5F7]"
            }`}
          >
            {voicePreview ? (
              <Volume2 className="h-3.5 w-3.5" />
            ) : (
              <VolumeX className="h-3.5 w-3.5" />
            )}
            {voicePreview ? "Suara Aktif" : "Suara Mati"}
          </button>
        </div>
      </div>
    </div>
  );
}

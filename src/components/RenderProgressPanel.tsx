import { useEffect, useRef, useState } from "react";
import { Download, Film, Music, Play, Square, X } from "lucide-react";
import type { AspectRatio, ProjectV1 } from "../shared/schema.ts";
import {
  canExportVideoInBrowser,
  exportProjectVideoInBrowser,
  type BrowserExportProgress,
  type BrowserExportResult,
} from "../lib/browserVideoExport.ts";
import { formatFileSize, type ProjectLocalMedia } from "../lib/localMediaStore.ts";

interface RenderProgressPanelProps {
  project: ProjectV1;
  localMedia: ProjectLocalMedia;
  aspect: AspectRatio;
  manifestHash: string;
  onSetBgm: (file: File | null) => void;
  onSetBgmVolume: (volume: number) => void;
  onRenderCompleted: (aspect: AspectRatio, manifestHash: string) => void;
}

export default function RenderProgressPanel({
  project,
  localMedia,
  aspect,
  manifestHash,
  onSetBgm,
  onSetBgmVolume,
  onRenderCompleted,
}: RenderProgressPanelProps) {
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<BrowserExportProgress | null>(null);
  const [exportResult, setExportResult] = useState<BrowserExportResult | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const resultUrlRef = useRef<string | null>(null);
  const bgmInputRef = useRef<HTMLInputElement | null>(null);
  const onCompletedRef = useRef(onRenderCompleted);
  const aspectRef = useRef(aspect);
  const manifestHashRef = useRef(manifestHash);
  onCompletedRef.current = onRenderCompleted;
  aspectRef.current = aspect;
  manifestHashRef.current = manifestHash;

  const totalDurationSec = project.scenes.reduce((sum, s) => sum + s.duration_sec, 0);
  const voCount = project.scenes.filter((s) => Boolean(localMedia.sceneAudios[s.id])).length;
  const hasAnyAudio = voCount > 0 || Boolean(localMedia.bgm);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (resultUrlRef.current) {
        URL.revokeObjectURL(resultUrlRef.current);
        resultUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    abortRef.current?.abort();
    setIsExporting(false);
    setExportProgress(null);
    setExportError(null);
    if (resultUrlRef.current) {
      URL.revokeObjectURL(resultUrlRef.current);
      resultUrlRef.current = null;
    }
    setExportResult(null);
  }, [project.project_id]);

  const handleBrowserExport = async () => {
    setExportError(null);
    if (resultUrlRef.current) {
      URL.revokeObjectURL(resultUrlRef.current);
      resultUrlRef.current = null;
    }
    setExportResult(null);

    const controller = new AbortController();
    abortRef.current = controller;
    setIsExporting(true);
    setExportProgress({
      pct: 0,
      sceneIndex: 0,
      totalScenes: project.scenes.length,
      sceneBeat: project.scenes[0]?.beat ?? "",
      elapsedSec: 0,
      totalDurationSec,
    });

    try {
      const res = await exportProjectVideoInBrowser({
        project,
        aspect,
        localMedia,
        signal: controller.signal,
        onProgress: (p) => setExportProgress(p),
      });
      resultUrlRef.current = res.url;
      setExportResult(res);
      onCompletedRef.current(aspectRef.current, manifestHashRef.current);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setExportProgress(null);
      } else {
        setExportError(err instanceof Error ? err.message : "Gagal mengekspor video.");
      }
    } finally {
      setIsExporting(false);
      abortRef.current = null;
    }
  };

  const handleDownloadResult = () => {
    if (!exportResult) return;
    const link = document.createElement("a");
    link.href = exportResult.url;
    link.download = exportResult.filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const supported = canExportVideoInBrowser();

  return (
    <div className="rounded-lg border border-[#222630] bg-[#13151A] p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[11px] font-medium text-[#E5E7EB]">
          <Film className="h-3.5 w-3.5 text-[#F59E0B]" />
          Ekspor Video Langsung
        </span>
        <span className="font-mono text-[10px] tabular-nums text-[#8E96A8]">
          {aspect} HD · {totalDurationSec}s
        </span>
      </div>

      {/* Compact Global BGM Picker */}
      <div className="rounded-md border border-[#222630] bg-[#0C0D10] px-2.5 py-2 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5 text-[10px] text-[#9BA3B4]">
            <Music className="h-3 w-3 shrink-0 text-[#F59E0B]" />
            <span className="truncate">
              {localMedia.bgm ? localMedia.bgm.name : "Musik Latar (BGM opsional)"}
            </span>
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <input
              ref={bgmInputRef}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                if (file) onSetBgm(file);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => bgmInputRef.current?.click()}
              className="rounded border border-[#2A2E3A] px-2 py-0.5 text-[10px] font-medium text-[#E5E7EB] hover:bg-[#191D26] whitespace-nowrap"
            >
              {localMedia.bgm ? "Ganti" : "Upload"}
            </button>
            {localMedia.bgm && (
              <button
                type="button"
                aria-label="Hapus BGM"
                onClick={() => onSetBgm(null)}
                className="rounded p-0.5 text-[#8E96A8] hover:text-red-400"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
        {localMedia.bgm && (
          <div className="flex items-center gap-2">
            <span className="text-[10px] text-[#7C8598] shrink-0">Volume</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              aria-label="Volume musik latar"
              value={localMedia.bgmVolume}
              onChange={(e) => onSetBgmVolume(Number(e.target.value))}
              className="w-full accent-[#F59E0B]"
            />
            <span className="w-7 text-right font-mono text-[10px] tabular-nums text-[#C5CCD8]">
              {Math.round(localMedia.bgmVolume * 100)}%
            </span>
          </div>
        )}
      </div>

      {!supported && (
        <p className="text-[10px] leading-snug text-red-400">
          Browser ini tidak mendukung perekaman video otomatis. Gunakan Chrome atau Safari terbaru.
        </p>
      )}

      {isExporting && exportProgress && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="truncate font-medium text-[#F59E0B]">
              Adegan {exportProgress.sceneIndex + 1}/{exportProgress.totalScenes} · {exportProgress.sceneBeat}
            </span>
            <span className="font-mono tabular-nums text-[#E5E7EB]">
              {exportProgress.pct}%
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#222630]">
            <div
              className="h-full bg-[#F59E0B] transition-all duration-150"
              style={{ width: `${exportProgress.pct}%` }}
            />
          </div>
          <p className="font-mono text-[10px] tabular-nums text-[#8E96A8]">
            {exportProgress.elapsedSec.toFixed(1)}s / {exportProgress.totalDurationSec}s
            {hasAnyAudio ? " · mencampur audio" : " · tanpa audio"}
          </p>
        </div>
      )}

      {!isExporting && !exportResult && (
        <p className="text-[10px] leading-snug text-[#8E96A8]">
          {hasAnyAudio
            ? `Audio siap: ${voCount} VO adegan${localMedia.bgm ? " + BGM (auto-duck)" : ""}.`
            : "Tanpa file audio — upload VO adegan atau BGM jika ingin video bersuara."}
        </p>
      )}

      {exportResult && !isExporting && (
        <div className="space-y-2">
          <video
            src={exportResult.url}
            controls
            playsInline
            className="max-h-[150px] w-full rounded-md border border-[#262A34] bg-[#0C0D10]"
          />
          <div className="flex items-center justify-between gap-2 text-[10px] text-[#9BA3B4] tabular-nums">
            <span className="truncate text-emerald-400 font-medium">
              Selesai · {exportResult.extension.toUpperCase()}
              {exportResult.hasAudio ? " + Audio" : ""}
            </span>
            <span className="font-mono">
              {formatFileSize(exportResult.sizeBytes)} · {exportResult.durationSec}s
            </span>
          </div>
        </div>
      )}

      {exportError && (
        <p className="text-[10px] leading-snug text-red-400">{exportError}</p>
      )}

      <div className="flex gap-1.5">
        {isExporting ? (
          <button
            type="button"
            onClick={() => abortRef.current?.abort()}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-md border border-red-500/40 bg-red-500/10 py-1.5 text-[11px] font-medium text-red-300 hover:bg-red-500/20 transition-colors whitespace-nowrap"
          >
            <Square className="h-3 w-3" />
            Batal Render
          </button>
        ) : (
          <>
            <button
              type="button"
              disabled={!supported}
              onClick={handleBrowserExport}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-[#F59E0B] py-1.5 text-[11px] font-semibold text-[#0C0D10] hover:bg-[#FBBF24] disabled:opacity-45 transition-colors whitespace-nowrap"
            >
              <Play className="h-3 w-3" />
              {exportResult ? "Render Ulang" : "Ekspor Video"}
            </button>
            {exportResult && (
              <button
                type="button"
                onClick={handleDownloadResult}
                className="flex items-center justify-center gap-1 rounded-md border border-[#343A4A] bg-[#191D26] px-2.5 py-1.5 text-[11px] font-medium text-[#F4F5F7] hover:bg-[#242936] transition-colors whitespace-nowrap"
              >
                <Download className="h-3 w-3 text-[#F59E0B]" />
                Unduh
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

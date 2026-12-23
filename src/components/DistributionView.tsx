import { useMemo, useState } from "react";
import { Check, Copy, Download, RefreshCw, Upload } from "lucide-react";
import {
  ProjectV1Schema,
  normalizeProjectHashes,
  type MetadataPack,
  type ProjectV1,
} from "../shared/schema.ts";
import {
  buildDeterministicMetadataPack,
  estimateProjectCost,
  generateAssFromProject,
  generateSrtFromProject,
  triggerFileDownload,
} from "../lib/subtitleExport.ts";

interface DistributionViewProps {
  project: ProjectV1;
  onUpdateProject: (updater: (prev: ProjectV1) => ProjectV1) => void;
  onReplaceProject: (next: ProjectV1) => void;
}

type PlatformKey = keyof MetadataPack;

const PLATFORM_LABELS: Array<{ id: PlatformKey; label: string }> = [
  { id: "tiktok", label: "TikTok" },
  { id: "reels", label: "Instagram Reels" },
  { id: "shorts", label: "YouTube Shorts" },
  { id: "facebook", label: "Facebook Reels" },
  { id: "youtube", label: "YouTube Panjang" },
];

export default function DistributionView({
  project,
  onUpdateProject,
  onReplaceProject,
}: DistributionViewProps) {
  const [costScope, setCostScope] = useState<"pending" | "all">("pending");
  const [activePlatform, setActivePlatform] = useState<PlatformKey>("tiktok");
  const [isGeneratingMeta, setIsGeneratingMeta] = useState(false);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [importText, setImportText] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState(false);

  const estimate = useMemo(
    () => estimateProjectCost(project, costScope, true),
    [project, costScope]
  );

  const metadataPack = useMemo(
    () => project.metadata_pack ?? buildDeterministicMetadataPack(project),
    [project]
  );

  const activeMeta = metadataPack[activePlatform];
  const projectJson = useMemo(() => JSON.stringify(project, null, 2), [project]);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1600);
    } catch {
      // Fallback ignored in restricted clipboard contexts
    }
  };

  const handleOptimizeMetadata = async () => {
    setMetaError(null);
    setIsGeneratingMeta(true);
    try {
      const res = await fetch("/api/storyboard/metadata", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMetaError(data.error || "Gagal membuat metadata.");
        return;
      }
      onUpdateProject((prev) => ({
        ...prev,
        metadata_pack: data.metadata_pack,
      }));
    } catch {
      setMetaError("Tidak dapat terhubung ke server.");
    } finally {
      setIsGeneratingMeta(false);
    }
  };

  const handleImportJson = () => {
    setImportError(null);
    setImportSuccess(false);
    try {
      const parsedRaw = JSON.parse(importText);
      const normalizedRaw =
        parsedRaw &&
        typeof parsedRaw === "object" &&
        "style_bible" in parsedRaw &&
        !("visual_guide" in parsedRaw)
          ? (() => {
              const { style_bible, ...rest } = parsedRaw as Record<string, unknown>;
              return { ...rest, visual_guide: style_bible };
            })()
          : parsedRaw;
      const checked = ProjectV1Schema.safeParse(normalizedRaw);
      if (!checked.success) {
        setImportError(
          checked.error.issues
            .slice(0, 2)
            .map((i) => `${i.path.join(".") || "root"}: ${i.message}`)
            .join(" | ")
        );
        return;
      }
      onReplaceProject(normalizeProjectHashes(checked.data));
      setImportText("");
      setImportSuccess(true);
      setTimeout(() => setImportSuccess(false), 2500);
    } catch {
      setImportError("Format JSON tidak valid. Pastikan tanda kutip dan kurung lengkap.");
    }
  };

  const activeAspect = project.export_presets.active_aspect;

  return (
    <div className="mx-auto max-w-[1160px] px-6 py-8 space-y-10">
      <div className="border-b border-[#262A34] pb-6">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-[#F4F5F7]">
          Distribusi, Estimasi Biaya & JSON Proyek
        </h1>
        <p className="mt-1.5 max-w-[66ch] text-sm text-[#9BA3B4]">
          Hitung estimasi kuota sebelum memicu worker aset, siapkan metadata lintas platform,
          dan ekspor atau validasi dokumen <span className="font-mono text-[#E5E7EB]">project.v1.json</span>.
        </p>
      </div>

      {/* Cost & Quota Estimator */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-[#F4F5F7]">
            Estimasi Kuota & Waktu Render
          </h2>
          <div className="flex items-center gap-1 rounded-lg border border-[#262A34] bg-[#161920] p-1">
            {(
              [
                { id: "pending", label: "Hanya Pending" },
                { id: "all", label: "Seluruh Proyek" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setCostScope(opt.id)}
                className={`rounded-md px-3 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  costScope === opt.id
                    ? "bg-[#242936] text-[#F4F5F7]"
                    : "text-[#8E96A8] hover:text-[#F4F5F7]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 rounded-xl border border-[#262A34] bg-[#13151A] p-5 md:grid-cols-5">
          <div>
            <p className="text-xs text-[#9BA3B4]">Adegan dihitung</p>
            <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#F4F5F7]">
              {estimate.sceneCount}
            </p>
            <p className="mt-0.5 text-[11px] text-[#7C8598] tabular-nums">
              {estimate.imageCount} gambar · {estimate.videoClipCount} klip
            </p>
          </div>
          <div>
            <p className="text-xs text-[#9BA3B4]">Karakter TTS</p>
            <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#F4F5F7]">
              {estimate.ttsChars.toLocaleString("id-ID")}
            </p>
            <p className="mt-0.5 text-[11px] text-[#7C8598] tabular-nums">
              Durasi total {estimate.totalDurationSec}s
            </p>
          </div>
          <div>
            <p className="text-xs text-[#9BA3B4]">Estimasi FFmpeg</p>
            <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#F4F5F7]">
              ~{estimate.estimatedRenderSec}s
            </p>
            <p className="mt-0.5 text-[11px] text-[#7C8598]">
              libx264 medium
            </p>
          </div>
          <div>
            <p className="text-xs text-[#9BA3B4]">Kredit Dibutuhkan</p>
            <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#F59E0B]">
              {estimate.estimatedCredits}
            </p>
            <p className="mt-0.5 text-[11px] text-[#7C8598]">
              Termasuk render akhir
            </p>
          </div>
          <div>
            <p className="text-xs text-[#9BA3B4]">Perkiraan Biaya</p>
            <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#F4F5F7]">
              Rp{estimate.estimatedIdr.toLocaleString("id-ID")}
            </p>
            <p className="mt-0.5 font-mono text-[11px] text-[#7C8598] tabular-nums">
              ≈ ${estimate.estimatedUsd.toFixed(2)} USD
            </p>
          </div>
        </div>
      </section>

      {/* Metadata Pack */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-[#F4F5F7]">
            Paket Metadata Lintas Platform
          </h2>
          <button
            type="button"
            onClick={handleOptimizeMetadata}
            disabled={isGeneratingMeta}
            className="flex items-center gap-2 rounded-lg bg-[#F59E0B] px-4 py-2 text-xs font-semibold text-[#0C0D10] hover:bg-[#FBBF24] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isGeneratingMeta ? "animate-spin" : ""}`} />
            {isGeneratingMeta ? "Menyusun..." : "Optimalkan dengan Gemini"}
          </button>
        </div>

        {metaError && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
            {metaError}
          </div>
        )}

        <div className="rounded-xl border border-[#262A34] bg-[#13151A]">
          <div className="flex items-center gap-1 overflow-x-auto border-b border-[#262A34] px-3 pt-3">
            {PLATFORM_LABELS.map((pl) => (
              <button
                key={pl.id}
                type="button"
                onClick={() => setActivePlatform(pl.id)}
                className={`border-b-2 px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  activePlatform === pl.id
                    ? "border-[#F59E0B] text-[#F4F5F7]"
                    : "border-transparent text-[#8E96A8] hover:text-[#F4F5F7]"
                }`}
              >
                {pl.label}
              </button>
            ))}
          </div>

          <div className="space-y-5 p-5">
            <div className="flex items-start justify-between gap-4">
              <div className="flex-1">
                <p className="text-[11px] font-medium text-[#8E96A8]">Judul</p>
                <p className="mt-1 font-display text-base font-semibold text-[#F4F5F7]">
                  {activeMeta.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  handleCopy(
                    `meta-${activePlatform}`,
                    `${activeMeta.title}\n\n${activeMeta.caption}\n\n${activeMeta.hashtags.join(" ")}`
                  )
                }
                className="flex items-center gap-1.5 rounded-lg border border-[#2A2E3A] px-3 py-1.5 text-xs font-medium text-[#E5E7EB] hover:bg-[#1E222B] transition-colors whitespace-nowrap shrink-0"
              >
                {copiedId === `meta-${activePlatform}` ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    Tersalin
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Salin Paket
                  </>
                )}
              </button>
            </div>

            <div>
              <p className="text-[11px] font-medium text-[#8E96A8]">Hook 3 Detik</p>
              <p className="mt-1 text-sm text-[#FCD34D]">{activeMeta.hook_3s}</p>
            </div>

            <div>
              <p className="text-[11px] font-medium text-[#8E96A8]">Caption</p>
              <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-[#E5E7EB]">
                {activeMeta.caption}
              </p>
            </div>

            <div>
              <p className="text-[11px] font-medium text-[#8E96A8]">Hashtag</p>
              <p className="mt-1 font-mono text-xs text-[#9BA3B4]">
                {activeMeta.hashtags.join("  ")}
              </p>
            </div>

            {activePlatform === "youtube" && metadataPack.youtube.chapters.length > 0 && (
              <div className="border-t border-[#222630] pt-4">
                <p className="mb-2 text-[11px] font-medium text-[#8E96A8]">
                  Chapter Timestamps
                </p>
                <div className="space-y-1.5 font-mono text-xs">
                  {metadataPack.youtube.chapters.map((ch, idx) => (
                    <div key={`${ch.time}-${idx}`} className="flex gap-3 text-[#E5E7EB]">
                      <span className="tabular-nums text-[#F59E0B]">{ch.time}</span>
                      <span className="font-sans text-[#9BA3B4]">{ch.label}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Export Downloads & JSON Inspector */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-[#F4F5F7]">
              Ekspor Berkas Siap Pipeline
            </h2>
            <button
              type="button"
              onClick={() => handleCopy("json-full", projectJson)}
              className="flex items-center gap-1.5 text-xs font-medium text-[#9BA3B4] hover:text-[#F4F5F7]"
            >
              {copiedId === "json-full" ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  Disalin
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Salin JSON
                </>
              )}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                triggerFileDownload(
                  `${project.project_id}.v1.json`,
                  projectJson,
                  "application/json"
                )
              }
              className="flex items-center gap-1.5 rounded-lg border border-[#2A2E3A] bg-[#13151A] px-3 py-2 text-xs font-medium text-[#F4F5F7] hover:bg-[#1E222B] transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5 text-[#F59E0B]" />
              project.v1.json
            </button>
            <button
              type="button"
              onClick={() =>
                triggerFileDownload(
                  `${project.project_id}_${activeAspect.replace(":", "x")}.ass`,
                  generateAssFromProject(project, activeAspect)
                )
              }
              className="flex items-center gap-1.5 rounded-lg border border-[#2A2E3A] bg-[#13151A] px-3 py-2 text-xs font-medium text-[#F4F5F7] hover:bg-[#1E222B] transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5 text-[#F59E0B]" />
              Subtitle .ass ({activeAspect})
            </button>
            <button
              type="button"
              onClick={() =>
                triggerFileDownload(
                  `${project.project_id}_${activeAspect.replace(":", "x")}.srt`,
                  generateSrtFromProject(project, activeAspect)
                )
              }
              className="flex items-center gap-1.5 rounded-lg border border-[#2A2E3A] bg-[#13151A] px-3 py-2 text-xs font-medium text-[#F4F5F7] hover:bg-[#1E222B] transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5 text-[#F59E0B]" />
              Subtitle .srt ({activeAspect})
            </button>
          </div>
          <pre className="max-h-[300px] overflow-auto rounded-xl border border-[#262A34] bg-[#090A0D] p-4 font-mono text-[11px] leading-relaxed text-[#C5CCD8]">
            {projectJson}
          </pre>
        </div>

        <div className="space-y-3">
          <h2 className="font-display text-base font-semibold text-[#F4F5F7]">
            Impor & Validasi Zod (project.v1.json)
          </h2>
          <p className="text-xs text-[#9BA3B4]">
            Tempel JSON dari output LLM atau proyek lain untuk memvalidasi struktur skema,
            referensi karakter, dan menghitung ulang <span className="font-mono text-[#E5E7EB]">render_hash</span> otomatis.
          </p>
          <textarea
            rows={12}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder='{"schema_version": "project.v1", "title": "..."}'
            className="w-full rounded-xl border border-[#262A34] bg-[#090A0D] p-4 font-mono text-[11px] leading-relaxed text-[#E5E7EB] placeholder:text-[#525A6B] focus:border-[#F59E0B] focus:outline-none"
          />
          {importError && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
              {importError}
            </div>
          )}
          {importSuccess && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
              Proyek berhasil divalidasi dan dimuat ke editor.
            </div>
          )}
          <button
            type="button"
            onClick={handleImportJson}
            disabled={!importText.trim()}
            className="flex items-center gap-1.5 rounded-lg bg-[#242936] px-4 py-2 text-xs font-semibold text-[#F4F5F7] hover:bg-[#303647] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5" />
            Validasi & Muat Proyek
          </button>
        </div>
      </section>
    </div>
  );
}

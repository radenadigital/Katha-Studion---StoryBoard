import { useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  Lock,
  Mic,
  Pencil,
  Plus,
  Redo2,
  RefreshCw,
  Trash2,
  Undo2,
  Upload,
  X,
} from "lucide-react";
import PreviewStage from "./PreviewStage.tsx";
import RenderProgressPanel from "./RenderProgressPanel.tsx";
import {
  computeManifestHash,
  computeSceneRenderHash,
  estimateWordsFromNarration,
  getResolvedSubtitleStyle,
  type AspectRatio,
  type ExportPreset,
  type MotionType,
  type ProjectV1,
  type Scene,
  type VisualMode,
} from "../shared/schema.ts";
import {
  generateAssFromProject,
  triggerFileDownload,
} from "../lib/subtitleExport.ts";
import {
  formatFileSize,
  type ProjectLocalMedia,
} from "../lib/localMediaStore.ts";

interface StoryboardWorkspaceProps {
  project: ProjectV1;
  allProjects: ProjectV1[];
  localMedia: ProjectLocalMedia;
  onSetSceneVisual: (sceneId: string, file: File | null) => void;
  onSetSceneAudio: (sceneId: string, file: File | null) => void;
  onSetBgm: (file: File | null) => void;
  onSetBgmVolume: (volume: number) => void;
  onSwitchProject: (projectId: string) => void;
  onUpdateProject: (updater: (prev: ProjectV1) => ProjectV1) => void;
  onDuplicateProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
}

const HIGHLIGHT_SWATCHES = ["#F59E0B", "#10B981", "#38BDF8", "#F43F5E", "#FFFFFF"];
const TEXT_SWATCHES = ["#FFFFFF", "#FEF08A", "#E2E8F0"];

const MOTION_OPTIONS: Array<{ value: MotionType; label: string }> = [
  { value: "zoom_in", label: "Zoom In" },
  { value: "zoom_out", label: "Zoom Out" },
  { value: "pan_left", label: "Pan Kiri" },
  { value: "pan_right", label: "Pan Kanan" },
  { value: "static", label: "Statis" },
];

export default function StoryboardWorkspace({
  project,
  allProjects,
  localMedia,
  onSetSceneVisual,
  onSetSceneAudio,
  onSetBgm,
  onSetBgmVolume,
  onSwitchProject,
  onUpdateProject,
  onDuplicateProject,
  onDeleteProject,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: StoryboardWorkspaceProps) {
  const [activeSceneIndex, setActiveSceneIndex] = useState(0);
  const [refineInstruction, setRefineInstruction] = useState(
    "Pertajam kalimat agar lebih sinematik dan cocok dibacakan voiceover"
  );
  const [isRefining, setIsRefining] = useState(false);
  const [refineError, setRefineError] = useState<string | null>(null);
  const [justMarkedRendered, setJustMarkedRendered] = useState(false);
  const [failedThumbs, setFailedThumbs] = useState<Record<string, boolean>>({});
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const visualInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  const safeIdx = Math.min(
    Math.max(0, activeSceneIndex),
    Math.max(0, project.scenes.length - 1)
  );
  const activeScene = project.scenes[safeIdx];
  const activeAspect = project.export_presets.active_aspect;

  const currentManifest = useMemo(
    () => computeManifestHash(project, activeAspect),
    [project, activeAspect]
  );
  const lastRenderedManifest = project.last_rendered_manifest[activeAspect];
  const freshnessState =
    !lastRenderedManifest
      ? "never"
      : lastRenderedManifest === currentManifest
        ? "up_to_date"
        : "stale";

  const totalDuration = useMemo(
    () => project.scenes.reduce((sum, s) => sum + s.duration_sec, 0),
    [project.scenes]
  );

  const pendingCount = useMemo(
    () => project.scenes.filter((s) => s.asset_status !== "ready").length,
    [project.scenes]
  );

  const mutateScene = (sceneId: string, updater: (sc: Scene) => Scene) => {
    onUpdateProject((prev) => {
      const nextScenes = prev.scenes.map((sc) => {
        if (sc.id !== sceneId) return sc;
        const edited = updater(sc);
        const nextWords = estimateWordsFromNarration(
          edited.narration.text,
          edited.duration_sec
        );
        const updatedScene: Scene = {
          ...edited,
          narration: { ...edited.narration, words: nextWords },
        };
        const nextHash = computeSceneRenderHash(prev, updatedScene);
        const hashChanged = nextHash !== sc.render_hash;
        return {
          ...updatedScene,
          render_hash: nextHash,
          asset_status: hashChanged ? "pending" : edited.asset_status,
        };
      });
      return {
        ...prev,
        scenes: nextScenes,
      };
    });
  };

  const handleAddScene = () => {
    const newId = `sc_${String(project.scenes.length + 1).padStart(2, "0")}_${Date.now()
      .toString(36)
      .slice(-2)}`;
    const defaultText = "Tambahkan narasi singkat untuk adegan baru di sini.";
    const baseScene: Scene = {
      id: newId,
      beat: "Pengembangan",
      duration_sec: 7,
      narration: {
        text: defaultText,
        voice_id: project.language === "en" ? "en_narrator_cinematic" : "id_narrator_warm",
        audio_url: null,
        words: estimateWordsFromNarration(defaultText, 7),
      },
      visual: {
        mode: "ken_burns",
        motion: "zoom_in",
        prompt: `${project.visual_guide.art_style}, dramatic establishing shot, no text or watermark`,
        character_ids: [],
        image_url: null,
      },
      sfx_cue: "Ambience halus",
      asset_status: "pending",
      render_hash: "",
    };
    baseScene.render_hash = computeSceneRenderHash(project, baseScene);

    onUpdateProject((prev) => ({
      ...prev,
      scenes: [...prev.scenes, baseScene],
    }));
    setActiveSceneIndex(project.scenes.length);
  };

  const handleDuplicateScene = (idx: number) => {
    const src = project.scenes[idx];
    if (!src) return;
    const copy: Scene = {
      ...src,
      id: `sc_${Date.now().toString(36).slice(-4)}`,
      beat: `${src.beat} (Salinan)`,
      asset_status: "pending",
    };
    onUpdateProject((prev) => {
      const next = [...prev.scenes];
      next.splice(idx + 1, 0, copy);
      return { ...prev, scenes: next };
    });
    setActiveSceneIndex(idx + 1);
  };

  const handleMoveScene = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= project.scenes.length) return;
    onUpdateProject((prev) => {
      const next = [...prev.scenes];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      return { ...prev, scenes: next };
    });
    setActiveSceneIndex(target);
  };

  const handleDeleteScene = (idx: number) => {
    if (project.scenes.length <= 1) return;
    onUpdateProject((prev) => ({
      ...prev,
      scenes: prev.scenes.filter((_, i) => i !== idx),
    }));
    setActiveSceneIndex((prev) => Math.max(0, Math.min(prev, project.scenes.length - 2)));
  };

  const handleToggleCharacter = (charId: string) => {
    if (!activeScene) return;
    mutateScene(activeScene.id, (sc) => {
      const has = sc.visual.character_ids.includes(charId);
      return {
        ...sc,
        visual: {
          ...sc.visual,
          character_ids: has
            ? sc.visual.character_ids.filter((id) => id !== charId)
            : [...sc.visual.character_ids, charId],
        },
      };
    });
  };

  const handleRefineWithGemini = async () => {
    if (!activeScene || !refineInstruction.trim()) return;
    setRefineError(null);
    setIsRefining(true);
    try {
      const anchors = activeScene.visual.character_ids
        .map((id) => project.characters.find((c) => c.id === id))
        .filter((c): c is NonNullable<typeof c> => Boolean(c))
        .map((c) => ({
          name: c.name,
          anchorPrompt: c.anchor_prompt,
          locked: c.locked,
        }));

      const res = await fetch("/api/storyboard/refine-scene", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectTitle: project.title,
          artStyle: project.visual_guide.art_style,
          tone: project.tone,
          scene: {
            beat: activeScene.beat,
            narrationText: activeScene.narration.text,
            visualPrompt: activeScene.visual.prompt,
            durationSec: activeScene.duration_sec,
          },
          characterAnchors: anchors,
          instruction: refineInstruction.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setRefineError(data.error || "Gagal memperhalus adegan.");
        return;
      }

      mutateScene(activeScene.id, (sc) => ({
        ...sc,
        duration_sec: data.duration_sec,
        narration: { ...sc.narration, text: data.narration_text },
        visual: { ...sc.visual, prompt: data.visual_prompt },
        sfx_cue: data.sfx_cue,
      }));
    } catch {
      setRefineError("Tidak dapat terhubung ke server.");
    } finally {
      setIsRefining(false);
    }
  };

  const handleMarkRendered = () => {
    onUpdateProject((prev) => ({
      ...prev,
      last_rendered_manifest: {
        ...prev.last_rendered_manifest,
        [activeAspect]: currentManifest,
      },
      scenes: prev.scenes.map((s) => ({ ...s, asset_status: "ready" })),
    }));
    setJustMarkedRendered(true);
    setTimeout(() => setJustMarkedRendered(false), 2000);
  };

  const handleChangeAspect = (next: AspectRatio) => {
    onUpdateProject((prev) => ({
      ...prev,
      export_presets: { ...prev.export_presets, active_aspect: next },
    }));
  };

  const wordCount = activeScene
    ? activeScene.narration.text
        .trim()
        .split(/\s+/)
        .filter(Boolean).length
    : 0;
  const suggestedSec = Math.max(4, Math.min(20, Math.round(wordCount / 2.3) + 1));

  return (
    <div className="flex min-h-[calc(100vh-57px)] flex-col lg:flex-row">
      {/* Left Rail: Project & Scene Strip */}
      <aside className="flex w-full shrink-0 flex-col border-b border-[#262A34] bg-[#101217] lg:w-[272px] lg:border-r lg:border-b-0">
        <div className="border-b border-[#262A34] p-4 space-y-3">
          {allProjects.length > 1 && (
            <select
              aria-label="Pilih proyek"
              value={project.project_id}
              onChange={(e) => {
                onSwitchProject(e.target.value);
                setActiveSceneIndex(0);
                setIsRenaming(false);
                setConfirmingDelete(false);
              }}
              className="w-full rounded-lg border border-[#2A2E3A] bg-[#161920] px-2.5 py-1.5 text-xs font-medium text-[#F4F5F7] focus:border-[#F59E0B] focus:outline-none"
            >
              {allProjects.map((p) => (
                <option key={p.project_id} value={p.project_id}>
                  {p.title}
                </option>
              ))}
            </select>
          )}
          <div>
            {isRenaming ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = renameDraft.trim();
                  if (trimmed && trimmed !== project.title) {
                    onUpdateProject((prev) => ({ ...prev, title: trimmed }));
                  }
                  setIsRenaming(false);
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  type="text"
                  autoFocus
                  maxLength={120}
                  aria-label="Ubah judul proyek"
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setIsRenaming(false);
                  }}
                  className="min-w-0 flex-1 rounded-md border border-[#F59E0B]/60 bg-[#0C0D10] px-2 py-1 text-xs font-medium text-[#F4F5F7] focus:outline-none"
                />
                <button
                  type="submit"
                  aria-label="Simpan judul"
                  className="rounded p-1 text-emerald-400 hover:bg-[#191D26]"
                >
                  <Check className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Batal ubah judul"
                  onClick={() => setIsRenaming(false)}
                  className="rounded p-1 text-[#8E96A8] hover:bg-[#191D26] hover:text-[#F4F5F7]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </form>
            ) : (
              <h1 className="font-display text-sm font-semibold leading-snug text-[#F4F5F7]">
                {project.title}
              </h1>
            )}
            <p className="mt-1 text-xs text-[#8E96A8] tabular-nums">
              {project.genre} · {project.scenes.length} adegan · {totalDuration}s
            </p>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#1E222B]">
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Undo (Ctrl+Z)"
                title="Undo (Ctrl+Z)"
                disabled={!canUndo}
                onClick={onUndo}
                className="rounded p-1 text-[#8E96A8] hover:bg-[#191D26] hover:text-[#F4F5F7] disabled:opacity-30 transition-colors"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="Redo (Ctrl+Shift+Z)"
                title="Redo (Ctrl+Shift+Z)"
                disabled={!canRedo}
                onClick={onRedo}
                className="rounded p-1 text-[#8E96A8] hover:bg-[#191D26] hover:text-[#F4F5F7] disabled:opacity-30 transition-colors"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex items-center gap-1">
              {confirmingDelete ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteProject(project.project_id);
                      setConfirmingDelete(false);
                      setActiveSceneIndex(0);
                    }}
                    className="rounded bg-red-500/20 px-2 py-0.5 text-[10px] font-semibold text-red-300 hover:bg-red-500/30 whitespace-nowrap"
                  >
                    Hapus?
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(false)}
                    className="rounded px-1.5 py-0.5 text-[10px] text-[#8E96A8] hover:text-[#F4F5F7] whitespace-nowrap"
                  >
                    Batal
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    aria-label="Ubah nama proyek"
                    title="Ubah nama proyek"
                    onClick={() => {
                      setRenameDraft(project.title);
                      setIsRenaming(true);
                    }}
                    className="rounded p-1 text-[#8E96A8] hover:bg-[#191D26] hover:text-[#F4F5F7] transition-colors"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Duplikat proyek"
                    title="Duplikat proyek"
                    onClick={() => {
                      onDuplicateProject(project.project_id);
                      setActiveSceneIndex(0);
                    }}
                    className="rounded p-1 text-[#8E96A8] hover:bg-[#191D26] hover:text-[#F4F5F7] transition-colors"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Hapus proyek"
                    title={
                      allProjects.length <= 1
                        ? "Minimal 1 proyek harus tersisa"
                        : "Hapus proyek"
                    }
                    disabled={allProjects.length <= 1}
                    onClick={() => setConfirmingDelete(true)}
                    className="rounded p-1 text-[#8E96A8] hover:bg-[#191D26] hover:text-red-400 disabled:opacity-30 transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>
          <div className="flex items-center justify-between text-[11px] pt-1 border-t border-[#1E222B]">
            <span className="text-[#8E96A8]">Export {activeAspect}</span>
            <span
              className={`font-medium ${
                freshnessState === "up_to_date"
                  ? "text-emerald-400"
                  : freshnessState === "stale"
                    ? "text-[#F59E0B]"
                    : "text-[#9BA3B4]"
              }`}
            >
              {freshnessState === "up_to_date"
                ? "Sinkron"
                : freshnessState === "stale"
                  ? "Perlu re-render"
                  : "Belum dirender"}
            </span>
          </div>
        </div>

        {/* Scene List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2 max-h-[320px] lg:max-h-[calc(100vh-260px)]">
          {project.scenes.map((sc, idx) => {
            const isSelected = idx === safeIdx;
            const uploadedThumb = localMedia.sceneVisuals[sc.id];
            const isVideoThumb = uploadedThumb?.kind === "video";
            const thumb = uploadedThumb?.url ?? sc.visual.image_url;
            const showThumb = Boolean(!isVideoThumb && thumb && !failedThumbs[thumb]);
            return (
              <div
                key={sc.id}
                onClick={() => setActiveSceneIndex(idx)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setActiveSceneIndex(idx);
                  }
                }}
                className={`group flex cursor-pointer gap-2.5 rounded-lg border p-2.5 transition-colors ${
                  isSelected
                    ? "border-[#F59E0B]/70 bg-[#191D26]"
                    : "border-[#222630] bg-[#13151B] hover:border-[#343A4A]"
                }`}
              >
                <div className="h-16 w-11 shrink-0 overflow-hidden rounded border border-[#2A2E3A] bg-[#0B0C10]">
                  {isVideoThumb && thumb ? (
                    <video
                      src={thumb}
                      muted
                      playsInline
                      preload="metadata"
                      className="h-full w-full object-cover"
                    />
                  ) : showThumb && thumb ? (
                    <img
                      src={thumb}
                      alt={sc.beat}
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setFailedThumbs((prev) => ({ ...prev, [thumb]: true }))
                      }
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center font-mono text-[10px] text-[#646D82]">
                      {String(idx + 1).padStart(2, "0")}
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate text-xs font-semibold text-[#F4F5F7]">
                      {String(idx + 1).padStart(2, "0")}. {sc.beat}
                    </span>
                    <span className="font-mono text-[10px] tabular-nums text-[#8E96A8] shrink-0">
                      {sc.duration_sec}s
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-[#9BA3B4]">
                    {sc.narration.text}
                  </p>
                  <div className="mt-1.5 flex items-center justify-between">
                    <span
                      className={`text-[10px] font-medium ${
                        sc.asset_status === "ready"
                          ? "text-emerald-400"
                          : "text-[#F59E0B]"
                      }`}
                    >
                      {sc.asset_status === "ready" ? "Siap" : "Perlu aset"}
                    </span>
                    <div
                      className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        aria-label="Naikkan adegan"
                        disabled={idx === 0}
                        onClick={() => handleMoveScene(idx, -1)}
                        className="rounded p-0.5 text-[#8E96A8] hover:text-[#F4F5F7] disabled:opacity-30"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        aria-label="Turunkan adegan"
                        disabled={idx === project.scenes.length - 1}
                        onClick={() => handleMoveScene(idx, 1)}
                        className="rounded p-0.5 text-[#8E96A8] hover:text-[#F4F5F7] disabled:opacity-30"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        aria-label="Duplikat adegan"
                        onClick={() => handleDuplicateScene(idx)}
                        className="rounded p-0.5 text-[#8E96A8] hover:text-[#F4F5F7]"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        aria-label="Hapus adegan"
                        disabled={project.scenes.length <= 1}
                        onClick={() => handleDeleteScene(idx)}
                        className="rounded p-0.5 text-[#8E96A8] hover:text-red-400 disabled:opacity-30"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="border-t border-[#262A34] p-3">
          <button
            type="button"
            onClick={handleAddScene}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-[#343A4A] py-2 text-xs font-medium text-[#C5CCD8] hover:border-[#F59E0B] hover:text-[#FCD34D] transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            Tambah Adegan
          </button>
        </div>
      </aside>

      {/* Center Stage: Live Preview Canvas */}
      <main className="flex-1 bg-[#0C0D10] min-w-0">
        <PreviewStage
          project={project}
          localMedia={localMedia}
          activeSceneIndex={safeIdx}
          onSelectSceneIndex={setActiveSceneIndex}
          aspect={activeAspect}
          onChangeAspect={handleChangeAspect}
        />
      </main>

      {/* Right Inspector: Scene Editor & Export Actions */}
      <aside className="flex w-full shrink-0 flex-col border-t border-[#262A34] bg-[#101217] lg:w-[340px] lg:border-l lg:border-t-0">
        {activeScene && (
          <div className="flex-1 overflow-y-auto p-5 space-y-5 lg:max-h-[calc(100vh-185px)]">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-[#F4F5F7]">
                Detail Adegan {String(safeIdx + 1).padStart(2, "0")}
              </h2>
              <span className="font-mono text-[11px] tabular-nums text-[#7C8598]">
                {activeScene.render_hash}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs text-[#9BA3B4]">Beat Cerita</label>
                <input
                  type="text"
                  value={activeScene.beat}
                  onChange={(e) =>
                    mutateScene(activeScene.id, (sc) => ({
                      ...sc,
                      beat: e.target.value,
                    }))
                  }
                  className="w-full rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-2.5 py-1.5 text-xs text-[#F4F5F7] focus:border-[#F59E0B] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-[#9BA3B4]">
                  Durasi ({activeScene.duration_sec}s)
                </label>
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="range"
                    min={2}
                    max={20}
                    step={1}
                    value={activeScene.duration_sec}
                    onChange={(e) =>
                      mutateScene(activeScene.id, (sc) => ({
                        ...sc,
                        duration_sec: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-[#F59E0B]"
                  />
                </div>
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-xs">
                <label className="text-[#9BA3B4]">Naskah Voiceover</label>
                <span className="text-[11px] text-[#7C8598] tabular-nums">
                  {wordCount} kata · saran {suggestedSec}s
                </span>
              </div>
              <textarea
                rows={4}
                value={activeScene.narration.text}
                onChange={(e) =>
                  mutateScene(activeScene.id, (sc) => ({
                    ...sc,
                    narration: { ...sc.narration, text: e.target.value },
                  }))
                }
                className="w-full rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-3 py-2 text-xs leading-relaxed text-[#F4F5F7] focus:border-[#F59E0B] focus:outline-none"
              />
            </div>

            {/* Local Media Upload: Image / Short Video + Optional VO Audio */}
            <div className="space-y-2 rounded-lg border border-[#222630] bg-[#13151A] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-[#E5E7EB]">
                  <ImageIcon className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                  <span className="truncate">
                    {localMedia.sceneVisuals[activeScene.id]
                      ? localMedia.sceneVisuals[activeScene.id].name
                      : "Visual Adegan (Lokal)"}
                  </span>
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <input
                    ref={visualInputRef}
                    type="file"
                    accept="image/*,video/mp4,video/webm,video/quicktime"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0] ?? null;
                      if (file) onSetSceneVisual(activeScene.id, file);
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => visualInputRef.current?.click()}
                    className="flex items-center gap-1 rounded border border-[#2A2E3A] bg-[#0C0D10] px-2 py-1 text-[10px] font-medium text-[#E5E7EB] hover:border-[#F59E0B]/60 whitespace-nowrap"
                  >
                    <Upload className="h-3 w-3" />
                    {localMedia.sceneVisuals[activeScene.id] ? "Ganti" : "Upload"}
                  </button>
                  {localMedia.sceneVisuals[activeScene.id] && (
                    <button
                      type="button"
                      aria-label="Hapus visual lokal"
                      onClick={() => onSetSceneVisual(activeScene.id, null)}
                      className="rounded p-1 text-[#8E96A8] hover:text-red-400"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
              {localMedia.sceneVisuals[activeScene.id] && (
                <p className="font-mono text-[10px] tabular-nums text-[#7C8598]">
                  {localMedia.sceneVisuals[activeScene.id].kind === "video"
                    ? "Video klip"
                    : "Gambar"}{" "}
                  · {formatFileSize(localMedia.sceneVisuals[activeScene.id].sizeBytes)}
                </p>
              )}

              <div className="flex items-center justify-between gap-2 border-t border-[#1E222B] pt-2">
                <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-[#E5E7EB]">
                  <Mic className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                  <span className="truncate">
                    {localMedia.sceneAudios[activeScene.id]
                      ? localMedia.sceneAudios[activeScene.id].name
                      : "Audio Voiceover (Opsional)"}
                  </span>
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <input
                    ref={audioInputRef}
                    type="file"
                    accept="audio/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0] ?? null;
                      if (file) onSetSceneAudio(activeScene.id, file);
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => audioInputRef.current?.click()}
                    className="flex items-center gap-1 rounded border border-[#2A2E3A] bg-[#0C0D10] px-2 py-1 text-[10px] font-medium text-[#E5E7EB] hover:border-[#F59E0B]/60 whitespace-nowrap"
                  >
                    <Upload className="h-3 w-3" />
                    {localMedia.sceneAudios[activeScene.id] ? "Ganti" : "Upload"}
                  </button>
                  {localMedia.sceneAudios[activeScene.id] && (
                    <button
                      type="button"
                      aria-label="Hapus audio voiceover"
                      onClick={() => onSetSceneAudio(activeScene.id, null)}
                      className="rounded p-1 text-[#8E96A8] hover:text-red-400"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
              <p className="text-[10px] text-[#7C8598]">
                File lokal aktif di sesi ini dan otomatis dicampur saat ekspor video.
              </p>
            </div>

            <div>
              <label className="mb-1 block text-xs text-[#9BA3B4]">
                Visual Prompt (Bahasa Inggris)
              </label>
              <textarea
                rows={3}
                value={activeScene.visual.prompt}
                onChange={(e) =>
                  mutateScene(activeScene.id, (sc) => ({
                    ...sc,
                    visual: { ...sc.visual, prompt: e.target.value },
                  }))
                }
                className="w-full rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-3 py-2 text-xs leading-relaxed text-[#E5E7EB] focus:border-[#F59E0B] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs text-[#9BA3B4]">Mode Visual</label>
                <select
                  value={activeScene.visual.mode}
                  onChange={(e) =>
                    mutateScene(activeScene.id, (sc) => ({
                      ...sc,
                      visual: {
                        ...sc.visual,
                        mode: e.target.value as VisualMode,
                      },
                    }))
                  }
                  className="w-full rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-2.5 py-1.5 text-xs text-[#F4F5F7] focus:border-[#F59E0B] focus:outline-none"
                >
                  <option value="ken_burns">Ken Burns (Hemat)</option>
                  <option value="video_clip">Video Klip AI</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-[#9BA3B4]">Gerak Kamera</label>
                <select
                  value={activeScene.visual.motion}
                  onChange={(e) =>
                    mutateScene(activeScene.id, (sc) => ({
                      ...sc,
                      visual: {
                        ...sc.visual,
                        motion: e.target.value as MotionType,
                      },
                    }))
                  }
                  className="w-full rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-2.5 py-1.5 text-xs text-[#F4F5F7] focus:border-[#F59E0B] focus:outline-none"
                >
                  {MOTION_OPTIONS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs text-[#9BA3B4]">Catatan SFX</label>
              <input
                type="text"
                value={activeScene.sfx_cue}
                onChange={(e) =>
                  mutateScene(activeScene.id, (sc) => ({
                    ...sc,
                    sfx_cue: e.target.value,
                  }))
                }
                className="w-full rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-3 py-1.5 text-xs text-[#F4F5F7] focus:border-[#F59E0B] focus:outline-none"
              />
            </div>

            {/* Character Links */}
            {project.characters.length > 0 && (
              <div>
                <p className="mb-2 text-xs text-[#9BA3B4]">Karakter di Adegan Ini</p>
                <div className="flex flex-wrap gap-1.5">
                  {project.characters.map((ch) => {
                    const active = activeScene.visual.character_ids.includes(ch.id);
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => handleToggleCharacter(ch.id)}
                        className={`flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                          active
                            ? "border-[#F59E0B]/50 bg-[#F59E0B]/15 text-[#FCD34D]"
                            : "border-[#2A2E3A] text-[#8E96A8] hover:text-[#F4F5F7]"
                        }`}
                      >
                        {ch.locked && <Lock className="h-3 w-3" />}
                        {ch.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Karaoke Subtitle Style Controls (synced to Preview, Video Export & .ass) */}
            {(() => {
              const preset = project.export_presets.presets[activeAspect];
              const subStyle = getResolvedSubtitleStyle(preset, activeAspect);
              const patchPreset = (patch: Partial<ExportPreset>) => {
                onUpdateProject((prev) => ({
                  ...prev,
                  export_presets: {
                    ...prev.export_presets,
                    presets: {
                      ...prev.export_presets.presets,
                      [activeAspect]: {
                        ...prev.export_presets.presets[activeAspect],
                        ...patch,
                      },
                    },
                  },
                }));
              };
              return (
                <div className="border-t border-[#222630] pt-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#E5E7EB]">
                      Gaya Subtitle ({activeAspect})
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        patchPreset({
                          subtitle_highlight_hex: "#F59E0B",
                          subtitle_text_hex: "#FFFFFF",
                          subtitle_scale: 1,
                          subtitle_bottom_pct: activeAspect === "9:16" ? 23 : 10,
                        })
                      }
                      className="text-[10px] text-[#8E96A8] hover:text-[#F4F5F7]"
                    >
                      Reset
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-[#9BA3B4]">
                      <span>Warna Highlight</span>
                      <span className="font-mono text-[10px] text-[#C5CCD8]">
                        {subStyle.highlightHex.toUpperCase()}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {HIGHLIGHT_SWATCHES.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          aria-label={`Highlight ${hex}`}
                          onClick={() => patchPreset({ subtitle_highlight_hex: hex })}
                          className={`h-5 w-5 rounded-full border transition-transform ${
                            subStyle.highlightHex.toLowerCase() === hex.toLowerCase()
                              ? "border-white scale-110"
                              : "border-[#343A4A]"
                          }`}
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                      <input
                        type="color"
                        aria-label="Pilih warna highlight kustom"
                        value={subStyle.highlightHex}
                        onChange={(e) =>
                          patchPreset({ subtitle_highlight_hex: e.target.value })
                        }
                        className="ml-auto h-5 w-7 cursor-pointer rounded border border-[#2A2E3A] bg-transparent p-0"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-[#9BA3B4]">
                      <span>Warna Teks Utama</span>
                      <span className="font-mono text-[10px] text-[#C5CCD8]">
                        {subStyle.textHex.toUpperCase()}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {TEXT_SWATCHES.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          aria-label={`Teks ${hex}`}
                          onClick={() => patchPreset({ subtitle_text_hex: hex })}
                          className={`h-5 w-5 rounded-full border transition-transform ${
                            subStyle.textHex.toLowerCase() === hex.toLowerCase()
                              ? "border-[#F59E0B] scale-110"
                              : "border-[#343A4A]"
                          }`}
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                      <input
                        type="color"
                        aria-label="Pilih warna teks kustom"
                        value={subStyle.textHex}
                        onChange={(e) =>
                          patchPreset({ subtitle_text_hex: e.target.value })
                        }
                        className="ml-auto h-5 w-7 cursor-pointer rounded border border-[#2A2E3A] bg-transparent p-0"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="mb-1 flex items-center justify-between text-[11px] text-[#9BA3B4]">
                        <span>Ukuran</span>
                        <span className="font-mono text-[10px] tabular-nums text-[#C5CCD8]">
                          {Math.round(subStyle.scale * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.7}
                        max={1.5}
                        step={0.05}
                        aria-label="Ukuran subtitle"
                        value={subStyle.scale}
                        onChange={(e) =>
                          patchPreset({ subtitle_scale: Number(e.target.value) })
                        }
                        className="w-full accent-[#F59E0B]"
                      />
                    </div>
                    <div>
                      <div className="mb-1 flex items-center justify-between text-[11px] text-[#9BA3B4]">
                        <span>Posisi Bawah</span>
                        <span className="font-mono text-[10px] tabular-nums text-[#C5CCD8]">
                          {Math.round(subStyle.bottomPct)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={5}
                        max={48}
                        step={1}
                        aria-label="Posisi vertikal subtitle dari bawah"
                        value={subStyle.bottomPct}
                        onChange={(e) =>
                          patchPreset({ subtitle_bottom_pct: Number(e.target.value) })
                        }
                        className="w-full accent-[#F59E0B]"
                      />
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Refine Scene with Gemini */}
            <div className="border-t border-[#222630] pt-4 space-y-2.5">
              <label className="block text-xs font-medium text-[#E5E7EB]">
                Perhalus Adegan (Gemini)
              </label>
              <input
                type="text"
                value={refineInstruction}
                onChange={(e) => setRefineInstruction(e.target.value)}
                placeholder="Mis. buat kalimat pembuka lebih dramatis"
                className="w-full rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-3 py-1.5 text-xs text-[#F4F5F7] focus:border-[#F59E0B] focus:outline-none"
              />
              {refineError && (
                <p className="text-[11px] leading-snug text-red-400">{refineError}</p>
              )}
              <button
                type="button"
                onClick={handleRefineWithGemini}
                disabled={isRefining || !refineInstruction.trim()}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#343A4A] bg-[#191D26] py-2 text-xs font-medium text-[#F4F5F7] hover:border-[#F59E0B]/60 hover:text-[#FCD34D] disabled:opacity-45 transition-colors"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isRefining ? "animate-spin" : ""}`}
                />
                {isRefining ? "Memperhalus..." : "Terapkan Revisi Gemini"}
              </button>
            </div>
          </div>
        )}

        {/* Export Snapshot Footer inside Inspector */}
        <div className="border-t border-[#262A34] bg-[#0E1015] p-4 space-y-2.5">
          <div className="flex items-center justify-between text-[11px] text-[#8E96A8]">
            <span>Manifest {activeAspect}</span>
            <span className="font-mono tabular-nums text-[#C5CCD8]">
              {currentManifest}
            </span>
          </div>
          <div className="flex items-center justify-between text-[11px] text-[#8E96A8]">
            <span>Aset perlu dibuat</span>
            <span className="font-mono tabular-nums text-[#F4F5F7]">
              {pendingCount} / {project.scenes.length} adegan
            </span>
          </div>
          <RenderProgressPanel
            project={project}
            localMedia={localMedia}
            aspect={activeAspect}
            manifestHash={currentManifest}
            onSetBgm={onSetBgm}
            onSetBgmVolume={onSetBgmVolume}
            onRenderCompleted={(doneAspect, doneManifest) => {
              onUpdateProject((prev) => ({
                ...prev,
                last_rendered_manifest: {
                  ...prev.last_rendered_manifest,
                  [doneAspect]: doneManifest,
                },
                scenes: prev.scenes.map((s) => ({ ...s, asset_status: "ready" })),
              }));
            }}
          />
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={() =>
                triggerFileDownload(
                  `${project.project_id}_${activeAspect.replace(":", "x")}.ass`,
                  generateAssFromProject(project, activeAspect)
                )
              }
              className="flex items-center justify-center gap-1.5 rounded-lg border border-[#2A2E3A] py-2 text-xs font-medium text-[#E5E7EB] hover:bg-[#191D26] transition-colors whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Unduh .ass
            </button>
            <button
              type="button"
              onClick={handleMarkRendered}
              className="flex items-center justify-center gap-1.5 rounded-lg bg-[#242936] py-2 text-xs font-medium text-[#F4F5F7] hover:bg-[#31384A] transition-colors whitespace-nowrap"
            >
              <Check className="h-3.5 w-3.5 text-[#F59E0B]" />
              {justMarkedRendered ? "Tersimpan" : "Tandai Sinkron"}
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}

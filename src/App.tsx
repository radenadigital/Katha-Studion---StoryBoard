/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from "react";
import StoryboardWorkspace from "./components/StoryboardWorkspace.tsx";
import CharacterBibleView from "./components/CharacterBibleView.tsx";
import DistributionView from "./components/DistributionView.tsx";
import NewStoryModal from "./components/NewStoryModal.tsx";
import { createStarterProject } from "./lib/demoProject.ts";
import {
  createEmptyProjectLocalMedia,
  createLocalMediaEntry,
  revokeMediaEntry,
  revokeProjectLocalMedia,
  type LocalMediaKind,
  type ProjectLocalMedia,
} from "./lib/localMediaStore.ts";
import {
  ProjectV1Schema,
  computeSceneRenderHash,
  type ProjectV1,
} from "./shared/schema.ts";

type StudioTab = "storyboard" | "characters" | "distribution";

interface ProjectHistory {
  past: ProjectV1[];
  future: ProjectV1[];
}

const MAX_HISTORY_STEPS = 30;
const COALESCE_WINDOW_MS = 450;

const STORAGE_PROJECTS_KEY = "katha_studio_projects_v1";
const STORAGE_ACTIVE_KEY = "katha_studio_active_project_v1";

function loadInitialProjects(): ProjectV1[] {
  try {
    const raw = localStorage.getItem(STORAGE_PROJECTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const valid: ProjectV1[] = [];
        for (const item of parsed) {
          const normalizedItem =
            item && typeof item === "object" && "style_bible" in item && !("visual_guide" in item)
              ? (() => {
                  const { style_bible, ...rest } = item as Record<string, unknown>;
                  return { ...rest, visual_guide: style_bible };
                })()
              : item;
          const check = ProjectV1Schema.safeParse(normalizedItem);
          if (check.success) valid.push(check.data);
        }
        if (valid.length > 0) return valid;
      }
    }
  } catch {
    // Fallback to starter project
  }
  return [createStarterProject()];
}

const NAV_TABS: Array<{ id: StudioTab; label: string }> = [
  { id: "storyboard", label: "Storyboard" },
  { id: "characters", label: "Karakter" },
  { id: "distribution", label: "Distribusi" },
];

export default function App() {
  const [projects, setProjects] = useState<ProjectV1[]>(loadInitialProjects);
  const [activeProjectId, setActiveProjectId] = useState<string>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_ACTIVE_KEY);
      if (stored) return stored;
    } catch {
      // Ignore
    }
    return projects[0]?.project_id ?? "";
  });
  const [activeTab, setActiveTab] = useState<StudioTab>("storyboard");
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [historyByProject, setHistoryByProject] = useState<Record<string, ProjectHistory>>({});
  const [localMediaByProject, setLocalMediaByProject] = useState<
    Record<string, ProjectLocalMedia>
  >({});

  const lastEditMetaRef = useRef<{ projectId: string; at: number } | null>(null);
  const projectsRef = useRef<ProjectV1[]>(projects);
  const localMediaRef = useRef<Record<string, ProjectLocalMedia>>(localMediaByProject);
  projectsRef.current = projects;
  localMediaRef.current = localMediaByProject;

  const activeProject =
    projects.find((p) => p.project_id === activeProjectId) ?? projects[0];
  const activeHistory = historyByProject[activeProject.project_id] ?? {
    past: [],
    future: [],
  };
  const activeLocalMedia =
    localMediaByProject[activeProject.project_id] ?? createEmptyProjectLocalMedia();

  useEffect(() => {
    return () => {
      Object.values(localMediaRef.current).forEach(revokeProjectLocalMedia);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PROJECTS_KEY, JSON.stringify(projects));
    } catch {
      // Quota exceeded or restricted storage
    }
  }, [projects]);

  useEffect(() => {
    if (!activeProject) return;
    try {
      localStorage.setItem(STORAGE_ACTIVE_KEY, activeProject.project_id);
    } catch {
      // Ignore
    }
  }, [activeProject]);

  const handleUpdateProject = useCallback(
    (updater: (prev: ProjectV1) => ProjectV1) => {
      const targetId = activeProject.project_id;
      const current = projectsRef.current.find((p) => p.project_id === targetId);
      if (!current) return;

      const now = Date.now();
      const prevMeta = lastEditMetaRef.current;
      const shouldPushSnapshot =
        !prevMeta ||
        prevMeta.projectId !== targetId ||
        now - prevMeta.at > COALESCE_WINDOW_MS;
      lastEditMetaRef.current = { projectId: targetId, at: now };

      const next = updater(current);
      const rehashedScenes = next.scenes.map((sc) => {
        const newHash = computeSceneRenderHash(next, sc);
        if (newHash !== sc.render_hash) {
          return { ...sc, render_hash: newHash, asset_status: "pending" as const };
        }
        return sc;
      });
      const updatedProject: ProjectV1 = {
        ...next,
        scenes: rehashedScenes,
        updated_at: new Date().toISOString(),
      };

      if (shouldPushSnapshot) {
        setHistoryByProject((histMap) => {
          const entry = histMap[targetId] ?? { past: [], future: [] };
          return {
            ...histMap,
            [targetId]: {
              past: [...entry.past.slice(-(MAX_HISTORY_STEPS - 1)), current],
              future: [],
            },
          };
        });
      }

      setProjects((prevList) =>
        prevList.map((p) => (p.project_id === targetId ? updatedProject : p))
      );
    },
    [activeProject.project_id]
  );

  const handleSetSceneVisual = useCallback(
    (sceneId: string, file: File | null) => {
      const targetId = activeProject.project_id;
      setLocalMediaByProject((prevMap) => {
        const existing = prevMap[targetId] ?? createEmptyProjectLocalMedia();
        revokeMediaEntry(existing.sceneVisuals[sceneId]);
        const nextVisuals = { ...existing.sceneVisuals };
        if (file) {
          const kind: LocalMediaKind = file.type.startsWith("video/") ? "video" : "image";
          nextVisuals[sceneId] = createLocalMediaEntry(file, kind);
        } else {
          delete nextVisuals[sceneId];
        }
        return {
          ...prevMap,
          [targetId]: { ...existing, sceneVisuals: nextVisuals },
        };
      });

      if (file) {
        const isVideo = file.type.startsWith("video/");
        handleUpdateProject((prev) => ({
          ...prev,
          scenes: prev.scenes.map((sc) =>
            sc.id === sceneId
              ? {
                  ...sc,
                  visual: {
                    ...sc.visual,
                    mode: isVideo ? "video_clip" : "ken_burns",
                  },
                  asset_status: "ready" as const,
                }
              : sc
          ),
        }));
      }
    },
    [activeProject.project_id, handleUpdateProject]
  );

  const handleSetSceneAudio = useCallback(
    (sceneId: string, file: File | null) => {
      const targetId = activeProject.project_id;
      setLocalMediaByProject((prevMap) => {
        const existing = prevMap[targetId] ?? createEmptyProjectLocalMedia();
        revokeMediaEntry(existing.sceneAudios[sceneId]);
        const nextAudios = { ...existing.sceneAudios };
        if (file) {
          nextAudios[sceneId] = createLocalMediaEntry(file, "audio");
        } else {
          delete nextAudios[sceneId];
        }
        return {
          ...prevMap,
          [targetId]: { ...existing, sceneAudios: nextAudios },
        };
      });
    },
    [activeProject.project_id]
  );

  const handleSetBgm = useCallback(
    (file: File | null) => {
      const targetId = activeProject.project_id;
      setLocalMediaByProject((prevMap) => {
        const existing = prevMap[targetId] ?? createEmptyProjectLocalMedia();
        revokeMediaEntry(existing.bgm);
        return {
          ...prevMap,
          [targetId]: {
            ...existing,
            bgm: file ? createLocalMediaEntry(file, "audio") : null,
          },
        };
      });
    },
    [activeProject.project_id]
  );

  const handleSetBgmVolume = useCallback(
    (volume: number) => {
      const targetId = activeProject.project_id;
      const clamped = Math.min(1, Math.max(0, volume));
      setLocalMediaByProject((prevMap) => {
        const existing = prevMap[targetId] ?? createEmptyProjectLocalMedia();
        return {
          ...prevMap,
          [targetId]: { ...existing, bgmVolume: clamped },
        };
      });
    },
    [activeProject.project_id]
  );

  const handleUndo = useCallback(() => {
    const targetId = activeProject.project_id;
    const entry = historyByProject[targetId];
    if (!entry || entry.past.length === 0) return;

    const previous = entry.past[entry.past.length - 1];
    lastEditMetaRef.current = null;
    setHistoryByProject((histMap) => {
      const cur = histMap[targetId] ?? { past: [], future: [] };
      if (cur.past.length === 0) return histMap;
      return {
        ...histMap,
        [targetId]: {
          past: cur.past.slice(0, -1),
          future: [activeProject, ...cur.future].slice(0, MAX_HISTORY_STEPS),
        },
      };
    });
    setProjects((prevList) =>
      prevList.map((p) => (p.project_id === targetId ? previous : p))
    );
  }, [activeProject, historyByProject]);

  const handleRedo = useCallback(() => {
    const targetId = activeProject.project_id;
    const entry = historyByProject[targetId];
    if (!entry || entry.future.length === 0) return;

    const restored = entry.future[0];
    lastEditMetaRef.current = null;
    setHistoryByProject((histMap) => {
      const cur = histMap[targetId] ?? { past: [], future: [] };
      if (cur.future.length === 0) return histMap;
      return {
        ...histMap,
        [targetId]: {
          past: [...cur.past.slice(-(MAX_HISTORY_STEPS - 1)), activeProject],
          future: cur.future.slice(1),
        },
      };
    });
    setProjects((prevList) =>
      prevList.map((p) => (p.project_id === targetId ? restored : p))
    );
  }, [activeProject, historyByProject]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeTab !== "storyboard" && activeTab !== "characters") return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((key === "z" && e.shiftKey) || (e.ctrlKey && key === "y")) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTab, handleUndo, handleRedo]);

  const handleDuplicateProject = (projectId: string) => {
    const src = projects.find((p) => p.project_id === projectId);
    if (!src) return;
    const suffix = Date.now().toString(36).slice(-4);
    const clone: ProjectV1 = {
      ...src,
      project_id: `${src.project_id}_copy_${suffix}`,
      title: `${src.title} (Salinan)`,
      last_rendered_manifest: { "9:16": null, "16:9": null },
      scenes: src.scenes.map((sc) => ({ ...sc, asset_status: "pending" as const })),
      updated_at: new Date().toISOString(),
    };
    setProjects((prevList) => {
      const idx = prevList.findIndex((p) => p.project_id === projectId);
      if (idx === -1) return [clone, ...prevList];
      const next = [...prevList];
      next.splice(idx + 1, 0, clone);
      return next;
    });
    setActiveProjectId(clone.project_id);
  };

  const handleDeleteProject = (projectId: string) => {
    if (projects.length <= 1) return;
    const remaining = projects.filter((p) => p.project_id !== projectId);
    if (remaining.length === 0) return;
    setProjects(remaining);
    setHistoryByProject((histMap) => {
      const next = { ...histMap };
      delete next[projectId];
      return next;
    });
    setLocalMediaByProject((mediaMap) => {
      revokeProjectLocalMedia(mediaMap[projectId]);
      const next = { ...mediaMap };
      delete next[projectId];
      return next;
    });
    if (activeProject.project_id === projectId) {
      setActiveProjectId(remaining[0].project_id);
    }
  };

  const handleReplaceProject = (next: ProjectV1) => {
    lastEditMetaRef.current = null;
    setProjects((prevList) => {
      const exists = prevList.some((p) => p.project_id === next.project_id);
      if (exists) {
        return prevList.map((p) => (p.project_id === next.project_id ? next : p));
      }
      return [next, ...prevList];
    });
    setActiveProjectId(next.project_id);
    setActiveTab("storyboard");
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#0C0D10] text-[#F4F5F7]">
      {/* Strict 3-Zone Top Bar */}
      <header className="sticky top-0 z-40 flex h-[57px] items-center justify-between gap-8 border-b border-[#262A34] bg-[#0C0D10]/95 px-6 backdrop-blur-md">
        <button
          type="button"
          onClick={() => setActiveTab("storyboard")}
          className="flex flex-col items-start text-left leading-none whitespace-nowrap shrink-0"
        >
          <span className="font-display text-[15px] font-bold tracking-tight text-[#F4F5F7]">
            Skena Studio
          </span>
          <span className="mt-1 text-[10px] font-medium tracking-wide text-[#8E96A8]">
            Dari naskah ke video siap tayang
          </span>
        </button>

        <nav className="flex items-center gap-6 overflow-x-auto text-sm font-medium">
          {NAV_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`relative py-4 text-[13px] whitespace-nowrap shrink-0 transition-colors ${
                activeTab === tab.id
                  ? "text-[#F4F5F7]"
                  : "text-[#8E96A8] hover:text-[#E5E7EB]"
              }`}
            >
              {tab.label}
              {activeTab === tab.id && (
                <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#F59E0B]" />
              )}
            </button>
          ))}
        </nav>

        <button
          type="button"
          onClick={() => setIsNewModalOpen(true)}
          className="rounded-lg bg-[#F59E0B] px-4 py-2 text-xs font-semibold text-[#0C0D10] hover:bg-[#FBBF24] transition-colors whitespace-nowrap shrink-0"
        >
          Buat Cerita Baru
        </button>
      </header>

      {/* Active Studio View */}
      <div className="flex-1">
        {activeTab === "storyboard" && (
          <StoryboardWorkspace
            project={activeProject}
            allProjects={projects}
            localMedia={activeLocalMedia}
            onSetSceneVisual={handleSetSceneVisual}
            onSetSceneAudio={handleSetSceneAudio}
            onSetBgm={handleSetBgm}
            onSetBgmVolume={handleSetBgmVolume}
            onSwitchProject={setActiveProjectId}
            onUpdateProject={handleUpdateProject}
            onDuplicateProject={handleDuplicateProject}
            onDeleteProject={handleDeleteProject}
            canUndo={activeHistory.past.length > 0}
            canRedo={activeHistory.future.length > 0}
            onUndo={handleUndo}
            onRedo={handleRedo}
          />
        )}

        {activeTab === "characters" && (
          <CharacterBibleView
            project={activeProject}
            onUpdateProject={handleUpdateProject}
          />
        )}

        {activeTab === "distribution" && (
          <DistributionView
            project={activeProject}
            onUpdateProject={handleUpdateProject}
            onReplaceProject={handleReplaceProject}
          />
        )}
      </div>

      {/* Brand Attribution Footer */}
      <footer className="border-t border-[#1E222B] bg-[#0A0B0E] px-6 py-2.5 text-[11px] text-[#7C8598]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[#8E96A8]">
            Skena Studio · Dari naskah ke video siap tayang
          </span>
          <span>
            Powered By{" "}
            <a
              href="https://mesindigital.web.id"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-[#C5CCD8] hover:text-[#F59E0B] transition-colors"
            >
              Radena Digital (mesindigital.web.id)
            </a>
            <span className="mx-1.5 text-[#3B4252]">|</span>
            <span>Your Alternative Digital Solutions</span>
          </span>
        </div>
      </footer>

      <NewStoryModal
        isOpen={isNewModalOpen}
        onClose={() => setIsNewModalOpen(false)}
        onProjectCreated={handleReplaceProject}
      />
    </div>
  );
}

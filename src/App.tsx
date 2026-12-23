/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from "react";
import StoryboardWorkspace from "./components/StoryboardWorkspace.tsx";
import CharacterBibleView from "./components/CharacterBibleView.tsx";
import DistributionView from "./components/DistributionView.tsx";
import CodeFixesView from "./components/CodeFixesView.tsx";
import NewStoryModal from "./components/NewStoryModal.tsx";
import { createStarterProject } from "./lib/demoProject.ts";
import {
  ProjectV1Schema,
  computeSceneRenderHash,
  type ProjectV1,
} from "./shared/schema.ts";

type StudioTab = "storyboard" | "characters" | "distribution" | "fixes";

interface ProjectHistory {
  past: ProjectV1[];
  future: ProjectV1[];
}

const MAX_HISTORY_STEPS = 30;
const COALESCE_WINDOW_MS = 450;

const STORAGE_PROJECTS_KEY = "katha_studio_projects_v1";
const STORAGE_ACTIVE_KEY = "katha_studio_active_project_v1";
const STORAGE_FIXES_KEY = "katha_studio_checked_fixes_v1";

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

function loadCheckedFixes(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_FIXES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((x) => typeof x === "string");
    }
  } catch {
    // Ignore storage read errors
  }
  return [];
}

const NAV_TABS: Array<{ id: StudioTab; label: string }> = [
  { id: "storyboard", label: "Storyboard" },
  { id: "characters", label: "Karakter" },
  { id: "distribution", label: "Distribusi" },
  { id: "fixes", label: "Perbaikan Kode" },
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
  const [checkedFixIds, setCheckedFixIds] = useState<string[]>(loadCheckedFixes);
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [historyByProject, setHistoryByProject] = useState<Record<string, ProjectHistory>>({});
  const lastEditMetaRef = useRef<{ projectId: string; at: number } | null>(null);
  const projectsRef = useRef<ProjectV1[]>(projects);
  projectsRef.current = projects;

  const activeProject =
    projects.find((p) => p.project_id === activeProjectId) ?? projects[0];
  const activeHistory = historyByProject[activeProject.project_id] ?? {
    past: [],
    future: [],
  };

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

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_FIXES_KEY, JSON.stringify(checkedFixIds));
    } catch {
      // Ignore
    }
  }, [checkedFixIds]);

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

  const handleToggleFix = (id: string) => {
    setCheckedFixIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  return (
    <div className="min-h-screen bg-[#0C0D10] text-[#F4F5F7]">
      {/* Strict 3-Zone Top Bar */}
      <header className="sticky top-0 z-40 flex h-[57px] items-center justify-between gap-8 border-b border-[#262A34] bg-[#0C0D10]/95 px-6 backdrop-blur-md">
        <button
          type="button"
          onClick={() => setActiveTab("storyboard")}
          className="font-display text-base font-bold tracking-tight text-[#F4F5F7] whitespace-nowrap shrink-0"
        >
          Katha Studio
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
      {activeTab === "storyboard" && (
        <StoryboardWorkspace
          project={activeProject}
          allProjects={projects}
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

      {activeTab === "fixes" && (
        <CodeFixesView
          checkedFixIds={checkedFixIds}
          onToggleFix={handleToggleFix}
          onResetProgress={() => setCheckedFixIds([])}
        />
      )}

      <NewStoryModal
        isOpen={isNewModalOpen}
        onClose={() => setIsNewModalOpen(false)}
        onProjectCreated={handleReplaceProject}
      />
    </div>
  );
}

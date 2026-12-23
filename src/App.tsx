/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from "react";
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

  const activeProject =
    projects.find((p) => p.project_id === activeProjectId) ?? projects[0];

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

  const handleUpdateProject = (updater: (prev: ProjectV1) => ProjectV1) => {
    setProjects((prevList) =>
      prevList.map((p) => {
        if (p.project_id !== activeProject.project_id) return p;
        const next = updater(p);
        // Recompute render_hash on scenes whose global style/character references may have changed
        const rehashedScenes = next.scenes.map((sc) => {
          const newHash = computeSceneRenderHash(next, sc);
          if (newHash !== sc.render_hash) {
            return { ...sc, render_hash: newHash, asset_status: "pending" as const };
          }
          return sc;
        });
        return {
          ...next,
          scenes: rehashedScenes,
          updated_at: new Date().toISOString(),
        };
      })
    );
  };

  const handleReplaceProject = (next: ProjectV1) => {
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

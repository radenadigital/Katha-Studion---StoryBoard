import { useState } from "react";
import { Lock, Plus, Trash2, Unlock, User } from "lucide-react";
import type { Character, ProjectV1 } from "../shared/schema.ts";

interface CharacterBibleViewProps {
  project: ProjectV1;
  onUpdateProject: (updater: (prev: ProjectV1) => ProjectV1) => void;
}

export default function CharacterBibleView({
  project,
  onUpdateProject,
}: CharacterBibleViewProps) {
  const [newName, setNewName] = useState("");
  const [newRole, setNewRole] = useState("");
  const [newPrompt, setNewPrompt] = useState("");
  const [failedRefs, setFailedRefs] = useState<Record<string, boolean>>({});

  const handleAddCharacter = () => {
    if (!newName.trim() || !newPrompt.trim()) return;
    const slug =
      newName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_|_$/g, "")
        .slice(0, 20) || `char_${Date.now().toString(36).slice(-4)}`;
    const uniqueId = project.characters.some((c) => c.id === slug)
      ? `${slug}_${Date.now().toString(36).slice(-3)}`
      : slug;

    const char: Character = {
      id: uniqueId,
      name: newName.trim(),
      role: newRole.trim() || "Tokoh",
      anchor_prompt: newPrompt.trim(),
      reference_image_url: null,
      locked: true,
    };

    onUpdateProject((prev) => ({
      ...prev,
      characters: [...prev.characters, char],
    }));
    setNewName("");
    setNewRole("");
    setNewPrompt("");
  };

  const handleUpdateChar = (id: string, patch: Partial<Character>) => {
    onUpdateProject((prev) => ({
      ...prev,
      characters: prev.characters.map((c) =>
        c.id === id ? { ...c, ...patch } : c
      ),
    }));
  };

  const handleDeleteChar = (id: string) => {
    onUpdateProject((prev) => ({
      ...prev,
      characters: prev.characters.filter((c) => c.id !== id),
      scenes: prev.scenes.map((s) => ({
        ...s,
        visual: {
          ...s.visual,
          character_ids: s.visual.character_ids.filter((cid) => cid !== id),
        },
      })),
    }));
  };

  return (
    <div className="mx-auto max-w-[1160px] px-6 py-8 space-y-10">
      {/* Header */}
      <div className="border-b border-[#262A34] pb-6">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-[#F4F5F7]">
          Karakter & Panduan Visual
        </h1>
        <p className="mt-1.5 max-w-[66ch] text-sm text-[#9BA3B4]">
          Setiap perubahan pada gaya visual global atau deskripsi karakter otomatis menghitung ulang{" "}
          <span className="font-mono text-[#E5E7EB]">render_hash</span> adegan yang memakainya agar
          wajah dan nuansa tetap konsisten saat render ulang.
        </p>
      </div>

      {/* Panduan Gaya & Audio Bed */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <section className="space-y-4">
          <h2 className="font-display text-base font-semibold text-[#F4F5F7]">
            Panduan Gaya Global
          </h2>
          <div className="space-y-4 rounded-xl border border-[#262A34] bg-[#13151A] p-5">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#9BA3B4]">
                Gaya Visual Utama
              </label>
              <textarea
                rows={3}
                value={project.visual_guide.art_style}
                onChange={(e) =>
                  onUpdateProject((prev) => ({
                    ...prev,
                    visual_guide: { ...prev.visual_guide, art_style: e.target.value },
                  }))
                }
                className="w-full rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-3 py-2 text-sm text-[#F4F5F7] focus:border-[#F59E0B] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#9BA3B4]">
                Palet Warna
              </label>
              <input
                type="text"
                value={project.visual_guide.color_palette}
                onChange={(e) =>
                  onUpdateProject((prev) => ({
                    ...prev,
                    visual_guide: { ...prev.visual_guide, color_palette: e.target.value },
                  }))
                }
                className="w-full rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-3 py-2 text-sm text-[#F4F5F7] focus:border-[#F59E0B] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#9BA3B4]">
                Bahasa Kamera & Lensa
              </label>
              <input
                type="text"
                value={project.visual_guide.camera_language}
                onChange={(e) =>
                  onUpdateProject((prev) => ({
                    ...prev,
                    visual_guide: { ...prev.visual_guide, camera_language: e.target.value },
                  }))
                }
                className="w-full rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-3 py-2 text-sm text-[#F4F5F7] focus:border-[#F59E0B] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#9BA3B4]">
                Negative Prompt
              </label>
              <input
                type="text"
                value={project.visual_guide.negative_prompt}
                onChange={(e) =>
                  onUpdateProject((prev) => ({
                    ...prev,
                    visual_guide: { ...prev.visual_guide, negative_prompt: e.target.value },
                  }))
                }
                className="w-full rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-3 py-2 text-sm text-[#F4F5F7] focus:border-[#F59E0B] focus:outline-none"
              />
            </div>
          </div>
        </section>

        <section className="space-y-4">
          <h2 className="font-display text-base font-semibold text-[#F4F5F7]">
            Audio Bed & Preset Export
          </h2>
          <div className="space-y-4 rounded-xl border border-[#262A34] bg-[#13151A] p-5">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#9BA3B4]">
                Suasana Musik Latar (BGM)
              </label>
              <input
                type="text"
                value={project.audio_bed.bgm_mood}
                onChange={(e) =>
                  onUpdateProject((prev) => ({
                    ...prev,
                    audio_bed: { ...prev.audio_bed, bgm_mood: e.target.value },
                  }))
                }
                className="w-full rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-3 py-2 text-sm text-[#F4F5F7] focus:border-[#F59E0B] focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#9BA3B4]">
                  Object Key BGM (R2/MinIO)
                </label>
                <input
                  type="text"
                  value={project.audio_bed.bgm_key}
                  onChange={(e) =>
                    onUpdateProject((prev) => ({
                      ...prev,
                      audio_bed: { ...prev.audio_bed, bgm_key: e.target.value },
                    }))
                  }
                  className="w-full rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-3 py-2 font-mono text-xs text-[#F4F5F7] focus:border-[#F59E0B] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#9BA3B4]">
                  Volume Ducking BGM (dB)
                </label>
                <input
                  type="number"
                  min={-30}
                  max={-6}
                  value={project.audio_bed.ducking_db}
                  onChange={(e) =>
                    onUpdateProject((prev) => ({
                      ...prev,
                      audio_bed: {
                        ...prev.audio_bed,
                        ducking_db: Number(e.target.value) || -16,
                      },
                    }))
                  }
                  className="w-full rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-3 py-2 font-mono text-xs tabular-nums text-[#F4F5F7] focus:border-[#F59E0B] focus:outline-none"
                />
              </div>
            </div>

            <div className="border-t border-[#222630] pt-4">
              <div className="grid grid-cols-2 gap-4">
                {(["9:16", "16:9"] as const).map((ratio) => {
                  const preset = project.export_presets.presets[ratio];
                  return (
                    <div key={ratio} className="space-y-2.5">
                      <p className="text-xs font-semibold text-[#E5E7EB]">
                        Preset {ratio}
                      </p>
                      <div className="flex items-center justify-between gap-2 text-xs text-[#9BA3B4]">
                        <span>FPS</span>
                        <select
                          value={preset.fps}
                          onChange={(e) =>
                            onUpdateProject((prev) => ({
                              ...prev,
                              export_presets: {
                                ...prev.export_presets,
                                presets: {
                                  ...prev.export_presets.presets,
                                  [ratio]: {
                                    ...prev.export_presets.presets[ratio],
                                    fps: Number(e.target.value),
                                  },
                                },
                              },
                            }))
                          }
                          className="rounded border border-[#2A2E3A] bg-[#0C0D10] px-2 py-1 font-mono text-xs text-[#F4F5F7]"
                        >
                          <option value={24}>24 fps</option>
                          <option value={30}>30 fps</option>
                          <option value={60}>60 fps</option>
                        </select>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-xs text-[#9BA3B4]">
                        <span>Kualitas CRF</span>
                        <input
                          type="number"
                          min={16}
                          max={28}
                          value={preset.crf}
                          onChange={(e) =>
                            onUpdateProject((prev) => ({
                              ...prev,
                              export_presets: {
                                ...prev.export_presets,
                                presets: {
                                  ...prev.export_presets.presets,
                                  [ratio]: {
                                    ...prev.export_presets.presets[ratio],
                                    crf: Math.min(28, Math.max(16, Number(e.target.value) || 20)),
                                  },
                                },
                              },
                            }))
                          }
                          className="w-16 rounded border border-[#2A2E3A] bg-[#0C0D10] px-2 py-1 font-mono text-xs tabular-nums text-[#F4F5F7]"
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2 text-xs text-[#9BA3B4]">
                        <span>Highlight</span>
                        <input
                          type="color"
                          value={preset.subtitle_highlight_hex}
                          onChange={(e) =>
                            onUpdateProject((prev) => ({
                              ...prev,
                              export_presets: {
                                ...prev.export_presets,
                                presets: {
                                  ...prev.export_presets.presets,
                                  [ratio]: {
                                    ...prev.export_presets.presets[ratio],
                                    subtitle_highlight_hex: e.target.value,
                                  },
                                },
                              },
                            }))
                          }
                          className="h-6 w-10 cursor-pointer rounded border border-[#2A2E3A] bg-[#0C0D10]"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Character Sheets */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-[#F4F5F7]">
            Daftar Karakter
          </h2>
          <span className="text-xs text-[#9BA3B4] tabular-nums">
            {project.characters.length} tokoh terdaftar
          </span>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {project.characters.map((ch) => {
            const usedIn = project.scenes
              .map((s, idx) =>
                s.visual.character_ids.includes(ch.id)
                  ? `Adegan ${String(idx + 1).padStart(2, "0")}`
                  : null
              )
              .filter(Boolean);
            const refUrl = ch.reference_image_url;
            const showRef = Boolean(refUrl && !failedRefs[refUrl]);

            return (
              <div
                key={ch.id}
                className="flex flex-col gap-4 rounded-xl border border-[#262A34] bg-[#13151A] p-5 sm:flex-row"
              >
                <div className="h-44 w-full shrink-0 overflow-hidden rounded-lg border border-[#2A2E3A] bg-[#0C0D10] sm:h-auto sm:w-32">
                  {showRef && refUrl ? (
                    <img
                      src={refUrl}
                      alt={ch.name}
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setFailedRefs((prev) => ({ ...prev, [refUrl]: true }))
                      }
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full min-h-[140px] w-full flex-col items-center justify-center text-[#5E6678]">
                      <User className="h-7 w-7 mb-1.5" />
                      <span className="text-[11px]">Belum ada foto</span>
                    </div>
                  )}
                </div>

                <div className="flex flex-1 flex-col gap-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-display text-sm font-semibold text-[#F4F5F7]">
                        {ch.name}
                      </h3>
                      <p className="text-xs text-[#9BA3B4]">
                        {ch.role} ·{" "}
                        <span className="font-mono text-[#7C8598]">{ch.id}</span>
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleUpdateChar(ch.id, { locked: !ch.locked })}
                        className={`flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                          ch.locked
                            ? "border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#FCD34D]"
                            : "border-[#2A2E3A] text-[#9BA3B4] hover:text-[#F4F5F7]"
                        }`}
                      >
                        {ch.locked ? (
                          <>
                            <Lock className="h-3 w-3" />
                            Terkunci
                          </>
                        ) : (
                          <>
                            <Unlock className="h-3 w-3" />
                            Bebas
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        aria-label={`Hapus ${ch.name}`}
                        onClick={() => handleDeleteChar(ch.id)}
                        className="rounded-md p-1.5 text-[#8E96A8] hover:bg-red-500/10 hover:text-red-400 transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] text-[#9BA3B4]">
                      Anchor Prompt (Konsistensi Wajah & Kostum)
                    </label>
                    <textarea
                      rows={3}
                      value={ch.anchor_prompt}
                      onChange={(e) =>
                        handleUpdateChar(ch.id, { anchor_prompt: e.target.value })
                      }
                      className="w-full rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-2.5 py-1.5 text-xs leading-relaxed text-[#E5E7EB] focus:border-[#F59E0B] focus:outline-none"
                    />
                  </div>

                  <p className="text-[11px] text-[#8E96A8]">
                    Dipakai di:{" "}
                    {usedIn.length > 0 ? usedIn.join(" · ") : "Belum ditautkan ke adegan"}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        {/* Add Character Form */}
        <div className="rounded-xl border border-[#262A34] bg-[#13151A] p-5">
          <h3 className="mb-3 font-display text-sm font-semibold text-[#F4F5F7]">
            Tambah Karakter Baru
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <input
              type="text"
              placeholder="Nama tokoh"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-3 py-2 text-sm text-[#F4F5F7] placeholder:text-[#5E6678] focus:border-[#F59E0B] focus:outline-none"
            />
            <input
              type="text"
              placeholder="Peran (mis. Detektif)"
              value={newRole}
              onChange={(e) => setNewRole(e.target.value)}
              className="rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-3 py-2 text-sm text-[#F4F5F7] placeholder:text-[#5E6678] focus:border-[#F59E0B] focus:outline-none"
            />
            <input
              type="text"
              placeholder="Deskripsi fisik & pakaian (Inggris)"
              value={newPrompt}
              onChange={(e) => setNewPrompt(e.target.value)}
              className="rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-3 py-2 text-sm text-[#F4F5F7] placeholder:text-[#5E6678] focus:border-[#F59E0B] focus:outline-none sm:col-span-2"
            />
          </div>
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              onClick={handleAddCharacter}
              disabled={!newName.trim() || !newPrompt.trim()}
              className="flex items-center gap-1.5 rounded-lg bg-[#F59E0B] px-4 py-2 text-xs font-semibold text-[#0C0D10] hover:bg-[#FBBF24] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Tambahkan Karakter
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

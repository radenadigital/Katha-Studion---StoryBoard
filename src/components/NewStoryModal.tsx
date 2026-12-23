import { useState } from "react";
import { RefreshCw, X } from "lucide-react";
import type { AspectRatio, ProjectV1 } from "../shared/schema.ts";

interface NewStoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onProjectCreated: (project: ProjectV1) => void;
}

const GENRE_PRESETS = [
  "Misteri Urban",
  "Kisah Rakyat Nusantara",
  "Fakta Gelap Sejarah",
  "Drama UMKM",
  "Sci-Fi Pendek",
];

const PREMISE_TEMPLATES: Record<string, string> = {
  "Misteri Urban":
    "Seorang penjaga stasiun tua menemukan kaset rekaman radio yang memutar percakapan kereta terakhir yang sudah dihapus dari jadwal 12 tahun lalu.",
  "Kisah Rakyat Nusantara":
    "Di desa lereng gunung yang mengalami kemarau panjang, seorang perajin gerabah tua menyimpan kendi terakhir yang hanya boleh dibuka saat gerhana.",
  "Fakta Gelap Sejarah":
    "Kisah pelayaran rahasia abad ke-19 yang peta aslinya sempat hilang selama satu abad dan baru ditemukan di balik dinding rumah kayu di pelabuhan.",
  "Drama UMKM":
    "Pemilik warung kopi kecil yang hampir tutup memutuskan membuka catatan resep kakeknya dan menghidupkan kembali tradisi sangrai arang di tengah kota.",
  "Sci-Fi Pendek":
    "Seorang operator satelit cuaca di pulau terpencil menangkap sinyal suara manusia yang berasal dari masa sepuluh menit ke depan.",
};

export default function NewStoryModal({
  isOpen,
  onClose,
  onProjectCreated,
}: NewStoryModalProps) {
  const [genre, setGenre] = useState(GENRE_PRESETS[0]);
  const [premise, setPremise] = useState(PREMISE_TEMPLATES[GENRE_PRESETS[0]]);
  const [tone, setTone] = useState("Tegang, sinematik, menggugah");
  const [duration, setDuration] = useState(45);
  const [aspect, setAspect] = useState<AspectRatio>("9:16");
  const [artStyle, setArtStyle] = useState(
    "Cinematic 35mm film frame, natural dramatic lighting, moody muted palette, Indonesian atmosphere"
  );
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSelectGenre = (next: string) => {
    setGenre(next);
    if (PREMISE_TEMPLATES[next]) {
      setPremise(PREMISE_TEMPLATES[next]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsLoading(true);
    try {
      const res = await fetch("/api/storyboard/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          premise,
          genre,
          tone,
          targetDurationSec: duration,
          aspect,
          artStyle,
          language: "id",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Gagal menyusun storyboard.");
        return;
      }
      onProjectCreated(data.project);
      onClose();
    } catch {
      setError("Tidak dapat terhubung ke server untuk membuat storyboard.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-story-title"
    >
      <div className="w-full max-w-[600px] rounded-2xl border border-[#2C313E] bg-[#13151A] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#262A34] px-6 py-4">
          <div>
            <h2
              id="new-story-title"
              className="font-display text-base font-semibold text-[#F4F5F7]"
            >
              Buat Storyboard Baru
            </h2>
            <p className="mt-0.5 text-xs text-[#9BA3B4]">
              Susun skema <span className="font-mono text-[#E5E7EB]">project.v1.json</span> lengkap
              dari ide cerita menggunakan Gemini.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isLoading}
            aria-label="Tutup modal"
            className="rounded-lg p-1.5 text-[#9BA3B4] hover:bg-[#1E222B] hover:text-[#F4F5F7]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          <div>
            <label className="mb-2 block text-xs font-medium text-[#9BA3B4]">
              Template Genre
            </label>
            <div className="flex flex-wrap gap-1.5">
              {GENRE_PRESETS.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => handleSelectGenre(g)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    genre === g
                      ? "border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#FCD34D]"
                      : "border-[#2A2E3A] text-[#9BA3B4] hover:text-[#F4F5F7]"
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#9BA3B4]">
              Premis / Ide Cerita
            </label>
            <textarea
              rows={3}
              required
              minLength={8}
              value={premise}
              onChange={(e) => setPremise(e.target.value)}
              className="w-full rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-3 py-2 text-sm text-[#F4F5F7] focus:border-[#F59E0B] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#9BA3B4]">
                Durasi Target
              </label>
              <select
                value={duration}
                onChange={(e) => setDuration(Number(e.target.value))}
                className="w-full rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-3 py-2 text-xs text-[#F4F5F7] focus:border-[#F59E0B] focus:outline-none"
              >
                <option value={30}>30 detik (4 adegan)</option>
                <option value={45}>45 detik (5 adegan)</option>
                <option value={60}>60 detik (6 adegan)</option>
                <option value={90}>90 detik (8 adegan)</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#9BA3B4]">
                Rasio Utama
              </label>
              <select
                value={aspect}
                onChange={(e) => setAspect(e.target.value as AspectRatio)}
                className="w-full rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-3 py-2 text-xs text-[#F4F5F7] focus:border-[#F59E0B] focus:outline-none"
              >
                <option value="9:16">9:16 Vertikal</option>
                <option value="16:9">16:9 Lanskap</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#9BA3B4]">
                Nuansa / Tone
              </label>
              <input
                type="text"
                value={tone}
                onChange={(e) => setTone(e.target.value)}
                className="w-full rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-3 py-2 text-xs text-[#F4F5F7] focus:border-[#F59E0B] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#9BA3B4]">
              Gaya Visual Global
            </label>
            <input
              type="text"
              value={artStyle}
              onChange={(e) => setArtStyle(e.target.value)}
              className="w-full rounded-lg border border-[#2A2E3A] bg-[#0C0D10] px-3 py-2 text-xs text-[#F4F5F7] focus:border-[#F59E0B] focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isLoading}
              className="rounded-lg border border-[#2A2E3A] px-4 py-2 text-xs font-medium text-[#9BA3B4] hover:text-[#F4F5F7]"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={isLoading || premise.trim().length < 8}
              className="flex items-center gap-2 rounded-lg bg-[#F59E0B] px-5 py-2 text-xs font-semibold text-[#0C0D10] hover:bg-[#FBBF24] disabled:opacity-50 transition-colors"
            >
              {isLoading && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
              {isLoading ? "Menyusun Storyboard..." : "Buat Storyboard"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

import { useMemo, useState } from "react";
import { Check, CheckSquare, Copy, RotateCcw, Square } from "lucide-react";
import {
  CODE_FIX_ITEMS,
  type FixCategory,
  type FixSeverity,
} from "../lib/codeFixesData.ts";

interface CodeFixesViewProps {
  checkedFixIds: string[];
  onToggleFix: (id: string) => void;
  onResetProgress: () => void;
}

const CATEGORIES: Array<"Semua" | FixCategory> = [
  "Semua",
  "FFmpeg & Render",
  "Storage & Docker",
  "API & Credit Ledger",
  "Keamanan & Reliabilitas",
];

const SEVERITY_TEXT_CLASS: Record<FixSeverity, string> = {
  Kritis: "text-red-400",
  Tinggi: "text-[#F59E0B]",
  Sedang: "text-sky-400",
};

export default function CodeFixesView({
  checkedFixIds,
  onToggleFix,
  onResetProgress,
}: CodeFixesViewProps) {
  const [category, setCategory] = useState<"Semua" | FixCategory>("Semua");
  const [codeTabById, setCodeTabById] = useState<Record<string, "after" | "before">>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filtered = useMemo(
    () =>
      category === "Semua"
        ? CODE_FIX_ITEMS
        : CODE_FIX_ITEMS.filter((item) => item.category === category),
    [category]
  );

  const completedCount = CODE_FIX_ITEMS.filter((i) =>
    checkedFixIds.includes(i.id)
  ).length;
  const pct = Math.round((completedCount / CODE_FIX_ITEMS.length) * 100);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1600);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div className="mx-auto max-w-[1160px] px-6 py-8 space-y-8">
      {/* Heading & Progress */}
      <div className="flex flex-col justify-between gap-4 border-b border-[#262A34] pb-6 md:flex-row md:items-end">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#F4F5F7]">
            Daftar Perbaikan Kode Pipeline
          </h1>
          <p className="mt-1.5 max-w-[66ch] text-sm text-[#9BA3B4]">
            Rangkuman {CODE_FIX_ITEMS.length} perbaikan teknis dari percakapan referensi dan skrip verifikasi E2E. Centang setiap poin
            seiring kamu memperbarui repo backend dan worker FFmpeg.
          </p>
        </div>

        <div className="flex items-center gap-4">
          <div className="min-w-[160px]">
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="text-[#9BA3B4]">Progres</span>
              <span className="font-mono tabular-nums text-[#F4F5F7]">
                {completedCount}/{CODE_FIX_ITEMS.length} ({pct}%)
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#242833]">
              <div
                className="h-full bg-[#F59E0B] transition-all duration-200"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
          {completedCount > 0 && (
            <button
              type="button"
              onClick={onResetProgress}
              className="flex items-center gap-1 rounded-lg border border-[#2A2E3A] px-2.5 py-1.5 text-xs text-[#9BA3B4] hover:text-[#F4F5F7] whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3 w-3" />
              Ulang
            </button>
          )}
        </div>
      </div>

      {/* Category Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5">
        {CATEGORIES.map((cat) => {
          const count =
            cat === "Semua"
              ? CODE_FIX_ITEMS.length
              : CODE_FIX_ITEMS.filter((i) => i.category === cat).length;
          return (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                category === cat
                  ? "border-[#F59E0B]/50 bg-[#F59E0B]/10 text-[#FCD34D]"
                  : "border-[#262A34] bg-[#13151A] text-[#9BA3B4] hover:text-[#F4F5F7]"
              }`}
            >
              {cat} <span className="ml-1 font-mono tabular-nums opacity-70">{count}</span>
            </button>
          );
        })}
      </div>

      {/* Fixes List */}
      <div className="space-y-5">
        {filtered.map((item) => {
          const done = checkedFixIds.includes(item.id);
          const mode = codeTabById[item.id] ?? "after";
          const codeToShow = mode === "after" ? item.afterCode : item.beforeCode;

          return (
            <article
              key={item.id}
              className={`rounded-xl border transition-colors ${
                done
                  ? "border-[#262A34]/70 bg-[#111318] opacity-80"
                  : "border-[#262A34] bg-[#13151A]"
              }`}
            >
              <div className="flex flex-col gap-4 p-5">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => onToggleFix(item.id)}
                      aria-label={`Tandai ${item.title}`}
                      className="mt-0.5 text-[#9BA3B4] hover:text-[#F59E0B] transition-colors shrink-0"
                    >
                      {done ? (
                        <CheckSquare className="h-5 w-5 text-[#F59E0B]" />
                      ) : (
                        <Square className="h-5 w-5" />
                      )}
                    </button>
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#8E96A8]">
                        <span className={`font-semibold ${SEVERITY_TEXT_CLASS[item.severity]}`}>
                          {item.severity}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{item.category}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[#C5CCD8]">{item.file}</span>
                        <span aria-hidden="true">·</span>
                        <span>{item.turnRef}</span>
                      </div>
                      <h2
                        className={`mt-1.5 font-display text-base font-semibold ${
                          done ? "text-[#9BA3B4] line-through" : "text-[#F4F5F7]"
                        }`}
                      >
                        {item.title}
                      </h2>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 pl-8 md:grid-cols-2">
                  <div>
                    <p className="text-[11px] font-medium text-[#8E96A8]">Masalah</p>
                    <p className="mt-1 text-sm leading-relaxed text-[#D0D5DE]">
                      {item.problem}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-[#8E96A8]">Dampak jika dibiarkan</p>
                    <p className="mt-1 text-sm leading-relaxed text-[#9BA3B4]">
                      {item.impact}
                    </p>
                  </div>
                </div>

                {/* Before / After Code Viewer */}
                <div className="pl-8">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-t-lg border border-b-0 border-[#262A34] bg-[#0F1116] px-3 py-2">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setCodeTabById((prev) => ({ ...prev, [item.id]: "after" }))
                        }
                        className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                          mode === "after"
                            ? "bg-[#242936] text-[#FCD34D]"
                            : "text-[#8E96A8] hover:text-[#F4F5F7]"
                        }`}
                      >
                        Perbaikan
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setCodeTabById((prev) => ({ ...prev, [item.id]: "before" }))
                        }
                        className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                          mode === "before"
                            ? "bg-[#242936] text-red-300"
                            : "text-[#8E96A8] hover:text-[#F4F5F7]"
                        }`}
                      >
                        Kode Awal
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(`${item.id}-${mode}`, codeToShow)}
                      className="flex items-center gap-1.5 text-xs font-medium text-[#9BA3B4] hover:text-[#F4F5F7] transition-colors whitespace-nowrap shrink-0"
                    >
                      {copiedId === `${item.id}-${mode}` ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                          Tersalin
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Salin
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="overflow-x-auto rounded-b-lg border border-[#262A34] bg-[#090A0D] p-4 font-mono text-xs leading-relaxed text-[#D7DCE5]">
                    <code>{codeToShow}</code>
                  </pre>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

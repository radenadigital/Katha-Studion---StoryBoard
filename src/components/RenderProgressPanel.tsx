import { useEffect, useRef, useState } from "react";
import { ExternalLink, Play, RefreshCw } from "lucide-react";
import {
  RenderJobSnapshotSchema,
  type AspectRatio,
  type RenderJobSnapshot,
} from "../shared/schema.ts";

interface RenderProgressPanelProps {
  projectId: string;
  aspect: AspectRatio;
  manifestHash: string;
  sceneCount: number;
  onRenderCompleted: (aspect: AspectRatio, manifestHash: string) => void;
}

type ConnectionState = "connecting" | "live" | "reconnecting";

const STATE_LABELS: Record<RenderJobSnapshot["state"], string> = {
  idle: "Siap",
  waiting_backend: "Menunggu Worker",
  queued: "Dalam Antrean",
  processing: "Merender",
  completed: "Selesai",
  failed: "Gagal",
  cancelled: "Dibatalkan",
};

function isSafeExternalUrl(url: string | null): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export default function RenderProgressPanel({
  projectId,
  aspect,
  manifestHash,
  sceneCount,
  onRenderCompleted,
}: RenderProgressPanelProps) {
  const [job, setJob] = useState<RenderJobSnapshot | null>(null);
  const [connState, setConnState] = useState<ConnectionState>("connecting");
  const [backendConfigured, setBackendConfigured] = useState<boolean | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const notifiedJobRef = useRef<string | null>(null);
  const onCompletedRef = useRef(onRenderCompleted);
  const aspectRef = useRef(aspect);
  const manifestHashRef = useRef(manifestHash);
  onCompletedRef.current = onRenderCompleted;
  aspectRef.current = aspect;
  manifestHashRef.current = manifestHash;

  const applySnapshot = (next: RenderJobSnapshot) => {
    setJob(next);
    if (
      next.state === "completed" &&
      !next.is_stale &&
      next.aspect === aspectRef.current &&
      next.manifest_hash === manifestHashRef.current &&
      notifiedJobRef.current !== next.job_id
    ) {
      notifiedJobRef.current = next.job_id;
      onCompletedRef.current(next.aspect, next.manifest_hash);
    }
  };

  useEffect(() => {
    let active = true;
    setJob(null);
    setErrorMsg(null);
    setConnState("connecting");
    notifiedJobRef.current = null;

    fetch("/api/render/config")
      .then((res) => (res.ok ? res.json() : null))
      .then((cfg) => {
        if (active && cfg && typeof cfg.backendConfigured === "boolean") {
          setBackendConfigured(cfg.backendConfigured);
        }
      })
      .catch(() => {
        // Ignore transient config read error
      });

    const source = new EventSource(
      `/api/render/stream/${encodeURIComponent(projectId)}`
    );

    const handleStatus = (evt: MessageEvent) => {
      try {
        const parsed = RenderJobSnapshotSchema.safeParse(JSON.parse(evt.data));
        if (active && parsed.success) {
          applySnapshot(parsed.data);
          setConnState("live");
        }
      } catch {
        // Ignore malformed frame
      }
    };

    const handleReady = () => {
      if (active) setConnState("live");
    };

    source.addEventListener("render:status", handleStatus as EventListener);
    source.addEventListener("render:ready", handleReady);
    source.onopen = () => {
      if (active) setConnState("live");
    };
    source.onerror = () => {
      if (active) setConnState("reconnecting");
    };

    return () => {
      active = false;
      source.close();
    };
  }, [projectId]);

  const handleStartRender = async () => {
    setErrorMsg(null);
    setIsStarting(true);
    try {
      const res = await fetch("/api/render/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project_id: projectId,
          aspect,
          manifest_hash: manifestHash,
          scene_count: sceneCount,
          force: false,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (typeof data.backendConfigured === "boolean") {
        setBackendConfigured(data.backendConfigured);
      }
      if (!res.ok) {
        setErrorMsg(data.error || "Gagal memulai render.");
        return;
      }
      const parsed = RenderJobSnapshotSchema.safeParse(data.job);
      if (parsed.success) {
        applySnapshot(parsed.data);
      }
    } catch {
      setErrorMsg("Tidak dapat terhubung ke server.");
    } finally {
      setIsStarting(false);
    }
  };

  const handleRefresh = async () => {
    setErrorMsg(null);
    setIsRefreshing(true);
    try {
      const res = await fetch(
        `/api/render/status/${encodeURIComponent(projectId)}?aspect=${encodeURIComponent(aspect)}`
      );
      const data = await res.json().catch(() => ({}));
      if (typeof data.backendConfigured === "boolean") {
        setBackendConfigured(data.backendConfigured);
      }
      if (data.backendReachable === false) {
        setErrorMsg("Backend render sedang tidak dapat dijangkau.");
      }
      const parsed = RenderJobSnapshotSchema.safeParse(data.job);
      if (parsed.success) {
        applySnapshot(parsed.data);
      }
    } catch {
      setErrorMsg("Gagal menyegarkan status render.");
    } finally {
      setIsRefreshing(false);
    }
  };

  const isActive = job?.state === "queued" || job?.state === "processing";
  const pct = job ? Math.round(job.progress_pct) : 0;
  const stateLabel = job ? STATE_LABELS[job.state] : "Siap";
  const barColor =
    job?.state === "completed"
      ? "bg-emerald-400"
      : job?.state === "failed" || job?.state === "cancelled"
        ? "bg-red-400"
        : "bg-[#F59E0B]";

  return (
    <div className="rounded-lg border border-[#222630] bg-[#13151A] p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-[#E5E7EB]">
          Progress Render Langsung
        </span>
        <span className="text-[10px] text-[#7C8598] whitespace-nowrap">
          {connState === "live"
            ? "SSE aktif"
            : connState === "reconnecting"
              ? "Menyambung..."
              : "Menghubungkan..."}
        </span>
      </div>

      {job && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span
              className={`font-medium ${
                job.state === "completed"
                  ? "text-emerald-400"
                  : job.state === "failed"
                    ? "text-red-400"
                    : job.state === "processing" || job.state === "queued"
                      ? "text-[#F59E0B]"
                      : "text-[#9BA3B4]"
              }`}
            >
              {stateLabel}
              {job.total_scenes > 0
                ? ` · ${job.completed_scenes}/${job.total_scenes} adegan`
                : ""}
            </span>
            <span className="font-mono tabular-nums text-[#E5E7EB]">{pct}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#222630]">
            <div
              className={`h-full transition-all duration-300 ${barColor}`}
              style={{ width: `${pct}%` }}
            />
          </div>
          <p className="truncate text-[10px] text-[#8E96A8]">
            {job.stage_label || "Menunggu pembaruan dari worker"}
          </p>
          {job.error_message && (
            <p className="text-[10px] leading-snug text-red-400">{job.error_message}</p>
          )}
          {isSafeExternalUrl(job.output_url) && (
            <a
              href={job.output_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#FCD34D] hover:underline"
            >
              <ExternalLink className="h-3 w-3" />
              Buka Hasil Render
            </a>
          )}
        </div>
      )}

      {!job && backendConfigured === false && (
        <p className="text-[10px] leading-snug text-[#7C8598]">
          Siap menerima update SSE. Atur <span className="font-mono text-[#C5CCD8]">RENDER_BACKEND_URL</span> &{" "}
          <span className="font-mono text-[#C5CCD8]">RENDER_WEBHOOK_SECRET</span> di Secrets untuk terhubung ke worker.
        </p>
      )}

      {errorMsg && (
        <p className="text-[10px] leading-snug text-red-400">{errorMsg}</p>
      )}

      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={handleStartRender}
          disabled={isStarting || isActive}
          className="flex items-center justify-center gap-1 rounded-md bg-[#F59E0B] py-1.5 text-[11px] font-semibold text-[#0C0D10] hover:bg-[#FBBF24] disabled:opacity-45 transition-colors whitespace-nowrap"
        >
          <Play className="h-3 w-3" />
          {isStarting ? "Mengirim..." : isActive ? "Berjalan" : "Mulai Render"}
        </button>
        <button
          type="button"
          onClick={handleRefresh}
          disabled={isRefreshing}
          className="flex items-center justify-center gap-1 rounded-md border border-[#2A2E3A] py-1.5 text-[11px] font-medium text-[#E5E7EB] hover:bg-[#191D26] disabled:opacity-45 transition-colors whitespace-nowrap"
        >
          <RefreshCw className={`h-3 w-3 ${isRefreshing ? "animate-spin" : ""}`} />
          Segarkan
        </button>
      </div>
    </div>
  );
}

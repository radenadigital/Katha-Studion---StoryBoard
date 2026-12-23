import assert from "node:assert/strict";

const BASE_URL = (process.env.E2E_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const PROJECT_ID = process.env.E2E_PROJECT_ID ?? "prj_demo_001";
const ASPECT = (process.env.E2E_ASPECT ?? "9:16") as "9:16" | "16:9";
const FORCE_RENDER = process.env.E2E_FORCE === "true";
const POLL_MS = Math.max(500, Number(process.env.E2E_POLL_MS) || 2500);
const TIMEOUT_MS = Math.max(10_000, Number(process.env.E2E_TIMEOUT_MS) || 180_000);
const REQUEST_TIMEOUT_MS = Math.max(3000, Number(process.env.E2E_REQUEST_TIMEOUT_MS) || 15_000);
const AUTH_TOKEN = process.env.E2E_AUTH_TOKEN?.trim() || "";
const WEBHOOK_URL = process.env.E2E_WEBHOOK_URL?.trim() || "";

interface ExportStatus {
  aspect: "9:16" | "16:9";
  latest_job_id?: string | null;
  state: "queued" | "processing" | "completed" | "failed" | "cancelled" | "never_rendered";
  is_stale: boolean;
  output_url: string | null;
  error?: string | null;
}

interface RenderGetResponse {
  project_id: string;
  missing_asset_scene_ids: string[];
  failed_asset_scene_ids?: string[];
  exports: ExportStatus[];
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildHeaders(hasJsonBody = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (hasJsonBody) headers["Content-Type"] = "application/json";
  if (AUTH_TOKEN) headers["Authorization"] = `Bearer ${AUTH_TOKEN}`;
  return headers;
}

async function fetchJsonOrThrow<T>(url: string, init: RequestInit = {}): Promise<{ status: number; data: T }> {
  const res = await fetch(url, {
    ...init,
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`${init.method ?? "GET"} ${url} gagal (${res.status}): ${text.slice(0, 300)}`);
  }
  const data = (text ? JSON.parse(text) : {}) as T;
  return { status: res.status, data };
}

async function fetchRenderStatus(): Promise<RenderGetResponse> {
  const { data } = await fetchJsonOrThrow<RenderGetResponse>(
    `${BASE_URL}/api/projects/${PROJECT_ID}/render`,
    { headers: buildHeaders() }
  );
  return data;
}

async function verifyOutputReachable(url: string) {
  try {
    const res = await fetch(url, {
      method: "HEAD",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    assert.ok(res.ok, `output_url tidak dapat diakses (${res.status}): ${url}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Verifikasi output_url gagal: ${msg}`);
  }
}

async function main() {
  assert.ok(ASPECT === "9:16" || ASPECT === "16:9", `E2E_ASPECT tidak valid: ${ASPECT}`);

  const startedAt = Date.now();
  console.log(`[e2e] Target=${BASE_URL} | project=${PROJECT_ID} | aspect=${ASPECT} | force=${FORCE_RENDER}`);

  // 1. Cek status awal & trigger generate aset jika masih ada yang pending
  let status = await fetchRenderStatus();
  if (status.missing_asset_scene_ids.length > 0) {
    console.log(
      `[e2e] Aset pending (${status.missing_asset_scene_ids.join(", ")}), memicu generate...`
    );
    await fetchJsonOrThrow(`${BASE_URL}/api/projects/${PROJECT_ID}/assets/generate`, {
      method: "POST",
      headers: buildHeaders(true),
      body: JSON.stringify({ retry_failed: true, aspect: ASPECT }),
    });
  }

  // 2. Tunggu seluruh aset scene siap (fail-fast jika ada yang error permanen)
  while (status.missing_asset_scene_ids.length > 0) {
    if (status.failed_asset_scene_ids && status.failed_asset_scene_ids.length > 0) {
      throw new Error(
        `Generate aset gagal pada scene: ${status.failed_asset_scene_ids.join(", ")}`
      );
    }
    if (Date.now() - startedAt > TIMEOUT_MS) {
      throw new Error(
        `Timeout menunggu aset siap. Masih kurang: ${status.missing_asset_scene_ids.join(", ")}`
      );
    }
    console.log(`[e2e] Menunggu aset scene: ${status.missing_asset_scene_ids.join(", ")}`);
    await sleep(POLL_MS);
    status = await fetchRenderStatus();
  }
  console.log("[e2e] Semua aset scene sudah READY.");

  // 3. Enqueue render job (kirim webhook_url hanya jika diset eksplisit)
  const renderPayload: Record<string, unknown> = {
    aspect: ASPECT,
    fps: 30,
    crf: 20,
    force: FORCE_RENDER,
  };
  if (WEBHOOK_URL) renderPayload.webhook_url = WEBHOOK_URL;

  const { data: queued } = await fetchJsonOrThrow<{
    job_id?: string;
    skipped_render?: boolean;
  }>(`${BASE_URL}/api/projects/${PROJECT_ID}/render`, {
    method: "POST",
    headers: buildHeaders(true),
    body: JSON.stringify(renderPayload),
  });

  if (queued.skipped_render) {
    const fresh = await fetchRenderStatus();
    const current = fresh.exports.find((e) => e.aspect === ASPECT);
    assert.ok(current && current.state === "completed" && !current.is_stale && current.output_url,
      "skipped_render=true tetapi export belum completed/fresh"
    );
    await verifyOutputReachable(current.output_url);
    console.log(`[e2e] PASS (skipped, sudah up-to-date)! Output URL: ${current.output_url}`);
    return;
  }

  assert.ok(queued.job_id, "Response POST /render tidak menyertakan job_id");
  console.log(`[e2e] Render job masuk antrean: ${queued.job_id}`);

  // 4. Polling sampai completed untuk job yang baru (bukan hasil stale lama)
  while (true) {
    if (Date.now() - startedAt > TIMEOUT_MS) {
      throw new Error(`Timeout menunggu render ${ASPECT} (${queued.job_id}) selesai.`);
    }

    const latest = await fetchRenderStatus();
    const target = latest.exports.find((e) => e.aspect === ASPECT);
    assert.ok(target, `Preset ${ASPECT} tidak ditemukan di response`);

    const matchesJob =
      !target.latest_job_id || target.latest_job_id === queued.job_id;
    console.log(
      `[e2e] Render ${ASPECT} -> state=${target.state}, stale=${target.is_stale}, job=${target.latest_job_id ?? "-"}`
    );

    if (matchesJob && target.state === "completed" && !target.is_stale) {
      assert.ok(target.output_url, "output_url kosong saat completed");
      await verifyOutputReachable(target.output_url);
      console.log(`[e2e] PASS! Output URL: ${target.output_url}`);
      return;
    }

    if (matchesJob && (target.state === "failed" || target.state === "cancelled")) {
      throw new Error(
        `Render ${ASPECT} berakhir state=${target.state}${target.error ? `: ${target.error}` : ""}`
      );
    }

    await sleep(POLL_MS);
  }
}

main().catch((err) => {
  console.error("[e2e] FAIL:", err instanceof Error ? err.message : err);
  process.exit(1);
});

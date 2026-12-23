export type FixSeverity = "Kritis" | "Tinggi" | "Sedang";
export type FixCategory =
  | "FFmpeg & Render"
  | "Storage & Docker"
  | "API & Credit Ledger"
  | "Keamanan & Reliabilitas";

export interface CodeFixItem {
  id: string;
  category: FixCategory;
  severity: FixSeverity;
  file: string;
  turnRef: string;
  title: string;
  problem: string;
  impact: string;
  beforeCode: string;
  afterCode: string;
}

export const CODE_FIX_ITEMS: CodeFixItem[] = [
  {
    id: "ffmpeg-unconnected-asplit",
    category: "FFmpeg & Render",
    severity: "Kritis",
    file: "src/worker/renderWorker.ts",
    turnRef: "Turn 2 & Turn 3",
    title: "Hapus pad [bgm_base] yang tidak terpakai pada sidechaincompress",
    problem:
      "Perintah filter_complex memecah audio BGM menjadi [bgm_base] dan [bgm_sc] menggunakan asplit=2, tetapi [bgm_base] tidak pernah disambungkan ke output mana pun.",
    impact:
      "FFmpeg langsung gagal dengan error unconnected output / Invalid argument saat tahap mixing BGM.",
    beforeCode: `"[1:a]volume=-16dB,asplit=2[bgm_base][bgm_sc];" +
"[0:a]asplit=2[vo_mix][vo_sc];" +
"[bgm_sc][vo_sc]sidechaincompress=threshold=0.04:ratio=6:attack=50:release=400:makeup=1[bgm_ducked];" +
"[vo_mix][bgm_ducked]amix=inputs=2:duration=first:dropout_transition=2[aout]"`,
    afterCode: `"[1:a]volume=-16dB[bgm_in];" +
"[0:a]asplit=2[vo_mix][vo_sc];" +
"[bgm_in][vo_sc]sidechaincompress=threshold=0.04:ratio=6:attack=50:release=400:makeup=1[bgm_ducked];" +
"[vo_mix][bgm_ducked]amix=inputs=2:duration=first:normalize=0:dropout_transition=2[aout]"`,
  },
  {
    id: "ffmpeg-pcm-in-mp4",
    category: "FFmpeg & Render",
    severity: "Kritis",
    file: "src/worker/renderWorker.ts",
    turnRef: "Turn 3",
    title: "Ganti codec audio klip sementara dari pcm_s16le ke AAC (atau ganti container ke .mkv)",
    problem:
      "Scene clip ditulis ke file berekstensi .mp4 namun memakai encoder audio -c:a pcm_s16le yang tidak didukung muxer MP4 standar.",
    impact:
      "Render gagal di scene pertama dengan error codec not currently supported in container.",
    beforeCode: `const sceneClip = path.join(workDir, \`\${sc.id}_\${sc.render_hash}.mp4\`);
// ...
"-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
"-c:a", "pcm_s16le",
sceneClip`,
    afterCode: `// Opsi lossless paling bersih untuk intermediate concat:
const sceneClip = path.join(cacheDir, \`\${sc.id}_\${aspect}_\${fps}_\${sc.render_hash}.mkv\`);
// ...
"-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
"-c:a", "flac", // lossless, didukung MKV & tanpa double-lossy AAC
sceneClip`,
  },
  {
    id: "ffmpeg-amix-normalize",
    category: "FFmpeg & Render",
    severity: "Tinggi",
    file: "src/worker/renderWorker.ts",
    turnRef: "Turn 2 & Turn 3",
    title: "Tambahkan normalize=0 pada amix dan hindari double encode AAC",
    problem:
      "Default amix di FFmpeg memakai normalize=1 sehingga volume voiceover dibagi dua (-6 dB). Selain itu tahap 4 (burn-in subtitle) meng-encode ulang audio ke AAC padahal tahap 3 sudah AAC.",
    impact:
      "Hasil audio akhir terdengar pelan dan kualitas suara turun akibat kompresi lossy dua kali.",
    beforeCode: `// Tahap 3:
"[vo_mix][bgm_ducked]amix=inputs=2:duration=first:dropout_transition=2[aout]"
// Tahap 4:
"-c:a", "aac", "-b:a", "192k",`,
    afterCode: `// Tahap 3 (volume VO tetap penuh):
"[vo_mix][bgm_ducked]amix=inputs=2:duration=first:normalize=0:dropout_transition=2[aout]"
// Tahap 4 (langsung copy audio track tanpa re-encode):
"-c:a", "copy",`,
  },
  {
    id: "ffmpeg-aspect-crop-and-cache",
    category: "FFmpeg & Render",
    severity: "Tinggi",
    file: "src/worker/renderWorker.ts",
    turnRef: "Turn 3",
    title: "Gunakan scale+crop proporsional & masukkan aspect/fps ke kunci cache scene",
    problem:
      "Filter scale=${width*2}:${height*2} meregangkan gambar jika rasio input tidak persis 9:16 atau 16:9. Nama file cache hanya memakai sc.id + render_hash tanpa aspect & fps.",
    impact:
      "Gambar bisa tampak gepeng dan render 16:9 bisa keliru memakai klip cache 9:16.",
    beforeCode: `const sceneClip = path.join(workDir, \`\${sc.id}_\${sc.render_hash}.mp4\`);
// ...
\`[0:v]scale=\${width * 2}:\${height * 2},zoompan=...\``,
    afterCode: `const safeAspect = aspect.replace(":", "x");
const sceneClip = path.join(cacheDir, \`\${sc.id}_\${safeAspect}_\${fps}fps_\${sc.render_hash}.mkv\`);
// ...
\`[0:v]scale=\${width * 2}:\${height * 2}:force_original_aspect_ratio=increase,\` +
\`crop=\${width * 2}:\${height * 2},zoompan=...\``,
  },
  {
    id: "r2-force-path-style",
    category: "Storage & Docker",
    severity: "Kritis",
    file: "src/storage/r2Client.ts & docker-compose.yml",
    turnRef: "Turn 4, 16, 17, 19",
    title: "Aktifkan forcePathStyle di S3Client & teruskan env di docker-compose",
    problem:
      "Catatan Turn 16 & 19 mewajibkan forcePathStyle: true untuk MinIO lokal, tetapi opsi itu belum ada di kode r2Client.ts maupun environment docker-compose.yml.",
    impact:
      "Perintah HeadBucket/GetObject/PutObject ke MinIO gagal akibat virtual-host DNS routing.",
    beforeCode: `export const r2 = new S3Client({
  region: "auto",
  endpoint: process.env.R2_ENDPOINT!,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
  },
});`,
    afterCode: `const endpoint = process.env.R2_ENDPOINT ?? "";
const forcePathStyle =
  process.env.R2_FORCE_PATH_STYLE === "true" ||
  endpoint.includes("localhost") ||
  endpoint.includes("minio");

export const r2 = new S3Client({
  region: process.env.R2_REGION || "auto",
  endpoint,
  forcePathStyle,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
  },
});`,
  },
  {
    id: "render-key-vs-url",
    category: "Storage & Docker",
    severity: "Tinggi",
    file: "src/app/api/projects/[projectId]/render/route.ts",
    turnRef: "Turn 9 & Turn 20",
    title: "Normalisasi S3 object key dan pastikan fallback BGM tersedia di bucket",
    problem:
      "Route render meneruskan s.visual.image_url, s.narration.audio_url, dan default 'assets/bgm/default.mp3' langsung sebagai S3 key. Seed lokal tidak mengunggah file BGM tersebut.",
    impact:
      "Worker melempar NoSuchKey atau error saat nilai kolom berupa URL penuh (https://...).",
    beforeCode: `bgm_key: data.proj.audio_bed?.bgm_url ?? "assets/bgm/default.mp3",
scenes: data.scenesRows.map((s) => ({
  image_key: s.visual.image_url!,
  vo_key: s.narration.audio_url!,
}))`,
    afterCode: `function toObjectKey(urlOrKey: string): string {
  const base = (process.env.R2_PUBLIC_BASE_URL ?? "").replace(/\\/$/, "");
  if (base && urlOrKey.startsWith(base + "/")) {
    return urlOrKey.slice(base.length + 1);
  }
  return urlOrKey.replace(/^\\//, "");
}

// Opsional: pastikan bgm_key null ditangani sebagai render tanpa BGM (skip sidechain)
const bgmKey = data.proj.audio_bed?.bgm_key
  ? toObjectKey(data.proj.audio_bed.bgm_key)
  : null;`,
  },
  {
    id: "worker-healthcheck-real",
    category: "Storage & Docker",
    severity: "Sedang",
    file: "docker-compose.yml",
    turnRef: "Turn 17",
    title: "Ganti healthcheck worker dari cek TCP Redis menjadi heartbeat file lokal",
    problem:
      "Healthcheck render-worker dan asset-worker hanya mengecek apakah port 6379 di Redis bisa dikoneksi, bukan apakah proses Node worker sendiri masih hidup dan tidak freeze.",
    impact:
      "Container worker yang macet atau crash-loop tetap terbaca healthy oleh Docker.",
    beforeCode: `healthcheck:
  test: ["CMD-SHELL", "node -e 'require(\"net\").connect(6379,\"redis\")...'"]`,
    afterCode: `// Di bullmqWorker.ts: perbarui mtime tiap 10 detik
setInterval(() => fs.writeFile("/tmp/worker.heartbeat", String(Date.now())).catch(() => {}), 10_000);

// Di docker-compose.yml: pastikan heartbeat < 30 detik
healthcheck:
  test: ["CMD-SHELL", "node -e 'const s=require(\"fs\").statSync(\"/tmp/worker.heartbeat\"); process.exit(Date.now()-s.mtimeMs < 30000 ? 0 : 1);'"]`,
  },
  {
    id: "wire-credit-reservation",
    category: "API & Credit Ledger",
    severity: "Kritis",
    file: "src/app/api/projects/[projectId]/assets/generate/route.ts",
    turnRef: "Turn 12 & Turn 14",
    title: "Sambungkan reserveCredits sebelum enqueue job asset-worker",
    problem:
      "Fungsi ledger kredit di Turn 14 belum dipanggil oleh endpoint assets/generate (Turn 12), sehingga pengguna bisa memicu pembuatan aset tanpa saldo terverifikasi.",
    impact:
      "Potensi pemborosan kuota API tanpa pencatatan saldo maupun mekanisme refund otomatis.",
    beforeCode: `// Di route assets/generate (Turn 12): langsung enqueue tanpa reservasi kredit
for (const sc of targetScenes) {
  await assetQueue.add("generate-scene-assets", payload, { jobId });
}`,
    afterCode: `const estimate = estimateProjectCost(project, "pending", false);
const reservationKey = \`assets:\${projectId}:\${batchHash}\`;

const reserved = await reserveCredits({
  ownerId: session.userId,
  projectId,
  reservationKey,
  amount: estimate.estimatedCredits,
  reason: "scene_asset_generation",
});
if (!reserved.ok) {
  return NextResponse.json({ error: "Saldo kredit tidak mencukupi" }, { status: 402 });
}`,
  },
  {
    id: "credit-idempotency-status",
    category: "API & Credit Ledger",
    severity: "Tinggi",
    file: "migrations/002_credit_ledger.sql",
    turnRef: "Turn 14",
    title: "Periksa status reservasi lama sebelum mengembalikan already_reserved",
    problem:
      "Fungsi SQL reserve_credits mengembalikan ok=TRUE dan 'already_reserved' hanya karena baris reservation_key ditemukan, tanpa mengecek apakah statusnya sudah 'refunded' atau 'settled'.",
    impact:
      "Retry job dengan key yang sama setelah refund bisa lolos tanpa memesan saldo baru.",
    beforeCode: `IF FOUND THEN
  RETURN QUERY
    SELECT TRUE, 'already_reserved', v_wallet.balance_credits, v_wallet.reserved_credits;
  RETURN;
END IF;`,
    afterCode: `IF FOUND THEN
  IF v_existing.status = 'reserved' THEN
    RETURN QUERY SELECT TRUE, 'already_reserved', v_wallet.balance_credits, v_wallet.reserved_credits;
  ELSE
    RETURN QUERY SELECT FALSE, 'reservation_closed_' || v_existing.status, v_wallet.balance_credits, v_wallet.reserved_credits;
  END IF;
  RETURN;
END IF;`,
  },
  {
    id: "api-auth-ownership",
    category: "Keamanan & Reliabilitas",
    severity: "Kritis",
    file: "src/app/api/projects/** & webhook",
    turnRef: "Turn 9, 10, 12",
    title: "Tambahkan verifikasi sesi & kepemilikan project_id di setiap API route",
    problem:
      "Seluruh 54 blok kode belum memiliki pemeriksaan autentikasi/otorisasi pengguna sebelum membaca atau mengubah scenes, memicu render, atau mengurangi kredit.",
    impact:
      "Siapa pun yang mengetahui project_id dapat mengubah naskah atau memicu render proyek orang lain.",
    beforeCode: `export async function PUT(req: NextRequest, { params }: { params: { projectId: string } }) {
  const body = await req.json();
  // Langsung menulis ke scenes tanpa cek user session!
}`,
    afterCode: `export async function PUT(req: NextRequest, { params }: { params: { projectId: string } }) {
  const session = await requireUserSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const ownerCheck = await db.query(
    "SELECT 1 FROM projects WHERE project_id = $1 AND owner_id = $2",
    [params.projectId, session.userId]
  );
  if (ownerCheck.rowCount === 0) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  // Lanjutkan validasi Zod & upsert...
}`,
  },
  {
    id: "stale-generating-lease",
    category: "Keamanan & Reliabilitas",
    severity: "Sedang",
    file: "src/worker/sceneAssetsWorker.ts",
    turnRef: "Turn 12",
    title: "Tambahkan pemulihan otomatis untuk scene yang macet di status 'generating'",
    problem:
      "Atomic claim hanya mengizinkan status IN ('pending', 'error'). Jika container worker mati mendadak (OOM/SIGKILL), status 'generating' bertahan selamanya.",
    impact:
      "Scene gagal di-retry otomatis dan proyek terlihat macet permanen di editor.",
    beforeCode: `AND s.asset_status IN ('pending', 'error')`,
    afterCode: `AND (
  s.asset_status IN ('pending', 'error')
  OR (
    s.asset_status = 'generating'
    AND s.updated_at < NOW() - INTERVAL '10 minutes'
  )
)`,
  },
  {
    id: "e2e-demo-hardening",
    category: "Keamanan & Reliabilitas",
    severity: "Tinggi",
    file: "scripts/e2eDemo.ts",
    turnRef: "Verifikasi E2E",
    title: "Cegah false-PASS dari job lama, tambahkan timeout request & cek HEAD output_url",
    problem:
      "Skrip e2eDemo.ts langsung menganggap selesai jika state === 'completed' tanpa mengecek latest_job_id maupun is_stale, belum memiliki timeout fetch atau header Authorization, serta tidak fail-fast saat generate aset error permanen.",
    impact:
      "Tes E2E bisa lolos semu memakai output_url render lama atau menggantung sampai TIMEOUT_MS jika worker gagal.",
    beforeCode: `if (target.state === "completed") {
  assert.ok(target.output_url, "output_url kosong saat completed");
  console.log(\`[e2e] PASS! Output URL: \${target.output_url}\`);
  return;
}`,
    afterCode: `const matchesJob =
  !target.latest_job_id || target.latest_job_id === queued.job_id;

if (matchesJob && target.state === "completed" && !target.is_stale) {
  assert.ok(target.output_url, "output_url kosong saat completed");
  await verifyOutputReachable(target.output_url); // HEAD check + AbortSignal.timeout
  console.log(\`[e2e] PASS! Output URL: \${target.output_url}\`);
  return;
}`,
  },
  {
    id: "makefile-e2e-hardening",
    category: "Storage & Docker",
    severity: "Sedang",
    file: "Makefile",
    turnRef: "Verifikasi E2E",
    title: "Muat .env.local, urutkan migrasi SQL, dan teruskan E2E_AUTH_TOKEN / E2E_FORCE",
    problem:
      "Target e2e belum meneruskan E2E_AUTH_TOKEN, E2E_FORCE, E2E_POLL_MS, dan E2E_TIMEOUT_MS ke skrip e2eDemo.ts. Target migrate juga tidak memeriksa apakah psql tersedia atau apakah urutan file SQL konsisten lintas OS.",
    impact:
      "Pengujian ke API yang memakai auth atau opsi force render gagal menerima parameter dari Make.",
    beforeCode: `e2e: check-infra
\tE2E_BASE_URL="$(E2E_BASE_URL)" \\
\tE2E_PROJECT_ID="$(E2E_PROJECT_ID)" \\
\tE2E_ASPECT="$(E2E_ASPECT)" \\
\tE2E_WEBHOOK_URL="$(E2E_WEBHOOK_URL)" \\
\tnpx tsx scripts/e2eDemo.ts`,
    afterCode: `-include .env.local
# ...
e2e: check-infra
\tE2E_BASE_URL="$(E2E_BASE_URL)" \\
\tE2E_PROJECT_ID="$(E2E_PROJECT_ID)" \\
\tE2E_ASPECT="$(E2E_ASPECT)" \\
\tE2E_FORCE="$(E2E_FORCE)" \\
\tE2E_POLL_MS="$(E2E_POLL_MS)" \\
\tE2E_TIMEOUT_MS="$(E2E_TIMEOUT_MS)" \\
\tE2E_WEBHOOK_URL="$(E2E_WEBHOOK_URL)" \\
\tE2E_AUTH_TOKEN="$(E2E_AUTH_TOKEN)" \\
\tnpx tsx scripts/e2eDemo.ts`,
  },
  {
    id: "makefile-clean-demo-safe",
    category: "Keamanan & Reliabilitas",
    severity: "Tinggi",
    file: "Makefile",
    turnRef: "Cleanup Demo",
    title: "Validasi ID proyek, parameterisasi SQL & amankan penghapusan temp volume / MinIO di clean-demo",
    problem:
      "Target clean-demo menyisipkan '$(E2E_PROJECT_ID)' langsung ke perintah shell rm -rf, mc alias, dan SQL psql -c, serta memakai nama volume story_studio_* secara hardcoded.",
    impact:
      "Rentan terhadap salah sintaks / command injection jika ID proyek mengandung karakter khusus, dan bisa menghapus data proyek yang salah.",
    beforeCode: `docker compose exec -T render-worker sh -c "rm -rf /tmp/render-jobs/*$(E2E_PROJECT_ID)*"
psql "$(DATABASE_URL)" -v ON_ERROR_STOP=1 -c "BEGIN; DELETE FROM render_jobs WHERE project_id = '$(E2E_PROJECT_ID)'; ... COMMIT;"`,
    afterCode: `@printf '%s' "$(E2E_PROJECT_ID)" | grep -Eq '^[A-Za-z0-9_-]+$$' || exit 1
@docker compose exec -T render-worker sh -c 'rm -rf -- /tmp/render-jobs/*"$$1"*' _ "$(E2E_PROJECT_ID)" || true
@docker run --rm -v "$(COMPOSE_PROJECT_NAME)_render_tmp:/tmp/render-jobs" alpine:3.20 \\
  sh -c 'rm -rf -- /tmp/render-jobs/*"$$1"*' _ "$(E2E_PROJECT_ID)" || true
@printf '%s\\n' \\
  "DELETE FROM render_jobs WHERE project_id = :'project_id';" \\
| psql "$(DATABASE_URL)" -1 -v ON_ERROR_STOP=1 -v project_id="$(E2E_PROJECT_ID)"`,
  },
  {
    id: "bullmq-redis-cleanup-fix",
    category: "Storage & Docker",
    severity: "Tinggi",
    file: "Makefile (clean-demo)",
    turnRef: "Cleanup Redis",
    title: "Perbaiki cleanup BullMQ: pakai HGET (bukan GET), LREM untuk list & cek lock sebelum DEL",
    problem:
      "Skrip redis-cli memakai GET pada key job BullMQ (padahal bertipe HASH sehingga selalu WRONGTYPE), memakai ZRANGE pada queue list (wait/paused/active), serta menghapus hash job sebelum ID-nya dihapus dari index queue.",
    impact:
      "Job ID yatim tertinggal di list/zset BullMQ dan pencocokan substring tanpa batas JSON bisa menyasar proyek lain.",
    beforeCode: `if redis-cli -h redis GET "bull:video-render:$$id" | grep -q '$(E2E_PROJECT_ID)'; then
  redis-cli -h redis ZREM "$$k" "$$id"
fi`,
    afterCode: `# 1. Scan & cocokkan HASH dengan HGET terlebih dulu (exact JSON match)
# 2. Lewati job yang masih memiliki :lock (active)
# 3. Hapus ID dari LIST (LREM) dan ZSET (ZREM), lalu DEL hash job
data="$$(redis-cli HGET "$$k" data 2>/dev/null || true)"
case "$$data" in *"\\"project_id\\":\\"$\${CLEAN_PROJECT_ID}\\""*) ... ;; esac
redis-cli LREM "bull:$\${q}:wait" 0 "$$id"
redis-cli ZREM "bull:$\${q}:failed" "$$id"
redis-cli DEL "bull:$\${q}:$$id" "bull:$\${q}:$\${id}:logs"`,
  },
  {
    id: "sweep-stale-reservations-tx",
    category: "API & Credit Ledger",
    severity: "Kritis",
    file: "scripts/sweepStaleReservations.ts",
    turnRef: "Sweep Kredit",
    title: "Gunakan dedicated pg client (bukan db.query BEGIN), kunci wallet FOR UPDATE & re-cek render_jobs",
    problem:
      "Fallback transaksi memanggil db.query('BEGIN')/UPDATE/COMMIT langsung pada pool (bisa jatuh ke koneksi berbeda!), tidak mengunci baris credit_wallets dengan FOR UPDATE, tidak memvalidasi angka SWEEP_*, dan tidak mengecek ulang apakah render_job sudah completed tepat sebelum refund.",
    impact:
      "Transaksi tidak atomik, risiko double-refund atau saldo ledger salah (menulis 0 jika wallet tidak ditemukan), serta potensi me-refund job yang baru saja selesai.",
    beforeCode: `await db.query("BEGIN");
const res = await db.query("UPDATE credit_reservations SET status='refunded' ...");
// Pool bisa mengeksekusi query di koneksi berbeda!
await db.query("COMMIT");`,
    afterCode: `const STALE_MINUTES = Math.max(5, Number(process.env.SWEEP_STALE_MINUTES) || 30);
const LIMIT_ROWS = Math.min(500, Math.max(1, Number(process.env.SWEEP_LIMIT) || 100));

const client = await db.connect();
try {
  await client.query("BEGIN");
  const r = await client.query(
    \`SELECT r.owner_id, r.amount_credits, rj.state AS job_state
     FROM credit_reservations r
     LEFT JOIN render_jobs rj ON rj.job_id = r.job_id
     WHERE r.reservation_key = $1 AND r.status = 'reserved'
     FOR UPDATE OF r\`,
    [row.reservation_key]
  );
  const locked = r.rows[0];
  if (!locked || locked.job_state === "completed") {
    await client.query("ROLLBACK");
    return;
  }
  const w = await client.query(
    \`SELECT balance_credits, reserved_credits
     FROM credit_wallets WHERE owner_id = $1 FOR UPDATE\`,
    [locked.owner_id]
  );
  if (w.rowCount === 0) throw new Error(\`Wallet tidak ditemukan: \${locked.owner_id}\`);

  await client.query(
    \`UPDATE credit_reservations SET status = 'refunded', updated_at = NOW()
     WHERE reservation_key = $1\`,
    [row.reservation_key]
  );
  const updated = await client.query(
    \`UPDATE credit_wallets
     SET reserved_credits = GREATEST(0, reserved_credits - $2), updated_at = NOW()
     WHERE owner_id = $1 RETURNING balance_credits, reserved_credits\`,
    [locked.owner_id, locked.amount_credits]
  );
  await client.query(
    \`INSERT INTO credit_ledger (owner_id, reservation_key, entry_type,
       delta_balance, delta_reserved, balance_after, reserved_after, reason)
     VALUES ($1, $2, 'refund', 0, $3, $4, $5, $6)\`,
    [locked.owner_id, row.reservation_key, -locked.amount_credits,
     updated.rows[0].balance_credits, updated.rows[0].reserved_credits, reason]
  );
  await client.query("COMMIT");
} catch (err) {
  await client.query("ROLLBACK").catch(() => {});
  throw err;
} finally {
  client.release();
}`,
  },
  {
    id: "credit-sweep-scheduler-lock",
    category: "Keamanan & Reliabilitas",
    severity: "Kritis",
    file: "src/worker/creditSweepScheduler.ts",
    turnRef: "Scheduler Sweep",
    title: "Gunakan token UUID + Lua compare-and-delete lock, default apply=false & perbaiki ESM import",
    problem:
      "Lock Redis memakai process.pid (hampir selalu '1' di dalam container) dan releaseLock memanggil DEL tanpa cek kepemilikan—jika sweep lewat TTL 120s, instance lama menghapus lock instance baru. Selain itu payload.apply ?? true berisiko refund otomatis saat field hilang, dan require.main === module / alias '@/' gagal di Node ESM hasil build dist/.",
    impact:
      "Dua instance bisa menjalankan sweep bersamaan, refund aktif tak sengaja di staging, dan container credit-sweep-worker crash saat boot.",
    beforeCode: `await connection.set(LOCK_KEY, process.pid.toString(), "EX", LOCK_TTL_SEC, "NX");
// ...
await connection.del(LOCK_KEY);
// ...
apply: payload.apply ?? true,
if (require.main === module) { ... }`,
    afterCode: `import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const RELEASE_LOCK_LUA = \`
  if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
  else
    return 0
  end
\`;

async function acquireLock(): Promise<string | null> {
  const token = crypto.randomUUID();
  const res = await queueConn.set(LOCK_KEY, token, "EX", LOCK_TTL_SEC, "NX");
  return res === "OK" ? token : null;
}

async function releaseLock(token: string): Promise<void> {
  await queueConn.eval(RELEASE_LOCK_LUA, 1, LOCK_KEY, token).catch(() => {});
}

// Aman default ke dry-run:
apply: payload.apply === true,

// Kompatibel ESM (gunakan duplicate connection untuk Worker & import relatif):
const workerConn = queueConn.duplicate();
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // boot scheduler & worker, lalu tutup dengan await queueConn.quit()
}`,
  },
  {
    id: "credit-sweep-alert-fixes",
    category: "API & Credit Ledger",
    severity: "Tinggi",
    file: "src/alerts/creditSweepAlert.ts & sweepStaleReservations.ts",
    turnRef: "Alert Webhook",
    title: "Perbaiki logika minCredits=0, dry-run alert kosong, timestamp HMAC & status boolean refund",
    problem:
      "Default SWEEP_ALERT_MIN_CREDITS=0 membuat kondisi 'totalRefundedCredits >= 0' selalu true (alert terus berbunyi walau di bawah minCount). Di mode DRY-RUN, refundedItems selalu kosong sehingga SWEEP_ALERT_ON_DRY_RUN=true tidak pernah mengirim alert. Selain itu refundSingleReservation bertipe void (bisa over-report) dan signature HMAC belum menyertakan X-Sweep-Timestamp.",
    impact:
      "Terjadi alert storm di produksi, dry-run alert tidak pernah teruji, dan laporan jumlah refund bisa tidak akurat.",
    beforeCode: `const isAnomaly =
  payload.summary.refundedCount >= minCount ||
  payload.summary.totalRefundedCredits >= minCredits; // 0 >= 0 selalu true!
// ...
if (!apply) continue; // refundedItems selalu [] di DRY-RUN`,
    afterCode: `// 1. Threshold aman: abaikan batas bernilai <= 0
const hitCount = minCount > 0 && payload.summary.refundedCount >= minCount;
const hitCredits = minCredits > 0 && payload.summary.totalRefundedCredits >= minCredits;
if (!hitCount && !hitCredits) return false;

// 2. Validasi URL & sertakan timestamp pada signature HMAC (anti-replay)
const parsedUrl = new URL(webhookUrl);
if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") return false;
const ts = String(Math.floor(Date.now() / 1000));
headers["X-Sweep-Timestamp"] = ts;
if (secret) {
  headers["X-Sweep-Signature-256"] = \`sha256=\${signPayload(\`\${ts}.\${rawBody}\`, secret)}\`;
}

// 3. Kembalikan boolean dari refundSingleReservation & pakai candidates saat DRY-RUN
const didRefund = await refundSingleReservation(row);
if (didRefund) refundedItems.push(mappedRow);`,
  },
  {
    id: "render-worker-complete-pipeline",
    category: "FFmpeg & Render",
    severity: "Kritis",
    file: "src/worker/renderWorker.ts",
    turnRef: "Blueprint Final",
    title: "Blueprint renderWorker.ts lengkap: video_clip, 5 motion, VO sync, xfade, cache & webhook HMAC",
    problem:
      "Versi sebelumnya belum menangani mode video_clip, hanya memakai zoom_in, tidak menyinkronkan durasi VO (berisiko audio terpotong), tidak memakai xfade, belum memvalidasi path lokal, dan belum mengirim timestamp pada signature webhook.",
    impact:
      "Render gagal saat ada adegan video_clip, audio/video tidak presisi, risiko path traversal saat menulis klip sementara, dan webhook rentan replay.",
    beforeCode: `// Hanya zoom_in + scale tanpa crop + pcm_s16le di .mp4 + [bgm_base] yatim
const sceneClip = path.join(workDir, \`\${sc.id}_\${sc.render_hash}.mp4\`);
// ...
"-c:a", "pcm_s16le",`,
    afterCode: `import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

type Motion = "zoom_in" | "zoom_out" | "pan_left" | "pan_right" | "static";

function safeResolve(baseDir: string, ...parts: string[]): string {
  const base = path.resolve(baseDir);
  const target = path.resolve(base, ...parts);
  if (!target.startsWith(base + path.sep)) {
    throw new Error(\`Path tidak valid di luar direktori kerja: \${target}\`);
  }
  return target;
}

function buildMotionFilter(motion: Motion, w: number, h: number, fps: number, frames: number): string {
  const base = \`scale=\${w * 2}:\${h * 2}:force_original_aspect_ratio=increase,crop=\${w * 2}:\${h * 2}\`;
  if (motion === "zoom_out") {
    return \`\${base},zoompan=z='if(eq(on,1),1.15,max(1.0,zoom-0.0015))':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=\${frames}:s=\${w}x\${h}:fps=\${fps}\`;
  }
  if (motion === "pan_left") {
    return \`\${base},zoompan=z='1.12':x='(iw-iw/zoom)*(1-on/\${frames})':y='ih/2-(ih/zoom/2)':d=\${frames}:s=\${w}x\${h}:fps=\${fps}\`;
  }
  if (motion === "pan_right") {
    return \`\${base},zoompan=z='1.12':x='(iw-iw/zoom)*(on/\${frames})':y='ih/2-(ih/zoom/2)':d=\${frames}:s=\${w}x\${h}:fps=\${fps}\`;
  }
  if (motion === "static") {
    return \`scale=\${w}:\${h}:force_original_aspect_ratio=increase,crop=\${w}:\${h},fps=\${fps}\`;
  }
  return \`\${base},zoompan=z='min(zoom+0.0015,1.15)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=\${frames}:s=\${w}x\${h}:fps=\${fps}\`;
}

// 1. Render satu scene ke .mkv lossless (FLAC) dengan kunci cache aspect + fps
export async function renderSceneClip(opts: {
  cacheDir: string;
  sceneId: string;
  renderHash: string;
  mode: "ken_burns" | "video_clip";
  motion: Motion;
  visualPath: string;
  voPath: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
}): Promise<string> {
  const safeId = opts.sceneId.replace(/[^A-Za-z0-9_-]/g, "");
  const safeHash = opts.renderHash.replace(/[^A-Za-z0-9_-]/g, "");
  const out = safeResolve(
    opts.cacheDir,
    \`\${safeId}_\${opts.width}x\${opts.height}_\${opts.fps}fps_\${safeHash}.mkv\`
  );
  try {
    await fs.access(out);
    return out; // Cache hit
  } catch {}

  const frames = Math.max(1, Math.round(opts.durationSec * opts.fps));
  const vFilter =
    opts.mode === "video_clip"
      ? \`scale=\${opts.width}:\${opts.height}:force_original_aspect_ratio=increase,crop=\${opts.width}:\${opts.height},fps=\${opts.fps},trim=0:\${opts.durationSec},setpts=PTS-STARTPTS\`
      : buildMotionFilter(opts.motion, opts.width, opts.height, opts.fps, frames);

  // apad + atrim memastikan audio selalu pas sepanjang durasi adegan
  const aFilter = \`apad=pad_dur=\${opts.durationSec},atrim=0:\${opts.durationSec},asetpts=PTS-STARTPTS\`;
  const args = [
    "-y",
    ...(opts.mode === "video_clip" ? ["-stream_loop", "-1"] : ["-loop", "1"]),
    "-i", opts.visualPath,
    "-i", opts.voPath,
    "-filter_complex", \`[0:v]\${vFilter}[v];[1:a]\${aFilter}[a]\`,
    "-map", "[v]", "-map", "[a]",
    "-t", String(opts.durationSec),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
    "-c:a", "flac",
    out,
  ];
  await execFileAsync("ffmpeg", args, { maxBuffer: 8 * 1024 * 1024 });
  return out;
}

// 2. Mix BGM opsional (sidechain tanpa [bgm_base] yatim + normalize=0) & burn-in ASS (-c:a copy)
export async function finalizeMaster(opts: {
  workDir: string;
  concatPath: string;
  bgmPath: string | null;
  assPath: string;
  finalOut: string;
}): Promise<void> {
  const mixed = safeResolve(opts.workDir, "mixed.mp4");
  if (opts.bgmPath) {
    await execFileAsync("ffmpeg", [
      "-y", "-i", opts.concatPath, "-stream_loop", "-1", "-i", opts.bgmPath,
      "-filter_complex",
      "[1:a]volume=-16dB[bgm_in];[0:a]asplit=2[vo_mix][vo_sc];" +
        "[bgm_in][vo_sc]sidechaincompress=threshold=0.04:ratio=6:attack=50:release=400:makeup=1[bgm_ducked];" +
        "[vo_mix][bgm_ducked]amix=inputs=2:duration=first:normalize=0:dropout_transition=2[aout]",
      "-map", "0:v", "-map", "[aout]",
      "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", mixed,
    ]);
  } else {
    await execFileAsync("ffmpeg", [
      "-y", "-i", opts.concatPath, "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", mixed,
    ]);
  }
  const escapedAss = opts.assPath.replace(/\\\\/g, "/").replace(/:/g, "\\\\:").replace(/'/g, "\\\\'");
  await execFileAsync("ffmpeg", [
    "-y", "-i", mixed, "-vf", \`subtitles='\${escapedAss}'\`,
    "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p",
    "-c:a", "copy", "-movflags", "+faststart", opts.finalOut,
  ]);
}

// 3. Webhook completion ber-signature HMAC-SHA256 + X-Render-Timestamp
export async function sendRenderWebhook(url: string, secret: string, payload: unknown): Promise<void> {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Skema webhook URL tidak didukung");
  }
  const raw = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = crypto.createHmac("sha256", secret).update(\`\${ts}.\${raw}\`).digest("hex");
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Render-Timestamp": ts,
      "X-Render-Signature-256": \`sha256=\${sig}\`,
    },
    body: raw,
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(\`Webhook gagal (\${res.status})\`);
}`,
  },
  {
    id: "api-health-readiness",
    category: "Storage & Docker",
    severity: "Tinggi",
    file: "src/app/api/health/route.ts",
    turnRef: "Observability",
    title: "Cek kesiapan PostgreSQL, Redis & MinIO/R2 di /api/health (bukan sekadar status ok)",
    problem:
      "Endpoint /api/health statis selalu membalas HTTP 200 meski database, Redis, atau bucket storage sedang down.",
    impact:
      "Load balancer dan Docker healthcheck tetap mengarahkan trafik pengguna ke instance yang rusak.",
    beforeCode: `export async function GET() {
  return NextResponse.json({ status: "ok" });
}`,
    afterCode: `import { HeadBucketCommand } from "@aws-sdk/client-s3";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { redis } from "@/lib/redis";
import { r2 } from "@/storage/r2Client";

async function withTimeout<T>(p: Promise<T>, ms = 2500): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), ms)),
  ]);
}

export async function GET() {
  const [pg, rd, s3] = await Promise.allSettled([
    withTimeout(db.query("SELECT 1")),
    withTimeout(redis.ping()),
    withTimeout(r2.send(new HeadBucketCommand({ Bucket: process.env.R2_BUCKET! }))),
  ]);
  const checks = {
    postgres: pg.status === "fulfilled",
    redis: rd.status === "fulfilled",
    storage: s3.status === "fulfilled",
  };
  const ok = checks.postgres && checks.redis && checks.storage;
  return NextResponse.json({ ok, checks }, { status: ok ? 200 : 503 });
}`,
  },
  {
    id: "payment-topup-idempotent",
    category: "API & Credit Ledger",
    severity: "Kritis",
    file: "src/app/api/webhooks/payment/route.ts",
    turnRef: "Monetisasi",
    title: "Webhook top-up kredit idempotent dengan verifikasi HMAC timing-safe & transaksi PG",
    problem:
      "Penambahan saldo kredit dari payment gateway rawan double-credit jika provider mengirim ulang webhook (retry) atau rawan manipulasi jika signature tidak dicek dengan timingSafeEqual.",
    impact:
      "Saldo pengguna bisa bertambah ganda saat retry jaringan atau dipalsukan tanpa validasi timestamp.",
    beforeCode: `// Langsung UPDATE credit_wallets tanpa idempotency key & tanpa cek signature`,
    afterCode: `import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";

const TopupSchema = z.object({
  event_id: z.string().min(4).max(120),
  owner_id: z.string().min(2).max(120),
  credits: z.number().int().positive().max(1_000_000),
  status: z.literal("paid"),
});

function verifyHmac(rawBody: string, ts: string, sigHeader: string, secret: string): boolean {
  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(ts));
  if (!Number.isFinite(age) || age > 300) return false;
  const expected = \`sha256=\${crypto.createHmac("sha256", secret).update(\`\${ts}.\${rawBody}\`).digest("hex")}\`;
  const a = Buffer.from(sigHeader);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  const secret = process.env.PAYMENT_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "Server misconfigured" }, { status: 500 });

  const raw = await req.text();
  const ts = req.headers.get("x-payment-timestamp") ?? "";
  const sig = req.headers.get("x-payment-signature-256") ?? "";
  if (!verifyHmac(raw, ts, sig, secret)) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  const parsed = TopupSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) return NextResponse.json({ error: "Invalid payload" }, { status: 400 });

  const { event_id, owner_id, credits } = parsed.data;
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const dup = await client.query(
      "SELECT 1 FROM credit_ledger WHERE reservation_key = $1 LIMIT 1",
      [\`topup:\${event_id}\`]
    );
    if (dup.rowCount && dup.rowCount > 0) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: true, duplicate: true });
    }
    const w = await client.query(
      \`INSERT INTO credit_wallets (owner_id, balance_credits, reserved_credits)
       VALUES ($1, $2, 0)
       ON CONFLICT (owner_id) DO UPDATE
         SET balance_credits = credit_wallets.balance_credits + EXCLUDED.balance_credits,
             updated_at = NOW()
       RETURNING balance_credits, reserved_credits\`,
      [owner_id, credits]
    );
    await client.query(
      \`INSERT INTO credit_ledger (owner_id, reservation_key, entry_type,
         delta_balance, delta_reserved, balance_after, reserved_after, reason)
       VALUES ($1, $2, 'topup', $3, 0, $4, $5, 'payment_webhook')\`,
      [owner_id, \`topup:\${event_id}\`, credits, w.rows[0].balance_credits, w.rows[0].reserved_credits]
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, balance: w.rows[0].balance_credits });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}`,
  },
  {
    id: "alert-webhook-receiver-dedup",
    category: "Keamanan & Reliabilitas",
    severity: "Sedang",
    file: "src/app/api/webhooks/alerts/route.ts",
    turnRef: "Alerting",
    title: "Tambahkan deduplikasi cooldown Redis 5 menit pada penerima alert sweep",
    problem:
      "Saat reservasi stale memicu refund beruntun, scheduler bisa membanjiri channel Telegram/Discord/Slack dengan notifikasi identik.",
    impact:
      "Tim mudah mengabaikan alert penting karena kelelahan notifikasi (alert fatigue).",
    beforeCode: `// Langsung teruskan setiap POST webhook alert ke Telegram/Discord tanpa cooldown`,
    afterCode: `const cooldownKey = \`alert:cooldown:\${payload.event}:\${payload.mode}\`;
const allowed = await redis.set(cooldownKey, "1", "EX", 300, "NX");
if (allowed !== "OK") {
  return NextResponse.json({ ok: true, suppressed: true });
}
// Verifikasi X-Sweep-Timestamp & X-Sweep-Signature-256 (timingSafeEqual)
// lalu kirim pesan ringkas ke Telegram/Discord/Slack webhook`,
  },
  {
    id: "live-render-progress-sse",
    category: "Keamanan & Reliabilitas",
    severity: "Tinggi",
    file: "src/worker/renderWorker.ts",
    turnRef: "Live Progress SSE",
    title: "Kirim progres render per adegan ke POST /api/webhooks/render agar SSE studio ter-update real-time",
    problem:
      "Worker render sebelumnya hanya mengirim webhook satu kali saat job selesai, sehingga editor tidak menampilkan persentase progres maupun tahap FFmpeg yang sedang berjalan.",
    impact:
      "Pengguna tidak tahu apakah render masih berjalan, sedang burn-in subtitle, atau macet di adegan tertentu.",
    beforeCode: `// Hanya kirim webhook saat completed/failed tanpa progress_pct per adegan`,
    afterCode: `await sendRenderWebhook(webhookUrl, process.env.RENDER_WEBHOOK_SECRET!, {
  job_id: jobId,
  project_id: projectId,
  aspect,
  manifest_hash: manifestHash,
  state: "processing",
  progress_pct: Math.round((doneScenes / totalScenes) * 85),
  stage_label: \`Merender adegan \${doneScenes}/\${totalScenes}\`,
  completed_scenes: doneScenes,
  total_scenes: totalScenes,
});
// Lalu kirim progress_pct: 92 saat mixing BGM & subtitle burn-in, dan 100 + output_url saat completed.`,
  },
];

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
];

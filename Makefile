.PHONY: help build up down logs-render logs-asset logs-all smoke ps migrate check-infra seed e2e clean-demo reset-demo

-include .env.local

COMPOSE_PROJECT_NAME ?= story_studio
R2_BUCKET ?= story-studio-assets
R2_ENDPOINT ?= http://localhost:9000
R2_ACCESS_KEY_ID ?= minioadmin
R2_SECRET_ACCESS_KEY ?= minioadminpassword
DATABASE_URL ?= postgresql://story_user:story_password@localhost:5432/story_studio
E2E_BASE_URL ?= http://localhost:3000
E2E_PROJECT_ID ?= prj_demo_001
E2E_ASPECT ?= 9:16
E2E_FORCE ?= false
E2E_POLL_MS ?= 2500
E2E_TIMEOUT_MS ?= 180000
E2E_WEBHOOK_URL ?= http://host.docker.internal:3000/api/webhooks/render
E2E_AUTH_TOKEN ?=

help:
	@echo "Target tersedia:"
	@echo "  make build       - Build TypeScript / aplikasi (npm run build)"
	@echo "  make up          - Build & jalankan stack Docker Compose"
	@echo "  make down        - Matikan stack Docker Compose"
	@echo "  make migrate     - Jalankan migrasi SQL di ./migrations secara berurutan"
	@echo "  make check-infra - Verifikasi koneksi PostgreSQL, Redis, dan bucket MinIO"
	@echo "  make seed        - Seed wallet kredit & proyek demo lokal"
	@echo "  make clean-demo  - Hapus job Redis BullMQ, objek MinIO, temp volume, & DB $(E2E_PROJECT_ID)"
	@echo "  make reset-demo  - Stop worker, clean-demo, seed ulang, lalu start worker kembali"
	@echo "  make logs-render - Pantau log render-worker"
	@echo "  make logs-asset  - Pantau log asset-worker"
	@echo "  make logs-all    - Pantau log kedua worker"
	@echo "  make smoke       - Jalankan smoke test ledger kredit"
	@echo "  make e2e         - Jalankan verifikasi E2E aset + render untuk prj_demo_001"
	@echo "  make ps          - Cek status & healthcheck container"

build:
	npm run build

up: build
	docker compose up -d --build

down:
	docker compose down

migrate:
	@command -v psql >/dev/null 2>&1 || { echo "[migrate] Error: psql belum terpasang."; exit 1; }
	@set -e; \
	found=0; \
	for f in $$(ls -1 migrations/*.sql 2>/dev/null | LC_ALL=C sort); do \
		found=1; \
		echo "[migrate] Applying $$f"; \
		psql "$(DATABASE_URL)" -v ON_ERROR_STOP=1 -f "$$f"; \
	done; \
	if [ "$$found" -eq 0 ]; then \
		echo "[migrate] Tidak ada file .sql di ./migrations"; \
		exit 1; \
	fi; \
	echo "[migrate] Selesai."

check-infra:
	npx tsx scripts/checkInfra.ts

seed: check-infra
	npx tsx scripts/seedLocal.ts

clean-demo:
	@command -v psql >/dev/null 2>&1 || { echo "[clean-demo] Error: psql belum terpasang."; exit 1; }
	@printf '%s' "$(E2E_PROJECT_ID)" | grep -Eq '^[A-Za-z0-9_-]+$$' || { \
		echo "[clean-demo] Ditolak: E2E_PROJECT_ID hanya boleh berisi huruf, angka, _ atau -."; \
		exit 1; \
	}
	@case "$(E2E_PROJECT_ID)" in \
		prj_demo_*|prj_test_*) ;; \
		*) \
			if [ "$${ALLOW_NON_DEMO:-0}" != "1" ]; then \
				echo "[clean-demo] Ditolak: E2E_PROJECT_ID='$(E2E_PROJECT_ID)' bukan proyek uji (harus prj_demo_* atau prj_test_*). Set ALLOW_NON_DEMO=1 jika memang sengaja."; \
				exit 1; \
			fi ;; \
	esac
	@echo "[clean-demo] Membersihkan job stale BullMQ Redis untuk project_id=$(E2E_PROJECT_ID)..."
	@if docker compose ps --status running --services 2>/dev/null | grep -qx "redis"; then \
		docker compose exec -T -e CLEAN_PROJECT_ID="$(E2E_PROJECT_ID)" redis sh -c ' \
			for q in video-render scene-assets; do \
				ids=""; \
				for k in $$(redis-cli --scan --pattern "bull:$${q}:*"); do \
					id="$${k#bull:$${q}:}"; \
					case "$$id" in *:*|"") continue ;; esac; \
					[ "$$(redis-cli TYPE "$$k")" = "hash" ] || continue; \
					data="$$(redis-cli HGET "$$k" data 2>/dev/null || true)"; \
					case "$$data" in \
						*"\"project_id\":\"$${CLEAN_PROJECT_ID}\""*) \
							if redis-cli EXISTS "bull:$${q}:$${id}:lock" | grep -qx "1"; then \
								echo "[clean-demo] Skip active locked job bull:$${q}:$${id}"; \
								continue; \
							fi; \
							ids="$$ids $$id" ;; \
					esac; \
				done; \
				for id in $$ids; do \
					for l in wait paused active; do \
						redis-cli LREM "bull:$${q}:$$l" 0 "$$id" >/dev/null 2>&1 || true; \
					done; \
					for z in delayed completed failed prioritized waiting-children; do \
						redis-cli ZREM "bull:$${q}:$$z" "$$id" >/dev/null 2>&1 || true; \
					done; \
					redis-cli DEL "bull:$${q}:$$id" "bull:$${q}:$${id}:logs" >/dev/null 2>&1 || true; \
				done; \
			done' || true; \
	else \
		echo "[clean-demo] Skip Redis: service redis sedang tidak berjalan."; \
	fi
	@echo "[clean-demo] Menghapus objek MinIO/R2 untuk project_id=$(E2E_PROJECT_ID)..."
	@if command -v aws >/dev/null 2>&1; then \
		AWS_ENDPOINT_URL="$(R2_ENDPOINT)" \
		AWS_ACCESS_KEY_ID="$(R2_ACCESS_KEY_ID)" \
		AWS_SECRET_ACCESS_KEY="$(R2_SECRET_ACCESS_KEY)" \
		aws s3 rm "s3://$(R2_BUCKET)/assets/$(E2E_PROJECT_ID)/" --recursive || true; \
		AWS_ENDPOINT_URL="$(R2_ENDPOINT)" \
		AWS_ACCESS_KEY_ID="$(R2_ACCESS_KEY_ID)" \
		AWS_SECRET_ACCESS_KEY="$(R2_SECRET_ACCESS_KEY)" \
		aws s3 rm "s3://$(R2_BUCKET)/renders/$(E2E_PROJECT_ID)/" --recursive || true; \
	else \
		docker compose run --rm --no-deps \
			-e MC_ENDPOINT="$${MC_ENDPOINT:-http://minio:9000}" \
			-e MC_KEY="$(R2_ACCESS_KEY_ID)" \
			-e MC_SECRET="$(R2_SECRET_ACCESS_KEY)" \
			-e MC_BUCKET="$(R2_BUCKET)" \
			-e MC_PROJECT="$(E2E_PROJECT_ID)" \
			--entrypoint /bin/sh minio-init -c \
			'mc alias set local "$$MC_ENDPOINT" "$$MC_KEY" "$$MC_SECRET" >/dev/null && \
			 mc rm --recursive --force "local/$$MC_BUCKET/assets/$$MC_PROJECT" || true; \
			 mc rm --recursive --force "local/$$MC_BUCKET/renders/$$MC_PROJECT" || true'; \
	fi
	@echo "[clean-demo] Membersihkan folder kerja sementara di volume render_tmp & asset_tmp..."
	@if docker compose ps --status running --services 2>/dev/null | grep -qx "render-worker"; then \
		docker compose exec -T render-worker sh -c 'rm -rf -- /tmp/render-jobs/*"$$1"*' _ "$(E2E_PROJECT_ID)" || true; \
	else \
		docker run --rm -v "$(COMPOSE_PROJECT_NAME)_render_tmp:/tmp/render-jobs" alpine:3.20 \
			sh -c 'rm -rf -- /tmp/render-jobs/*"$$1"*' _ "$(E2E_PROJECT_ID)" 2>/dev/null || true; \
	fi
	@if docker compose ps --status running --services 2>/dev/null | grep -qx "asset-worker"; then \
		docker compose exec -T asset-worker sh -c 'rm -rf -- /tmp/asset-jobs/*"$$1"*' _ "$(E2E_PROJECT_ID)" || true; \
	else \
		docker run --rm -v "$(COMPOSE_PROJECT_NAME)_asset_tmp:/tmp/asset-jobs" alpine:3.20 \
			sh -c 'rm -rf -- /tmp/asset-jobs/*"$$1"*' _ "$(E2E_PROJECT_ID)" 2>/dev/null || true; \
	fi
	@echo "[clean-demo] Menghapus data uji PostgreSQL untuk project_id=$(E2E_PROJECT_ID)..."
	@printf '%s\n' \
		"DELETE FROM credit_ledger WHERE reservation_key IN (SELECT reservation_key FROM credit_reservations WHERE project_id = :'project_id');" \
		"DELETE FROM credit_reservations WHERE project_id = :'project_id';" \
		"DELETE FROM render_jobs WHERE project_id = :'project_id';" \
		"DELETE FROM scenes WHERE project_id = :'project_id';" \
		"DELETE FROM projects WHERE project_id = :'project_id';" \
	| psql "$(DATABASE_URL)" -1 -v ON_ERROR_STOP=1 -v project_id="$(E2E_PROJECT_ID)"
	@echo "[clean-demo] Selesai."

reset-demo:
	@set -e; \
	restart_workers() { \
		rc=$$?; \
		echo "[reset-demo] Menyalakan render-worker & asset-worker kembali..."; \
		docker compose start render-worker asset-worker || true; \
		exit $$rc; \
	}; \
	echo "[reset-demo] Menghentikan render-worker & asset-worker sementara..."; \
	docker compose stop render-worker asset-worker || true; \
	trap restart_workers EXIT; \
	$(MAKE) clean-demo \
		COMPOSE_PROJECT_NAME="$(COMPOSE_PROJECT_NAME)" \
		E2E_PROJECT_ID="$(E2E_PROJECT_ID)" \
		R2_BUCKET="$(R2_BUCKET)" \
		R2_ENDPOINT="$(R2_ENDPOINT)" \
		R2_ACCESS_KEY_ID="$(R2_ACCESS_KEY_ID)" \
		R2_SECRET_ACCESS_KEY="$(R2_SECRET_ACCESS_KEY)" \
		DATABASE_URL="$(DATABASE_URL)" \
		ALLOW_NON_DEMO="$${ALLOW_NON_DEMO:-0}"; \
	$(MAKE) seed DATABASE_URL="$(DATABASE_URL)"; \
	echo "[reset-demo] Selesai."

logs-render:
	docker compose logs -f render-worker

logs-asset:
	docker compose logs -f asset-worker

logs-all:
	docker compose logs -f render-worker asset-worker

smoke: check-infra
	npx tsx scripts/smokeTestCredits.ts

e2e: check-infra
	E2E_BASE_URL="$(E2E_BASE_URL)" \
	E2E_PROJECT_ID="$(E2E_PROJECT_ID)" \
	E2E_ASPECT="$(E2E_ASPECT)" \
	E2E_FORCE="$(E2E_FORCE)" \
	E2E_POLL_MS="$(E2E_POLL_MS)" \
	E2E_TIMEOUT_MS="$(E2E_TIMEOUT_MS)" \
	E2E_WEBHOOK_URL="$(E2E_WEBHOOK_URL)" \
	E2E_AUTH_TOKEN="$(E2E_AUTH_TOKEN)" \
	npx tsx scripts/e2eDemo.ts

ps:
	docker compose ps

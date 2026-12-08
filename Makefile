.PHONY: infra backend frontend dev build clean

# Запустить инфраструктуру (БД, MinIO)
infra:
	docker compose up -d postgres minio

# Production сборка (с Nginx)
prod:
	docker compose --profile production up -d --build

# Запустить бэкенд (локально, вне Docker)
backend:
	cd backend && ./gradlew run

# Собрать и запустить фронтенд SSR (локально)
frontend:
	cd frontend && npm run build && npm run serve:ssr:frontend

# Запустить всё для разработки (инфра + отдельные терминалы)
dev: infra
	@echo "=== Запусти в отдельных терминалах ==="
	@echo "  make backend"
	@echo "  make frontend"
	@echo ""
	@echo "Фронтенд: http://localhost:4000"
	@echo "Бэкенд:   http://localhost:8080/api/health"

# Остановить инфраструктуру
stop:
	docker compose down

# Очистить всё (включая volume-ы)
clean:
	docker compose down -v

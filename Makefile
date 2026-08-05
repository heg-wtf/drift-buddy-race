NPM ?= npm
PORT ?= 8080

.DEFAULT_GOAL := help

.PHONY: help install format format-check lint typecheck test test-watch check build server run preview clean

help: ## 사용 가능한 타겟 출력
	@grep -hE '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) \
		| awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}'

install: ## 의존성 설치
	$(NPM) ci

format: ## prettier로 포맷 적용
	npx prettier --write .

format-check: ## 포맷 위반 검사 (수정하지 않음)
	npx prettier --check .

lint: ## eslint 정적 분석
	$(NPM) run lint

# `vite build`는 swc를 쓰므로 타입 검증을 하지 않는다. tsconfig.json은
# "files": [] + references 구조라 `tsc --noEmit`은 0개 파일을 검사하므로
# 반드시 `tsc -b`여야 한다.
typecheck: ## 타입 검사 (tsc -b)
	$(NPM) run typecheck

test: ## 단위 테스트 실행
	$(NPM) run test

test-watch: ## 단위 테스트 watch 모드
	$(NPM) run test:watch

check: format-check lint typecheck test ## CI와 동일한 전체 검증

build: ## 프로덕션 빌드
	$(NPM) run build

server: ## 개발 서버 (hot-reload)
	npx vite --port $(PORT)

run: server ## server의 별칭

preview: build ## 빌드 산출물 로컬 서빙
	$(NPM) run preview

clean: ## 빌드 산출물 및 증분 빌드 상태 정리
	rm -rf dist
	rm -f *.tsbuildinfo

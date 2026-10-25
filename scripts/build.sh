#!/usr/bin/env bash
# Сборка и запуск app без деплоя (без git pull): локальная сборка образа с версией коммита.
# Использование: ./scripts/build.sh
# Новые BuildKit считают build network: host привилегией и требуют --allow=network.host,
# которого нет в `docker compose build`, поэтому сборка идёт через buildx bake.
set -euo pipefail
cd "$(dirname "$0")/.."

if docker compose version >/dev/null 2>&1; then
  DC="docker compose"
else
  DC="docker-compose"
fi

GIT_COMMIT="${GIT_COMMIT:-$(git rev-parse HEAD)}"
GIT_COMMIT_DATE="${GIT_COMMIT_DATE:-$(git log -1 --format=%cI)}"
export GIT_COMMIT GIT_COMMIT_DATE
echo ">> Сборка: $GIT_COMMIT ($GIT_COMMIT_DATE)"

build_app() {
  if docker buildx version >/dev/null 2>&1 && \
     docker buildx bake --help 2>/dev/null | grep -q -- '--allow' && \
     $DC build --help 2>/dev/null | grep -q -- '--print'; then
    local bake_file
    bake_file="$(mktemp)"
    if $DC build --print > "$bake_file" 2>/dev/null; then
      if docker buildx bake -f "$bake_file" --allow=network.host app; then
        rm -f "$bake_file"
        return 0
      fi
      rm -f "$bake_file"
      return 1
    fi
    rm -f "$bake_file"
  fi
  $DC build --build-arg "GIT_COMMIT=$GIT_COMMIT" --build-arg "GIT_COMMIT_DATE=$GIT_COMMIT_DATE" app
}

build_app

echo ">> Запуск app"
$DC up -d --force-recreate --no-deps app
$DC ps app

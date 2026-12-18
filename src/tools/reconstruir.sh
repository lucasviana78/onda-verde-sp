#!/usr/bin/env bash
# Recomeça com banco limpo e os resultados mais recentes.
cd "$(dirname "$0")/../.."
docker compose --profile feed down -v
docker compose up -d --build
echo TERMINOU

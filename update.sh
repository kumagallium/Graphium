#!/usr/bin/env bash
# Graphium update — rebuild and restart
#
# The optional Crucible Registry (docker-compose.registry.yml) is not started by
# default. To update it together with Graphium:
#   GRAPHIUM_WITH_REGISTRY=1 ./update.sh
set -euo pipefail

FILES=(-f docker-compose.yml)
if [ "${GRAPHIUM_WITH_REGISTRY:-}" = "1" ]; then
  FILES+=(-f docker-compose.registry.yml)
fi

if [ "${GRAPHIUM_WITH_REGISTRY:-}" = "1" ]; then
  echo "==> Pulling latest Registry images..."
  docker compose "${FILES[@]}" pull crucible-api crucible-ui socket-proxy
fi

echo "==> Rebuilding and restarting..."
# --remove-orphans: containers of services that are no longer part of the
# selected files are stopped and removed (their data volumes are kept).
docker compose "${FILES[@]}" up -d --build --remove-orphans

echo ""
echo "Done! Services:"
echo "  Graphium          http://localhost:5174/Graphium/"
if [ "${GRAPHIUM_WITH_REGISTRY:-}" = "1" ]; then
  echo "  Crucible Registry http://localhost:8081"
else
  echo ""
  echo "The optional Crucible Registry is not started by default."
  echo "To run it too: GRAPHIUM_WITH_REGISTRY=1 ./update.sh"
fi

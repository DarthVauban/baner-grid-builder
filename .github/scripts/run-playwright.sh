#!/usr/bin/env bash
set -euo pipefail

# Match the browsers to npm ci's locked test dependency. The Noble image and
# Ubuntu runner share the same platform for the installed native npm modules.
playwright_version="$(node -p "require('@playwright/test/package.json').version")"
if [[ ! "$playwright_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "::error::Cannot determine a stable installed Playwright version." >&2
  exit 1
fi
image="mcr.microsoft.com/playwright:v${playwright_version}-noble"

# Give a cold runner time to download and extract the browser layers. Keep
# later attempts bounded so the workflow still has time to run the E2E suite.
pull_timeouts=(10m 4m 3m)
for index in "${!pull_timeouts[@]}"; do
  attempt=$((index + 1))
  pull_timeout="${pull_timeouts[index]}"
  if timeout --kill-after=10s "$pull_timeout" docker pull "$image"; then
    break
  else
    pull_status=$?
  fi
  failure="exit $pull_status, time limit $pull_timeout"
  if [ "$pull_status" -eq 124 ]; then
    failure="timed out after $pull_timeout (exit $pull_status)"
  fi
  if [ "$attempt" -eq "${#pull_timeouts[@]}" ]; then
    echo "::error::Playwright image pull failed after $attempt attempts ($failure)." >&2
    exit 1
  fi
  echo "::warning::Playwright image pull failed (attempt $attempt/${#pull_timeouts[@]}, $failure). Retrying in $((attempt * 10))s..." >&2
  sleep "$((attempt * 10))"
done

# Run the image that was actually pulled, without another registry lookup.
image_id="$(docker image inspect "$image" --format '{{.Id}}')"
if [[ ! "$image_id" =~ ^sha256:[0-9a-f]{64}$ ]]; then
  echo "::error::Cannot determine the pulled Playwright image ID." >&2
  exit 1
fi

docker run --pull=never --rm --init --ipc=host \
  --mount "type=bind,source=$(pwd -P),target=/workspace" \
  --workdir /workspace \
  --env CI=true \
  "$image_id" npm run test:e2e

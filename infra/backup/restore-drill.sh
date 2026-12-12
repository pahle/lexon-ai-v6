#!/bin/sh
# F20 task 4 (spec S5): operator entrypoint for the executable Spike S5
# restore drill. Runs the real pgBackRest + rclone-crypt disaster restore
# rehearsal end-to-end and prints the measured RTO as [SPIKE-S5-RTO].
set -eu
cd "$(dirname "$0")/../.."
exec pnpm --filter @lexon/backend exec vitest run \
  --config ../vitest.config.ts \
  --project backend-integration \
  test/integration/restore-drill-s5.spec.ts

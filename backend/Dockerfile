ARG NODE_IMAGE
FROM ${NODE_IMAGE} AS dependencies
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install --global "$(node --input-type=module -e 'import {readFileSync} from "node:fs"; process.stdout.write(JSON.parse(readFileSync("package.json","utf8")).packageManager)')"
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json
COPY shared/package.json shared/package.json
COPY evals/package.json evals/package.json
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile

FROM dependencies AS build
COPY tsconfig.base.json ./
COPY scripts/container-images.mjs scripts/container-images.d.mts scripts/
COPY shared shared
COPY backend backend
RUN pnpm --filter @lexon/contracts build && pnpm --filter @lexon/backend build
RUN pnpm --filter @lexon/backend deploy --prod --legacy /production/backend

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /production/backend/node_modules backend/node_modules
COPY --from=build --chown=node:node /app/backend/package.json backend/package.json
COPY --from=build --chown=node:node /app/backend/dist backend/dist
COPY --from=build --chown=node:node /app/backend/assets backend/assets
COPY --from=build --chown=node:node /app/backend/drizzle backend/drizzle
COPY --from=build --chown=node:node /app/backend/config backend/config
RUN mkdir -p /run/lexon/health && chown node:node /run/lexon/health
USER node

FROM runtime AS api
CMD ["node", "backend/dist/entrypoints/api/main.js"]
FROM runtime AS ai-worker
CMD ["node", "backend/dist/entrypoints/ai-worker/main.js"]
FROM runtime AS dispatcher
CMD ["node", "backend/dist/entrypoints/dispatcher/main.js"]
FROM runtime AS document-worker
USER root
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    apt-get update && apt-get install -y --no-install-recommends \
      'ca-certificates=20250419~deb12u2' \
      'python3=3.11.2-1+b1' \
      'python3-venv=3.11.2-1+b1' \
      'tesseract-ocr=5.3.0-2'
RUN --mount=type=bind,source=backend/ocr-driver/requirements.txt,target=/tmp/lexon-ocr-requirements.txt \
    --mount=type=cache,target=/root/.cache/pip \
    python3 -m venv /opt/lexon/ocr-venv && \
    /opt/lexon/ocr-venv/bin/pip install --require-hashes --no-deps \
      --requirement /tmp/lexon-ocr-requirements.txt
# One-line tessdata tier switch: build with --build-arg TESSDATA_TIER=best.
# The default fast tier is the documented everyday OCR tier; both tiers are
# commit-and-hash pinned in backend/ocr-driver/tessdata-pins.json.
ARG TESSDATA_TIER=fast
RUN --mount=type=bind,source=backend/ocr-driver/install_tessdata.py,target=/tmp/install_tessdata.py \
    --mount=type=bind,source=backend/ocr-driver/tessdata-pins.json,target=/tmp/tessdata-pins.json \
    python3 /tmp/install_tessdata.py \
      --manifest /tmp/tessdata-pins.json \
      --tier "${TESSDATA_TIER}" \
      --output /opt/lexon/tessdata
COPY backend/ocr-driver/ocrmypdf_lexon.py /opt/lexon/ocr-driver/ocrmypdf_lexon.py
COPY backend/ocr-driver/ocr_driver.py /opt/lexon/ocr-driver/ocr_driver.py
COPY backend/ocr-driver/img2pdf_convert.py /opt/lexon/ocr-driver/img2pdf_convert.py
ENV PATH=/opt/lexon/ocr-venv/bin:$PATH \
    PYTHONPATH=/opt/lexon/ocr-driver \
    TESSDATA_PREFIX=/opt/lexon/tessdata
USER node
CMD ["node", "backend/dist/entrypoints/document-worker/main.js"]

FROM runtime AS e2e-test-worker
COPY --chown=node:node backend/test/e2e/chat-worker-main.mjs backend/test/e2e/chat-worker-control.mjs backend/test/e2e/
CMD ["node", "backend/test/e2e/chat-worker-main.mjs"]

FROM document-worker AS production

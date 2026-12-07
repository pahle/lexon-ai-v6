# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183

ARG DEBIAN_IMAGE
FROM ${DEBIAN_IMAGE}

LABEL org.opencontainers.image.source="https://github.com/pahle/lexon-ai-v6" \
      org.opencontainers.image.title="Lexon LibreOffice conversion sandbox" \
      org.opencontainers.image.version="26.8.3.1-0+deb13u1"

WORKDIR /work

# Exact trixie pins (security archive for LibreOffice). python3 is the full
# stdlib package: python3-minimal does not contain http.server. Recommendations
# stay out so the image carries no desktop, Java, or telemetry extras.
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    apt-get update && \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      libreoffice-core=4:26.8.3.1-0+deb13u1 \
      libreoffice-writer=4:26.8.3.1-0+deb13u1 \
      fonts-liberation=1:2.1.5-3 \
      fonts-crosextra-carlito=20230309-2 \
      fonts-crosextra-caladea=20200211-2 \
      python3=3.13.5-1 && \
    groupadd --gid 1001 sandbox && \
    useradd --uid 1001 --gid sandbox --home-dir /work \
      --shell /usr/sbin/nologin --no-create-home sandbox && \
    mkdir -p /work && \
    chown sandbox:sandbox /work

ENV HOME=/work \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

COPY converter.py /opt/libreoffice-sandbox/converter.py

USER sandbox
EXPOSE 8080
ENTRYPOINT ["python3", "/opt/libreoffice-sandbox/converter.py"]

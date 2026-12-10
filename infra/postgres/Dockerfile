# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183

# F8 task 2 (spec S1, research §2.1.3): the stock postgres image ships no
# indonesian.stop and no legal synonym file, and both must live in
# $SHAREDIR/tsearch_data/ on the server filesystem — there is no in-SQL way to
# define synonym dictionaries. This derivative image bakes exactly two files
# into the pinned base; everything else is the stock image untouched.
#
# The files are installed through pg_config --sharedir rather than a hardcoded
# path because the correct location is image-layout dependent (verified
# 2026-12-09: the pinned postgres:17.11-bookworm resolves it to
# /usr/share/postgresql/17 — the /usr/local/share/postgresql layout of the
# alpine images does not exist here). The build fails loudly if the files do
# not land where the server will read them.
#
# indonesian.stop provenance: appendix D of F.Z. Tala, "A Study of Stemming
#   Effects on Information Retrieval in Bahasa Indonesia" (2003), as carried
#   verbatim by the Apache-2.0-licensed Lucene Indonesian analyzer stopword
#   resource, reviewed word-by-word against the Indonesian legal register
#   (the review is recorded in the F8 task-2 PR): the upstream duplicates
#   (selama, sekarang) are deduplicated and exactly one word is removed —
#   "kecil", a content adjective carrying the statutory term "usaha kecil"
#   (UU 20/2008 UMKM). No words are added.
# lexon_legal.syn provenance: generated from the checked-in single source of
#   truth backend/assets/search/legal-abbreviations.csv by
#   scripts/generate-legal-search-assets.mjs; never edit by hand.

ARG POSTGRES_IMAGE
FROM ${POSTGRES_IMAGE}

LABEL org.opencontainers.image.source="https://github.com/pahle/lexon-ai-v6" \
      org.opencontainers.image.title="Lexon PostgreSQL with Indonesian legal text-search data"

COPY tsearch_data/ /tmp/lexon-tsearch/
# The stock tsearch_data files are root-owned 0644 and read by the postgres
# server process at dictionary load time; mirror that shape exactly.
RUN set -eux; \
    sharedir="$(pg_config --sharedir)"; \
    install -o root -g root -m 0644 /tmp/lexon-tsearch/indonesian.stop "$sharedir/tsearch_data/indonesian.stop"; \
    install -o root -g root -m 0644 /tmp/lexon-tsearch/lexon_legal.syn "$sharedir/tsearch_data/lexon_legal.syn"; \
    rm -rf /tmp/lexon-tsearch; \
    test -s "$sharedir/tsearch_data/indonesian.stop"; \
    test -s "$sharedir/tsearch_data/lexon_legal.syn"

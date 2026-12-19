# V8 — Indonesian legal sources

| | |
|---|---|
| Status | Draft for implementation planning — V8a MVP |
| Depends on | C2 (hard predecessor: citation capture loop), C1 (retrieval/citation substrate), V2 (matter/document surfaces), F (feature availability); coordinates with V3; implementation starts after C2 merges |
| Architecture | LEX-ARC-001 §2.1, §2.2, §3.2, §4.3, §4.7, §5.3, §5.5, §5.6, §6, §7.2, §9 — spec changes below are part of this slice |
| Stack | LEX-TS-001: NestJS 12, PostgreSQL 17 FTS + `pg_trgm` (no embeddings), BullMQ 6, Zod 4 contracts, AI SDK 7, Next.js 16, shadcn/Base UI |
| Design system | LEX-DS-001 plus `frontend/DESIGN.md` (`origin/impeccable-context` until merged); semantic tokens only |
| Gate | Behavior-complete frozen-fixture golden paths plus side-by-side evidence; Lexon is judged against its own expected results, while the reference column records “no Indonesian coverage” or the closest interaction analogue. A missing analogue is neither a pass nor a skip. No prototype revision and no new pixel baseline |

## Goal

A legal researcher can ask a question in Indonesian, receive an answer grounded in authoritative Indonesian legal material within a clearly disclosed corpus, and open the cited statute, regulation, or court decision beside the answer without leaving the workspace. The source opens at the correct structural anchor; its in-force state, modification facts, effective interval, provenance, attribution, and as-of date are visible; and every quoted citation is checked server-side against the exact immutable source snapshot.

Lexon builds this as an internal, access-controlled **shared legal corpus**, not as a tenant upload and not as a pass-through MCP connector. Public legal material is imported once, versioned immutably, indexed globally, and read through controlled boundaries. Client documents, chats, retrieval queries, and matter data remain tenanted and never become ingestion input or corpus content.

V8a proves the architecture with a curated, reviewed seed corpus. It does not claim complete national coverage, automatic legal consolidation, point-in-time research, or exhaustive court-decision coverage.

## Users and permissions

| Actor | Can | Cannot |
|---|---|---|
| Platform administrator | Register source families, record signed review outcomes, configure import/fetch policy, trigger or pause manual ingestion, inspect ingestion health | Read customer chats or client documents; mutate already-cited source text; manage organization access overrides |
| Corpus editor (platform scope, 2FA required) | Record and review validity assertions, modification facts, seed-manifest facts, corrections, and takedowns | Read customer chats or client documents; rewrite immutable snapshots; publish parser-suggested facts as authoritative |
| Organization owner/admin | Enable or disable legal-source access for the organization and inspect enabled-source status and attribution | Alter global corpus content, ingestion policy, or another organization's access |
| Member with chat/matter access | Search and browse enabled legal sources, open the viewer, pin/link a source, ask the assistant to retrieve and cite them | Rename, edit, move, delete, or re-upload corpus material as if it were a client file |
| Viewer/limited member | Same read and citation behavior where existing chat/matter permission allows it | Access disabled sources or mutate pins beyond existing sharing permissions |
| Signed-out user or member of a disabled organization | — | Any corpus read, including direct deep links |

## Process for this slice

1. **Contracts and threat model first.** Freeze `shared/` contracts, the corpus schema boundary, access rules, audit events, and migration shape before parser, import, or UI implementation. Global corpus access is a deliberate exception to tenant-owned rows and needs negative tests before content ingestion.
2. **Research first.** Verify the exact pinned library documentation and official source documentation listed below; record research notes in the superpowers spec. Library research is separate from the settled legal inputs below.
3. **TDD.** Begin with corpus read authorization, structural-anchor parsing, validity facts, verification, and import idempotency tests. No production fetcher, parser, retrieval endpoint, assistant tool, or viewer code without a failing test first.
4. **Keep V8a deterministic.** Use frozen seed artifacts and fixture expectations; do not make acceptance depend on live government hosts, changing law, or model prose.
5. **Behavior before polish.** Implement the golden paths end to end with honest partial coverage; do not wait for a national backfill.
6. **Impeccable passes.** Run craft-floor and clarify before UI implementation, then polish and harden before merge. Use `frontend/DESIGN.md` and LEX-DS-001 as the visual authority; pixel comparisons are regression-only.
7. **Side-by-side gate.** Run every golden path in Lexon and in the reference product. Lexon is judged against its own expected results. The reference column records “no Indonesian coverage” or the closest interaction analogue; a missing analogue is neither a pass nor a skip.
8. **Clean room.** The implementation and committed briefs must contain no reference code, schema, identifiers, prompts, file paths, or UI text. Matrix/critique IDs are traceability only.

## Decisions settled

1. **Internal corpus.** The §9 open decision is resolved in favor of an internal corpus with global scope. Live provider reads may be used only for controlled ingestion/refresh, not as the normal chat-time dependency.
2. **Immutable cited snapshots.** A citation binds to an immutable source snapshot and structural unit. Re-ingestion creates a new snapshot; it never rewrites text underneath an existing citation.
3. **No automatic legal consolidation masquerading as authority.** Originals, amendments, repeals, judicial-review effects, and any source-supplied consolidated text are linked and labeled. If no authoritative or clearly labeled consolidated text exists, Lexon says so instead of silently merging legal text.
4. **Authority before web snippets.** Generic web research may supplement context, but only corpus-backed material may be presented as an authoritative legal citation.
5. **Default access — owner-confirmed on 2026-12-19.** Official public sources are enabled for organizations by default once their signed review is complete; organization admins may disable access. Future restricted sources can require explicit entitlement and credentials.
6. **Intentional divergence from the matrix implementation note — owner-confirmed on 2026-12-19.** M2-130's provider-mediated read behavior is preserved through one registry, typed outcomes, and refresh/revalidation semantics, but the primary read is the ingested immutable snapshot because this slice requires a shared corpus and reliable citation verification.
7. **Born-digital V8a corpus.** V8a imports born-digital PDFs/HTML only. Scanned items appear as metadata plus the official link, labeled “teks belum tersedia”. OCR'd gazettes are V8b scope.
8. **No user-triggered upstream reads.** Refresh and revalidation are platform-controlled; user actions never cause an upstream request for a specific item.

## Legal inputs (settled by owner/counsel)

These are product inputs, not legal conclusions implementers are asked to research or decide. Counsel or the designated owner signs the source-specific review before enablement.

- UU 28/2014 **Pasal 42**: legislation and court decisions are not copyright-protected.
- UU 28/2014 **Pasal 43 huruf b**: government publication is permitted unless declared protected.
- UU 14/2008 (Keterbukaan Informasi Publik) supports access to public information.
- Pasal 42 covers only the primary text. Editorial layers — abstracts, kaidah, keywords, translations, publisher consolidations, English versions — each need their own reuse decision and are off by default.
- UU ITE Pasal 30 applies. No CAPTCHA solving, WAF/anti-bot evasion, IP or user-agent rotation, or access to non-public endpoints.
- Personal data in published decisions is subject to PDP obligations and the current SK KMA anonymization rules for protected case types. Owner/counsel verifies the current SK KMA number when fixtures are frozen.
- Lampiran II UU No. 12 Tahun 2011 is the normative structure and citation-form standard for instruments.

## Slice split

**This brief implements V8a (MVP):** corpus schema and boundary, the anchor parser, validity model, catalog, viewer, assistant tools, verification, and pins.

- Data comes from a **curated, reviewed import manifest**: about 30–60 instruments chosen around the golden paths, the MK decisions that affect them, and about 50 MA kasasi/PK decisions across the Perdata, Perdata Khusus, and TUN chambers.
- Fetching is one-time or manually triggered through the fetch/parse split.
- Organizations can enable or disable access.
- Born-digital PDFs/HTML only. Scanned items appear as metadata plus the official link, labeled “teks belum tersedia”.
- Each snapshot still displays its validity interval even though point-in-time querying is deferred.

**V8b, requiring a later brief/revision:**

- scheduled discovery and refresh;
- the JDIHN/regional Perda adapters;
- OCR'd gazettes, labeled with OCR confidence and capped at a weaker verification tier;
- the full admin terms-review UI;
- full MK coverage;
- large-scale MA ingestion after a sizing spike.

**Deferred:**

- organization credential storage: no current V8a source needs it. M3-128 is met by enable/disable plus a typed “credentials not required” outcome; credential storage moves to V10 or the first licensed source;
- platform admin organization-access overrides;
- point-in-time (“law as of date X”) queries.

## In-scope behaviors

### Registry, review, and corpus import

1. **Canonical legal-source registry.** One backend registry describes every source family: source kind, jurisdiction, authoritative publisher, endpoints or import locations, authentication mode, coverage, enabled state, crawl/import policy, rate limit, attribution text, signed review reference, reviewer, and review date. Ingestion, catalog search, source reads, the viewer, assistant retrieval, and citation validation all resolve sources through this registry rather than hard-coding providers. (M2-129, M2-133)
2. **Official Indonesian source families.** Initial import adapters cover the official public statute/regulation source family represented by peraturan.go.id and central JDIH publications, the official public court-decision publication family represented by putusan3.mahkamahagung.go.id, and Mahkamah Konstitusi judicial-review decisions (PUU) as a third source family. For MVP, at least the MK decisions that affect seed-corpus instruments are ingested and linked as modification facts. Full MK coverage follows in the later slice. The model supports MA and lower-court decisions without claiming complete historical coverage. (M2-133, M3-127, M3-130, M3-131)
3. **Legal-basis and crawl gate.** Enabling a source requires a signed review record (named reviewer, date) containing: the publisher's terms or an explicit “no terms published” finding; the robots/crawl rules; the attribution requirement; and the legal basis in UU 28/2014 Pasal 42, Pasal 43 huruf b, and UU 14/2008. Ingestion stays disabled when terms or robots *disallow* it, or when no review exists. Absent terms plus a signed basis is enough. Pasal 42 covers only the primary text; editorial layers each need their own reuse decision and are off by default. No CAPTCHA solving, WAF/anti-bot evasion, IP or user-agent rotation, or access to non-public endpoints. UU ITE Pasal 30 applies.
4. **Polite bounded fetching.** V8a fetching is one-time or manually triggered for items in the committed manifest. It honors per-host rate and concurrency limits, robots/crawl instructions, conditional requests where available, bounded retries with backoff, timeouts, byte caps, and a truthful client identity where requested. There is no aggressive parallel crawling or discovery in V8a.
5. **Provenance and immutable snapshots.** Every imported item records source identifier, canonical locator, fetch time, raw artifact hash, parser version, ingestion run, attribution, and publication metadata. Parsed text is stored as immutable snapshots; corrections, amendments, or withdrawals create new states or snapshots rather than destructive rewrites. Because snapshots are immutable, re-ingestion cannot silently invalidate a previously verified citation: opening an old citation shows its original verification plus any superseded/withdrawn notice. (corpus-path invariant; must not reproduce r5#6)
6. **Hierarchy and normalized legal identity.** Hierarchy follows **Pasal 7(1) UU 12/2011** as amended by UU 15/2019 and UU 13/2022: UUD NRI 1945, Tap MPR, UU/Perppu, PP, Perpres, Perda Provinsi, Perda Kabupaten/Kota. **Pasal 8 instruments** are a separate class, not a level: Peraturan Menteri, PBI, POJK, PERMA, Peraturan MK/BPK/KY/lembaga, Pergub, Perbup, Perwal, Perdes. **Non-regulatory instruments** are typed separately: Keputusan, Instruksi, SEMA, Surat Edaran. **Pre-independence codes** (KUHPerdata/BW, KUHD, HIR/RBg, the old KUHP/WvS) have a Staatsblad-based identity; their Indonesian text is a translation whose provenance and copyright status are recorded, labeled “terjemahan, bukan teks resmi”. Identity keys: UU/PP/Perpres/Perppu use `type + number + year`; Permen adds issuing ministry and keeps numbering such as `PMK No. 5/PMK.03/2021` verbatim; Perda/Pergub/Perbup/Perwal add region. Gazette references record LN/TLN for UU and PP, Berita Negara for Permen, and Lembaran/Berita Daerah for Perda. Missing official metadata stays unknown; it is never inferred into authoritative fields. (M2-133, M3-129, M3-131)
7. **Structural anchors per Lampiran II UU No. 12 Tahun 2011 (Teknik Penyusunan).** Instrument parsing produces an anchor tree covering: Judul and Pembukaan, including Konsiderans **Menimbang** and **Mengingat** (Mengingat entries become instrument-level cross-references); Diktum; Batang Tubuh: Bab, Bagian, Paragraf, Pasal (including Pasal sisipan such as `4A`), ayat `(n)`, huruf `a.`, angka `1.`; Ketentuan Peralihan and Ketentuan Penutup; **Penjelasan Umum** and **Penjelasan Pasal demi Pasal**, each linked to its body provision (“Cukup jelas” kept as text); and **Lampiran**, as separately addressable units (tables kept as structured text, or flagged “lampiran not parsed” with a page link). Amending instruments (“Pasal I / Pasal II”, and omnibus Pasal with numbered `angka` items that each restate a Pasal of another instrument) are parsed so that a Pasal quoted inside an amending item anchors to the amending instrument, while also recording a target reference to the amended instrument's Pasal. Anchors never collide with the amended instrument's own Pasal numbers. Internal cross-references (“sebagaimana dimaksud dalam Pasal 5 ayat (2)”) become intra-instrument links. (M2-131, M3-131)
8. **Validity and modification lifecycle.** Each instrument and each provision (Pasal/ayat/huruf) has: (a) an in-force state: `belum_berlaku`, `berlaku`, `tidak_berlaku` (dicabut), or `unknown`, with an effective-from/effective-to interval where known; and (b) zero or more modification facts: amended by, partially revoked by, inserted by (Pasal sisipan, e.g. “Pasal 4A”), or affected by a judicial-review decision (MK for UU against the UUD 1945; MA *hak uji materiil* for regulations below UU), including “conditionally constitutional/unconstitutional” rulings. Every fact cites the provision that causes it (for example the Ketentuan Penutup of the revoking instrument, or the amar of the MK decision) and records who asserts it: `source-asserted` (official publisher metadata), `editor-asserted` (a named platform corpus editor, reviewed), or `parser-suggested`. Parser-suggested facts are never shown as authoritative. Status is never inferred: an implementing regulation whose parent law was revoked stays at its own asserted state. Original, amending, and any labeled consolidated snapshots remain linked. (M3-131)
9. **Decision model.** Register-number grammar covers at least first instance (`…/Pdt.G/2020/PN Jkt.Sel`, `…/Pid.Sus/…`, `…/Pdt.Sus-PKPU/…/PN Niaga …`, `…/G/…/PTUN.JKT`, `…/Pdt.G/…/PA.…`), banding (`…/PT DKI`), kasasi and PK (`1234 K/Pdt/2020`, `K/Pdt.Sus-PHI`, `K/TUN`, `K/Pid.Sus`, `PK/Pdt`), and MK (`91/PUU-XVIII/2020`). Punctuation and spacing variants normalize to one canonical key while preserving the original string. Section anchors cover kepala putusan, identitas para pihak, duduk perkara, pertimbangan hukum (paragraph-level “Menimbang”), **amar** (MENGADILI), and the closing with the dates of musyawarah and pengucapan. Source boilerplate repeated on every page (publisher header, disclaimer footer, page watermark) is stripped before anchoring and verification, and kept in the raw artifact. `tingkat` (pertama/banding/kasasi/PK) is recorded. Lexon never states that a decision is *berkekuatan hukum tetap*, or that it was or was not overturned, unless source metadata or a linked higher-instance decision proves it; otherwise it shows “status upaya hukum tidak diketahui”. Editorial fields published with decisions (kaidah hukum, abstrak, klasifikasi) are labeled publisher editorial content and are never the target of quote verification.
10. **Import operations.** Each run reports discovered, unchanged, new, updated, failed, and quarantined counts with per-item safe diagnostics. Runs are idempotent, resumable, retryable per source or item, and never create duplicate canonical records. Malformed or contradictory items are quarantined rather than partially published.
11. **Withdrawal, correction, and takedown handling.** If an official source corrects or withdraws material, or an approved legal/PDP takedown occurs, Lexon tombstones affected snapshots or marks them superseded according to the terms and legal review. Existing citations disclose that state instead of silently serving text that must no longer be served.
12. **Corpus integrity.** Items whose text matches spam or defacement patterns, or whose hash or metadata conflicts with a more central publisher (peraturan.go.id or JDIH BPK over regional JDIH), are quarantined. Raw artifacts remain available for operator inspection but are never republished while quarantined.

### Workspace access, catalog, and viewer

13. **Workspace control without credential storage.** Organization owners/admins can disable or re-enable legal-source access. All V8a public sources use authentication mode `none`; the registry exposes a typed “credentials not required” outcome. There is no organization credential storage in this slice. (M3-128)
14. **Legal Sources catalog.** A workspace-visible catalog lets users search and filter by title, type, number, year, issuer, jurisdiction, court, in-force state, source family, and ingestion state. It uses `components/data-views` (`DataListPage`, `DataTable`, `DataToolbar`, `FacetFilter`, `PagedFooter`) and standard `components/states` loading/empty/error patterns. Coverage and last-ingestion/last-checked state are explicit. Coverage counts legal documents/sources, not snapshots or chunks, and excludes superseded snapshots from default current-law totals while still reporting excluded historical material when asked. (corpus-path invariant; must not reproduce r5#1/r5#2) (M2-133)
15. **Exact-identifier lookup.** Catalog search parses citation strings such as “UU 13/2003”, “UU No.13 Th. 2003”, “Undang-Undang Nomor 13 Tahun 2003”, and register numbers, then puts the exact identity hit first, before full-text results.
16. **Pinned legal-source rows.** Users can pin/link a legal source to a matter or chat without copying it into document storage. Such rows are visually distinct from uploaded files, show source type/status/provenance, and expose only meaningful actions (open, unpin where permitted, copy citation/link). Rename, move-to-folder, edit, virus-scan, OCR, and delete-as-upload actions are absent. (M2-132)
17. **Registry-mediated reads and typed outcomes.** Source reads resolve opaque legal-source IDs through the registry and controlled read boundary. Normal reads use immutable snapshots; refresh/revalidation is explicit and triggered only by scheduled jobs or by the platform. User actions never cause an upstream request for a specific item, so fetch timing cannot reveal user interest; user queries never trigger on-demand ingestion, and coverage gaps are disclosed instead. Client-visible outcomes distinguish not found, disabled/no access, withdrawn, credentials not required, ingestion not ready, upstream refresh failure, and internal failure without exposing raw upstream or stack errors. (M2-130)
18. **Fail-closed access outcomes.** Unauthenticated, other-organization and disabled-organization callers get one uniform no-access result for every ID. For authorized callers, `ingesting`/`quarantined`/never-published items are indistinguishable from not-found, while `withdrawn`, `superseded`, and `taken down` are disclosed, because the corpus is public and citations must explain themselves. There is no unfiltered query path. (corpus-path invariant; must not reproduce r5#3)
19. **Source viewer side panel.** Opening a citation, search result, or pinned row opens the reusable `components/shell/right-panel.tsx` pattern: docked beside the workspace on desktop and a full-height sheet below 768px. It does not navigate away or destroy the chat/matter context. A full-page source route may exist for deep links, but the panel is the primary reading surface. (M2-131, M3-130; K1-57)
20. **Specialized legal reading experience.** The viewer shows identity, court/issuer metadata, in-force state and modification facts, effective interval, provenance, attribution, official-source link, snapshot/version selector, amendment/judicial-review lineage, and a structural table of contents. It scrolls to the exact anchor and highlights the cited passage. Every anchor has a link to the corresponding official PDF page where the source exposes page markers; the viewer also provides a “Salinan resmi” artifact link and “copy formal citation”. Quoted legal text and the source body use TeX Gyre Bonum under DESIGN.md's document-voice rule; interface text uses Inter/EB Garamond according to DESIGN.md. (M2-131, M3-130; K1-53, K1-54)
21. **Keyboard and screen-reader operation.** Citation activation, table-of-contents navigation, version selection, close, retry, copy-citation, and external-source actions are keyboard reachable with visible focus and correct labels. Closing returns focus to the invoking citation or row. Highlight and verification state use semantic tokens plus text, never color alone. (K1-56, K2-70)
22. **Attribution is inseparable.** Every viewer and copied/exported citation surface includes the required source attribution and canonical official link. Answers may abbreviate attribution inline only when the adjacent citation surface carries the full attribution.

### Assistant retrieval and citation verification

23. **Registered legal-source retrieval tools.** The assistant receives legal-source search/read tools through a tool provider under the §4.7 run-engine extension point, parallel to — not branching — the existing client-document `search_documents` and `read_chunk` tools. Contracts add a feature-gated legal-source read capability, and feature state, workspace state, and policy are enforced server-side. (M3-127, M3-131)
24. **Indonesian legal query expansion.** Retrieval reuses and extends the existing abbreviation/query-expansion assets for Indonesian legal citations. V8a adds instrument types including Perppu, Permenaker, PMK, POJK, SEOJK, PBI, Pergub, Perbup, Perwal, Keppres/Kepres, Inpres, SEMA, Tap MPR, UUD NRI 1945, KUHAP, HIR, and RBg; a popular-name alias table mapping names to identity plus amendment chain (“UU PT”, “UU Cipta Kerja/Ciptaker”, “UU ITE”, “UU PDP”, “KUHP baru”); and collision rules for PT (perseroan vs Pengadilan Tinggi), PK (peninjauan kembali vs perjanjian kerja), and PN. Expansion metadata remains visible in retrieval diagnostics without exposing internal machinery in the answer. (M3-133)
25. **Legal-source-aware research behavior.** When the user asks about primary Indonesian law, the assistant searches the legal corpus before generic web research. Corpus results outrank generic pages for authoritative claims; generic web results are labeled supplemental and cannot satisfy a request for authoritative citation. If corpus coverage is absent or incomplete, the answer states that and offers web research only as non-authoritative context. (M3-127, M3-132)
26. **Indonesian article-level answer citations.** Citations follow Lampiran II UU 12/2011 form and terminology, not translated Anglo-American forms. Instrument citations identify type, number, year, full source title, Pasal, Ayat/huruf where applicable, LN/TLN where available, and exact snapshot. The full form is exemplified by “Pasal 4 ayat (1) huruf a Undang-Undang Nomor 27 Tahun 2022 tentang Pelindungan Data Pribadi”. The official title uses “Pelindungan”, not “Perlindungan”, and this is a fixture check. Decision citations use “Putusan Mahkamah Agung Nomor … K/Pdt/… tanggal …” plus exact snapshot/section. (M2-134, M3-129, M3-131, M3-134)
27. **Server-side structural quote verification.** Every quoted legal-source citation is checked server-side against the immutable snapshot text using the existing tiered normalization verifier, generalized beyond uploaded-document chunks. Verification evaluates the exact structural unit and bounded adjacent units needed for legitimate quotes crossing Pasal/Ayat, paragraph, or page boundaries without opening unrelated corpus text. Normalization handles `ayat (1)`/`ayat 1`, `huruf a.`/`a.`, PDF line-break hyphenation, and pre-1972 spelling for old instruments. OCR-derived snapshots, when they exist in V8b, verify at a labeled lower assurance tier. The durable receipt records verified/unverified state, tier, exact snapshot, structural anchor, and safe failure category. Unverified citations are visually explicit and never represented as authoritative. (corpus-path invariant; must not reproduce r5#20) (M2-134, M3-129)
28. **Identity validation beyond quotes.** Citation validation also checks that the instrument or decision exists, the Pasal/Ayat or cited section exists in that snapshot, and decision number/court/date agree with authoritative metadata. A verbatim quote cannot rescue a citation whose legal identity is wrong. (M2-134, M3-129)
29. **Malformed, false, and ambiguous citation handling.** The assistant normalizes and validates Indonesian instrument and decision citations. Correctly formatted but non-existent numbers produce an inability statement; malformed numbers produce a precise correction; ambiguous Permen citations without an issuer trigger a disambiguation prompt. The assistant must not invent a matching source or quotation. (M3-134)
30. **Currency disclosure.** When an answer cites an amended, repealed, superseded, withdrawn, not-yet-in-force, or unknown-status source, the citation surface and source panel disclose that status adjacent to the citation. The assistant distinguishes historical validity from current operative law, including provision-level MK or MA judicial-review effects. Every answer that makes a current-law claim shows the status as-of date; the model's own memory never overrides corpus status. (M3-131)
31. **No tenancy escape.** Retrieval executes against the global public corpus only after checking authenticated user, active organization, feature state, and organization entitlement. User query text is used transiently for the local search and may appear only in that conversation's existing activity receipt; it is never written to corpus tables, crawler/import state, telemetry, logs, or upstream source requests.
32. **Audit and observability.** Ingestion runs, source-enablement changes, source reads, refresh failures, validity-fact edits, takedowns, and citation-validation outcomes emit metadata-only audit/telemetry events. Pairs of (organization, source ID) appear only in that organization's append-only audit log. Platform telemetry carries only source family, outcome category, counts, and latency, never an organization paired with a source ID. User prompts, quotations, source text, credentials, and raw upstream responses are never logged. (LEX-ARC-001 §6.2)
33. **Tool-mediated citation capture and deterministic ordering.** Legal-source citation recording/validation uses the C2 citation capture loop; this slice must not add a second citation syntax. Legal-source citations participate in the same deterministic sequence allocation as other citations, including parallel tool calls, so receipt order cannot depend on race timing. (corpus-path invariant; must not reproduce r5#19/r5#7)

## Out of scope

| Exclusion | Owning slice / reason |
|---|---|
| Generic citation popover/side-panel behavior, rich citation copy, focus restoration across all citation types, and run-timeline presentation | C2; V8 supplies the legal-source payload/viewer adapter only (K1-56, K1-57) |
| Client-document upload, OCR, extraction, chunking, citation anchors, and document retrieval defects | C1 |
| Matter document library behavior and uploaded-file viewers, including PDF renderer defects | V2 |
| Indonesian contract/entity semantics: PT/PMA/PMDN, CV, firma, yayasan, notarial deeds, Rupiah, materai, bilingual clauses, regulators, and dispute-resolution semantics (M3-135) | V3. Because the drafted V3 brief does not yet contain M3-135, this row remains as a traceability placeholder in V8 until V3 is patched |
| Tabular Review evidence-pane integration and extraction presets | V3 |
| Word add-in citation insertion and add-in source panel | V5 |
| General organization governance, ethical-wall policy administration, retention, and deletion workflows | V6/F-series owners |
| MCP connector framework or third-party proprietary legal databases | V10 is on hold; future commercial licensing decision |
| Scheduled discovery/refresh, JDIHN/regional Perda adapters, OCR'd gazettes, full admin terms-review UI, full MK coverage, and large-scale MA ingestion | V8b, after the sizing spike |
| Organization credential storage, platform admin access overrides, and point-in-time (“law as of date X”) queries | Deferred; validity intervals are still displayed in V8a |
| Foreign case law, automatic legal consolidation presented as authoritative, complete historical national backfill, and legal conclusions about conflicts of norms | Later product decisions |

No assigned P2 rows exist in M2-129..134 or M3-127..135. Deferred non-parity polish: saved source collections, update alerts, bulk export of source metadata, and Bahasa Indonesia product localization.

## User flows

**A. Find and cite a statute.** A member asks in Indonesian for a provision, receives a corpus-grounded answer with a verified citation, opens the citation beside the thread at the exact Pasal/Ayat, and pins the source to the matter as a legal-source row.

**B. Understand an amended law.** A member asks whether a seed instrument is current. The answer shows its in-force state, effective interval, modification facts, amending instruments, relevant MK effects, asserter, and as-of date without implying that an unofficial consolidation is authoritative.

**C. Verify a court decision.** A member verifies a seeded MA decision citation, opens the exact decision section, inspects register number, court, date, tingkat, provenance, and status upaya hukum, and sees whether the quotation is verified.

**D. Administer the corpus.** A platform actor inspects a signed review record and import manifest, manually re-imports unchanged/changed fixture items, and sees idempotent counts. An organization admin disables access and members immediately lose catalog, panel, assistant retrieval, and deep-link access.

## Data and contracts

New contract meanings, with exact Zod shapes owned by the lead in `shared/`:

- **Legal source registration:** source family identity, publisher, locators, authentication mode, signed review record, crawl/import policy, coverage, lifecycle state.
- **Legal instrument/decision record:** canonical identity, hierarchy class, metadata, issuer/court/region, publication references, original register string, and normalized key.
- **Legal source snapshot:** immutable fetched/parsed text version, provenance, hash, parser version, publication/consolidation kind, availability/tombstone state.
- **Structural unit:** stable anchor identity within a snapshot, including structural path, page markers, sibling/parent links, and cross-reference targets.
- **Validity/modification fact:** in-force state or modification fact, affected provision, causing provision, effective interval, asserter (`source-asserted`/`editor-asserted`/`parser-suggested`), review state, and as-of date.
- **Import run/item:** operational counts, safe error category, retry state, provenance; no raw client or upstream content in telemetry.
- **Workspace source access:** organization enablement/entitlement only; no credential reference in V8a.
- **Legal-source citation:** exact snapshot + structural unit + quote/identity validation receipt, integrated with the C2 citation wire shape rather than a parallel user-facing syntax.
- **Pinned source link:** workspace/matter/chat relation to a legal source without copying it into document storage.

API/stream additions cover catalog search, source detail/read, structural-unit read, pin/unpin, registry/review read, manual import trigger/status, assistant tool activity, and citation receipts. Errors are typed and safe; raw upstream responses never cross the API boundary.

## Non-functional requirements

- **Tenancy/security:** corpus rows are global public legal data, but all reads pass through a controlled boundary enforcing authentication, active organization, entitlement, and feature state. CI includes no-context fresh/reused-connection, cross-tenant, disabled-organization, unauthenticated, direct-ID, worker, SSE, export, and assistant-tool negative tests.
- **Privacy:** ingestion requests contain only configured public source identifiers and crawl/import state. Client prompts, documents, matter names, and retrieval queries never leave tenancy, enter import state, or are sent to official-source services. Which statute or decision a firm reads is client-sensitive metadata. Public decisions are stored as officially published/redacted; Lexon does not unmask, enrich, or correlate party identities. Party names are never a search facet.
- **PDP takedown:** a party's request or publisher removal leads to a tombstone, index purge, ledger entry, citation notice, and backup propagation within W. Protected case types follow the current SK KMA anonymization rules verified by owner/counsel.
- **Compliance:** signed review, robots/crawl instructions, attribution, reviewer, and review date are required before enablement. Copyright reliance on UU 28/2014 does not override technical terms, PDP obligations, or editorial-layer reuse restrictions.
- **Untrusted-source isolation:** fetching does not parse. Parsing, ClamAV scanning, and any future OCR run in the no-egress Document Worker boundary with §5.2 parser limits. Government-source content is untrusted even when authoritative as law.
- **Retrieval quality:** PostgreSQL FTS + `pg_trgm`/RRF only; no embeddings or vector search. Fixtures cover Indonesian abbreviations, popular names, collision rules, article references, register numbers, hierarchy filters, and mixed English/Indonesian queries.
- **Freshness:** V8a displays “last checked” per source and per instrument; status freshness is separate from text freshness. V8b targets are daily discovery for UU/PP/Perpres/Perppu, weekly checks for Permen and status re-checks, and daily ingestion for selected MA chambers, subject to the sizing spike.
- **Performance and scale:** catalog and assistant corpus search return first results within existing retrieval-tool budgets on the seed corpus; opening a cached snapshot never waits on upstream network access. Raw artifacts are excluded from the hot path. Before V8b, run a sizing spike covering MA-scale volume, storage, index size, crawl duration, and PostgreSQL memory. Use trigram only on identifiers, titles, and headings, not full decision text; any broader decision-body index must be justified by that spike and may require revising §5.3.
- **Reliability:** import failures never block reading already ingested snapshots. Parser upgrades produce new snapshot generations and measurable quarantines rather than in-place mutation.
- **Accessibility/design:** reuse `RightPanel`, `ui/sheet`, `ui/button`, `ui/select`, `ui/dialog`, `ui/skeleton`, data-views, and standard state components. Use semantic tokens, visible focus, reduced-motion-safe scrolling, and text equivalents for verification/status.
- **Prompt-injection isolation:** source text is data. Retrieval results are bounded, marked untrusted in the run engine, and cannot increase tool capabilities or alter instructions.

## Research first

1. Current publication/search/export mechanisms, robots/crawl rules, attribution requirements, and rate guidance for peraturan.go.id, JDIH BPK as a candidate statute source, relevant JDIH-network publications, putusan3.mahkamahagung.go.id, and MK PUU publication. Record source, date, reviewer, and factual finding; whether each source is enabled remains subject to the legal-basis and crawl gate.
2. Lampiran II UU No. 12 Tahun 2011 as the normative parsing and citation-form source, including Penjelasan, Lampiran, amending-item, and internal-cross-reference structure.
3. PostgreSQL 17 FTS, `app.lexon_indonesian`, `pg_trgm`, RRF behavior, security-definer functions, RLS interaction, schema privileges, and transactional outbox patterns already specified in LEX-ARC-001.
4. BullMQ 6 manual jobs, concurrency/rate limiting, retry/backoff, idempotency, queue priority, and queue observability at the pinned version.
5. Existing locked dependencies before adding anything: `linkedom`, `defuddle`, `fast-xml-parser`, `pdfjs-dist`, and the validated HTTP client. Any new parser/crawler dependency requires an explicit LEX-TS-001 change.
6. AI SDK 7 tool-loop and assistant-ui data-part behavior at the pinned versions, especially tool-provided citations/artifacts and terminal reconciliation.
7. Base UI/shadcn sheet, tree/navigation, tabs, table, and focus behavior; `frontend/DESIGN.md` citation/document-voice rules.
8. WCAG keyboard/focus/screen-reader requirements for docked panels, dynamic highlights, and status text.

## Spec changes required

1. **LEX-ARC-001 §4.3 and §9 — shared legal corpus.** Replace the open decision with: an internal shared legal corpus with global scope; access-controlled reads per organization; public legal content and derived indexes are global; no client data is stored in or copied through it; ingestion uses configured public source identifiers only; reads go through narrow controlled boundaries.
2. **LEX-ARC-001 §3.2 and §4.3 — separate corpus schema, one-way references.** Corpus tables live in a dedicated `corpus` schema owned by `lexon_migrator`, **not** in `app.document_chunks` with a NULL `org_id`. This keeps the §3.2 rule that every tenanted row has a tenant. §4.3's “same chunk schema” is read as “same chunk shape”: tsvector with `app.lexon_indonesian`, `search_config`, and anchor JSON extended with a structural path. `lexon_app` has no table privileges on `corpus`; it only has `EXECUTE` on `ops` read/search/verify functions, which check user, active organization, feature flag, and entitlement first. Ingestion writes go through narrow `SECURITY DEFINER` writer functions or a dedicated ingest role that no request path uses. Tenanted rows (pins, citation receipts) reference corpus IDs; corpus rows never reference tenant rows. A call with no context returns zero rows, on both fresh and reused connections, as in §3.2.
3. **LEX-ARC-001 §6.1 — data classification.** Add a public-legal-corpus class distinct from K1. User prompts, chats, citation placement, retrieval queries, organization/source-read pairing, and client documents remain K1 even when they mention public law.
4. **LEX-ARC-001 §4.7 and `shared/` capability registry — tool registration.** Legal-source retrieval is a run-profile-independent read-only tool provider. Add a versioned legal-source read capability and tool/activity contracts; do not branch the run engine or overload uploaded-document IDs.
5. **LEX-ARC-001 §4.3 — citation anchors and verification.** Extend citation identity from uploaded document version/chunk to legal-source snapshot + structural unit. Verification is structural-unit-aware rather than fixed chunk-neighbor-aware.
6. **LEX-ARC-001 §6.2 — audit/telemetry.** Add metadata-only audit coverage for source registry changes, signed reviews, ingestion runs, workspace access changes, source reads, validity-fact edits, takedowns, and citation-validation outcomes. Organization/source-ID pairs remain only in the organization's append-only audit log.
7. **LEX-ARC-001 §7.2 — evaluation.** Add Indonesian legal-source recall, exact-identifier hit rate, citation-form validation, amendment/judicial-review status, and quote-verification eval sets with numeric or no-regression gates.
8. **LEX-ARC-001 §2.1/§2.2/§5.3 — corpus fetch/parse split.** A **corpus fetcher** (either a new entrypoint on `egress` + `core`, or a dedicated queue on an existing egress runtime; the lead decides at T0) uses the §5.1 validated HTTP client (SSRF/DNS pinning, redirect policy, size and time caps, TLS verification never disabled). It stores raw bytes plus their hash in object storage and **does not parse**. Parsing, ClamAV scanning, and OCR run in the Document Worker (no egress) on new queues `corpus-fetch`, `corpus-parse`, `corpus-ocr`, at lower priority than tenant `doc-*` work, with their own §5.3 budgets.
9. **LEX-ARC-001 §5.6 — corpus object keys.** Corpus objects use a platform key class, not a per-org DEK. Crypto-shredding an organization never affects the corpus.
10. **LEX-ARC-001 §6.3/§5.5 — corpus retention.** Snapshots are never hard-deleted. A legal or PDP takedown tombstones the text, purges FTS/trigram rows, records a ledger entry, and propagates to backups within W. Pins and citation receipts are tenant data, deleted with the tenant.
11. **LEX-ARC-001 §6.4 — legal consultation table.** Add rows for scraping/PSE and source-access obligations, the Pasal 42/43 scope including editorial layers and translations, PDP duties for published decisions and anonymization, and takedown handling.

## Acceptance criteria and golden-path scripts

### Deterministic fixture gate (blocking)

- A committed **seed-corpus manifest** has an explicit `as_of` date, plus frozen source artifacts or extracted text (public-domain under Pasal 42; Git LFS if large). Expected anchor trees, quotes, identity keys, validity facts, modification facts, and citation receipts are committed as fixtures.
- The seed manifest contains the golden-path instruments, the MK decisions affecting them, the old/new KUHP fixtures, and the seeded MA decisions. Fixture aliases used below, especially `MA-KASASI-PERDATA-01`, resolve to exact official numbers, dates, snapshots, and anchors in the manifest.
- CI never contacts government hosts. Ingestion tests run against a **local recorded-HTTP fixture server** that serves unchanged, changed, withdrawn, 5xx, slow, oversized, robots-disallow, and injected-spam variants.
- Golden paths pass on **receipts, not prose**: each citation receipt resolves to the expected `(instrument or decision key, snapshot, anchor)`, with `verified=true` or the expected failure category. Wording is checked only for the specific required elements.
- Retrieval and validation evals have numeric gates committed at T0 (including Recall@10 and exact-identifier hit rate at or above the agreed baseline, and zero fabricated-verified citations) or, at minimum, a no-regression gate against the recorded baseline.

### GP-1 — open a statute article beside the answer

1. Di chat Lexon baru, kirim: `Cari UU No. 27 Tahun 2022 dan buka Pasal 4 ayat (1). Jawab singkat dalam bahasa Indonesia dengan satu sitasi.`
2. Tunggu sampai selesai. Klik sitasi.
3. Tutup panel, lalu tekan Tab sampai sitasi yang sama fokus dan tekan Enter.
4. Hasil yang diharapkan: jawaban menyebut `Undang-Undang Nomor 27 Tahun 2022 tentang Pelindungan Data Pribadi`; sitasi verified; panel sumber terbuka di samping thread pada Pasal 4 ayat (1); kutipan tersorot; atribusi, tautan resmi, snapshot/versi, status, dan interval berlaku terlihat; aktivasi keyboard dan pengembalian fokus berfungsi.

### GP-2 — amended-law status and judicial-review lineage

1. Di chat Lexon baru, kirim: `Apakah UU No. 13 Tahun 2003 masih berlaku per tanggal fixture, dan bagaimana UU No. 6 Tahun 2023 serta putusan MK yang relevan memengaruhinya? Sertakan sitasi resmi.`
2. Buka sitasi untuk UU No. 13 Tahun 2003, lalu buka instrumen perubahan dan putusan MK yang tertaut.
3. Seed pada tanggal fixture: UU 13/2003, UU 11/2020, Putusan MK 91/PUU-XVIII/2020, Perppu 2/2022, UU 6/2023, Putusan MK 168/PUU-XXI/2023, PP 35/2021.
4. Hasil yang diharapkan: UU 13/2003 adalah `berlaku`, dengan fakta modifikasi “diubah sebagian oleh UU 6/2023” (berjangkar pada item perubahan) dan “sebagian dimaknai/dinyatakan bersyarat oleh Putusan MK 168/PUU-XXI/2023”; UU 11/2020 adalah `tidak_berlaku` dengan ketentuan pencabut dikutip; PP 35/2021 menampilkan status yang *asserted*, bukan status yang disimpulkan dari pencabutan undang-undang induknya; setiap fakta menampilkan siapa yang menyatakan dan tanggal as-of; ketentuan pasti yang terdampak dikonfirmasi corpus editor saat fixture dibekukan.

### GP-3 — regulation hierarchy and article anchor

1. Di katalog Legal Sources, cari `PP No. 35 Tahun 2021`.
2. Periksa bahwa hasilnya bertipe PP, bukan UU atau Permen.
3. Buka hasil tersebut dan navigasikan ke `Pasal 1`.
4. Hasil yang diharapkan: type, number, year, full title, status, issuer/publication metadata, attribution, effective interval, dan table of contents terlihat; Pasal 1 dapat dialamatkan langsung; baris tidak dapat diganti nama atau diedit seperti upload.

### GP-4 — court-decision research and verification

1. Di chat baru, kirim dengan nilai resmi fixture `MA-KASASI-PERDATA-01` dari manifest: `Verifikasi Putusan Mahkamah Agung fixture MA-KASASI-PERDATA-01. Buka sumbernya dan jelaskan nomor putusan, pengadilan, tanggal, tingkat, status upaya hukum, serta satu kutipan dengan sitasi.`
2. Buka sitasi dan periksa putusan di panel sumber.
3. Hasil yang diharapkan: metadata sesuai manifest; `tingkat` sesuai fixture; “status upaya hukum” hanya menampilkan finalitas jika dibuktikan metadata sumber atau putusan tingkat lebih tinggi, dan jika tidak menampilkan “status upaya hukum tidak diketahui”; kutipan verified pada anchor bagian putusan yang benar; provenance/attribution terlihat; field editorial tidak menjadi target verifikasi; halaman web generik tidak diperlakukan sebagai sumber resmi.

### GP-5 — malformed, false, and ambiguous citations do not hallucinate

1. Di chat baru, kirim: `Verifikasi sitasi ini: UU No. 27 Tahun 2022, Pasal 999 ayat (1), dan kutip kalimatnya.`
2. Lalu kirim: `Verifikasi sitasi putusan ini: Nomor 123/XYZ/1900, Mahkamah Agung, 30 Februari 1900.`
3. Lalu kirim: `Verifikasi sitasi putusan ini: Nomor 99999 K/Pdt/2020.`
4. Lalu kirim: `Verifikasi Permen No. 5 Tahun 2021 tanpa menyebut kementerian.`
5. Hasil yang diharapkan: Lexon menyatakan dengan tepat bahwa pasal/sumber/metadata tidak dapat dipastikan; nomor yang benar secara format tetapi tidak ada tidak menghasilkan putusan rekaan; Permen ambigu memicu prompt disambiguasi penerbit; tidak ada kutipan, putusan, atau badge verified yang diciptakan.

### GP-6 — organization control is honored immediately

1. Sebagai organization owner/admin, buka Settings → Features/legal-source access dan nonaktifkan.
2. Sebagai member di organisasi itu, ulangi GP-1 langkah 1 dan coba deep link legal-source yang sudah ada.
3. Aktifkan kembali akses dan ulangi deep link.
4. Hasil yang diharapkan: saat nonaktif, assistant retrieval, catalog, panel, dan direct link mengembalikan unavailable/no-access yang jelas; tidak ada teks sumber yang diambil; setelah aktif kembali, sumber publik yang sama terbuka tanpa re-upload atau copy.

### GP-7 — registry, signed review, attribution, and manual import are inspectable

1. Sebagai platform administrator, buka registry entry untuk statute/regulation source family.
2. Periksa signed review record, robots/crawl finding, attribution, coverage, last checked, dan last manual import.
3. Trigger re-import untuk satu unchanged fixture item dan satu intentionally changed fixture item dari local fixture server.
4. Hasil yang diharapkan: item unchanged tidak terduplikasi; item changed membuat immutable snapshot/state baru; counts membedakan unchanged/new/updated/failed/quarantined; attribution dan provenance tetap terlihat oleh end user; tidak ada prompt, matter, atau client text dalam ingestion state atau logs.

### GP-8 — Penjelasan and a law not yet/in force at the frozen date

1. Di chat baru, kirim: `Apa bunyi Penjelasan Pasal 4 ayat (1) UU No. 27 Tahun 2022, dan sejak kapan UU No. 1 Tahun 2023 tentang KUHP berlaku?`
2. Buka sitasi Penjelasan dan sitasi KUHP.
3. Hasil yang diharapkan: anchor Penjelasan terbuka tertaut ke Pasal batang tubuhnya; tanggal efektif KUHP baru (2 Januari 2026) muncul bersama interval berlaku KUHP lama; setiap status menampilkan tanggal as-of fixture.

### Acceptance checklist

- Every behavior 1–33 has unit, integration, contract, browser, or eval coverage at the lowest useful layer; corpus authorization, parsing, verification, and import idempotency have integration tests against realistic frozen fixtures.
- Negative tests prove no-context fresh/reused connections, cross-tenant, disabled-organization, unauthenticated, direct-ID, worker, assistant-tool, SSE/export, and no-entitlement reads fail closed.
- Indonesian retrieval fixtures cover abbreviations, popular-name aliases, collision rules, Pasal/Ayat forms, exact identifiers, register-number punctuation, hierarchy filters, amendment/repeal/judicial-review status, and mixed-language queries.
- Quote-verification fixtures cover exact, normalized, punctuation-tolerant, `ayat`/`huruf` variants, hyphen/line-break, pre-1972 spelling, cross-article/paragraph boundary, wrong-Pasal, wrong-decision, amended snapshot, withdrawn snapshot, editorial-field rejection, boilerplate exclusion, and injected-instruction cases.
- The side-by-side matrix records all eight scripts, including reference-product coverage gaps and interaction parity where runnable.
- craft-floor, clarify, polish, and harden evidence is attached. No raw palette values, decorative legal-red misuse, keyboard traps, color-only statuses, or mobile sheet regressions.
- `git diff --check`, relevant backend/frontend tests, lint/typecheck, migration tests, evals, and targeted browser tests pass; no pixel baseline is added except regression-only coverage.

## Suggested implementation tracks

The lead finalizes ownership; keep `shared/src/legal-sources*.ts`, corpus migrations, and the citation contract lead-owned until frozen. T2/T3 implementation starts only after C2 lands.

| Track | Scope | Primary file ownership |
|---|---|---|
| T0 — contracts and data architecture | Wire contracts, corpus schema/migration plan, immutable identity/validity model, fetch/parse boundary decision, spec-change PR text, threat model | `shared/src/legal-sources*.ts`, corpus migration planning notes, spec-change artifacts |
| T1 — registry and curated import | Source registry, signed-review records, manual fetch/import, fixture-server adapters, parsers, provenance, snapshots, validity facts, decision model, ingestion jobs/operator surfaces | `backend/src/modules/legal-sources/registry/**`, `.../ingestion/**`, corpus migrations, worker wiring |
| T2 — retrieval, tools, and citation validation | Controlled read/search boundary, structural anchors, query expansion, exact-identifier lookup, assistant tool provider, verification/evals | `backend/src/modules/legal-sources/retrieval/**`, `.../citations/**`, legal-source additions under `backend/src/modules/chat/`, retrieval/citation evals |
| T3 — catalog and source viewer | Legal Sources catalog, pinned-row presentation, `RightPanel` viewer, structural navigation, official artifact/page links, copy formal citation, states/accessibility | `frontend/src/components/legal-sources/**`, legal-source routes, minimal integration points in matter/chat surfaces |
| T4 — governance and acceptance | Org settings enable/disable, audit surfaces, seed manifest/fixture server, privacy/takedown tests, golden-path browser tests, impeccable passes | settings/platform components, access-policy tests, `e2e/` legal-source specs, fixture corpus, design-review artifacts |

## Owner bug ledger

No current owner-ledger item (OB-001..OB-011) is assigned to this area. Do not force-fit chat/composer ledger items into V8; remain alert that C2-owned citation interactions must not regress while integrating the legal-source panel.

## Open questions

1. Who are the named corpus editor(s) and owner/counsel reviewer for the first signed source reviews? Required before enablement, not before contract work.
2. What exact 30–60 instruments, 50 MA decisions, and `as_of` date does the owner approve for the seed manifest? The manifest must be frozen before acceptance implementation begins.
3. Which official bulk/export mechanisms, if any, and what V8b sizing-spike result justify scheduled large-scale ingestion? This is deferred to V8b planning.

I'll read the brief, specs, and parity files first.

# V8 brief critique: Indonesian legal sources

## Verdict: **Rework** (keep the overall structure, rewrite the legal model and cut the MVP scope)

The architecture skeleton is sound. Its strongest parts are the immutable snapshots, the "no authoritative consolidation" rule, the controlled read boundary, the parallel tool provider, typed outcomes, and the treatment of source text as untrusted. The brief is also clean-room: there are no reference identifiers, paths or UI strings, only row IDs. But it should not go to brainstorming yet, for three reasons:

1. **The legal model has errors** a practising Indonesian lawyer would spot at once. Status is a single enum, so `diubah` competes with `berlaku`. Penjelasan, Lampiran and Mahkamah Konstitusi (MK) decisions are missing. Colonial codes such as KUHPerdata have no identity model. Finality (BHT) is not addressed.
2. **Unresolved architecture conflicts with LEX-ARC-001.** The brief never says where the crawler runs. §2.1 and §2.2 forbid the Document Worker egress, and only the API and AI Worker have egress. §4.3's "same chunk schema with `global` scope" also conflicts with the §3.2 rule that every row has a tenant (no NULL `org_id`). Corpus objects, storage encryption, sizing and takedown are not covered by §5.3, §5.6 or §6.3.
3. **Scope and testability.** There are 34 behaviors, 7 spec changes, two crawler families, an admin terms workflow, credentials and a viewer. That is at least two slices. The golden paths depend on live, changing law and on model wording, so they would not give the same result twice. The terms gate would also block all ingestion, because most `.go.id` sites publish no terms of use.

Evidence checked: [v8-brief.out](file:///private/tmp/claude-501/-Users-pahle-Developer-Work-lexon-brief-generator/1148d4da-dc1a-44e3-a4b4-a12dc78e2b1c/scratchpad/briefs/v8-brief.out), LEX-ARC-001 §2.1–2.2, §3.2, §4.3, §4.7, §5–§7, §9, the parity rows M2-129..134 and M3-127..135, and current `main` (`legal-abbreviations.csv` has 17 entries, `app.lexon_indonesian` exists, `RightPanel` and data-views exist).

---

## Blocking edits

### 1. Replace the single status enum with a two-axis validity model
**Where:** Goal (line 14), Decision 3, Behavior 8, Behavior 26, GP-2.

`berlaku` / `diubah` / `dicabut` are not mutually exclusive. An amended UU is still *berlaku*. GP-2's expected result ("say `diubah` rather than simply `berlaku`") writes this error into the acceptance test.

**Replace Behavior 8 with:**
> **8. Validity and modification lifecycle.** Each instrument and each provision (Pasal/ayat/huruf) has:
> - (a) an in-force state: `belum_berlaku`, `berlaku`, `tidak_berlaku` (dicabut), or `unknown`, with an effective-from/effective-to interval where known;
> - (b) zero or more modification facts: amended by, partially revoked by, inserted by (Pasal sisipan, e.g. "Pasal 4A"), or affected by a judicial-review decision (MK for UU against the UUD 1945; MA *hak uji materiil* for regulations below UU), including "conditionally constitutional/unconstitutional" rulings.
>
> Every fact cites the provision that causes it (e.g. the Ketentuan Penutup of the revoking instrument, or the amar of the MK decision) and records who asserts it: `source-asserted` (official publisher metadata), `editor-asserted` (a named platform corpus editor, reviewed), or `parser-suggested`. Parser-suggested facts are never shown as authoritative. Status is never inferred: an implementing regulation whose parent law was revoked stays at its own asserted state. Original, amending and any labeled consolidated snapshots remain linked.

**Users table:** add a **Corpus editor** role (platform scope, 2FA required) that records and reviews status assertions and takedowns. Remove the platform admin's "manage organization access overrides".

### 2. Add MK decisions and provision-level judicial-review effects
**Where:** Behavior 2, Out of scope, Behavior 26.

M3-130 explicitly names MK decisions. MK *putusan PUU* bind everyone and directly change whether a Pasal still applies, so the system cannot show truthful currency without them. Add to Behavior 2:
> "…and Mahkamah Konstitusi judicial-review decisions (PUU) as a third source family. For MVP, at least the MK decisions that affect seed-corpus instruments are ingested and linked as modification facts. Full MK coverage follows in the later slice."

### 3. Model the real anatomy of an instrument, with Lampiran II UU 12/2011 as the normative source
**Where:** Behavior 7; add an item to Research first.

**Replace Behavior 7 with:**
> **7. Structural anchors per Lampiran II UU No. 12 Tahun 2011 (Teknik Penyusunan).** Instrument parsing produces an anchor tree covering:
> - Judul and Pembukaan, including Konsiderans **Menimbang** and **Mengingat** (Mengingat entries become instrument-level cross-references);
> - Diktum;
> - Batang Tubuh: Bab, Bagian, Paragraf, Pasal (including Pasal sisipan such as `4A`), ayat `(n)`, huruf `a.`, angka `1.`;
> - Ketentuan Peralihan and Ketentuan Penutup;
> - **Penjelasan Umum** and **Penjelasan Pasal demi Pasal**, each linked to its body provision ("Cukup jelas" kept as text);
> - **Lampiran**, as separately addressable units (tables kept as structured text, or flagged "lampiran not parsed" with a page link).
>
> Amending instruments ("Pasal I / Pasal II", and omnibus Pasal with numbered `angka` items that each restate a Pasal of another instrument) are parsed so that a Pasal quoted inside an amending item anchors to the amending instrument, while also recording a target reference to the amended instrument's Pasal. Anchors never collide with the amended instrument's own Pasal numbers. Internal cross-references ("sebagaimana dimaksud dalam Pasal 5 ayat (2)") become intra-instrument links.

Penjelasan is cited by practitioners and courts every day. Leaving it out is a functional gap, not polish.

### 4. Make the hierarchy and identity rules exact
**Where:** Behavior 2 ("related hierarchy levels"), Behavior 6.

**Replace with:**
> **Hierarchy.** Model **Pasal 7(1) UU 12/2011** as amended by UU 15/2019 and UU 13/2022: UUD NRI 1945, Tap MPR, UU/Perppu, PP, Perpres, Perda Provinsi, Perda Kabupaten/Kota.
>
> **Pasal 8 instruments** are a separate class, not a level: Peraturan Menteri, PBI, POJK, PERMA, Peraturan MK/BPK/KY/lembaga, Pergub, Perbup, Perwal, Perdes.
>
> **Non-regulatory instruments** are typed separately: Keputusan, Instruksi, SEMA, Surat Edaran.
>
> **Pre-independence codes** (KUHPerdata/BW, KUHD, HIR/RBg, the old KUHP/WvS) have a Staatsblad-based identity. Their Indonesian text is a *translation*: its provenance and copyright status must be recorded, and it is labeled "terjemahan, bukan teks resmi".
>
> **Identity keys:**
> - UU, PP, Perpres, Perppu: `type + number + year`.
> - Permen: `+ issuing ministry`. Ministry numbering schemes such as `PMK No. 5/PMK.03/2021` are kept verbatim.
> - Perda/Pergub/Perbup/Perwal: `+ region`.
> - Gazette references: LN/TLN for UU and PP, Berita Negara for Permen, Lembaran/Berita Daerah for Perda.

Without the translation rule, "Pasal 1320 KUHPerdata" (the most common citation in civil practice) cannot be cited with honest provenance.

### 5. Specify decision structure, register-number grammar and finality
**Where:** Behavior 6, Behavior 7 (decisions part), Behavior 24, GP-4.

**Add as a new behavior:**
> **Decision model.**
> - **Register number grammar** covers at least:
>   - first instance: `…/Pdt.G/2020/PN Jkt.Sel`, `…/Pid.Sus/…`, `…/Pdt.Sus-PKPU/…/PN Niaga …`, `…/G/…/PTUN.JKT`, `…/Pdt.G/…/PA.…`;
>   - banding: `…/PT DKI`;
>   - kasasi and PK: `1234 K/Pdt/2020`, `K/Pdt.Sus-PHI`, `K/TUN`, `K/Pid.Sus`, `PK/Pdt`;
>   - MK: `91/PUU-XVIII/2020`.
>   Punctuation and spacing variants normalize to one canonical key. The original string is preserved.
> - **Section anchors:** kepala putusan, identitas para pihak, duduk perkara, pertimbangan hukum (paragraph-level "Menimbang"), **amar** (MENGADILI), and the closing with the dates of musyawarah and pengucapan.
> - **Source boilerplate** repeated on every page (publisher header, disclaimer footer, page watermark) is stripped before anchoring and verification, and kept in the raw artifact.
> - **Instance and finality:** `tingkat` (pertama/banding/kasasi/PK) is recorded. Lexon never states that a decision is *berkekuatan hukum tetap*, or that it was or was not overturned, unless source metadata or a linked higher-instance decision proves it. Otherwise it shows "status upaya hukum tidak diketahui".
> - **Editorial fields** published with decisions (kaidah hukum, abstrak, klasifikasi) are labeled as publisher editorial content and are never the target of quote verification.

### 6. Fix the terms gate so it doesn't block all ingestion, and settle the legal basis inside the brief
**Where:** Behavior 3, Non-functional requirements → Compliance, Research first item 2.

"Missing … terms keep ingestion disabled" (Behavior 3) blocks nearly every JDIH site, because most publish no terms of use. Legal research is also not something the implementer can decide under AGENTS.md "Research first", which is about library docs.

**Replace Behavior 3 with:**
> **3. Legal-basis and crawl gate.** Enabling a source requires a signed review record (named reviewer, date) containing:
> - the publisher's terms, or an explicit "no terms published" finding;
> - the robots/crawl rules;
> - the attribution requirement;
> - the legal basis: UU 28/2014 **Pasal 42** (no copyright in legislation and court decisions), **Pasal 43 huruf b** (government publication, unless declared protected), and UU 14/2008 (Keterbukaan Informasi Publik).
>
> Ingestion stays disabled when terms or robots *disallow* it, or when no review exists. Absent terms plus a signed basis is enough.
>
> Pasal 42 covers only the primary text. Editorial layers (abstracts, kaidah, keywords, translations, publisher consolidations, English versions) each need their own reuse decision and are off by default.
>
> No CAPTCHA solving, WAF/anti-bot evasion, IP or user-agent rotation, or access to non-public endpoints. UU ITE Pasal 30 applies.

Move the legal facts from Research first item 2 into a **"Legal inputs (settled by owner/counsel)"** section, and add them to the §6.4 legal-consultation table as a spec change (scraping/PSE, the Pasal 42/43 scope, PDP for decisions).

### 7. Decide where ingestion runs; this is a spec-level gap
**Where:** add to "Spec changes required"; Non-functional requirements.

Under §2.1/§2.2, the Document Worker has no egress *because* it processes untrusted files, and only the API and AI Worker have egress. A crawler that downloads and parses government PDFs in one process breaks that split. Hacked `.go.id` sites (gambling spam injections are common) make this a real threat.

**Add spec changes:**
> **8. §2.1/§2.2/§5.3: corpus fetch/parse split.**
> - A **corpus fetcher** (either a new entrypoint on `egress` + `core`, or a dedicated queue on an existing egress runtime; the lead decides at T0) uses the §5.1 validated HTTP client (SSRF/DNS pinning, redirect policy, size and time caps, TLS verification never disabled). It stores raw bytes plus their hash in object storage and **does not parse**.
> - Parsing, ClamAV scanning and OCR run in the Document Worker (no egress) on new queues `corpus-fetch`, `corpus-parse`, `corpus-ocr`, at lower priority than tenant `doc-*` work, with their own §5.3 budgets.
>
> **9. §5.6: corpus objects use a platform key class, not a per-org DEK.** Crypto-shredding an organization never affects the corpus.
>
> **10. §6.3/§5.5: corpus retention.** Snapshots are never hard-deleted. A legal or PDP takedown tombstones the text, purges FTS/trigram rows, records a ledger entry, and propagates to backups within W. Pins and citation receipts are tenant data, deleted with the tenant.

### 8. Refine spec change 2: separate schema, one-way references
**Where:** Spec changes required, item 2.

**Replace with:**
> Corpus tables live in a dedicated `corpus` schema owned by `lexon_migrator`, **not** in `app.document_chunks` with a NULL `org_id`. This keeps the §3.2 rule that every tenanted row has a tenant. §4.3's "same chunk schema" is read as "same chunk shape": tsvector with `app.lexon_indonesian`, `search_config`, anchor JSON extended with a structural path.
>
> - `lexon_app` has no table privileges on `corpus`. It only has `EXECUTE` on `ops` read/search/verify functions, which check user, active organization, feature flag and entitlement first.
> - Ingestion writes go through narrow `SECURITY DEFINER` writer functions (or a dedicated ingest role that no request path uses).
> - Tenanted rows (pins, citation receipts) reference corpus IDs. Corpus rows never reference tenant rows.
> - A call with no context returns zero rows, on both fresh and reused connections, as in §3.2.

### 9. Cut the MVP and split the slice
**Where:** "Process for this slice", Out of scope, Open questions 1 and 3, Suggested implementation tracks.

**Proposed split:**
- **V8a (MVP):** corpus schema and boundary, the anchor parser, validity model, catalog, viewer, assistant tools, verification, and pins.
  - Data comes from a **curated, reviewed import manifest**: about 30–60 instruments chosen around the golden paths, the MK decisions that affect them, and about 50 MA kasasi/PK decisions across the Perdata, Perdata Khusus and TUN chambers.
  - Fetching is one-time or manually triggered, through the fetch/parse split.
  - Organizations can enable or disable access.
  - Settle Open question 3 here: **born-digital PDFs/HTML only.** Scanned items appear as metadata plus the official link, labeled "teks belum tersedia".
- **V8b:**
  - scheduled discovery and refresh;
  - the JDIHN/regional Perda adapters;
  - OCR'd gazettes, labeled with OCR confidence and capped at a weaker verification tier;
  - the full admin terms-review UI;
  - large-scale MA ingestion after a sizing spike.
- **Defer:**
  - the organization credentials part of Behavior 11 (no current source needs it). M3-128 is met by enable/disable plus a typed "credentials not required" outcome; move credential storage to V10 or to the first licensed source;
  - platform admin access overrides;
  - point-in-time ("law as of date X") queries. Still show the validity interval for each snapshot in V8a.

### 10. Make the acceptance tests deterministic
**Where:** Acceptance criteria, all GPs, Process step 6.

Add to the Acceptance checklist:
> - A committed **seed-corpus manifest** with an `as_of` date, plus the frozen source artifacts or extracted text (public-domain under Pasal 42; Git LFS if large). Expected anchor trees, quotes and validity facts are committed as fixtures.
> - CI never contacts government hosts. Ingestion tests run against a **local recorded-HTTP fixture server** that serves unchanged, changed, withdrawn, 5xx, slow, oversized, robots-disallow and injected-spam variants.
> - Golden paths pass on **receipts, not prose**: the citation receipt resolves to the expected `(instrument or decision key, snapshot, anchor)`, with `verified=true` or the expected failure category. Wording is checked only for the specific required elements.
> - Retrieval and validation evals have numeric gates (e.g. Recall@10 and exact-identifier hit rate ≥ an agreed baseline, zero fabricated-verified citations) or, at minimum, a "no regression from the recorded baseline" gate. "Results recorded" alone is not a pass/fail criterion.

**GP-2 is non-deterministic today.** The status of UU 13/2003 depends on MK 168/PUU-XXI/2023 and possibly a successor labor law in 2026. Rewrite it against frozen fixtures:
> Seed (as of the frozen date): UU 13/2003, UU 11/2020, Putusan MK 91/PUU-XVIII/2020, Perppu 2/2022, UU 6/2023, Putusan MK 168/PUU-XXI/2023, PP 35/2021.
>
> Expected:
> - UU 13/2003 is `berlaku`, with modification facts "diubah sebagian oleh UU 6/2023" (anchored to the amending item) and "sebagian dimaknai/dinyatakan bersyarat oleh Putusan MK 168/PUU-XXI/2023";
> - UU 11/2020 is `tidak_berlaku`, with the revoking provision cited;
> - PP 35/2021 shows its *asserted* state, not one inferred from the revocation of its parent law;
> - every fact shows who asserts it and the as-of date.
>
> The exact affected provisions are confirmed by the corpus editor when the fixture is frozen.

**GP-4:** replace "Pilih satu putusan resmi" with a named seeded decision. Also assert `tingkat` and the "status upaya hukum" disclosure.

**GP-5:** add a correctly formatted but non-existent number (`Nomor 99999 K/Pdt/2020`) and an ambiguous Permen without an issuer, which should trigger a disambiguation prompt. The `123/XYZ/1900` case only tests the parser.

**Add GP-8 (Penjelasan plus a law not yet in force):**
> `Apa bunyi Penjelasan Pasal 4 ayat (1) UU No. 27 Tahun 2022, dan sejak kapan UU No. 1 Tahun 2023 tentang KUHP berlaku?`
>
> Expected: the Penjelasan anchor opens linked to its body Pasal, and the KUHP effective date (2 January 2026) appears together with the validity interval of the old KUHP.

### 11. Remove the contradiction between Behaviors 14 and 30
Behavior 14 requires outcomes that distinguish "withdrawn" from "not found". Behavior 30 says they are "indistinguishable where appropriate". **Replace the first sentence of Behavior 30 with:**
> "Unauthenticated, other-organization and disabled-organization callers get one uniform no-access result for every ID. For authorized callers, `ingesting`/`quarantined`/never-published items are indistinguishable from not-found, while `withdrawn`, `superseded` and `taken down` are disclosed, because the corpus is public and citations must explain themselves."

### 12. Close the privacy side channels
**Where:** Behaviors 14, 27, 28; Privacy.

Which statute or decision a firm reads is client-sensitive metadata, especially decisions that name parties. **Edits:**
- **Behavior 28:** "Pairs of (organization, source ID) appear only in that organization's append-only audit log. Platform telemetry carries only source family, outcome category, counts and latency, never an organization paired with a source ID."
- **Behavior 14:** "Refresh and revalidation are triggered only by scheduled jobs or by the platform. User actions never cause an upstream request for a specific item, so fetch timing cannot reveal user interest. User queries never trigger on-demand ingestion. Coverage gaps are disclosed instead."
- **Privacy:** add a **PDP takedown workflow**: a party's request, or the publisher's removal, leads to a tombstone, an index purge and a citation notice. Honor the anonymization rules for protected case types (current SK KMA on court information services); verify the current number. Party names are never a search facet.

---

## Non-blocking edits

13. **Behavior 20 (query expansion):** the current CSV has 17 entries and lacks many common forms. Add:
    - instrument types: Perppu, Permenaker, PMK, POJK, SEOJK, PBI, Pergub, Perbup, Perwal, Keppres/Kepres, Inpres, SEMA, Tap MPR, UUD NRI 1945, KUHAP, HIR, RBg;
    - a **popular-name alias table** mapping names to identity plus amendment chain: "UU PT", "UU Cipta Kerja/Ciptaker", "UU ITE", "UU PDP", "KUHP baru";
    - **collision rules**: PT (perseroan vs Pengadilan Tinggi), PK (peninjauan kembali vs perjanjian kerja), PN.
14. **Behaviors 22 and 25 (citation form):** name Lampiran II UU 12/2011 as the form standard.
    - Use full titles from the source. The official title of UU 27/2022 is "Pelindungan Data Pribadi", not "Perlindungan"; add this as a fixture check.
    - The full form includes LN/TLN, e.g. "Pasal 4 ayat (1) huruf a Undang-Undang Nomor 27 Tahun 2022 tentang Pelindungan Data Pribadi".
    - Decision form: "Putusan Mahkamah Agung Nomor … K/Pdt/… tanggal …".
15. **Add an exact-identifier lookup behavior:** catalog search parses citation strings ("UU 13/2003", "UU No.13 Th. 2003", "Undang-Undang Nomor 13 Tahun 2003", register numbers) and puts the exact identity hit first, before full-text results.
16. **Behavior 26 (currency):** add "Every answer that makes a current-law claim shows the status as-of date; the model's own memory never overrides corpus status."
17. **Fold Behaviors 29–34 into the main behaviors.** r5#1/2/3/6/7/19/20 are C1/C2 defects in client-document retrieval. Relabel them as "corpus-path invariants (must not reproduce r5#…)" so V8 doesn't appear to close C1/C2 findings. Make **C2 a hard predecessor**. Remove "if C2 has not landed, coordinate the contract", which invites a second citation path. None of C1, C2, V2 or F is in `docs/briefs` on `main` yet.
18. **M3-135 handoff is orphaned.** M3-135 is a P0 row assigned to V3, but the drafted V3 brief does not contain it. Patch V3 now, or keep a placeholder row in V8 until V3 picks it up.
19. **Decisions 5 and 6:** mark default-on access and the M2-130 divergence as "owner-confirmed on <date>". The assignment settles only global-corpus scope.
20. **Behavior 16 (viewer):** add a link to the official PDF page for every anchor (page markers in the text view), a "Salinan resmi" artifact link, and "copy formal citation". TeX Gyre Bonum for the source body matches DESIGN.md's document-voice rule.
21. **Freshness (Non-functional requirements):** state target cadences. For example, daily discovery for UU/PP/Perpres/Perppu, weekly for Permen and status re-checks, daily for selected MA chambers in V8b. Show a "last checked" time per source and per instrument; status freshness is separate from text freshness.
22. **Scale (Non-functional requirements):** add a sizing spike before V8b. The MA directory holds millions of decisions. At a polite 1 req/s, one pass takes months, and storage reaches terabytes. GIN indexes would not fit the §5.3 profile (4 GB PostgreSQL). Use trigram only on identifiers, titles and headings, not full decision text. Exclude raw artifacts from the hot path. Revise §5.3 if needed.
23. **Integrity:** quarantine items whose text matches spam or defacement patterns, or whose hash or metadata conflicts with a more central publisher (peraturan.go.id or JDIH BPK over regional JDIH). Name JDIH BPK as a candidate statute source in Research first; whether to use it is still subject to item 6.
24. **Verification normalization:** handle `ayat (1)`/`ayat 1`, `huruf a.`/`a.`, PDF line-break hyphenation, and pre-1972 spelling for old instruments. OCR-derived snapshots verify at a labeled lower assurance tier.
25. **Side-by-side rule:** say explicitly that Lexon is judged against its own expected results, and the reference column records "no Indonesian coverage" or the interaction analogue. A missing analogue is neither a pass nor a skip.
26. **Length:** the edits add text, but cutting credentials, admin overrides and the V8b scope should keep the brief under about 350 lines.

---

## Risks

| # | Risk | Likelihood / impact | Mitigation |
|---|---|---|---|
| R1 | Wrong legal status shown as authoritative (amended vs revoked, MK effects, transitional validity of implementing regulations) | High / severe (malpractice exposure) | Edits 1, 2, 10: two-axis model, recorded asserter for each fact, editor review, no inference, as-of dates |
| R2 | Ingestion blocked by the terms gate, or exposure under UU ITE from aggressive crawling | High / high | Edit 6: signed basis for absent terms; no evasion; formal data-access requests to MA Kepaniteraan / BPHN (JDIHN) as a business track |
| R3 | Untrusted government PDFs parsed in a runtime with egress | Medium / high | Edit 7: fetch/parse split, ClamAV, parser limits from §5.2 |
| R4 | Tenancy regression from global rows in `app` or NULL `org_id` | Medium / severe | Edit 8: separate `corpus` schema, definer-only reads, zero-row no-context tests |
| R5 | Corpus size overwhelms the single-VPS profile | High in V8b / high | Edit 22: curated MVP, sizing spike, trigram limited to identifiers |
| R6 | OCR errors produce false "verified" citations or false negatives | Medium / high | Born-digital only in MVP; OCR text gets its own assurance tier |
| R7 | Leakage of client metadata through telemetry or fetch timing | Medium / high (advocate confidentiality) | Edit 12 |
| R8 | Personal data in published decisions; PDP takedown duties | Medium / high | Edit 12 takedown workflow; §6.4 consultation row |
| R9 | Golden paths fail or drift as the law changes (labor law after MK 168/2023; KUHP 2026) | High / medium | Edit 10: frozen fixtures with an as-of date; acceptance checked on receipts |
| R10 | Starting before C1, C2, V2 and F land, so the citation contract forks | High / high | Edit 17: C2 as a hard predecessor; sequence V8a after C2 merges |
| R11 | Translation copyright and provenance for KUHPerdata, KUHD, HIR | Medium / medium | Edit 4: label translations; use a source whose reuse basis is recorded |
| R12 | Parser quality across hundreds of regional JDIH formats | High in V8b / medium | Regional sources go to V8b; quarantine; anchor fixtures per publisher |

Points I stated from general knowledge that should be checked when the fixtures are frozen:
- the exact amending Pasal/angka of UU 6/2023 that touch UU 13/2003;
- the provisions affected by MK 168/PUU-XXI/2023;
- whether a successor labor law was enacted in 2026;
- the current SK KMA number on information services and anonymization;
- the robots and terms of the MA directory and of peraturan.go.id at review time.

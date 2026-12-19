# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Legal professionals working on Indonesian law, served with equal priority:

- associates and partners at mid-to-large law firms (contract review, due
  diligence, drafting, many matters and teams);
- in-house legal teams (vendor contracts, regulatory compliance, high volume,
  small teams);
- solo advocates and small offices (need speed and simplicity, little
  collaboration).

Their job: read, compare, and draft legal documents quickly and defensibly,
with every factual claim traceable to its source.

## Product Purpose

Lexon is an AI legal workspace: Chat, Tabular Review, and a DOCX Document
Editor on top of Matters (projects), a document Library, and organization
collaboration. Success means a lawyer can upload client documents, ask natural
questions, get cited answers, and produce work product (drafts, review tables)
at least as well as with category benchmarks (Legora, Harvey), judged side by
side on real workflows.

## Positioning

- **Indonesian law first:** understands statutes and regulations (UU, PP,
  Perpres, and others), legal abbreviations, the Indonesian working-day
  calendar, and scanned Indonesian documents (OCR).
- **Verified citations:** every document-based answer cites the page or
  paragraph, and the server checks each quote.
- **Client confidentiality:** strict control of client documents: no model
  retention, legal hold, provable deletion.
- **Local price and access:** affordable and easy to adopt for Indonesian
  legal offices.

## Operating Context

Daily desk work on laptops and desktops: contracts and court/regulatory
documents in PDF (often scanned) and DOCX; work organized per client matter;
Microsoft Word as the drafting tool of record (a Word add-in exists).
Documents and answers are often in Indonesian, sometimes English or
bilingual.

## Capabilities and Constraints

- Interface language: **English in the MVP**. AI answers follow the user's
  language (Indonesian is common).
- Capabilities on `main`: matters, documents (upload, OCR, viewer, versions),
  Library (personal, firm, templates), chat with verified citations,
  workflows and quick actions, skills, memory, subagents, web research,
  tabular review, DOCX editor, Word add-in, usage and audit, retention and
  deletion.
- Deferred: playbooks, MCP connectors. Out of MVP: BYOK, SSO/social login,
  desktop app, foreign case-law databases.
- Authoritative design system: `docs/specs/LEXON-03-DESIGN-SYSTEM.md`
  (LEX-DS-001). Components: shadcn/ui on Base UI, assistant-ui for chat.

## Brand Commitments

Name "Lexon". Brand and visual rules are defined in LEX-DS-001 and win over
any other guidance.

## Evidence on Hand

No customer testimonials, case studies, benchmarks, or pricing exist yet.
Future work must not invent them.

## Product Principles

1. The core loop comes first: upload, ask, read a cited answer, draft. It must
   work flawlessly before breadth.
2. Answers are traceable. A claim without a verifiable source is marked, never
   hidden.
3. The interface is a precise work tool: consistent, quiet, keyboard-friendly.
   It never exposes internal plumbing.
4. Client documents are the most sensitive data. Every surface treats them
   that way.
5. Honest states: never claim success before the server confirms it. Never
   say "not found" when the system could not look.

## Accessibility & Inclusion

WCAG 2.2 AA (LEX-DS-001 §6). Every page passes the axe check; full keyboard
operation for grids, viewers, and dialogs.

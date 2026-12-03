# F7 research notes (reference behavior, our words; 2026-12-03)

Reference snapshot 1f7ae19 (scratch clone /tmp/scratch-ref, never in the repo).

- Uploads use sessions: client sends a manifest (names, sizes, types, destination), gets one signed PUT URL per file into a staging prefix, PUTs bytes directly to storage, then calls a per-file complete. Complete claims the file conditionally (a lease; the loser of a race is told it is not sealed yet), verifies size/type from storage metadata, copies staging -> sealed, deletes staging, and enqueues processing. The UI polls the session until each file is completed; cancel deletes the session.
- Limits seen: per-file 100 MB, 50 files per session, 2 GB per session, hourly session-creation rate limit per user, per-user cap on concurrent processing jobs, 3 processing attempts with backoff then "retry limit exceeded".
- Types accepted: pdf, docx, doc, xlsx, xlsm, xls, pptx, ppt (Office converted to a PDF rendition through LibreOffice). Lexon F7 narrows to PDF and DOCX; F7.1 widens.
- Processing creates the document and its version, links it to a project / folder / library, stops if the document was deleted mid-way, then queues text extraction (text stored once per version for search and citation checks).
- Versions: each upload of a new version, AI generation, or edit makes a version; the current version pointer moves; deleting the last version is refused; deleting the current version promotes the newest remaining one; renaming a version's file name exists. Lexon F7 keeps only "upload new version" + list/view/download; version delete/restore -> F14.
- Downloads: signed short-lived download tokens; project export with a SHA-256 manifest (later, not F7).
- Project documents: list, rename, folders (create/rename/delete, move document) -> folders are F7.2 in Lexon.
- Access follows project access; organization content private by default.

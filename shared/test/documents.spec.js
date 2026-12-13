import { describe, expect, it } from 'vitest';
import { DOCUMENT_ACCEPTED_MEDIA_TYPES, DOCUMENT_RETRIEVAL_SCOPES, DocumentAcceptedMediaTypeSchema, DocumentContentSourceSchema, DocumentDetailSchema, DocumentListQuerySchema, DocumentMediaTypeSchema, DocumentOcrPageOutcomeSchema, DocumentOcrRetryInputSchema, DocumentOcrStateSchema, DocumentPageSchema, DocumentPreviewRetryInputSchema, DocumentPreviewStateSchema, DocumentReasonCodeSchema, DocumentRenameInputSchema, DocumentRetrievalScopeSchema, DocumentRetryInputSchema, DocumentSummarySchema, DocumentUploadSessionCreateInputSchema, DocumentUploadSessionSchema, DocumentVersionPageSchema, DocumentVersionSummarySchema, } from '../src/documents.js';
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const projectId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const versionId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const stamp = '2026-12-03T00:00:00.000Z';
const sha256 = 'a'.repeat(64);
const pdf = 'application/pdf';
const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const doc = 'application/msword';
const png = 'image/png';
const jpeg = 'image/jpeg';
const tiff = 'image/tiff';
function fileInput(overrides = {}) {
    return {
        fileId: id,
        name: 'Contract scan.pdf',
        mediaType: pdf,
        sizeBytes: 1024,
        sha256,
        duplicateAction: 'keep_both',
        ...overrides,
    };
}
function versionSummary(overrides = {}) {
    return {
        id: versionId,
        versionNumber: 1,
        mediaType: pdf,
        sizeBytes: 1024,
        status: 'ready',
        stage: null,
        reasonCode: null,
        pageCount: 12,
        lowTextPages: [],
        language: 'eng',
        processingAttempts: 1,
        createdAt: stamp,
        activatedAt: stamp,
        processedAt: stamp,
        ocrState: 'not_needed',
        ocrPagesDone: null,
        ocrPagesTotal: null,
        ocrPageLimitTotal: null,
        ocrLowConfidencePages: [],
        ocrArtifactAvailable: false,
        previewState: 'not_needed',
        uploadedByUserId: id,
        ...overrides,
    };
}
describe('document media type and reason codes', () => {
    it('exports the accepted type list once in the canonical order', () => {
        expect(DOCUMENT_ACCEPTED_MEDIA_TYPES).toEqual([
            'pdf',
            'docx',
            'doc',
            'png',
            'jpeg',
            'tiff',
        ]);
        expect(new Set(DOCUMENT_ACCEPTED_MEDIA_TYPES).size).toBe(DOCUMENT_ACCEPTED_MEDIA_TYPES.length);
        expect(DocumentAcceptedMediaTypeSchema.options).toEqual(DOCUMENT_ACCEPTED_MEDIA_TYPES);
    });
    it('accepts exactly the canonical type vocabulary', () => {
        for (const type of DOCUMENT_ACCEPTED_MEDIA_TYPES)
            expect(DocumentAcceptedMediaTypeSchema.parse(type)).toBe(type);
        for (const rejected of ['jpg', 'tif', 'xlsx', 'PDF', pdf])
            expect(() => DocumentAcceptedMediaTypeSchema.parse(rejected)).toThrow();
    });
    it('accepts exactly the PDF, DOCX, DOC, PNG, JPEG, and TIFF wire media types', () => {
        for (const mediaType of [pdf, docx, doc, png, jpeg, tiff])
            expect(DocumentMediaTypeSchema.parse(mediaType)).toBe(mediaType);
        expect(() => DocumentMediaTypeSchema.parse('text/plain')).toThrow();
        expect(() => DocumentMediaTypeSchema.parse('application/exe')).toThrow();
        expect(() => DocumentMediaTypeSchema.parse('image/jpg')).toThrow();
    });
    it('covers every refusal, processing, decoding, conversion, OCR, and preview reason code', () => {
        for (const code of [
            'unsupported_type',
            'file_too_large',
            'batch_too_large',
            'too_many_files',
            'size_mismatch',
            'magic_mismatch',
            'checksum_mismatch',
            'scan_unavailable',
            'malware_detected',
            'invalid_pdf',
            'invalid_docx',
            'password_protected',
            'archive_limits',
            'xml_forbidden',
            'page_limit',
            'parser_timeout',
            'parser_memory',
            'processing_unavailable',
            'image_decode_failed',
            'conversion_failed',
            'ocr_failed',
            'preview_failed',
        ])
            expect(DocumentReasonCodeSchema.parse(code)).toBe(code);
        expect(() => DocumentReasonCodeSchema.parse('virus_found')).toThrow();
        expect(() => DocumentReasonCodeSchema.parse('ocr_crashed')).toThrow();
        expect(() => DocumentReasonCodeSchema.parse('')).toThrow();
    });
});
describe('document OCR, preview, and content-source vocabularies', () => {
    it('covers exactly the OCR state vocabulary', () => {
        for (const state of [
            'not_needed',
            'queued',
            'waiting_capacity',
            'running',
            'done',
            'done_partial',
            'failed',
        ])
            expect(DocumentOcrStateSchema.parse(state)).toBe(state);
        for (const rejected of ['pending', 'partial', 'unavailable', ''])
            expect(() => DocumentOcrStateSchema.parse(rejected)).toThrow();
    });
    it('covers exactly the per-page OCR outcome vocabulary', () => {
        for (const outcome of [
            'text',
            'low_confidence',
            'blank',
            'unavailable',
            'not_read',
        ])
            expect(DocumentOcrPageOutcomeSchema.parse(outcome)).toBe(outcome);
        for (const rejected of ['low-confidence', 'failed', 'empty', ''])
            expect(() => DocumentOcrPageOutcomeSchema.parse(rejected)).toThrow();
    });
    it('covers exactly the preview state vocabulary', () => {
        for (const state of ['not_needed', 'preparing', 'ready', 'unavailable'])
            expect(DocumentPreviewStateSchema.parse(state)).toBe(state);
        for (const rejected of ['queued', 'failed', 'done', ''])
            expect(() => DocumentPreviewStateSchema.parse(rejected)).toThrow();
    });
    it('covers exactly the server-resolved content sources', () => {
        for (const source of ['original', 'ocr', 'rendition'])
            expect(DocumentContentSourceSchema.parse(source)).toBe(source);
        for (const rejected of ['object_key', 'active/org/object', ''])
            expect(() => DocumentContentSourceSchema.parse(rejected)).toThrow();
    });
});
describe('upload session create input', () => {
    it('accepts a single-file minimal manifest', () => {
        const parsed = DocumentUploadSessionCreateInputSchema.parse({
            files: [fileInput()],
        });
        expect(parsed.files).toHaveLength(1);
        expect(parsed.files[0]?.duplicateAction).toBe('keep_both');
    });
    it('enforces the 20-file boundary', () => {
        const files = Array.from({ length: 20 }, (_, index) => fileInput({ fileId: id.slice(0, -2) + String(index).padStart(2, '0') }));
        expect(DocumentUploadSessionCreateInputSchema.parse({ files }).files).toHaveLength(20);
        expect(() => DocumentUploadSessionCreateInputSchema.parse({
            files: [...files, fileInput({ fileId: projectId })],
        })).toThrow();
        expect(() => DocumentUploadSessionCreateInputSchema.parse({ files: [] })).toThrow();
    });
    it('enforces the 50 MiB per-file and 500 MiB batch boundaries', () => {
        const mib = 1024 * 1024;
        expect(DocumentUploadSessionCreateInputSchema.parse({
            files: [fileInput({ sizeBytes: 50 * mib })],
        }).files).toHaveLength(1);
        expect(() => DocumentUploadSessionCreateInputSchema.parse({
            files: [fileInput({ sizeBytes: 50 * mib + 1 })],
        })).toThrow();
        expect(() => DocumentUploadSessionCreateInputSchema.parse({
            files: [fileInput({ sizeBytes: 0 })],
        })).toThrow();
        const ten = Array.from({ length: 10 }, (_, index) => fileInput({
            fileId: id.slice(0, -2) + String(index).padStart(2, '0'),
            sizeBytes: 50 * mib,
        }));
        expect(DocumentUploadSessionCreateInputSchema.parse({ files: ten }).files).toHaveLength(10);
        expect(() => DocumentUploadSessionCreateInputSchema.parse({
            files: [
                ...ten.slice(0, 9),
                fileInput({ fileId: projectId, sizeBytes: 50 * mib + 1 }),
            ],
        })).toThrow();
        const eleven = Array.from({ length: 11 }, (_, index) => fileInput({
            fileId: id.slice(0, -2) + String(index).padStart(2, '0'),
            sizeBytes: 46 * mib,
        }));
        expect(() => DocumentUploadSessionCreateInputSchema.parse({ files: eleven })).toThrow();
    });
    it('enforces the sha256 lowercase hex shape', () => {
        expect(() => DocumentUploadSessionCreateInputSchema.parse({
            files: [fileInput({ sha256: 'A'.repeat(64) })],
        })).toThrow();
        expect(() => DocumentUploadSessionCreateInputSchema.parse({
            files: [fileInput({ sha256: 'a'.repeat(63) })],
        })).toThrow();
        expect(() => DocumentUploadSessionCreateInputSchema.parse({
            files: [fileInput({ sha256: 'g'.repeat(64) })],
        })).toThrow();
    });
    it('requires the target document for upload_as_new_version and forbids it for keep_both', () => {
        expect(DocumentUploadSessionCreateInputSchema.parse({
            files: [
                fileInput({
                    duplicateAction: 'upload_as_new_version',
                    targetDocumentId: projectId,
                }),
            ],
        }).files[0]?.targetDocumentId).toBe(projectId);
        expect(() => DocumentUploadSessionCreateInputSchema.parse({
            files: [fileInput({ duplicateAction: 'upload_as_new_version' })],
        })).toThrow();
        expect(() => DocumentUploadSessionCreateInputSchema.parse({
            files: [
                fileInput({
                    duplicateAction: 'keep_both',
                    targetDocumentId: projectId,
                }),
            ],
        })).toThrow();
    });
    it('rejects strictObject extras and out-of-shape names', () => {
        expect(() => DocumentUploadSessionCreateInputSchema.parse({
            files: [fileInput({ uploadUrl: 'https://example.invalid' })],
        })).toThrow();
        expect(() => DocumentUploadSessionCreateInputSchema.parse({
            files: [fileInput({ name: '' })],
        })).toThrow();
        expect(() => DocumentUploadSessionCreateInputSchema.parse({
            files: [fileInput({ name: 'x'.repeat(241) })],
        })).toThrow();
        expect(() => DocumentUploadSessionCreateInputSchema.parse({
            files: [fileInput()],
            extra: true,
        })).toThrow();
    });
});
describe('upload session response contracts', () => {
    const sessionFile = {
        id,
        name: 'Contract scan.pdf',
        mediaType: pdf,
        sizeBytes: 1024,
        sha256,
        state: 'pending',
        refusalReason: null,
        targetDocumentId: null,
        documentId: null,
        documentVersionId: null,
    };
    const session = {
        id: projectId,
        projectId,
        state: 'open',
        files: [sessionFile],
        expiresAt: stamp,
        createdAt: stamp,
        updatedAt: stamp,
    };
    it('accepts a session without upload URLs and with a create-time one-time URL', () => {
        expect(DocumentUploadSessionSchema.parse(session).state).toBe('open');
        const withUrl = {
            ...session,
            files: [
                { ...sessionFile, uploadUrl: 'https://s5.example.invalid/put?sig=1' },
            ],
        };
        expect(DocumentUploadSessionSchema.parse(withUrl).files[0]?.uploadUrl).toContain('https://');
    });
    it('covers every session and file state', () => {
        for (const state of ['open', 'completed', 'cancelled', 'expired'])
            expect(DocumentUploadSessionSchema.parse({ ...session, state }).state).toBe(state);
        for (const fileState of [
            'pending',
            'uploaded',
            'completing',
            'completed',
            'refused',
            'cancelled',
        ])
            expect(DocumentUploadSessionSchema.parse({
                ...session,
                files: [{ ...sessionFile, state: fileState }],
            }).files[0]?.state).toBe(fileState);
        expect(() => DocumentUploadSessionSchema.parse({ ...session, state: 'closed' })).toThrow();
    });
    it('carries a wire-safe refusal reason but never an object key', () => {
        const refused = {
            ...session,
            files: [
                { ...sessionFile, state: 'refused', refusalReason: 'size_mismatch' },
            ],
        };
        expect(DocumentUploadSessionSchema.parse(refused).files[0]?.refusalReason).toBe('size_mismatch');
        expect(() => DocumentUploadSessionSchema.parse({
            ...session,
            files: [{ ...sessionFile, objectKey: 'quarantine/abc' }],
        })).toThrow();
    });
});
describe('document version and summary contracts', () => {
    it('covers every version status and rejects unknown ones', () => {
        for (const status of [
            'uploaded',
            'scanning',
            'validating',
            'extracting',
            'chunking',
            'ready',
            'failed',
            'blocked',
        ])
            expect(DocumentVersionSummarySchema.parse(versionSummary({ status })).status).toBe(status);
        expect(() => DocumentVersionSummarySchema.parse(versionSummary({ status: 'done' }))).toThrow();
    });
    it('constrains the processing stage vocabulary', () => {
        for (const stage of ['scan', 'validate', 'extract', 'chunk'])
            expect(DocumentVersionSummarySchema.parse(versionSummary({ status: 'failed', stage, processedAt: null })).stage).toBe(stage);
        expect(() => DocumentVersionSummarySchema.parse(versionSummary({ status: 'failed', stage: 'ocr' }))).toThrow();
    });
    it('exposes the reason code on failed and blocked versions', () => {
        expect(DocumentVersionSummarySchema.parse(versionSummary({
            status: 'blocked',
            reasonCode: 'malware_detected',
            processedAt: null,
        })).reasonCode).toBe('malware_detected');
    });
    it('shapes the document summary with its current version', () => {
        const summary = {
            id,
            projectId,
            displayName: 'Contract scan.pdf',
            versionCount: 2,
            currentVersion: versionSummary(),
            uploadedByUserId: id,
            createdAt: stamp,
            updatedAt: stamp,
        };
        const parsed = DocumentSummarySchema.parse(summary);
        expect(parsed.currentVersion?.versionNumber).toBe(1);
        expect(parsed.versionCount).toBe(2);
        expect(() => DocumentSummarySchema.parse({ ...summary, objectKey: 'x' })).toThrow();
    });
});
describe('document detail contract', () => {
    it('carries the original file name and uploader metadata', () => {
        const detail = {
            id,
            projectId,
            displayName: 'Contract scan.pdf',
            versionCount: 1,
            currentVersion: versionSummary({ originalFileName: 'scan final v2.pdf' }),
            uploadedByUserId: id,
            createdAt: stamp,
            updatedAt: stamp,
        };
        expect(DocumentDetailSchema.parse(detail).currentVersion?.originalFileName).toBe('scan final v2.pdf');
    });
});
describe('uploader metadata contract', () => {
    // Reviewer T11-R1: both summaries carry uploadedByUserId always and
    // uploadedByName when the uploader still resolves as an org member — the
    // same shape and departed-user rule as ChatDetail.ownerName.
    it('requires uploadedByUserId on the document summary', () => {
        const summary = {
            id,
            projectId,
            displayName: 'Contract scan.pdf',
            versionCount: 1,
            currentVersion: versionSummary(),
            createdAt: stamp,
            updatedAt: stamp,
        };
        expect(() => DocumentSummarySchema.parse(summary)).toThrow();
        expect(DocumentSummarySchema.parse({ ...summary, uploadedByUserId: id })
            .uploadedByUserId).toBe(id);
    });
    it('requires uploadedByUserId on the version summary', () => {
        const without = versionSummary();
        delete without.uploadedByUserId;
        expect(() => DocumentVersionSummarySchema.parse(without)).toThrow();
        expect(DocumentVersionSummarySchema.parse(versionSummary()).uploadedByUserId).toBe(id);
    });
    it('uploadedByName is optional, non-empty, and bounded like ownerName', () => {
        const base = versionSummary();
        expect(DocumentVersionSummarySchema.parse({
            ...base,
            uploadedByName: 'Rina Kusuma',
        }).uploadedByName).toBe('Rina Kusuma');
        // Absent is valid — the departed-user fallback renders in the UI.
        expect(DocumentVersionSummarySchema.parse(base).uploadedByName).toBeUndefined();
        expect(() => DocumentVersionSummarySchema.parse({ ...base, uploadedByName: '' })).toThrow();
        expect(() => DocumentVersionSummarySchema.parse({
            ...base,
            uploadedByName: 'x'.repeat(121),
        })).toThrow();
        const summary = {
            id,
            projectId,
            displayName: 'Contract scan.pdf',
            versionCount: 1,
            currentVersion: versionSummary(),
            uploadedByUserId: id,
            uploadedByName: 'Rina Kusuma',
            createdAt: stamp,
            updatedAt: stamp,
        };
        expect(DocumentSummarySchema.parse(summary).uploadedByName).toBe('Rina Kusuma');
    });
});
describe('list query and page contracts', () => {
    it('accepts the list query shapes and bounds the limit', () => {
        // M3/prototype-r19: the default sort is uploaded descending — the
        // schema materializes it so wire consumers share one interpretation.
        expect(DocumentListQuerySchema.parse({})).toEqual({ sort: 'uploaded' });
        expect(DocumentListQuerySchema.parse({
            query: 'contract',
            sort: 'uploaded',
            cursor: 'abc',
            limit: 50,
        }).sort).toBe('uploaded');
        expect(DocumentListQuerySchema.parse({ sort: 'name' }).sort).toBe('name');
        expect(() => DocumentListQuerySchema.parse({ sort: 'size' })).toThrow();
        expect(() => DocumentListQuerySchema.parse({ limit: 0 })).toThrow();
        expect(() => DocumentListQuerySchema.parse({ limit: 101 })).toThrow();
    });
    it('shapes the document and version pages with cursors', () => {
        const summary = {
            id,
            projectId,
            displayName: 'Contract scan.pdf',
            versionCount: 1,
            currentVersion: null,
            uploadedByUserId: id,
            createdAt: stamp,
            updatedAt: stamp,
        };
        const page = {
            items: [summary],
            pageInfo: { nextCursor: null },
        };
        expect(DocumentPageSchema.parse(page).items).toHaveLength(1);
        const versions = {
            items: [versionSummary()],
            pageInfo: { nextCursor: 'next' },
        };
        expect(DocumentVersionPageSchema.parse(versions).pageInfo.nextCursor).toBe('next');
    });
});
describe('document retrieval scope filter contract', () => {
    it('covers exactly the matter, personal-library, firm-library, and document vocabulary', () => {
        expect(DOCUMENT_RETRIEVAL_SCOPES).toEqual([
            'matter',
            'personal_library',
            'firm_library',
            'document',
        ]);
        expect(DocumentRetrievalScopeSchema.options).toEqual(DOCUMENT_RETRIEVAL_SCOPES);
        for (const scope of DOCUMENT_RETRIEVAL_SCOPES)
            expect(DocumentRetrievalScopeSchema.parse(scope)).toBe(scope);
        for (const rejected of [
            'library',
            'personal',
            'firm',
            'all',
            'matter_documents',
            '',
        ])
            expect(() => DocumentRetrievalScopeSchema.parse(rejected)).toThrow();
    });
});
describe('rename and retry inputs', () => {
    it('bounds the rename display name', () => {
        expect(DocumentRenameInputSchema.parse({ displayName: 'New name.pdf' })).toEqual({ displayName: 'New name.pdf' });
        expect(() => DocumentRenameInputSchema.parse({ displayName: '' })).toThrow();
        expect(() => DocumentRenameInputSchema.parse({ displayName: 'x'.repeat(241) })).toThrow();
        expect(() => DocumentRenameInputSchema.parse({
            displayName: 'x.pdf',
            mediaType: pdf,
        })).toThrow();
    });
    it('accepts a retry with or without a selected version', () => {
        expect(DocumentRetryInputSchema.parse({})).toEqual({});
        expect(DocumentRetryInputSchema.parse({ versionId }).versionId).toBe(versionId);
        expect(() => DocumentRetryInputSchema.parse({ versionId: 'not-a-uuid' })).toThrow();
    });
    it('accepts empty OCR and preview retry inputs and rejects object keys or extras', () => {
        expect(DocumentOcrRetryInputSchema.parse({})).toEqual({});
        expect(DocumentPreviewRetryInputSchema.parse({})).toEqual({});
        for (const schema of [
            DocumentOcrRetryInputSchema,
            DocumentPreviewRetryInputSchema,
        ]) {
            expect(() => schema.parse({ versionId })).toThrow();
            expect(() => schema.parse({ objectKey: 'active/org/object' })).toThrow();
        }
    });
});
//# sourceMappingURL=documents.spec.js.map
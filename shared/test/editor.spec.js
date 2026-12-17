import { describe, expect, it } from 'vitest';
import { DocumentEditDecisionInputSchema, DocumentEditDecisionResultSchema, DocumentEditListResultSchema, EditorAppliedSuggestionSchema, EditorDraftSaveInputSchema, EditorExportFormatSchema, EditorExportInputSchema, EditorLockHeartbeatInputSchema, EditorOpenInputSchema, EditorSaveResultSchema, EditorSuggestionInputSchema, EditorTrackedChangeSchema, EditorVersionRenameInputSchema, EditorVersionSaveInputSchema, } from '../src/index.js';
const id = '6da2c40c-2b9a-4d92-b52a-111cc548b389';
const otherId = '7db3d51d-3c0b-4e03-963b-222dd659c490';
const sha256 = 'a'.repeat(64);
const date = '2026-12-15T00:00:00.000Z';
const anchor = {
    v: 1,
    partName: '/word/document.xml',
    revisions: [
        {
            kind: 'insert',
            id: '12',
            author: 'Lexon AI (on behalf of Test User)',
            date,
            startParagraphId: '00ABCDEF',
            startOffset: 1,
            endParagraphId: '00ABCDEF',
            endOffset: 8,
        },
    ],
};
describe('F14 editor core contracts', () => {
    it('validates open, save, suggestion, applied suggestion, and tracked-change contracts', () => {
        expect(EditorOpenInputSchema.parse({ documentId: id, versionId: otherId })).toEqual({ documentId: id, versionId: otherId });
        expect(EditorSaveResultSchema.parse({
            versionId: otherId,
            sha256,
            sizeBytes: 123,
            createdAt: date,
        })).toEqual({ versionId: otherId, sha256, sizeBytes: 123, createdAt: date });
        const suggestion = {
            documentId: id,
            versionId: otherId,
            substitutions: [
                { find: 'alpha', replace: 'beta', reason: 'Align the deadline.' },
            ],
        };
        expect(EditorSuggestionInputSchema.parse(suggestion)).toEqual(suggestion);
        const versionOnlySuggestion = {
            versionId: otherId,
            substitutions: suggestion.substitutions,
        };
        expect(EditorSuggestionInputSchema.parse(versionOnlySuggestion)).toEqual(versionOnlySuggestion);
        expect(EditorAppliedSuggestionSchema.parse({
            editId: id,
            sourceVersionId: otherId,
            resultVersionId: otherId,
            revisionAnchor: anchor,
        })).toMatchObject({ editId: id, revisionAnchor: anchor });
        expect(EditorTrackedChangeSchema.parse({
            changeId: id,
            status: 'pending',
            revisionAnchor: anchor,
        })).toMatchObject({ changeId: id, status: 'pending' });
    });
    it('rejects malformed ids, checksums, dates, and unexpected fields', () => {
        expect(EditorOpenInputSchema.safeParse({ documentId: 'bad', versionId: otherId })
            .success).toBe(false);
        expect(EditorSaveResultSchema.safeParse({
            versionId: otherId,
            sha256: 'bad',
            sizeBytes: 1,
            createdAt: date,
        }).success).toBe(false);
        expect(EditorOpenInputSchema.safeParse({
            documentId: id,
            versionId: otherId,
            text: 'content forbidden',
        }).success).toBe(false);
    });
    it('validates REST DTOs without carrying document content', () => {
        expect(EditorLockHeartbeatInputSchema.parse({ leaseToken: id })).toEqual({
            leaseToken: id,
        });
        expect(EditorDraftSaveInputSchema.parse({
            baseVersionId: otherId,
            sha256,
            sizeBytes: 20,
        })).toEqual({ baseVersionId: otherId, sha256, sizeBytes: 20 });
        expect(EditorVersionSaveInputSchema.parse({
            baseVersionId: otherId,
            sha256,
            sizeBytes: 20,
        })).toMatchObject({ baseVersionId: otherId });
        expect(EditorVersionRenameInputSchema.parse({
            originalFileName: 'contract.docx',
        })).toEqual({ originalFileName: 'contract.docx' });
        expect(DocumentEditDecisionInputSchema.parse({ decision: 'accept' })).toEqual({
            decision: 'accept',
        });
        expect(DocumentEditDecisionResultSchema.parse({
            editId: id,
            status: 'accepted',
            decision: 'accept',
            decidedAt: date,
            revisionAnchor: anchor,
        })).toMatchObject({ editId: id, revisionAnchor: anchor });
        expect(DocumentEditListResultSchema.parse({
            edits: [
                {
                    editId: id,
                    status: 'pending',
                    reasonSummary: 'Align the deadline.',
                    revisionAnchor: anchor,
                    decidedByUserId: null,
                    decidedAt: null,
                    createdAt: date,
                    sourceVersionId: otherId,
                    resultVersionId: otherId,
                    runId: id,
                },
            ],
        }).edits[0]).toMatchObject({ editId: id, revisionAnchor: anchor });
        expect(EditorExportInputSchema.parse({ format: 'docx' })).toEqual({
            format: 'docx',
        });
        expect(EditorExportFormatSchema.parse('pdf')).toBe('pdf');
    });
});
//# sourceMappingURL=editor.spec.js.map
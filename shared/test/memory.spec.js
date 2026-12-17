import { describe, expect, it } from 'vitest';
import { MEMORY_AUDIT_EVENT_TYPES, MEMORY_ITEM_LIMIT, MEMORY_ITEM_MAX_CHARS, MemoryClearInputSchema, MemoryItemCreateInputSchema, MemoryItemSchema, MemoryItemUpdateInputSchema, MemoryScopeStateSchema, MemorySettingsInputSchema, MemorySettingsSchema, ProposeMemoryApprovalDisplaySchema, ProposeMemoryToolInputSchema, normalizeMemoryContent, } from '../src/memory.js';
const itemId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const projectId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const stamp = '2026-12-10T00:00:00.000Z';
describe('memory content contracts', () => {
    it('normalizes CRLF/CR to LF and trims before applying boundaries', () => {
        expect(normalizeMemoryContent('  synthetic\r\nmemory\rlines  ')).toBe('synthetic\nmemory\nlines');
        expect(MemoryItemCreateInputSchema.safeParse({
            content: '  synthetic\r\nmemory  ',
        }).success).toBe(true);
    });
    it('accepts 499 and 500 characters and rejects 501 after normalization', () => {
        for (const length of [499, 500])
            expect(MemoryItemCreateInputSchema.safeParse({
                content: ` ${'x'.repeat(length - 1)}`,
            }).success).toBe(true);
        expect(MemoryItemCreateInputSchema.safeParse({
            content: 'x'.repeat(501),
        }).success).toBe(false);
        expect(MEMORY_ITEM_MAX_CHARS).toBe(500);
        expect(MEMORY_ITEM_LIMIT).toBe(100);
    });
    it('rejects empty-after-trim, unsafe controls and strict-object extras', () => {
        for (const content of [
            ' \r\n ',
            'synthetic\vmemory',
            'synthetic\fmemory',
            '\vsynthetic memory',
            'synthetic memory\f',
            'synthetic\x1fmemory',
            'synthetic\x7fmemory',
            'synthetic\0memory',
        ])
            expect(MemoryItemCreateInputSchema.safeParse({ content }).success).toBe(false);
        expect(MemoryItemCreateInputSchema.safeParse({
            content: 'synthetic memory',
            extra: true,
        }).success).toBe(false);
        // Tabs and LF are the allowed whitespace controls.
        expect(MemoryItemCreateInputSchema.safeParse({
            content: 'synthetic\tmemory\nlines',
        }).success).toBe(true);
    });
});
describe('memory DTO contracts', () => {
    const item = {
        id: itemId,
        scope: 'project',
        projectId,
        content: 'synthetic memory',
        source: 'manual',
        sourceChatId: null,
        createdAt: stamp,
        updatedAt: stamp,
    };
    it('parses item and scope-state responses with the 100-item limit', () => {
        expect(MemoryItemSchema.parse(item)).toEqual(item);
        const state = {
            enabled: true,
            items: [item],
            count: 1,
            limit: MEMORY_ITEM_LIMIT,
            canEdit: true,
        };
        expect(MemoryScopeStateSchema.parse(state)).toEqual(state);
        expect(MemoryScopeStateSchema.parse({
            enabled: false,
            items: [],
            count: 0,
            limit: MEMORY_ITEM_LIMIT,
        })).toEqual({
            enabled: false,
            items: [],
            count: 0,
            limit: MEMORY_ITEM_LIMIT,
        });
    });
    it('enforces the scope/project discriminator and strict response shape', () => {
        for (const candidate of [
            { ...item, scope: 'user' },
            { ...item, projectId: null },
            { ...item, source: 'system' },
            { ...item, createdBy: itemId },
            { ...item, content: 'x'.repeat(501) },
            { ...item, content: 'synthetic\rmemory' },
        ])
            expect(MemoryItemSchema.safeParse(candidate).success).toBe(false);
        expect(MemoryScopeStateSchema.safeParse({
            enabled: true,
            items: [item],
            count: 101,
            limit: MEMORY_ITEM_LIMIT,
        }).success).toBe(false);
    });
    it('validates mutation inputs and exact-count clear confirmation', () => {
        expect(MemoryItemUpdateInputSchema.parse({ content: 'synthetic update' })).toEqual({ content: 'synthetic update' });
        expect(MemorySettingsInputSchema.parse({ enabled: false })).toEqual({
            enabled: false,
        });
        expect(MemorySettingsSchema.parse({ enabled: true })).toEqual({
            enabled: true,
        });
        expect(MemoryClearInputSchema.parse({ expectedCount: 0 })).toEqual({
            expectedCount: 0,
        });
        expect(MemoryClearInputSchema.parse({ expectedCount: 100 })).toEqual({
            expectedCount: 100,
        });
        for (const input of [
            {},
            { expectedCount: -1 },
            { expectedCount: 101 },
            { expectedCount: 1.5 },
            { expectedCount: 1, extra: true },
        ])
            expect(MemoryClearInputSchema.safeParse(input).success).toBe(false);
    });
});
describe('propose_memory tool contracts', () => {
    it('requires targetItemId exactly for updates', () => {
        const add = {
            scope: 'user',
            operation: 'add',
            content: 'synthetic durable preference',
            reason: 'user stated a durable preference',
        };
        expect(ProposeMemoryToolInputSchema.parse(add)).toEqual(add);
        const update = {
            ...add,
            scope: 'project',
            operation: 'update',
            targetItemId: itemId,
        };
        expect(ProposeMemoryToolInputSchema.parse(update)).toEqual(update);
        for (const input of [
            { ...add, targetItemId: itemId },
            { ...update, targetItemId: undefined },
            { ...add, scope: 'organization' },
            { ...add, operation: 'delete' },
            { ...add, reason: 'x'.repeat(201) },
            { ...add, display: { scopeLabel: 'spoofed' } },
        ])
            expect(ProposeMemoryToolInputSchema.safeParse(input).success).toBe(false);
    });
    it('validates the server-resolved approval display payload', () => {
        for (const display of [
            { scopeLabel: 'Personal memory' },
            {
                scopeLabel: 'Matter memory — Acme v. Globex',
                previousContent: 'synthetic previous memory',
            },
        ])
            expect(ProposeMemoryApprovalDisplaySchema.parse(display)).toEqual(display);
        for (const display of [
            {},
            { scopeLabel: '' },
            { scopeLabel: 'Personal memory', previousContent: '' },
            { scopeLabel: 'Personal memory', content: 'not display state' },
        ])
            expect(ProposeMemoryApprovalDisplaySchema.safeParse(display).success).toBe(false);
    });
});
describe('memory audit constants', () => {
    it('exposes the closed zero-K1 event vocabulary', () => {
        expect(MEMORY_AUDIT_EVENT_TYPES).toEqual([
            'memory.item_created.v1',
            'memory.item_updated.v1',
            'memory.item_deleted.v1',
            'memory.scope_cleared.v1',
            'memory.scope_toggled.v1',
            'memory.proposal_rejected.v1',
            'memory.proposal_expired.v1',
        ]);
    });
});
//# sourceMappingURL=memory.spec.js.map
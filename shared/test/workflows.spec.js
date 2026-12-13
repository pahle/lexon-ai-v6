import { describe, expect, it } from 'vitest';
import { BUILTIN_WORKFLOWS, DEFAULT_QUICK_ACTIONS, lookupBuiltinWorkflow, } from '../src/builtin-workflows.js';
import { ChatWorkflowAppliedDataSchema, QUICK_ACTION_LIMIT, QuickActionCreateInputSchema, WORKFLOW_AUDIT_EVENT_TYPES, WORKFLOW_CONTEXT_BUDGET_BYTES, WORKFLOW_CUSTOM_LIMIT, WORKFLOW_INSTRUCTIONS_MAX_BYTES, WORKFLOW_INSTRUCTIONS_MAX_CHARS, WorkflowCreateInputSchema, WorkflowSlugSchema, normalizeWorkflowText, } from '../src/workflows.js';
// F10 task 2 (spec S1/S3/§4): contract boundaries and the frozen built-in
// catalog. All workflow text in these tests is synthetic.
describe('workflow text contracts', () => {
    it('normalizes CRLF/CR to LF and trims before applying boundaries', () => {
        expect(normalizeWorkflowText('  synthetic\r\nworkflow\rlines  ')).toBe('synthetic\nworkflow\nlines');
        expect(WorkflowCreateInputSchema.safeParse({
            scope: 'personal',
            title: '  synthetic title  ',
            instructions: '  synthetic instructions\r\nsecond line  ',
        }).success).toBe(true);
    });
    it('enforces the instructions byte ceiling independently of characters', () => {
        // Multibyte text can satisfy the character cap while exceeding bytes.
        const dense = '\u00e9'.repeat(8_000); // 2 bytes per char → 16,000 bytes
        const parsed = WorkflowCreateInputSchema.safeParse({
            scope: 'personal',
            title: 'synthetic',
            instructions: dense,
        });
        expect(parsed.success).toBe(false);
        expect(WORKFLOW_INSTRUCTIONS_MAX_CHARS).toBe(16_000);
        expect(WORKFLOW_INSTRUCTIONS_MAX_BYTES).toBe(15_000);
        expect(WORKFLOW_INSTRUCTIONS_MAX_BYTES).toBeLessThan(WORKFLOW_CONTEXT_BUDGET_BYTES);
    });
    it('rejects personal workflows with organization visibility at input', () => {
        expect(WorkflowCreateInputSchema.safeParse({
            scope: 'personal',
            visibility: 'organization',
            title: 'synthetic',
            instructions: 'synthetic',
        }).success).toBe(false);
        expect(WorkflowCreateInputSchema.safeParse({
            scope: 'organization',
            visibility: 'organization',
            title: 'synthetic',
            instructions: 'synthetic',
        }).success).toBe(true);
    });
    it('enforces slug shape', () => {
        for (const valid of ['contract-risk-review', 'a', 'x-2'])
            expect(WorkflowSlugSchema.safeParse(valid).success).toBe(true);
        for (const invalid of [
            '',
            'UPPER',
            '-lead',
            'trail-',
            'double--dash',
            'under_score',
        ])
            expect(WorkflowSlugSchema.safeParse(invalid).success).toBe(false);
    });
    it('caps quick action inputs', () => {
        expect(QUICK_ACTION_LIMIT).toBe(12);
        expect(WORKFLOW_CUSTOM_LIMIT).toBe(200);
        expect(QuickActionCreateInputSchema.safeParse({
            workflowId: 'a1b2c3d4-1000-4000-8000-000000000001',
            name: 'x'.repeat(81),
        }).success).toBe(false);
    });
    it('validates applied-workflow snapshot data', () => {
        expect(ChatWorkflowAppliedDataSchema.safeParse({
            workflowId: 'a1b2c3d4-1000-4000-8000-000000000001',
            title: 'synthetic',
            scope: 'built_in',
            source: 'attached',
            operationId: null,
        }).success).toBe(true);
        expect(ChatWorkflowAppliedDataSchema.safeParse({
            workflowId: 'a1b2c3d4-1000-4000-8000-000000000001',
            title: 'synthetic',
            scope: 'built_in',
            source: 'attached',
        }).success).toBe(false);
    });
    it('exposes the audit vocabulary', () => {
        expect(WORKFLOW_AUDIT_EVENT_TYPES).toHaveLength(10);
        for (const type of WORKFLOW_AUDIT_EVENT_TYPES)
            expect(type).toMatch(/\.v1$/);
    });
});
describe('built-in workflow catalog', () => {
    it('ships at least six frozen Indonesian legal workflows with stable ids and slugs', () => {
        expect(BUILTIN_WORKFLOWS.length).toBeGreaterThanOrEqual(6);
        const ids = new Set(BUILTIN_WORKFLOWS.map((workflow) => workflow.id));
        const slugs = new Set(BUILTIN_WORKFLOWS.map((workflow) => workflow.slug));
        expect(ids.size).toBe(BUILTIN_WORKFLOWS.length);
        expect(slugs.size).toBe(BUILTIN_WORKFLOWS.length);
        expect(Object.isFrozen(BUILTIN_WORKFLOWS)).toBe(true);
    });
    it('conforms every built-in to the writable shape and the injection byte budget', () => {
        for (const workflow of BUILTIN_WORKFLOWS) {
            expect(Buffer.byteLength(workflow.instructions, 'utf8'), `${workflow.slug} instructions must fit the provider budget`).toBeLessThanOrEqual(WORKFLOW_INSTRUCTIONS_MAX_BYTES);
            expect(Array.from(workflow.instructions).length).toBeLessThanOrEqual(WORKFLOW_INSTRUCTIONS_MAX_CHARS);
            expect(Array.from(workflow.title).length).toBeLessThanOrEqual(120);
            expect(Array.from(workflow.description).length).toBeLessThanOrEqual(500);
            expect(workflow.jurisdictions).toContain('Indonesia');
        }
    });
    it('resolves lookups and binds default quick actions to catalog entries', () => {
        const first = BUILTIN_WORKFLOWS[0];
        expect(lookupBuiltinWorkflow(first.id)?.slug).toBe(first.slug);
        expect(lookupBuiltinWorkflow('00000000-0000-4000-8000-000000000000')).toBeNull();
        for (const action of DEFAULT_QUICK_ACTIONS)
            expect(lookupBuiltinWorkflow(action.workflowId)).not.toBeNull();
    });
});
//# sourceMappingURL=workflows.spec.js.map
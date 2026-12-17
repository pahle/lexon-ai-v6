import { z } from 'zod';
/**
 * F19 Word add-in bootstrap contract (spec §4.1): the deployment renders a
 * no-store/no-cache `runtime-config.json` beside the static bundle containing
 * only non-secret environment facts — initially the exact HTTPS Lexon web/API
 * origin. The client parses this before authentication or API use and fails
 * closed on unresolved placeholders, non-HTTPS origins, extra URL paths, or
 * malformed values.
 */
const exactHttpsOrigin = z.string().superRefine((value, ctx) => {
    if (/\{\{|\}\}/.test(value)) {
        ctx.addIssue({ code: 'custom', message: 'unresolved placeholder' });
        return;
    }
    let url;
    try {
        url = new URL(value);
    }
    catch {
        ctx.addIssue({ code: 'custom', message: 'malformed URL' });
        return;
    }
    if (url.protocol !== 'https:') {
        ctx.addIssue({ code: 'custom', message: 'origin must use https' });
        return;
    }
    if (url.pathname !== '/' && url.pathname !== '') {
        ctx.addIssue({ code: 'custom', message: 'origin must not carry a path' });
        return;
    }
    if (url.pathname === '/' && value.endsWith('/')) {
        ctx.addIssue({
            code: 'custom',
            message: 'origin must not end with a slash',
        });
        return;
    }
    if (url.search || url.hash) {
        ctx.addIssue({
            code: 'custom',
            message: 'origin must not carry query or fragment',
        });
        return;
    }
    if (url.username || url.password) {
        ctx.addIssue({
            code: 'custom',
            message: 'origin must not carry credentials',
        });
    }
});
export const addinRuntimeConfigSchema = z.strictObject({
    webOrigin: exactHttpsOrigin,
});
//# sourceMappingURL=addin.js.map
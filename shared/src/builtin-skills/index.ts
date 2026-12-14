import { z } from 'zod';

/** F21 spec S3/S9: built-in skills are frozen catalog constants in shared
 * code — never database rows — exactly as F10 built-in workflows. Content is
 * original clean-room writing for Indonesian legal practice, in English per
 * the MVP language scope. */

export const BuiltinSkillReferenceSchema = z.strictObject({
  path: z.string(),
  content: z.string(),
});
export const BuiltinSkillSchema = z.strictObject({
  slug: z.string(),
  description: z.string(),
  license: z.string().optional(),
  compatibility: z.string().optional(),
  metadata: z.record(z.string(), z.string()).optional(),
  body: z.string(),
  references: z.array(BuiltinSkillReferenceSchema),
});
export type BuiltinSkill = z.infer<typeof BuiltinSkillSchema>;

import { indonesianStatutoryCitation } from './indonesian-statutory-citation.js';
import { uuPdpCompliance } from './uu-pdp-compliance.js';
import { indonesianContractRedFlags } from './indonesian-contract-red-flags.js';
import { indonesianEmploymentCompliance } from './indonesian-employment-compliance.js';
import { indonesianCorporateRups } from './indonesian-corporate-rups.js';

export const BUILTIN_SKILLS: readonly BuiltinSkill[] = Object.freeze([
  indonesianStatutoryCitation,
  uuPdpCompliance,
  indonesianContractRedFlags,
  indonesianEmploymentCompliance,
  indonesianCorporateRups,
]);

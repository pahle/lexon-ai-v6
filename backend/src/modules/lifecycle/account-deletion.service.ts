import { randomUUID } from 'node:crypto';
import {
  requireSession,
  TenantDatabase,
} from '../../infrastructure/db/index.js';
import { IdentityError } from '../identity-access/index.js';

export class AccountDeletionService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly queuePrefix = 'lexon',
  ) {}

  async delete(
    ctx: { orgId: string; userId: string; role: string },
    input: { confirmIrreversible: boolean },
  ): Promise<{ status: 'completed' }> {
    if (input.confirmIrreversible !== true)
      throw new IdentityError('VALIDATION_ERROR', 400);
    const deletionId = randomUUID();
    try {
      await this.database.withTenant({ orgId: ctx.orgId }, async (tx) => {
        const { client } = requireSession(tx);
        await client.query('SELECT ops.account_deletion_execute($1,$2,$3,$4)', [
          ctx.userId,
          deletionId,
          new Date(),
          this.queuePrefix,
        ]);
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'SLO01')
        throw new IdentityError('ACCOUNT_SOLE_TEAM_OWNER', 409);
      throw error;
    }
    return { status: 'completed' };
  }
}

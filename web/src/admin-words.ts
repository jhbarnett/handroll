import type { InviteView } from '../../src/contract';

/** Where an invite stands. One that was used or revoked stays so after its time runs out. */
export const inviteState = (i: Pick<InviteView, 'used' | 'used_by_username' | 'revoked' | 'expires'>, now = Date.now()) =>
  i.used ? `Used by ${i.used_by_username || 'someone'}` : i.revoked ? 'Revoked' : i.expires <= now ? 'Expired' : 'Open';

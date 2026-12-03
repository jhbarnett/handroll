import type { QuotaCore } from '../contract';

// Per-owner quotas. The guards are called from src/core/apps.ts already and return nothing yet: until they are
// written, nothing is limited per owner.

export const quota: QuotaCore = {
  appGuard: async () => [],
  bytesGuard: async () => [],
  recordsGuard: async () => [],
};

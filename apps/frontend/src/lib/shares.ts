import type { UploadResult } from './api';

/**
 * Shares created in this browser. VaultDrop has no accounts: the manage token returned at upload is
 * the only credential for viewing status or deleting a share, and it is kept here in localStorage.
 * Clearing site data forgets these shares (the links themselves keep working until they expire).
 */
export interface StoredShare extends UploadResult {
  createdAt: string;
}

const KEY = 'vaultdrop.shares.v1';

export function listShares(): StoredShare[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function save(shares: StoredShare[]) {
  localStorage.setItem(KEY, JSON.stringify(shares));
}

export function addShare(result: UploadResult): StoredShare {
  const share = { ...result, createdAt: new Date().toISOString() };
  save([share, ...listShares().filter((s) => s.id !== result.id)]);
  return share;
}

export const getShare = (id: string) => listShares().find((s) => s.id === id) ?? null;

export function forgetShare(id: string) {
  save(listShares().filter((s) => s.id !== id));
}

export const shareUrl = (shareToken: string) => `${window.location.origin}/d/${shareToken}`;

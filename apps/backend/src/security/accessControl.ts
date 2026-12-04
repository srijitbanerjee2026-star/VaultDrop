import { isExpired } from './expiry.js';
import { verifyPassword } from './password.js';

export interface FileMetadata {
  id: string;
  shareToken: string;
  passwordHash: string | null;
  downloadCount: number;
  maxDownloads: number;
  expiresAt: Date | string | number;
  revokedAt?: Date | string | null;
  status?: 'active' | 'expired' | 'revoked' | 'deleting' | 'deleted';
}

export type DenyReason = 'NOT_FOUND' | 'EXPIRED' | 'REVOKED' | 'LIMIT_EXHAUSTED' | 'INVALID_PASSWORD' | 'PASSWORD_REQUIRED';
export type AccessDecision = { allowed: true } | { allowed: false; reason: DenyReason };

/**
 * State-only checks (no password). Order matters: expiry is checked before the download limit,
 * so a file with downloads remaining is still refused once its time is up.
 */
export function evaluateFileState(file: FileMetadata | null, now: Date = new Date()): AccessDecision {
  if (!file) return { allowed: false, reason: 'NOT_FOUND' };
  if (file.status === 'revoked' || file.revokedAt) return { allowed: false, reason: 'REVOKED' };
  if (file.status && file.status !== 'active') {
    // Cleaned-up shares keep a tombstone; report why they ended (limit reached before expiry, or expiry).
    const exhaustedFirst = file.downloadCount >= file.maxDownloads && !isExpired(file.expiresAt, now);
    return { allowed: false, reason: exhaustedFirst ? 'LIMIT_EXHAUSTED' : 'EXPIRED' };
  }
  if (isExpired(file.expiresAt, now)) return { allowed: false, reason: 'EXPIRED' };
  if (file.downloadCount >= file.maxDownloads) return { allowed: false, reason: 'LIMIT_EXHAUSTED' };
  return { allowed: true };
}

/** Full download-access decision: file state first, then the password (verified server-side with bcrypt). */
export async function evaluateDownloadAccess(file: FileMetadata | null, providedPassword?: string): Promise<AccessDecision> {
  const state = evaluateFileState(file);
  if (!state.allowed || !file) return state;

  if (file.passwordHash) {
    if (!providedPassword) return { allowed: false, reason: 'PASSWORD_REQUIRED' };
    if (!(await verifyPassword(providedPassword, file.passwordHash))) return { allowed: false, reason: 'INVALID_PASSWORD' };
  }
  return { allowed: true };
}

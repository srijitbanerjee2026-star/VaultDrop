import crypto from 'node:crypto';
import { z } from 'zod';

/** 32 random bytes → 43 base64url characters (256 bits of entropy). */
const TOKEN_BYTES = 32;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export function generateShareToken(): string {
  return crypto.randomBytes(TOKEN_BYTES).toString('base64url');
}

/** Secret handed to the uploader to manage (inspect / revoke) their share. Only its hash is stored. */
export function generateManageToken(): string {
  return crypto.randomBytes(TOKEN_BYTES).toString('base64url');
}

export function hashManageToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Constant-time comparison of a presented manage token with a stored hash. */
export function verifyManageToken(token: string, storedHash: string): boolean {
  const a = Buffer.from(hashManageToken(token), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const shareTokenSchema = z
  .string()
  .trim()
  .min(1, 'Share token cannot be empty')
  .regex(TOKEN_RE, 'Invalid share token format');

export function validateShareToken(token: unknown): { success: true; data: string } | { success: false; error: string } {
  const result = shareTokenSchema.safeParse(token);
  if (!result.success) {
    return { success: false, error: result.error.issues[0]?.message || 'Invalid share token' };
  }
  return { success: true, data: result.data };
}

export const isTokenShaped = (value: string) => TOKEN_RE.test(value);

import crypto from 'node:crypto';
import path from 'node:path';
import { env } from '../config/env.js';

/**
 * Generates a cryptographically secure, unpredictable, URL-safe sharing token.
 * 24 random bytes -> 32 base64url characters (192 bits of entropy).
 */
export function generateShareToken(byteLength = 24): string {
  return crypto.randomBytes(byteLength).toString('base64url');
}

/**
 * Builds the full frontend sharing URL for a given token without hardcoding a domain.
 */
export function buildShareUrl(shareToken: string, frontendBaseUrl = env.FRONTEND_URL): string {
  const normalizedBase = frontendBaseUrl.replace(/\/+$/, '');
  return `${normalizedBase}/vault/${encodeURIComponent(shareToken)}`;
}

/**
 * Sanitizes a user-supplied filename for safe metadata storage and display.
 * Never use the returned value as a filesystem path.
 */
export function sanitizeOriginalFileName(rawName: string): string {
  // Strip any Unix or Windows directory segments to block path traversal tricks
  const normalized = rawName.replace(/\\/g, '/');
  const baseName = path.posix.basename(normalized);

  // Strip null bytes and ASCII control characters
  const cleaned = baseName
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .replace(/^\.+/, '');

  if (!cleaned) {
    return 'unnamed_file';
  }

  if (cleaned.length <= 255) {
    return cleaned;
  }

  const ext = path.posix.extname(cleaned);
  if (ext && ext.length < 32) {
    const stemMax = 255 - ext.length;
    return `${cleaned.slice(0, stemMax)}${ext}`;
  }

  return cleaned.slice(0, 255);
}

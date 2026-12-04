import bcrypt from 'bcrypt';

/** bcrypt work factor. 12 ≈ a few hundred ms per hash on typical hardware. */
const SALT_ROUNDS = 12;

/** bcrypt only uses the first 72 bytes, so longer passwords are rejected rather than silently truncated. */
export const PASSWORD_MIN_LENGTH = 4;
export const PASSWORD_MAX_BYTES = 72;

export function checkPasswordPolicy(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return `Password must be at least ${PASSWORD_MIN_LENGTH} characters`;
  if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) return `Password must be at most ${PASSWORD_MAX_BYTES} bytes`;
  return null;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, SALT_ROUNDS);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) return false;
  return bcrypt.compare(password, hash);
}

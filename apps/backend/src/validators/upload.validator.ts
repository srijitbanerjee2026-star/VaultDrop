import { z } from 'zod';

export const ALLOWED_EXPIRIES = ['10m', '1h', '24h'] as const;
export type ExpiryOption = (typeof ALLOWED_EXPIRIES)[number];

export const ALLOWED_DOWNLOAD_LIMITS = [1, 3, 10] as const;
export type DownloadLimitOption = (typeof ALLOWED_DOWNLOAD_LIMITS)[number];

export const EXPIRY_DURATION_MS: Record<ExpiryOption, number> = {
  '10m': 10 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
};

const downloadLimitSchema = z
  .union([z.number(), z.string()])
  .transform((val, ctx): DownloadLimitOption => {
    const str = String(val).trim();
    if (!/^(1|3|10)$/.test(str)) {
      ctx.addIssue({
        code: 'custom',
        message: 'downloadLimit must be one of: 1, 3, or 10',
      });
      return z.NEVER;
    }
    return Number(str) as DownloadLimitOption;
  });

const optionalPasswordSchema = z
  .unknown()
  .optional()
  .transform((val, ctx): string | undefined => {
    if (val === undefined || val === null || val === '') {
      return undefined;
    }
    if (typeof val !== 'string') {
      ctx.addIssue({
        code: 'custom',
        message: 'password must be a string',
      });
      return z.NEVER;
    }
    if (val.trim().length === 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'password cannot consist only of whitespace',
      });
      return z.NEVER;
    }
    if (val.length < 4) {
      ctx.addIssue({
        code: 'custom',
        message: 'password must be at least 4 characters long',
      });
      return z.NEVER;
    }
    // bcrypt silently ignores bytes beyond 72 bytes
    if (Buffer.byteLength(val, 'utf8') > 72) {
      ctx.addIssue({
        code: 'custom',
        message: 'password must not exceed 72 bytes',
      });
      return z.NEVER;
    }
    return val;
  });

export const uploadMetadataSchema = z.object({
  expiry: z.enum(ALLOWED_EXPIRIES, {
    message: 'expiry must be one of: 10m, 1h, or 24h',
  }),
  downloadLimit: downloadLimitSchema,
  password: optionalPasswordSchema,
});

export type ValidatedUploadMetadata = z.infer<typeof uploadMetadataSchema>;

export function computeExpiresAt(expiry: ExpiryOption, referenceTime: Date = new Date()): Date {
  return new Date(referenceTime.getTime() + EXPIRY_DURATION_MS[expiry]);
}

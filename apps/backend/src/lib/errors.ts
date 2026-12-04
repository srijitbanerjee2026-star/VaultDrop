/** Error with a stable machine-readable code and a message that is safe to show to end users. */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

export const errors = {
  badRequest: (message: string, code = 'VALIDATION_ERROR') => new AppError(400, code, message),
  notFound: (message = 'This link does not exist or has been removed.') => new AppError(404, 'NOT_FOUND', message),
  expired: () => new AppError(410, 'EXPIRED', 'This link has expired and its file is no longer available.'),
  revoked: () => new AppError(410, 'REVOKED', 'The sender has deleted this file.'),
  exhausted: () => new AppError(410, 'LIMIT_EXHAUSTED', 'This file has reached its download limit.'),
  passwordRequired: () => new AppError(401, 'PASSWORD_REQUIRED', 'This file is password protected.'),
  invalidPassword: () => new AppError(401, 'INVALID_PASSWORD', 'That password is not correct.'),
  tooManyRequests: (retryAfterSec: number) =>
    new AppError(429, 'RATE_LIMITED', 'Too many attempts. Please wait a moment and try again.', {
      'Retry-After': String(retryAfterSec),
    }),
};

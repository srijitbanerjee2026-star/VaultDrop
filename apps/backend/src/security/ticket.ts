import crypto from 'node:crypto';

/**
 * Short-lived download tickets. After the password check succeeds, the server issues
 * `<expiryEpochSeconds>.<hmac>` bound to one share token, so the browser can start a native
 * download (GET) without the password ever appearing in a URL.
 */
export const TICKET_TTL_SECONDS = 120;

function sign(secret: string, shareToken: string, exp: number): string {
  return crypto.createHmac('sha256', secret).update(`dl:${shareToken}:${exp}`).digest('base64url');
}

export function createDownloadTicket(secret: string, shareToken: string, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + TICKET_TTL_SECONDS;
  return `${exp}.${sign(secret, shareToken, exp)}`;
}

export function verifyDownloadTicket(secret: string, shareToken: string, ticket: unknown, now = Date.now()): boolean {
  if (typeof ticket !== 'string' || ticket.length > 200) return false;
  const match = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(ticket);
  if (!match) return false;
  const exp = Number(match[1]);
  if (exp < Math.floor(now / 1000)) return false;
  const expected = Buffer.from(sign(secret, shareToken, exp));
  const given = Buffer.from(match[2]);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

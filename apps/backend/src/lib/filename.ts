/**
 * Turn a client-supplied file name into a safe display name. The result is only ever stored in the
 * database and sent back in Content-Disposition; it is never used as a filesystem path.
 */
export function sanitizeFileName(raw: string | undefined): string {
  let name = (raw ?? '').normalize('NFC');
  name = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[\u0000-\u001f\u007f-\u009f"<>|:*?]/g, '').replace(/[\s.]+$/, '').trim();
  if (!name || name === '.' || name === '..') name = 'file';
  if (name.length > 200) {
    const ext = extensionOf(name);
    name = name.slice(0, 200 - (ext ? ext.length + 1 : 0)) + (ext ? `.${ext}` : '');
  }
  return name;
}

export function extensionOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}

const MIME_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/i;
export function sanitizeMimeType(raw: string | undefined): string {
  const mime = (raw ?? '').split(';')[0].trim().toLowerCase();
  return MIME_RE.test(mime) ? mime : 'application/octet-stream';
}

/** RFC 6266 / 5987 Content-Disposition with an ASCII fallback and a UTF-8 filename*. */
export function contentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

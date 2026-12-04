/** Typed client for the VaultDrop API. Mirrors apps/backend/src/routes/files.ts. */

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
export const apiUrl = (path: string) => `${API_BASE}${path}`;

export type ExpiryOption = '10m' | '1h' | '24h' | '7d';

export interface PublicConfig {
  maxFileSizeBytes: number;
  maxDownloadsLimit: number;
  expiryOptions: ExpiryOption[];
  blockedExtensions: string[];
}

export interface UploadResult {
  id: string;
  shareToken: string;
  manageToken: string;
  fileName: string;
  sizeBytes: number;
  expiresAt: string;
  maxDownloads: number;
  hasPassword: boolean;
}

export interface ShareMetadata {
  requiresPassword: boolean;
  expiresAt: string;
  maxDownloads: number;
  downloadsRemaining: number;
  fileName?: string;
  sizeBytes?: number;
  mimeType?: string;
}

export interface AccessGrant {
  downloadUrl: string;
  fileName: string;
  sizeBytes: number;
  mimeType: string;
  expiresAt: string;
  downloadsRemaining: number;
}

export type ShareState = 'ACTIVE' | 'EXPIRED' | 'REVOKED' | 'LIMIT_EXHAUSTED' | 'NOT_FOUND';

export interface OwnedShare {
  id: string;
  shareToken: string;
  fileName: string;
  sizeBytes: number;
  mimeType: string;
  hasPassword: boolean;
  maxDownloads: number;
  downloadCount: number;
  expiresAt: string;
  createdAt: string;
  state: ShareState;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly retryAfter?: number,
  ) {
    super(message);
  }
}

const NETWORK_ERROR = () => new ApiError(0, 'NETWORK_ERROR', 'Could not reach VaultDrop. Check your connection and try again.');

async function parseError(res: Response): Promise<ApiError> {
  const body = await res.json().catch(() => null);
  const retry = Number(res.headers.get('Retry-After')) || undefined;
  return new ApiError(
    res.status,
    body?.error?.code ?? 'HTTP_' + res.status,
    body?.error?.message ?? 'Something went wrong. Please try again.',
    retry,
  );
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(apiUrl(path), { ...init, headers: { Accept: 'application/json', ...init?.headers } });
  } catch {
    throw NETWORK_ERROR();
  }
  if (!res.ok) throw await parseError(res);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export const api = {
  getConfig: () => request<PublicConfig>('/api/config'),

  getShare: (token: string) => request<ShareMetadata>(`/api/files/${encodeURIComponent(token)}`),

  requestAccess: (token: string, password?: string) =>
    request<AccessGrant>(`/api/files/${encodeURIComponent(token)}/access`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(password ? { password } : {}),
    }),

  getOwned: (id: string, manageToken: string) =>
    request<OwnedShare>(`/api/manage/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${manageToken}` } }),

  revoke: (id: string, manageToken: string) =>
    request<void>(`/api/manage/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${manageToken}` },
    }),

  /**
   * Upload with real progress. Uses XMLHttpRequest because fetch() cannot report upload progress.
   * Text fields are appended before the file so the server can validate them while streaming.
   */
  upload(
    input: { file: File; expiry: ExpiryOption; maxDownloads: number; password?: string },
    onProgress: (loaded: number, total: number) => void,
  ): { promise: Promise<UploadResult>; abort: () => void } {
    const xhr = new XMLHttpRequest();
    const promise = new Promise<UploadResult>((resolve, reject) => {
      const form = new FormData();
      form.append('expiry', input.expiry);
      form.append('maxDownloads', String(input.maxDownloads));
      form.append('fileName', input.file.name);
      if (input.password) form.append('password', input.password);
      form.append('file', input.file);

      xhr.open('POST', apiUrl('/api/files'));
      xhr.responseType = 'json';
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded, e.total);
      xhr.onload = () => {
        if (xhr.status === 201) return resolve(xhr.response as UploadResult);
        const body = xhr.response as { error?: { code?: string; message?: string } } | null;
        reject(
          new ApiError(
            xhr.status,
            body?.error?.code ?? `HTTP_${xhr.status}`,
            body?.error?.message ?? (xhr.status === 413 ? 'The file is too large.' : 'The upload failed. Please try again.'),
            Number(xhr.getResponseHeader('Retry-After')) || undefined,
          ),
        );
      };
      xhr.onerror = () => reject(NETWORK_ERROR());
      xhr.onabort = () => reject(new ApiError(0, 'ABORTED', 'Upload cancelled.'));
      xhr.send(form);
    });
    return { promise, abort: () => xhr.abort() };
  },
};

/** Start a browser-native download of an authorised, same-origin attachment URL. */
export function startDownload(downloadUrl: string) {
  const a = document.createElement('a');
  a.href = apiUrl(downloadUrl);
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

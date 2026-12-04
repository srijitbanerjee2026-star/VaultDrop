import { useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, Ban, CheckCircle2, Clock, Download, Loader2, Lock, ShieldAlert } from 'lucide-react';
import { NarrowPage } from '../components/Layout';
import { StatusPanel } from '../components/StatusPanel';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Input } from '../components/ui/Input';
import { api, ApiError, startDownload, type ShareMetadata } from '../lib/api';
import { FileTile } from '../lib/fileIcon';
import { formatBytes, formatDateTime, formatRelative, plural } from '../lib/format';
import { navigate } from '../lib/router';
import { isUnavailable, useRetryingLoad } from '../lib/useRetry';
import { useNow } from '../lib/useNow';

interface FileInfo {
  fileName: string;
  sizeBytes: number;
}

export function DownloadPage({ token }: { token: string }) {
  const { state, reload, setData } = useRetryingLoad(() => api.getShare(token), [token]);
  const [password, setPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string>();
  const [unlocked, setUnlocked] = useState<FileInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [started, setStarted] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [fatal, setFatal] = useState<ApiError | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const now = useNow(15_000);

  const refresh = async () => {
    try {
      setData(await api.getShare(token));
    } catch (e) {
      if (!isUnavailable(e)) setFatal(e as ApiError);
    }
  };

  if (fatal) return <NarrowPage>{renderError(fatal, () => window.location.reload())}</NarrowPage>;

  if (state.status === 'loading' || (state.status === 'error' && state.waiting)) {
    return (
      <NarrowPage>
        <Card className="p-6 sm:p-8" aria-busy="true">
          {state.status === 'error' ? (
            <div className="flex items-center gap-3 text-sm text-vault-slate" role="status">
              <Loader2 className="h-4 w-4 animate-spin text-vault-accent-ink" aria-hidden="true" />
              Waiting for the VaultDrop server…
            </div>
          ) : (
            <div className="animate-pulse space-y-5" aria-label="Loading share">
              <div className="h-4 w-40 rounded bg-vault-muted" />
              <div className="flex items-center gap-4">
                <div className="h-14 w-14 rounded-xl bg-vault-muted" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 w-2/3 rounded bg-vault-muted" />
                  <div className="h-3 w-1/4 rounded bg-vault-muted" />
                </div>
              </div>
              <div className="h-12 rounded-xl bg-vault-muted" />
            </div>
          )}
        </Card>
      </NarrowPage>
    );
  }

  if (state.status === 'error') return <NarrowPage>{renderError(state.error, reload)}</NarrowPage>;

  const meta: ShareMetadata = state.data;
  const info: FileInfo | null = unlocked ?? (meta.fileName ? { fileName: meta.fileName, sizeBytes: meta.sizeBytes ?? 0 } : null);
  const locked = meta.requiresPassword && !unlocked;
  const minutesLeft = (new Date(meta.expiresAt).getTime() - now) / 60_000;

  const download = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    if (meta.requiresPassword && !password) {
      setPasswordError('Enter the password the sender gave you.');
      passwordRef.current?.focus();
      return;
    }
    setBusy(true);
    setPasswordError(undefined);
    setNotice(null);
    try {
      const grant = await api.requestAccess(token, meta.requiresPassword ? password : undefined);
      setUnlocked({ fileName: grant.fileName, sizeBytes: grant.sizeBytes });
      startDownload(grant.downloadUrl);
      setStarted(true);
      // Refresh the remaining count once the browser has had a moment to begin the transfer.
      window.setTimeout(() => void refresh(), 2500);
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr.code === 'INVALID_PASSWORD') {
        setPasswordError('That password isn’t correct. Check with the sender and try again.');
        passwordRef.current?.select();
      } else if (apiErr.code === 'RATE_LIMITED') {
        const mins = Math.max(1, Math.ceil((apiErr.retryAfter ?? 60) / 60));
        setNotice(`Too many incorrect attempts. For security, try again in ${plural(mins, 'minute')}.`);
      } else if (apiErr.status === 404 || apiErr.status === 410) {
        setFatal(apiErr);
      } else {
        setNotice(apiErr.message);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <NarrowPage>
      <Card className="overflow-hidden">
        <div className="px-6 pb-6 pt-7 sm:px-8">
          <p className="eyebrow">Shared with you</p>

          {locked ? (
            <div className="mt-4 flex items-center gap-4">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-vault-border bg-vault-bg text-vault-accent-ink" aria-hidden="true">
                <Lock className="h-6 w-6" strokeWidth={1.75} />
              </div>
              <div>
                <h1 className="text-lg font-semibold tracking-tight text-vault-navy">Password-protected file</h1>
                <p className="text-sm text-vault-slate">Enter the password to see the file and download it.</p>
              </div>
            </div>
          ) : (
            info && (
              <div className="mt-4 flex items-center gap-4">
                <FileTile name={info.fileName} size="lg" />
                <div className="min-w-0">
                  <h1 className="truncate text-lg font-semibold tracking-tight text-vault-navy" title={info.fileName}>
                    {info.fileName}
                  </h1>
                  <p className="text-sm text-vault-slate">{formatBytes(info.sizeBytes)}</p>
                </div>
              </div>
            )
          )}
        </div>

        <dl className="grid grid-cols-2 border-y border-vault-border bg-vault-bg/60 text-sm">
          <div className="border-r border-vault-border px-6 py-3.5 sm:px-8">
            <dt className="flex items-center gap-1.5 text-xs text-vault-slate">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" /> Expires
            </dt>
            <dd className={`mt-0.5 font-medium ${minutesLeft < 15 ? 'text-amber-700 dark:text-amber-300' : 'text-vault-navy'}`} title={formatDateTime(meta.expiresAt)}>
              {formatRelative(meta.expiresAt, now)}
            </dd>
          </div>
          <div className="px-6 py-3.5 sm:px-8">
            <dt className="flex items-center gap-1.5 text-xs text-vault-slate">
              <Download className="h-3.5 w-3.5" aria-hidden="true" /> Downloads left
            </dt>
            <dd className="mt-0.5 font-medium tabular-nums text-vault-navy">
              {meta.downloadsRemaining} <span className="font-normal text-vault-slate">of {meta.maxDownloads}</span>
            </dd>
          </div>
        </dl>

        <form onSubmit={download} className="space-y-4 px-6 py-6 sm:px-8" noValidate>
          {locked && (
            <Input
              ref={passwordRef}
              label="Password"
              isPassword
              autoComplete="off"
              autoFocus
              value={password}
              error={passwordError}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}

          {notice && (
            <div role="alert" className="flex gap-2.5 rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {notice}
            </div>
          )}

          {started && (
            <div role="status" className="flex gap-2.5 rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-4 py-3 text-sm text-emerald-900 dark:text-emerald-200">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Your download has started — check your browser’s downloads. If it’s interrupted, it won’t count against the limit.
              </span>
            </div>
          )}

          {meta.downloadsRemaining > 0 ? (
            <Button type="submit" size="lg" className="w-full" isLoading={busy} loadingText={locked ? 'Checking password…' : 'Preparing download…'}>
              <Download className="h-4 w-4" aria-hidden="true" />
              {locked ? 'Unlock and download' : started ? 'Download again' : `Download${info ? ` (${formatBytes(info.sizeBytes)})` : ''}`}
            </Button>
          ) : (
            <p className="rounded-xl border border-vault-border bg-vault-bg px-4 py-3 text-center text-sm text-vault-slate">
              That was the last download for this link.
            </p>
          )}
          {started && meta.downloadsRemaining > 0 && (
            <p className="text-center text-xs text-vault-slate">Downloading again uses one of the {meta.downloadsRemaining} remaining.</p>
          )}
        </form>
      </Card>
      <p className="mt-5 text-center text-xs text-vault-slate">
        Only download files from people you trust. VaultDrop doesn’t scan files for malware.
      </p>
    </NarrowPage>
  );
}

function renderError(error: ApiError, retry: () => void) {
  const home = <Button onClick={() => navigate('/')}>Send a file of your own</Button>;
  switch (error.code) {
    case 'EXPIRED':
      return (
        <StatusPanel icon={<Clock className="h-6 w-6" />} tone="warning" title="This link has expired" action={home}>
          The time limit the sender chose has passed, and the file has been deleted from the server. Ask the sender to share it again.
        </StatusPanel>
      );
    case 'LIMIT_EXHAUSTED':
      return (
        <StatusPanel icon={<Download className="h-6 w-6" />} tone="warning" title="No downloads left" action={home}>
          This file was downloaded as many times as the sender allowed, so it’s no longer available. Ask the sender to share it again.
        </StatusPanel>
      );
    case 'REVOKED':
      return (
        <StatusPanel icon={<Ban className="h-6 w-6" />} tone="neutral" title="The sender deleted this file" action={home}>
          This link was turned off by the person who shared it.
        </StatusPanel>
      );
    case 'NOT_FOUND':
      return (
        <StatusPanel icon={<AlertTriangle className="h-6 w-6" />} tone="neutral" title="Link not found" action={home}>
          Check that you copied the entire link. Links that expired more than a week ago are removed completely.
        </StatusPanel>
      );
    case 'RATE_LIMITED':
      return (
        <StatusPanel icon={<ShieldAlert className="h-6 w-6" />} tone="warning" title="Too many requests" action={<Button onClick={retry}>Try again</Button>}>
          Please wait a moment before trying again.
        </StatusPanel>
      );
    default:
      return (
        <StatusPanel icon={<AlertTriangle className="h-6 w-6" />} tone="danger" title="Couldn’t load this file" action={<Button onClick={retry}>Try again</Button>}>
          {error.message}
        </StatusPanel>
      );
  }
}

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, Loader2, RotateCw, X } from 'lucide-react';
import { api, ApiError, type ExpiryOption } from '../lib/api';
import { EXPIRY_LABELS, formatBytes, plural } from '../lib/format';
import { navigate } from '../lib/router';
import { addShare } from '../lib/shares';
import { useRetryingLoad } from '../lib/useRetry';
import { UploadDropzone } from './UploadDropzone';
import { Button } from './ui/Button';
import { Card } from './ui/Card';
import { Input } from './ui/Input';
import { ProgressBar } from './ui/ProgressBar';
import { SegmentedControl } from './ui/SegmentedControl';
import { Switch } from './ui/Switch';

const DOWNLOAD_PRESETS = [1, 3, 10, 25];

type Phase = { kind: 'idle' } | { kind: 'uploading'; loaded: number; total: number; startedAt: number } | { kind: 'finalizing' };

export function Uploader() {
  const { state: configState, reload } = useRetryingLoad(() => api.getConfig(), []);
  const config = configState.status === 'ok' ? configState.data : null;

  const [file, setFile] = useState<File | null>(null);
  const [expiry, setExpiry] = useState<ExpiryOption>('24h');
  const [maxDownloads, setMaxDownloads] = useState(3);
  const [usePassword, setUsePassword] = useState(false);
  const [password, setPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const abortRef = useRef<(() => void) | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => abortRef.current?.(), []);

  const busy = phase.kind !== 'idle';
  const downloadOptions = DOWNLOAD_PRESETS.filter((n) => !config || n <= config.maxDownloadsLimit);

  const validatePassword = (value: string) => {
    if (!usePassword) return undefined;
    if (value.length < 4) return 'Use at least 4 characters.';
    if (new TextEncoder().encode(value).length > 72) return 'Use at most 72 bytes (about 72 Latin characters).';
    return undefined;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!file || busy) return;
    const pwProblem = validatePassword(password);
    setPasswordError(pwProblem);
    if (pwProblem) {
      passwordRef.current?.focus();
      return;
    }

    setError(null);
    const startedAt = Date.now();
    setPhase({ kind: 'uploading', loaded: 0, total: file.size, startedAt });
    const { promise, abort } = api.upload(
      { file, expiry, maxDownloads, password: usePassword ? password : undefined },
      (loaded, total) => setPhase(loaded >= total ? { kind: 'finalizing' } : { kind: 'uploading', loaded, total, startedAt }),
    );
    abortRef.current = abort;
    try {
      const share = addShare(await promise);
      navigate(`/s/${share.id}`);
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr.code !== 'ABORTED') setError(apiErr.message);
      setPhase({ kind: 'idle' });
    } finally {
      abortRef.current = null;
    }
  };

  // ---- server not reachable yet ----
  if (!config) {
    const waiting = configState.status === 'loading' || (configState.status === 'error' && configState.waiting);
    return (
      <Card className="p-6 sm:p-8">
        {waiting ? (
          <div className="flex items-center gap-3 text-sm text-vault-slate" role="status">
            <Loader2 className="h-4 w-4 animate-spin text-vault-accent-ink" aria-hidden="true" />
            {configState.status === 'error' ? 'Waiting for the VaultDrop server to start…' : 'Connecting…'}
          </div>
        ) : (
          <div role="alert">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold text-vault-navy">Can’t reach the VaultDrop server</p>
                <p className="mt-1 text-sm text-vault-slate">{configState.status === 'error' ? configState.error.message : ''}</p>
              </div>
            </div>
            <Button variant="outline" className="mt-5" onClick={reload}>
              <RotateCw className="h-4 w-4" aria-hidden="true" /> Try again
            </Button>
          </div>
        )}
      </Card>
    );
  }

  const pct = phase.kind === 'uploading' ? (phase.loaded / Math.max(phase.total, 1)) * 100 : phase.kind === 'finalizing' ? 100 : 0;
  const speed =
    phase.kind === 'uploading' && Date.now() - phase.startedAt > 800 ? phase.loaded / ((Date.now() - phase.startedAt) / 1000) : 0;
  const secondsLeft = phase.kind === 'uploading' && speed > 0 ? Math.ceil((phase.total - phase.loaded) / speed) : null;

  return (
    <Card className="overflow-hidden shadow-lift">
      <div className="flex items-center justify-between border-b border-vault-border px-5 py-4 sm:px-7">
        <h2 className="text-[15px] font-semibold text-vault-navy">New share</h2>
        <span className="eyebrow">Max {formatBytes(config.maxFileSizeBytes)}</span>
      </div>

      <form onSubmit={submit} className="space-y-6 px-5 py-6 sm:px-7" noValidate>
        <UploadDropzone
          selectedFile={file}
          onFileSelect={(f) => {
            setFile(f);
            setError(null);
          }}
          maxSizeBytes={config.maxFileSizeBytes}
          blockedExtensions={config.blockedExtensions}
          disabled={busy}
        />

        <div className="space-y-5">
          <SegmentedControl
            label="Link expires after"
            value={expiry}
            onChange={setExpiry}
            disabled={busy}
            options={config.expiryOptions.map((v) => ({ value: v, label: EXPIRY_LABELS[v]?.replace(' minutes', ' min') ?? v }))}
          />
          <SegmentedControl
            label="Download limit"
            value={maxDownloads}
            onChange={setMaxDownloads}
            disabled={busy}
            options={downloadOptions.map((n) => ({ value: n, label: String(n) }))}
          />
          <div className="space-y-3 rounded-xl border border-vault-border bg-vault-bg/50 p-4">
            <Switch
              label="Password protection"
              description="The recipient must enter it before downloading."
              checked={usePassword}
              disabled={busy}
              onChange={(on) => {
                setUsePassword(on);
                setPasswordError(undefined);
                if (on) setTimeout(() => passwordRef.current?.focus(), 0);
              }}
            />
            {usePassword && (
              <Input
                ref={passwordRef}
                label="Password"
                isPassword
                autoComplete="new-password"
                value={password}
                disabled={busy}
                error={passwordError}
                hint="4–72 characters. Share it separately from the link."
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (passwordError) setPasswordError(validatePassword(e.target.value));
                }}
                onBlur={() => password && setPasswordError(validatePassword(password))}
              />
            )}
          </div>
        </div>

        {error && (
          <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-sm text-red-800 dark:text-red-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {error}
          </div>
        )}

        {busy ? (
          <div className="space-y-3 rounded-xl border border-vault-border p-4" aria-live="polite">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate font-medium text-vault-navy">{phase.kind === 'finalizing' ? 'Securing your link…' : 'Uploading…'}</span>
              <span className="shrink-0 tabular-nums text-vault-slate">{Math.round(pct)}%</span>
            </div>
            <ProgressBar value={pct} label="Upload progress" />
            <div className="flex items-center justify-between text-xs text-vault-slate">
              <span className="tabular-nums">
                {phase.kind === 'uploading'
                  ? `${formatBytes(phase.loaded)} of ${formatBytes(phase.total)}${secondsLeft !== null ? ` · about ${secondsLeft}s left` : ''}`
                  : 'Almost done'}
              </span>
              {phase.kind === 'uploading' && (
                <button
                  type="button"
                  onClick={() => abortRef.current?.()}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-vault-slate hover:text-vault-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-focus"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" /> Cancel
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-center text-xs text-vault-slate">
              Expires in <strong className="font-medium text-vault-navy">{EXPIRY_LABELS[expiry]}</strong> ·{' '}
              <strong className="font-medium text-vault-navy">{plural(maxDownloads, 'download')}</strong> ·{' '}
              {usePassword ? <strong className="font-medium text-vault-navy">password required</strong> : 'no password'}
            </p>
            <Button type="submit" size="lg" className="w-full" disabled={!file}>
              Create share link
            </Button>
          </div>
        )}
      </form>
    </Card>
  );
}

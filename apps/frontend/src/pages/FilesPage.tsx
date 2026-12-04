import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Inbox, Lock, Trash2 } from 'lucide-react';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { api, ApiError, type OwnedShare, type ShareState } from '../lib/api';
import { FileTile } from '../lib/fileIcon';
import { formatBytes, formatRelative } from '../lib/format';
import { navigate } from '../lib/router';
import { forgetShare, listShares, shareUrl, type StoredShare } from '../lib/shares';

type Live = { status: 'loading' } | { status: 'ok'; data: OwnedShare } | { status: 'gone' } | { status: 'error'; message: string };

const STATE_BADGE: Record<ShareState, { label: string; variant: 'success' | 'warning' | 'neutral' | 'danger' }> = {
  ACTIVE: { label: 'Active', variant: 'success' },
  EXPIRED: { label: 'Expired', variant: 'neutral' },
  LIMIT_EXHAUSTED: { label: 'Limit reached', variant: 'warning' },
  REVOKED: { label: 'Deleted', variant: 'neutral' },
  NOT_FOUND: { label: 'Removed', variant: 'neutral' },
};

export function FilesPage() {
  const [shares, setShares] = useState<StoredShare[]>(() => listShares());
  const [live, setLive] = useState<Record<string, Live>>({});

  const refresh = useCallback(async (list: StoredShare[]) => {
    setLive(Object.fromEntries(list.map((s) => [s.id, { status: 'loading' } as Live])));
    await Promise.all(
      list.map(async (s) => {
        let next: Live;
        try {
          next = { status: 'ok', data: await api.getOwned(s.id, s.manageToken) };
        } catch (e) {
          const err = e as ApiError;
          next = err.status === 404 ? { status: 'gone' } : { status: 'error', message: err.message };
        }
        setLive((prev) => ({ ...prev, [s.id]: next }));
      }),
    );
  }, []);

  useEffect(() => {
    void refresh(shares);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const remove = (id: string) => {
    forgetShare(id);
    setShares(listShares());
  };

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-vault-navy">My shares</h1>
          <p className="mt-1 text-sm text-vault-slate">Files you sent from this browser. There are no accounts, so this list lives only here.</p>
        </div>
        {shares.length > 0 && <Button onClick={() => navigate('/')}>Send a file</Button>}
      </div>

      {shares.length === 0 ? (
        <Card className="mt-8 px-6 py-14 text-center">
          <Inbox className="mx-auto h-8 w-8 text-vault-slate/70" aria-hidden="true" />
          <h2 className="mt-4 text-base font-semibold text-vault-navy">No shares yet</h2>
          <p className="mx-auto mt-1 max-w-xs text-sm text-vault-slate">Files you upload here will be listed with their downloads and expiry.</p>
          <Button className="mt-6" onClick={() => navigate('/')}>
            Send your first file
          </Button>
        </Card>
      ) : (
        <ul className="mt-8 space-y-3">
          {shares.map((s) => (
            <ShareRow key={s.id} share={s} live={live[s.id] ?? { status: 'loading' }} onForget={() => remove(s.id)} onChanged={() => refresh(shares)} />
          ))}
        </ul>
      )}
    </div>
  );
}

function ShareRow({ share, live, onForget, onChanged }: { share: StoredShare; live: Live; onForget: () => void; onChanged: () => void }) {
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const data = live.status === 'ok' ? live.data : null;
  const state: ShareState = data?.state ?? (live.status === 'gone' ? 'NOT_FOUND' : 'ACTIVE');
  const active = live.status === 'ok' && state === 'ACTIVE';
  const badge = STATE_BADGE[state];

  const copy = async () => {
    await navigator.clipboard.writeText(shareUrl(share.shareToken)).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const revoke = async () => {
    setDeleting(true);
    setError(null);
    try {
      await api.revoke(share.id, share.manageToken);
      setConfirming(false);
      onChanged();
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <li>
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <FileTile name={share.fileName} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-sm font-semibold text-vault-navy" title={share.fileName}>
                {share.fileName}
              </h2>
              {share.hasPassword && <Lock className="h-3.5 w-3.5 shrink-0 text-vault-slate" aria-label="Password protected" />}
            </div>
            <p className="mt-1 text-xs text-vault-slate">
              {formatBytes(share.sizeBytes)} · sent {formatRelative(share.createdAt)}
              {data && (
                <>
                  {' · '}
                  <span className="tabular-nums">
                    {data.downloadCount}/{data.maxDownloads} downloads
                  </span>
                  {state === 'ACTIVE' && ` · expires ${formatRelative(data.expiresAt)}`}
                </>
              )}
            </p>
          </div>
          {live.status === 'loading' ? (
            <span className="h-5 w-16 animate-pulse rounded-full bg-vault-muted" aria-label="Loading status" />
          ) : live.status === 'error' ? (
            <Badge variant="danger">Status unavailable</Badge>
          ) : (
            <Badge variant={badge.variant}>{badge.label}</Badge>
          )}
        </div>

        {error && (
          <p role="alert" className="mt-3 text-xs font-medium text-red-700 dark:text-red-400">
            {error}
          </p>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-vault-border pt-3 sm:pl-[3.75rem] sm:border-0 sm:pt-0">
          {active && !confirming && (
            <>
              <Button size="sm" variant="outline" onClick={copy}>
                {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                {copied ? 'Copied' : 'Copy link'}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirming(true)}>
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Delete now
              </Button>
            </>
          )}
          {confirming && (
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Confirm deletion">
              <span className="text-xs text-vault-navy">Delete “{share.fileName}”? The link stops working immediately.</span>
              <Button size="sm" variant="danger" isLoading={deleting} loadingText="Deleting…" onClick={revoke}>
                Delete file
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirming(false)} disabled={deleting}>
                Keep it
              </Button>
            </div>
          )}
          {!active && live.status !== 'loading' && (
            <Button size="sm" variant="ghost" onClick={onForget}>
              Remove from list
            </Button>
          )}
        </div>
      </Card>
    </li>
  );
}

import { useRef, useState } from 'react';
import { Check, Clock, Copy, Download, ExternalLink, FileQuestion, KeyRound, Lock } from 'lucide-react';
import { FileTile } from '../lib/fileIcon';
import { NarrowPage } from '../components/Layout';
import { StatusPanel } from '../components/StatusPanel';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { formatBytes, formatDateTime, formatRelative, plural } from '../lib/format';
import { Link, navigate } from '../lib/router';
import { getShare, shareUrl } from '../lib/shares';

export function SharePage({ id }: { id: string }) {
  const share = getShare(id);
  const [copied, setCopied] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  if (!share) {
    return (
      <NarrowPage>
        <StatusPanel
          icon={<FileQuestion className="h-6 w-6" />}
          tone="neutral"
          title="Share not found in this browser"
          action={<Button onClick={() => navigate('/')}>Send a file</Button>}
        >
          Share details are only kept in the browser that uploaded the file.
        </StatusPanel>
      </NarrowPage>
    );
  }

  const url = shareUrl(share.shareToken);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      inputRef.current?.select();
    }
  };

  return (
    <NarrowPage>
      <Card className="p-6 sm:p-8">
        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-200 dark:ring-emerald-500/30" aria-hidden="true">
          <Check className="h-5 w-5" strokeWidth={2.5} />
        </div>
        <h1 className="mt-4 text-2xl font-semibold tracking-tight text-vault-navy">Your link is ready</h1>
        <p className="mt-1 text-sm text-vault-slate">Anyone with this link{share.hasPassword ? ' and the password' : ''} can download the file until it expires or reaches its limit.</p>

        <div className="mt-6 flex items-center gap-3.5 rounded-xl border border-vault-border bg-vault-bg/60 p-4">
          <FileTile name={share.fileName} />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-vault-navy" title={share.fileName}>{share.fileName}</p>
            <p className="text-xs text-vault-slate">{formatBytes(share.sizeBytes)}</p>
          </div>
        </div>

        <div className="mt-6">
          <label htmlFor="share-url" className="text-sm font-medium text-vault-navy">
            Share link
          </label>
          <div className="mt-1.5 flex gap-2">
            <input
              ref={inputRef}
              id="share-url"
              readOnly
              value={url}
              onFocus={(e) => e.currentTarget.select()}
              className="h-11 min-w-0 flex-1 rounded-xl border border-vault-border bg-vault-bg/60 px-3.5 font-mono text-[13px] text-vault-navy focus:outline-none focus:ring-2 focus:ring-vault-focus/15"
            />
            <Button onClick={copy} className="w-28 shrink-0" aria-live="polite">
              {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            {share.hasPassword ? (
              <p className="flex items-center gap-1.5 text-xs text-vault-slate">
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" /> Send the password through a different channel than the link.
              </p>
            ) : (
              <span />
            )}
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-md text-xs font-medium text-vault-accent-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-focus"
            >
              Preview as recipient <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          </div>
        </div>

        <dl className="mt-7 divide-y divide-vault-border rounded-xl border border-vault-border text-sm">
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <dt className="flex items-center gap-2 text-vault-slate">
              <Clock className="h-4 w-4" aria-hidden="true" /> Expires
            </dt>
            <dd className="text-right font-medium text-vault-navy">
              {formatRelative(share.expiresAt)} <span className="font-normal text-vault-slate">({formatDateTime(share.expiresAt)})</span>
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <dt className="flex items-center gap-2 text-vault-slate">
              <Download className="h-4 w-4" aria-hidden="true" /> Downloads allowed
            </dt>
            <dd className="font-medium text-vault-navy">{plural(share.maxDownloads, 'download')}</dd>
          </div>
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <dt className="flex items-center gap-2 text-vault-slate">
              <Lock className="h-4 w-4" aria-hidden="true" /> Password
            </dt>
            <dd className="font-medium text-vault-navy">{share.hasPassword ? 'Required' : 'None'}</dd>
          </div>
        </dl>

        <div className="mt-7 flex flex-col gap-2 sm:flex-row">
          <Button variant="outline" className="flex-1" onClick={() => navigate('/')}>
            Send another file
          </Button>
          <Link
            href="/files"
            className="inline-flex h-11 flex-1 items-center justify-center rounded-xl text-sm font-semibold text-vault-slate hover:bg-vault-muted hover:text-vault-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-focus"
          >
            Manage my shares
          </Link>
        </div>
      </Card>
    </NarrowPage>
  );
}

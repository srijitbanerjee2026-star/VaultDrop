import { ChevronDown, Clock, Download, KeyRound, ShieldCheck } from 'lucide-react';
import { Uploader } from '../components/Uploader';

/** The security guarantees, stated precisely. Values match the backend implementation. */
const SPEC = [
  ['Link token', '256-bit random'],
  ['Password', 'bcrypt · cost 12'],
  ['Lifetime', '10 min – 7 days'],
  ['Downloads', 'counted atomically'],
  ['Deletion', 'automatic · every 5 min'],
];

const STEPS = [
  { title: 'Upload', body: 'Choose a file, how long the link lives, and how many downloads it allows.' },
  { title: 'Share', body: 'Send the link. If you set a password, send it through a different channel.' },
  { title: 'Expire', body: 'When time runs out or downloads are used up, the link stops working and the file is deleted.' },
];

const FEATURES = [
  {
    icon: Clock,
    title: 'Expiry always wins',
    body: 'A link stops working on time — even if downloads remain. Expired files are removed from the server by a scheduled cleanup job.',
  },
  {
    icon: Download,
    title: 'Exact download limits',
    body: 'Each download is claimed in a single atomic database update, so parallel requests can’t exceed the limit. Interrupted downloads are refunded.',
  },
  {
    icon: KeyRound,
    title: 'Server-side passwords',
    body: 'Verified on the server and stored only as a bcrypt hash. File names stay hidden until it’s entered; repeated wrong guesses are locked out.',
  },
  {
    icon: ShieldCheck,
    title: 'Nothing exposed',
    body: 'Files are stored under random names, never served from a public path, and always delivered as downloads — never rendered in the browser.',
  },
];

const FAQ = [
  {
    q: 'Are files encrypted?',
    a: 'Not end-to-end. Files are stored on the server as uploaded until they are deleted, and are encrypted in transit when VaultDrop is served over HTTPS. Don’t use it for material that requires end-to-end encryption.',
  },
  {
    q: 'Who can download my file?',
    a: 'Anyone who has the link — and the password, if you set one — until the link expires or reaches its download limit. Links are random 256-bit tokens, so they can’t be guessed.',
  },
  {
    q: 'Can I delete a file before it expires?',
    a: 'Yes. Open “My shares” in the browser you uploaded from and choose “Delete now”. The link stops working immediately.',
  },
  {
    q: 'What happens if a download is interrupted?',
    a: 'It doesn’t count against the limit. Only downloads that finish sending are counted.',
  },
];

export function HomePage() {
  return (
    <>
      <section className="relative overflow-hidden border-b border-vault-border">
        {/* Fine technical grid, fading out — structure, not decoration. */}
        <div
          className="pointer-events-none absolute inset-0 -z-10 [background-image:linear-gradient(rgb(var(--vd-grid)/0.045)_1px,transparent_1px),linear-gradient(90deg,rgb(var(--vd-grid)/0.045)_1px,transparent_1px)] [background-size:48px_48px] [mask-image:radial-gradient(ellipse_at_30%_20%,black,transparent_70%)]"
          aria-hidden="true"
        />
        <div className="mx-auto grid max-w-6xl items-start gap-12 px-4 pb-20 pt-14 sm:px-6 sm:pt-20 lg:grid-cols-[1fr_minmax(0,29rem)] lg:gap-16">
          <div className="lg:pt-8">
            <p className="eyebrow flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-vault-accent" aria-hidden="true" />
              Ephemeral file transfer
            </p>
            <h1 className="mt-6 text-[2.6rem] font-semibold leading-[1.04] tracking-[-0.035em] text-vault-navy sm:text-[3.6rem]">
              Share files that
              <br />
              <span className="text-vault-slate">expire on your terms.</span>
            </h1>
            <p className="mt-6 max-w-md text-[15px] leading-relaxed text-vault-slate sm:text-base">
              Set how long a link lives and how many times it can be downloaded. Add a password when it matters. When either limit is
              reached, the link stops working and the file is deleted.
            </p>

            <dl className="mt-10 max-w-md divide-y divide-vault-border border-y border-vault-border">
              {SPEC.map(([k, v]) => (
                <div key={k} className="flex items-center justify-between gap-6 py-2.5">
                  <dt className="eyebrow">{k}</dt>
                  <dd className="font-mono text-[13px] text-vault-navy">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div>
            <Uploader />
          </div>
        </div>
      </section>

      <section aria-labelledby="how">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <p className="eyebrow">How it works</p>
          <h2 id="how" className="mt-3 text-[1.75rem] font-semibold tracking-[-0.02em] text-vault-navy">
            Three steps. No account.
          </h2>
          <ol className="mt-10 grid border-t border-vault-border sm:grid-cols-3">
            {STEPS.map(({ title, body }, i) => (
              <li key={title} className="border-b border-vault-border py-6 sm:border-b-0 sm:border-l sm:px-6 sm:first:border-l-0 sm:first:pl-0">
                <span className="font-mono text-sm text-vault-accent-ink">{String(i + 1).padStart(2, '0')}</span>
                <h3 className="mt-6 text-lg font-semibold tracking-tight text-vault-navy">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-vault-slate">{body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="border-y border-vault-border bg-vault-surface/50" aria-labelledby="features">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <p className="eyebrow">Built for control</p>
          <h2 id="features" className="mt-3 max-w-xl text-[1.75rem] font-semibold tracking-[-0.02em] text-vault-navy">
            Limits enforced by the server, not the browser.
          </h2>
          <div className="mt-10 grid overflow-hidden rounded-2xl border border-vault-border sm:grid-cols-2">
            {FEATURES.map(({ icon: Icon, title, body }, i) => (
              <div
                key={title}
                className={`border-vault-border bg-vault-surface p-7 transition-colors hover:bg-vault-elevated/40 ${i > 0 ? 'border-t' : ''} ${
                  i === 1 ? 'sm:border-l sm:border-t-0' : i === 3 ? 'sm:border-l' : ''
                }`}
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-vault-border bg-vault-elevated text-vault-accent-ink" aria-hidden="true">
                  <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} />
                </span>
                <h3 className="mt-5 text-[15px] font-semibold text-vault-navy">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-vault-slate">{body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section aria-labelledby="faq">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-20 sm:px-6 lg:grid-cols-[18rem_1fr]">
          <div>
            <p className="eyebrow">FAQ</p>
            <h2 id="faq" className="mt-3 text-[1.75rem] font-semibold tracking-[-0.02em] text-vault-navy">
              Plain answers.
            </h2>
            <p className="mt-2 text-sm text-vault-slate">What VaultDrop does — and what it doesn’t.</p>
          </div>
          <div className="divide-y divide-vault-border border-y border-vault-border">
            {FAQ.map(({ q, a }) => (
              <details key={q} className="group py-5">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-md text-[15px] font-medium text-vault-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-focus [&::-webkit-details-marker]:hidden">
                  {q}
                  <ChevronDown className="h-4 w-4 shrink-0 text-vault-slate transition-transform group-open:rotate-180" aria-hidden="true" />
                </summary>
                <p className="mt-3 max-w-2xl text-sm leading-relaxed text-vault-slate">{a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}

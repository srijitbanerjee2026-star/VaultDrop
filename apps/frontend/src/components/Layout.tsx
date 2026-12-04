import React from 'react';
import { Link, usePathname } from '../lib/router';
import { ThemeToggle } from './ThemeToggle';

export function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-focus">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-vault-border bg-vault-elevated" aria-hidden="true">
        <svg viewBox="0 0 24 24" className="h-4 w-4 text-vault-accent-ink" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3v12" />
          <path d="m7 10 5 5 5-5" />
          <path d="M5 21h14" />
        </svg>
      </span>
      <span className="text-[15px] font-semibold tracking-tight text-vault-navy">VaultDrop</span>
    </Link>
  );
}

function NavLink({ href, children }: { href: string; children: React.ReactNode }) {
  const path = usePathname();
  const active = path === href;
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-focus ${
        active ? 'bg-vault-surface text-vault-navy shadow-sm ring-1 ring-vault-border' : 'text-vault-slate hover:text-vault-navy'
      }`}
    >
      {children}
    </Link>
  );
}

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-vault-surface focus:px-3 focus:py-2 focus:shadow">
        Skip to content
      </a>
      <header className="border-b border-vault-border/70 bg-vault-bg/90 backdrop-blur supports-[backdrop-filter]:bg-vault-bg/75 sticky top-0 z-30">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Logo />
          <div className="flex items-center gap-2 sm:gap-4">
            <nav aria-label="Main" className="flex items-center gap-1">
              <NavLink href="/">Send<span className="hidden sm:inline">&nbsp;a file</span></NavLink>
              <NavLink href="/files">My shares</NavLink>
            </nav>
            <ThemeToggle />
          </div>
        </div>
      </header>
      <main id="main" className="flex-1">
        {children}
      </main>
      <footer className="border-t border-vault-border/70">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 text-xs text-vault-slate sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span className="font-medium text-vault-navy">VaultDrop</span>
          <span>Links expire. Files are deleted automatically. Not end-to-end encrypted.</span>
        </div>
      </footer>
    </div>
  );
}

/** Centered single-card page used by the share, download and error screens. */
export function NarrowPage({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto w-full max-w-xl animate-enter px-4 py-10 sm:px-6 sm:py-16">{children}</div>;
}

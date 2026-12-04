import React from 'react';
import { Card } from './ui/Card';

interface Props {
  icon: React.ReactNode;
  tone: 'neutral' | 'warning' | 'danger' | 'success';
  title: string;
  children: React.ReactNode;
  action?: React.ReactNode;
}

const tones = {
  neutral: 'bg-vault-muted text-vault-slate',
  warning: 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300',
  danger: 'bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-400',
  success: 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
};

/** Full-card message for terminal states (expired, exhausted, not found…). */
export function StatusPanel({ icon, tone, title, children, action }: Props) {
  return (
    <Card className="px-6 py-10 text-center sm:px-10">
      <div className={`mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-full ${tones[tone]}`} aria-hidden="true">
        {icon}
      </div>
      <h1 className="text-xl font-semibold tracking-tight text-vault-navy">{title}</h1>
      <div className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-vault-slate">{children}</div>
      {action && <div className="mt-7 flex justify-center">{action}</div>}
    </Card>
  );
}

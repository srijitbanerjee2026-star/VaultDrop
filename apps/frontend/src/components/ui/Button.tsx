import React from 'react';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  isLoading?: boolean;
  loadingText?: string;
}

const base =
  'inline-flex items-center justify-center gap-2 font-semibold rounded-xl transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-vault-bg disabled:opacity-50 disabled:cursor-not-allowed';

const variants = {
  primary: 'bg-vault-accent text-vault-accent-fg hover:bg-vault-accent-hover focus-visible:ring-vault-focus shadow-sm disabled:bg-vault-elevated disabled:text-vault-slate disabled:opacity-100 disabled:shadow-none',
  secondary: 'bg-vault-navy text-vault-bg hover:opacity-90 focus-visible:ring-vault-focus',
  outline: 'border border-vault-border bg-vault-surface text-vault-navy hover:bg-vault-muted focus-visible:ring-vault-strong',
  ghost: 'text-vault-slate hover:text-vault-navy hover:bg-vault-muted focus-visible:ring-vault-strong',
  danger: 'border border-red-200 dark:border-red-500/30 bg-vault-surface text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 focus-visible:ring-red-500',
};

const sizes = {
  sm: 'h-9 px-3 text-xs',
  md: 'h-11 px-4 text-sm',
  lg: 'h-12 px-6 text-base',
};

export const Button: React.FC<ButtonProps> = ({
  children,
  variant = 'primary',
  size = 'md',
  isLoading = false,
  loadingText,
  className = '',
  disabled,
  type = 'button',
  ...props
}) => (
  <button
    type={type}
    className={`${base} ${variants[variant]} ${sizes[size]} ${className}`}
    disabled={disabled || isLoading}
    aria-busy={isLoading || undefined}
    {...props}
  >
    {isLoading ? (
      <>
        <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24" aria-hidden="true">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
        </svg>
        <span>{loadingText ?? 'Working…'}</span>
      </>
    ) : (
      children
    )}
  </button>
);

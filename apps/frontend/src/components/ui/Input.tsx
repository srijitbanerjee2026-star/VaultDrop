import React, { useId, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: string;
  error?: string;
  isPassword?: boolean;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ label, hint, error, isPassword = false, className = '', type = 'text', id, ...props }, ref) => {
    const autoId = useId();
    const inputId = id ?? autoId;
    const hintId = `${inputId}-hint`;
    const errorId = `${inputId}-error`;
    const [show, setShow] = useState(false);
    const describedBy = [hint && hintId, error && errorId].filter(Boolean).join(' ') || undefined;

    return (
      <div className="w-full space-y-1.5">
        <label htmlFor={inputId} className="block text-sm font-medium text-vault-navy">
          {label}
        </label>
        <div className="relative">
          <input
            ref={ref}
            id={inputId}
            type={isPassword ? (show ? 'text' : 'password') : type}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            className={`h-11 w-full rounded-xl border bg-vault-surface px-3.5 text-sm text-vault-navy placeholder:text-vault-slate/60 transition-shadow focus:outline-none focus:ring-2 ${
              isPassword ? 'pr-11' : ''
            } ${error ? 'border-red-400 dark:border-red-500/60 focus:ring-red-300' : 'border-vault-border focus:border-vault-focus focus:ring-vault-focus/15'} ${className}`}
            {...props}
          />
          {isPassword && (
            <button
              type="button"
              onClick={() => setShow((s) => !s)}
              aria-label={show ? 'Hide password' : 'Show password'}
              aria-pressed={show}
              className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-vault-slate/70 hover:text-vault-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-focus"
            >
              {show ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
            </button>
          )}
        </div>
        {hint && !error && (
          <p id={hintId} className="text-xs text-vault-slate">
            {hint}
          </p>
        )}
        {error && (
          <p id={errorId} role="alert" className="text-xs font-medium text-red-700 dark:text-red-400">
            {error}
          </p>
        )}
      </div>
    );
  },
);
Input.displayName = 'Input';

import { useId } from 'react';

interface Option<T extends string | number> {
  value: T;
  label: string;
}

interface Props<T extends string | number> {
  label: string;
  options: Option<T>[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}

/** Single-choice group rendered as a native radio group (arrow keys work, screen readers announce it). */
export function SegmentedControl<T extends string | number>({ label, options, value, onChange, disabled }: Props<T>) {
  const name = useId();
  return (
    <fieldset disabled={disabled}>
      <legend className="eyebrow mb-2.5">{label}</legend>
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
        {options.map((o) => {
          const checked = o.value === value;
          return (
            <label
              key={String(o.value)}
              className={`relative flex h-10 cursor-pointer items-center justify-center rounded-xl border text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-vault-focus has-[:focus-visible]:ring-offset-1 ${
                checked
                  ? 'border-vault-accent bg-vault-accent-soft font-semibold text-vault-navy ring-1 ring-inset ring-vault-accent'
                  : 'border-vault-border bg-vault-surface text-vault-slate hover:border-vault-strong hover:text-vault-navy'
              }`}
            >
              <input
                type="radio"
                name={name}
                className="sr-only"
                checked={checked}
                onChange={() => onChange(o.value)}
              />
              {o.label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

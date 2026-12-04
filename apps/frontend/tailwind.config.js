/** @type {import('tailwindcss').Config} */
const token = (name) => `rgb(var(--vd-${name}) / <alpha-value>)`;

export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        vault: {
          bg: token('bg'), // page background
          surface: token('surface'), // cards
          elevated: token('elevated'), // raised fills inside cards
          navy: token('ink'), // primary text (name kept for compatibility)
          slate: token('muted-fg'), // secondary text
          border: token('border'),
          strong: token('strong'), // stronger borders / inactive controls
          muted: token('elevated'), // subtle fills
          accent: token('accent'), // acid lime — fills only
          'accent-hover': token('accent-hover'),
          'accent-fg': token('accent-fg'), // text on lime
          'accent-soft': token('accent-soft'), // selected fills
          'accent-ink': token('accent-ink'), // small accent text, contrast-safe in both themes
          focus: token('focus'),
          grid: token('grid'),
        },
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'Helvetica Neue', 'Arial', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Cascadia Mono', 'Cascadia Code', 'Menlo', 'Consolas', 'monospace'],
      },
      keyframes: {
        enter: { from: { opacity: 0, transform: 'translateY(6px)' }, to: { opacity: 1, transform: 'none' } },
      },
      animation: { enter: 'enter 220ms cubic-bezier(0.2, 0, 0, 1) both' },
      boxShadow: {
        card: '0 1px 0 rgb(var(--vd-shadow) / 0.04), 0 12px 32px -20px rgb(var(--vd-shadow) / 0.35)',
        lift: '0 1px 0 rgb(var(--vd-shadow) / 0.05), 0 32px 64px -32px rgb(var(--vd-shadow) / 0.55)',
      },
    },
  },
  plugins: [],
};

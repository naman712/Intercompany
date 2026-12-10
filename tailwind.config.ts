import type { Config } from 'tailwindcss';

// Tailwind is kept for layout only. Every colour below resolves to the Atoms theme's CSS variables
// (NeofloThemeProvider, cssVarPrefix "mui"), so existing utility classes follow the design system.
const v = (name: string) => `var(--mui-palette-${name})`;
const ch = (name: string, a: number) => `rgb(var(--mui-palette-${name}Channel) / ${a})`;

const config: Config = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: { 50: ch('primary-main', 0.08), 100: ch('primary-main', 0.2), 600: v('primary-main'), 700: v('primary-dark'), 800: v('text-primary'), 900: v('text-primary') },
        slate: { 50: v('background-default'), 100: ch('text-primary', 0.05), 200: v('divider'), 300: ch('text-primary', 0.18), 400: v('text-disabled'), 500: v('text-secondary'), 600: v('text-secondary'), 700: v('text-primary'), 800: v('text-primary') },
        red: { 50: ch('error-main', 0.08), 100: ch('error-main', 0.12), 200: ch('error-main', 0.3), 300: ch('error-main', 0.45), 600: v('error-main'), 700: v('error-dark') },
        emerald: { 50: ch('success-main', 0.08), 100: ch('success-main', 0.12), 200: ch('success-main', 0.3), 300: ch('success-main', 0.45), 600: v('success-main'), 700: v('success-dark'), 800: v('success-dark') },
        amber: { 50: ch('warning-main', 0.15), 100: ch('warning-main', 0.25), 200: v('warning-main'), 300: v('warning-main'), 600: v('warning-dark'), 700: v('warning-dark'), 800: v('warning-dark') },
        sky: { 50: ch('info-main', 0.08), 100: ch('info-main', 0.12), 200: ch('info-main', 0.3), 700: v('info-dark'), 800: v('info-dark') },
        white: v('background-paper'),
      },
      fontFamily: { sans: ['var(--font-dm-sans)', 'DM Sans', 'system-ui', 'sans-serif'], mono: ['var(--font-dm-mono)', 'DM Mono', 'ui-monospace', 'monospace'] },
    },
  },
  plugins: [],
};
export default config;

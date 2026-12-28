/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    // `md` is the computer layout. A phone on its side is wide enough for it but far too short, so it keeps the phone layout.
    // The same rule is in src/components/Sheet.tsx and src/index.css.
    screens: {
      sm: '640px',
      md: { raw: '(min-width: 768px) and (min-height: 500px)' },
      lg: { raw: '(min-width: 1024px) and (min-height: 500px)' },
      xl: { raw: '(min-width: 1280px) and (min-height: 500px)' },
    },
    extend: {},
  },
  plugins: [],
};

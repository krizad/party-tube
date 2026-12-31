import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './app/**/*.{js,ts,jsx,tsx,mdx}',
    './pages/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-prompt)', 'system-ui', '-apple-system', 'sans-serif'],
      },
      colors: {
        party: {
          canvas: 'var(--canvas)',
          card: 'var(--card)',
          control: 'var(--control)',
          hover: 'var(--hover)',
          line: 'var(--line)',
          edge: 'var(--edge)',
          ink: 'var(--ink)',
          soft: 'var(--soft)',
          muted: 'var(--muted)',
          accent: 'var(--accent)',
          bright: 'var(--bright)',
          selected: 'var(--selected)',
          idle: 'var(--idle)',
          danger: 'var(--danger)',
          success: 'var(--success)',
        },
      },
      animation: {
        'equalizer': 'equalizer 1.2s ease-in-out infinite alternate',
      },
      keyframes: {
        equalizer: {
          '0%': { transform: 'scaleY(0.2)' },
          '100%': { transform: 'scaleY(1)' },
        },
      },
    },
  },
  plugins: [],
};

export default config;

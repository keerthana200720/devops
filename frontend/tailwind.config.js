/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui'],
        mono: ['JetBrains Mono', 'ui-monospace', 'monospace']
      },
      colors: {
        canvas: '#080b11',
        panel: '#10151e',
        line: '#202936',
        mint: '#46e5a5',
        violet: '#8b7bff'
      },
      boxShadow: {
        glow: '0 0 32px rgba(70, 229, 165, .16)'
      }
    }
  },
  plugins: []
};

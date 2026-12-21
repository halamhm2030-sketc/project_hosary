module.exports = {
  content: ['./public/**/*.{html,js}'],
  theme: {
    extend: {
      colors: {
        hasri: {
          black: '#08080a',
          ink: '#101014',
          panel: '#141418',
          panel2: '#1c1c22',
          line: '#2a2b32',
          red: '#d12c2b',
          silver: '#a3a6ad',
          chrome: '#dcdedf',
          muted: '#9fa2ab'
        }
      },
      fontFamily: {
        sans: ['Tajawal', 'system-ui', 'sans-serif'],
        display: ['Cairo', 'Tajawal', 'sans-serif']
      },
      boxShadow: {
        premium: '0 22px 70px rgba(0,0,0,.42)',
        card: '0 12px 34px rgba(0,0,0,.2)',
        glow: '0 10px 38px rgba(209,44,43,.24)'
      }
    }
  },
  plugins: []
};

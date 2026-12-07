import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import mkcert from 'vite-plugin-mkcert'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    mkcert(),
  ],
  server: {
    host: '0.0.0.0',
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq, request) => {
            if (request.headers.origin) {
              proxyReq.setHeader('origin', 'http://localhost:5173')
            }
          })
        },
      },
    },
  },
})

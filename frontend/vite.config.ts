import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Alles unter /api leitet der Entwicklungsserver an das Backend weiter.
    // So laufen Seite und API unter derselben Adresse (wichtig für Cookies), genau wie später hinter nginx.
    proxy: { '/api': 'http://localhost:3000' },
  },
  build: { chunkSizeWarningLimit: 1500 },
})

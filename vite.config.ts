import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, type Plugin } from 'vite'
import fs from 'fs'
import path from 'path'

// Auto-load private keys for local development if available
try {
  const contractsEnv = path.resolve(import.meta.dirname, '../contracts/.env')
  if (fs.existsSync(contractsEnv) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(contractsEnv)
  }
} catch {
  // Ignored if file does not exist
}

function curatorDevPlugin(): Plugin {
  return {
    name: 'curator-dev-plugin',
    configureServer(server) {
      server.middlewares.use('/api/curator', async (req, res) => {
        const { default: handler } = await import('./api/curator.ts')
        let body = ''
        req.on('data', (chunk) => {
          body += chunk
        })
        req.on('end', async () => {
          try {
            ;(req as any).body = body ? JSON.parse(body) : {}
          } catch {
            ;(req as any).body = {}
          }
          const mockRes = {
            setHeader: (k: string, v: string) => res.setHeader(k, v),
            status: (code: number) => {
              res.statusCode = code
              return {
                json: (data: any) => {
                  res.setHeader('Content-Type', 'application/json')
                  res.end(JSON.stringify(data))
                },
                end: () => res.end(),
              }
            },
          }
          try {
            await handler(req, mockRes)
          } catch (err: any) {
            res.statusCode = 500
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: err?.message || 'Server error' }))
          }
        })
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), curatorDevPlugin()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules/ethers')) return 'ethers'
          if (id.includes('node_modules/react')) return 'react'
          if (id.includes('node_modules/lucide-react')) return 'icons'
          return undefined
        },
      },
    },
  },
})

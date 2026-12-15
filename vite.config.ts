import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, loadEnv } from 'vite'

// Without these the bundle builds fine but every Supabase call fails at runtime,
// so a production build refuses to start rather than ship a broken app.
const REQUIRED_ENV = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY'] as const

function assertBuildEnv(mode: string): void {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const missing = REQUIRED_ENV.filter((key) => !env[key]?.trim())
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables: ${missing.join(', ')}. ` +
        'Set them in Vercel (Project > Settings > Environment Variables) or in .env.local.',
    )
  }
  if (!/^https:\/\/[^\s/]+/.test(env.VITE_SUPABASE_URL)) {
    throw new Error('VITE_SUPABASE_URL must be an https:// URL.')
  }
}

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  if (command === 'build') assertBuildEnv(mode)
  return {
    plugins: [react(), tailwindcss()],
  }
})

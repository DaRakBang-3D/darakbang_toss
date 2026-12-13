import { fileURLToPath, URL } from 'node:url';
import aitDevtools from '@apps-in-toss/devtools/unplugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  // --mode web: 토스 밖 일반 웹 배포용. SDK를 devtools mock으로 치환(Storage→localStorage), 상대 경로
  base: mode === 'web' ? './' : '/',
  // aitDevtools: 브라우저에서 SDK를 mock으로 치환 + 패널 표시 (프로덕션 빌드에선 비활성)
  plugins: [aitDevtools.vite(), react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      ...(mode === 'web'
        ? {
            '@apps-in-toss/web-framework': '@apps-in-toss/devtools/mock',
            // TDS는 앱인토스 안에서만 사용 가능(라이선스 검사) → 웹판은 자체 UI로 교체
            '@toss/tds-mobile-ait': fileURLToPath(new URL('./src/web-ui/tdsMobileAit.tsx', import.meta.url)),
            '@toss/tds-mobile': fileURLToPath(new URL('./src/web-ui/tdsMobile.tsx', import.meta.url)),
          }
        : {}),
    },
  },
  server: { host: true, port: 5173 },
  build: {
    outDir: mode === 'web' ? 'dist-web' : 'dist',
    target: 'es2020',
    rollupOptions: {
      output: {
        // three는 덩치가 커서 별도 청크로 분리 (첫 화면 로딩 단축)
        manualChunks: { three: ['three'] },
      },
    },
  },
}));

import { defineConfig } from "vite";

export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      // 새 API 서버(backend/api). 앞에서부터 맞춰 보므로 /api보다 먼저 둔다
      "/api/v2": "http://localhost:8001",
      "/api": "http://localhost:8000",
      "/health": "http://localhost:8000"
    }
  }
});

import { defineConfig } from "vite";

export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      // API 서버(backend/api)
      "/api/v2": "http://localhost:8001"
    }
  }
});

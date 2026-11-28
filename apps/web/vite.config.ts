import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // Only API paths — do not proxy /verify (that is the React UI route)
      "/v1": "http://localhost:8080",
    },
  },
});

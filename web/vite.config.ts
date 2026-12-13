import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Relative asset paths: the built page works under /traffic-ask/ on Pages and at / locally.
export default defineConfig({ base: "./", plugins: [react()] });

import { defineConfig } from "vitest/config";

// The logic only: nothing here may import React Native.
export default defineConfig({ test: { include: ["test/**/*.test.ts"] } });

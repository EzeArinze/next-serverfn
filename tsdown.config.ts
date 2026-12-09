import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm", "cjs"],
  platform: "node",
  target: "es2022",
  sourcemap: true,
  // Oxc isolated declarations: no TypeScript compiler API needed (works with TS 7)
  dts: { generator: "oxc" },
  // next is a peer dep (auto-external); server-only must stay a real import
  deps: { neverBundle: ["server-only"] },
});

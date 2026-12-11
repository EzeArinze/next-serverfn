import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // This app lives inside the package repo; without this Next picks the repo root
  // (because of its pnpm-lock.yaml) as the workspace root.
  turbopack: { root: __dirname },
};

export default nextConfig;

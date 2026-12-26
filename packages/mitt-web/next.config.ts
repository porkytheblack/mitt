import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // `pnpm lint` is a step of its own.
  eslint: { ignoreDuringBuilds: true },
  // Served by server.mjs, which passes /api/mitt/* on to Mitt's daemon.
};

export default config;

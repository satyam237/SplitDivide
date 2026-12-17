import type { NextConfig } from 'next';

const config: NextConfig = { devIndicators: false, poweredByHeader: false,
  // Parallel test builds can keep their output out of the default .next directory.
  distDir: process.env.NEXT_DIST_DIR || '.next' };
export default config;

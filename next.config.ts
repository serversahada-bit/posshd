import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  allowedDevOrigins: ['192.168.100.66', '192.168.1.107', '192.168.1.39', '192.168.*.*'],
};

export default nextConfig;

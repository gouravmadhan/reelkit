import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Single-page app: any path other than the API, Next internals and the icon falls back to "/".
  async redirects() {
    return [
      {
        source: "/:path((?!api/|_next/|icon\\.svg).+)",
        destination: "/",
        permanent: false,
      },
    ];
  },
};

export default nextConfig;

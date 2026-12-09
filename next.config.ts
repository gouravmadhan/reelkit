import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Fallback redirect: any unknown path other than API, Next internals, icon, and /library falls back to "/".
  async redirects() {
    return [
      {
        source: "/:path((?!api/|_next/|icon\\.svg|library(?:/|$)).+)",
        destination: "/",
        permanent: false,
      },
    ];
  },
};

export default nextConfig;

import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Fallback redirect: any unknown path other than API, Next internals, icon, /library, and /login falls back to "/".
  async redirects() {
    return [
      {
        source:
          "/:path((?!api/|_next/|icon\\.svg|icon-192\\.png|icon-512\\.png|manifest\\.webmanifest|library(?:/|$)|login(?:/|$)).+)",
        destination: "/",
        permanent: false,
      },
    ];
  },
};

export default nextConfig;

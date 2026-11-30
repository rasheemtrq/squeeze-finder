import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  turbopack: {
    root: path.resolve(__dirname),
  },
  // The licensed charting library is hosted by the backend (data/charting_library),
  // not in this repo; proxying keeps it same-origin, which its iframe requires.
  async redirects() {
    return [{ source: "/chart", destination: "/", permanent: false }]; // the chart moved to the home page
  },
  async rewrites() {
    const api = process.env.NEXT_PUBLIC_API_BASE || "http://127.0.0.1:8000";
    return [
      { source: "/charting_library/:path*", destination: `${api}/charting_library/:path*` },
      { source: "/api/:path*", destination: `${api}/api/:path*` },
    ];
  },
};

export default nextConfig;

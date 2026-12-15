/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    // Needed for a site wide 404 with one root layout per locale.
    globalNotFound: true,
  },
  async redirects() {
    // The notes section was first published under /admin/pages.
    return [{ source: '/admin/pages/:path*', destination: '/admin/notes/:path*', permanent: false }];
  },
  turbopack: {
    root: process.cwd(),
  },
};

export default nextConfig;

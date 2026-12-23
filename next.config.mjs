/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    // Needed for a site wide 404 with one root layout per locale.
    globalNotFound: true,
  },
  async rewrites() {
    // Campaign angles: /?a=excel|tareas|medida is served by the static page of that angle, so the ad's headline is in
    // the first HTML and the plain home stays static. Keep the list in step with ANGLES in lib/campaign.ts (tested).
    const has = [{ type: 'query', key: 'a', value: '(?<angle>excel|tareas|medida)' }];
    return {
      beforeFiles: [
        { source: '/', has, destination: '/a/:angle' },
        { source: '/en', has, destination: '/en/a/:angle' },
      ],
    };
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

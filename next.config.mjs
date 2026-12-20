/** @type {import('next').NextConfig} */
const nextConfig = {
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  compress: true,
  poweredByHeader: false,
  experimental: {
    staleTimes: {
      dynamic: 60,
      static: 300,
    },
  },
  serverExternalPackages: ['pdfkit'],
  async redirects() {
    return [
      {
        source: '/careers',
        destination: 'https://assessment.zivicnexus.com',
        permanent: false,
      },
      {
        source: '/careers/:path*',
        destination: 'https://assessment.zivicnexus.com',
        permanent: false,
      },
    ]
  },
}

export default nextConfig

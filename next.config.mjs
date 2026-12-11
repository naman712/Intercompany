/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    serverComponentsExternalPackages: ['xlsx', 'exceljs', 'bcryptjs', '@prisma/client', 'firebase-admin'],
    serverActions: { bodySizeLimit: '20mb' },
    // Ship the seeded demo database and the seed workbooks with every server function (used on Vercel).
    outputFileTracingIncludes: { '/**': ['./prisma/demo.db', './seed/**'] },
  },
};
export default nextConfig;

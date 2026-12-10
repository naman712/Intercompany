/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: { serverComponentsExternalPackages: ['xlsx', 'exceljs', 'bcryptjs', '@prisma/client'], serverActions: { bodySizeLimit: '20mb' } },
};
export default nextConfig;

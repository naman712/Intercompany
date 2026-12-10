import fs from 'fs';
import path from 'path';
import { PrismaClient } from '@prisma/client';

// On Vercel the app's own files are read-only and there is no database server, so each server instance copies
// the seeded demo database (prisma/demo.db) into /tmp and works on that copy. Changes last only while the
// instance is alive: a new instance starts again from the demo data.
function databaseUrl(): string | undefined {
  if (!process.env.VERCEL) return undefined; // locally: DATABASE_URL from .env
  const target = '/tmp/ic-reco.db';
  if (!fs.existsSync(target)) fs.copyFileSync(path.join(process.cwd(), 'prisma', 'demo.db'), target);
  return `file:${target}`;
}

const g = globalThis as unknown as { prisma?: PrismaClient };
const url = databaseUrl();
export const prisma = g.prisma ?? new PrismaClient(url ? { datasources: { db: { url } } } : undefined);
g.prisma = prisma;

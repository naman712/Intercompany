import { prisma } from '../lib/server/db';
import { loadSeedFiles, seedMaster, wipeTransactional, NOT_SEEDED } from '../lib/server/seedCore';
import { startRun } from '../lib/server/runner';

async function main() {
  console.log('Seeding master data, users, settings, ERP connections and FX rates…');
  await seedMaster();
  await wipeTransactional();
  console.log(`Loading company files (all except ${NOT_SEEDED}, kept for the live upload demo)…`);
  await loadSeedFiles((s) => console.log(s));
  console.log('Running the initial reconciliation…');
  const id = await startRun('seed', 'AUTO');
  const run = await prisma.recoRun.findUnique({ where: { id: await Promise.resolve(id) } });
  // startRun returns before completion; wait for it
  for (let i = 0; i < 600; i++) {
    const r = await prisma.recoRun.findUnique({ where: { id } });
    if (r && r.status !== 'RUNNING') { console.log(`Run ${r.status} in ${r.durationMs} ms`, r.stats); break; }
    await new Promise((res) => setTimeout(res, 250));
  }
  void run;
  console.log('Done. Start with: npm run dev  →  http://localhost:3000  (password for all demo users: Demo@1234)');
}
main().then(() => prisma.$disconnect()).catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });

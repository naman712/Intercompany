import { prisma } from '@/lib/server/db';
import { apiError, HttpError, requireUser } from '@/lib/server/auth';
import { audit } from '@/lib/server/audit';
import { encrypt } from '@/lib/server/crypto';
import { addedCompanies, getCompanies, getLoanMap, getParams, setSetting, type AddedCompany } from '@/lib/server/config';
import { chatStore } from '@/lib/server/chatStore';
import { NORMALISATION_RULES } from '@/lib/types';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireUser(['CONTROLLER']);
    const shortNames = new Map((await getCompanies()).map((c) => [c.code, c.shortName]));
    const [users, resp, companies, coa, pairs, conns, params, loanMap] = await Promise.all([
      prisma.user.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, email: true, role: true, companyCode: true, active: true, lockedUntil: true, mustChangePw: true } }),
      prisma.uploadResponsibility.findMany(), prisma.company.findMany({ orderBy: { sortOrder: 'asc' } }), prisma.coaMapping.findMany({ orderBy: { account: 'asc' } }),
      prisma.counterPair.findMany(), prisma.erpConnection.findMany({ orderBy: { companyCode: 'asc' } }), getParams(), getLoanMap(),
    ]);
    return Response.json({
      users, resp, coa, pairs, params, loanMap, rules: NORMALISATION_RULES,
      companies: companies.map((c) => ({ ...c, shortName: shortNames.get(c.code) ?? c.country, patterns: JSON.parse(c.patterns), lookalikes: JSON.parse(c.lookalikes) })),
      connections: conns.map(({ secretEnc, ...c }) => ({ ...c, datasets: JSON.parse(c.datasets), secretMasked: secretEnc ? '••••••••••••' : '' })),
    });
  } catch (e) { return apiError(e); }
}

export async function PUT(req: Request) {
  try {
    const u = await requireUser(['CONTROLLER']);
    const { section, data } = await req.json();
    switch (section) {
      case 'user': {
        const d = data as { id?: string; name: string; email: string; role: string; companyCode: string | null; active: boolean };
        if (!d.name || !d.email) throw new HttpError(400, 'Name and email are required');
        if (d.role === 'SPECIALIST' && !d.companyCode) throw new HttpError(400, 'An IC Specialist needs a company');
        const body = { name: d.name, email: d.email.toLowerCase(), role: d.role, companyCode: d.role === 'SPECIALIST' ? d.companyCode : d.companyCode || null, active: d.active };
        if (d.id) {
          const before = await prisma.user.findUnique({ where: { id: d.id } });
          await prisma.user.update({ where: { id: d.id }, data: body });
          await audit(u.email, 'USER_UPDATE', d.email, before && { name: before.name, role: before.role, companyCode: before.companyCode, active: before.active }, body);
        } else {
          // no sign-in: a new user is a profile that can be chosen from the account menu
          await prisma.user.create({ data: { ...body, passwordHash: '' } });
          await audit(u.email, 'USER_CREATE', d.email, undefined, body);
        }
        break;
      }
      case 'responsibility': {
        for (const r of data as { companyCode: string; primaryUserId: string | null; backupUserId: string | null; exceptionOwnerId: string | null }[]) {
          await prisma.uploadResponsibility.upsert({ where: { companyCode: r.companyCode }, create: r, update: r });
        }
        await audit(u.email, 'SETTINGS_CHANGE', 'uploadResponsibility', undefined, data);
        break;
      }
      case 'addCompany': {
        const c = data as AddedCompany;
        const clean: AddedCompany = {
          code: String(c.code ?? '').trim(), name: String(c.name ?? '').trim(), shortName: String(c.shortName ?? '').trim(), country: String(c.country ?? '').trim(),
          currency: String(c.currency ?? '').trim().toUpperCase(), fyVariant: c.fyVariant || 'Calendar (Jan-Dec)',
          tpCode: String(c.tpCode ?? '').trim() || String(c.code ?? '').trim(), icCustomerNo: String(c.icCustomerNo ?? '').trim(), icVendorNo: String(c.icVendorNo ?? '').trim(),
        };
        if (!/^[A-Za-z0-9]{2,10}$/.test(clean.code)) throw new HttpError(400, 'Company code: 2–10 letters or digits');
        if (!clean.name) throw new HttpError(400, 'Enter the company name');
        if (!clean.shortName) throw new HttpError(400, 'Enter a short name, e.g. Germany');
        if (!clean.country) throw new HttpError(400, 'Enter the country');
        if (!/^[A-Z]{3}$/.test(clean.currency)) throw new HttpError(400, 'Local currency: a 3-letter code, e.g. EUR');
        if ((await getCompanies()).some((x) => x.code === clean.code)) throw new HttpError(400, `Company ${clean.code} already exists`);
        await chatStore().setMeta('addedCompanies', [...(await addedCompanies()), clean]);
        await getCompanies(); // adds it to this server's database now
        await audit(u.email, 'COMPANY_ADD', `company ${clean.code}`, undefined, clean);
        break;
      }
      case 'company': {
        const c = data;
        for (const p of Object.values(c.patterns as Record<string, unknown>)) if (typeof p === 'string') { try { new RegExp(p); } catch { throw new HttpError(400, `Invalid regular expression: ${p}`); } }
        const before = await prisma.company.findUnique({ where: { code: c.code } });
        await prisma.company.update({ where: { code: c.code }, data: { name: c.name, country: c.country, currency: c.currency, fyVariant: c.fyVariant, tpCode: c.tpCode, icCustomerNo: c.icCustomerNo, icVendorNo: c.icVendorNo, patterns: JSON.stringify(c.patterns), lookalikes: JSON.stringify(c.lookalikes) } });
        await audit(u.email, 'SETTINGS_CHANGE', `company ${c.code}`, before, c);
        break;
      }
      case 'coa': {
        await prisma.coaMapping.deleteMany();
        await prisma.coaMapping.createMany({ data: (data.coa as { account: string; description: string; category: string }[]).filter((x) => x.account) });
        await prisma.counterPair.deleteMany();
        await prisma.counterPair.createMany({ data: (data.pairs as { receivable: string; payable: string; description: string }[]).filter((x) => x.receivable && x.payable).map(({ receivable, payable, description }) => ({ receivable, payable, description })) });
        await audit(u.email, 'SETTINGS_CHANGE', 'chartOfAccounts', undefined, { accounts: data.coa.length, pairs: data.pairs.length });
        break;
      }
      case 'erp': {
        const c = data;
        const upd: Record<string, unknown> = { systemType: c.systemType, baseUrl: c.baseUrl, client: c.client, authType: c.authType, username: c.username, datasets: JSON.stringify(c.datasets), schedule: c.schedule || null };
        if (c.newSecret) upd.secretEnc = encrypt(c.newSecret);
        await prisma.erpConnection.update({ where: { companyCode: c.companyCode }, data: upd });
        await audit(u.email, 'SETTINGS_CHANGE', `erp ${c.companyCode}`, undefined, { ...upd, secretEnc: c.newSecret ? '(changed)' : '(unchanged)' });
        break;
      }
      case 'params': {
        const before = await getParams();
        await setSetting('recoParams', { ...before, ...data });
        await audit(u.email, 'SETTINGS_CHANGE', 'recoParams', before, data);
        break;
      }
      case 'loanMap': {
        await setSetting('loanMap', data);
        await audit(u.email, 'SETTINGS_CHANGE', 'loanMap', undefined, data);
        break;
      }
      default: throw new HttpError(400, 'Unknown section');
    }
    return Response.json({ ok: true });
  } catch (e) { return apiError(e); }
}

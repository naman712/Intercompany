import { apiError, HttpError, requireUser } from '@/lib/server/auth';
import { analyseBuffer, storeFile } from '@/lib/server/ingest';
import { FIELD_SYNONYMS, REQUIRED_FIELDS } from '@/lib/ingest/detect';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const u = await requireUser(['CONTROLLER', 'SPECIALIST']);
    const form = await req.formData();
    const files = form.getAll('files').filter((f): f is File => typeof f !== 'string');
    if (!files.length) throw new HttpError(400, 'No files received');
    const out = [];
    for (const f of files) {
      if (!/\.(xlsx|xls|csv)$/i.test(f.name)) { out.push({ fileName: f.name, error: 'Unsupported file type (use .xlsx, .xls or .csv)' }); continue; }
      const buf = Buffer.from(await f.arrayBuffer());
      try {
        const { datasets } = await analyseBuffer(f.name, buf);
        const fileId = await storeFile(f.name, buf);
        out.push({
          fileName: f.name, fileId,
          datasets: datasets.map((d) => ({ ...d, preview: d.preview.slice(0, 20), blocked: u.role === 'SPECIALIST' && d.companyCode !== u.companyCode ? `Detected company ${d.companyCode ?? 'unknown'} – you can only load data for ${u.companyCode}` : null })),
        });
      } catch (e) { out.push({ fileName: f.name, error: `Could not read file: ${(e as Error).message}` }); }
    }
    const fields = Object.fromEntries(Object.entries(FIELD_SYNONYMS).map(([t, s]) => [t, Object.keys(s)]));
    return Response.json({ files: out, fields, required: REQUIRED_FIELDS });
  } catch (e) { return apiError(e); }
}

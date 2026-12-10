import { mockSapResponse } from '@/lib/server/mockSap';
export const dynamic = 'force-dynamic';
export async function GET(req: Request, { params }: { params: { cc: string; dataset: string } }) {
  const r = await mockSapResponse(params.cc, params.dataset, new URL(req.url).searchParams, req.headers.get('authorization'));
  return Response.json(r.body, { status: r.status, headers: { 'sap-server': 'mock', 'x-sap-service': params.dataset } });
}

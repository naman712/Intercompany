// AES-256-GCM for ERP secrets at rest; key from ERP_SECRET_KEY (.env, 64 hex chars).
import crypto from 'crypto';
function key(): Buffer {
  const hex = process.env.ERP_SECRET_KEY ?? '';
  if (/^[0-9a-f]{64}$/i.test(hex)) return Buffer.from(hex, 'hex');
  return crypto.createHash('sha256').update(hex || 'ic-reco-demo-fallback-key').digest();
}
export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join('.');
}
export function decrypt(blob: string | null | undefined): string {
  if (!blob) return '';
  const [iv, tag, data] = blob.split('.');
  const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}
export const mask = (s: string) => (s ? '•'.repeat(Math.min(12, s.length)) : '');

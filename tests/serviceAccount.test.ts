import { describe, expect, it, vi } from 'vitest';
vi.mock('../lib/server/db', () => ({ prisma: {} }));
vi.mock('../lib/server/ingest', () => ({ storeFile: async () => 'x' }));
import { serviceAccount } from '../lib/server/chatStore';

// a made-up key in the shape of a downloaded service-account file
const key = '-----BEGIN PRIVATE KEY-----\nAAAA\nBBBB\n-----END PRIVATE KEY-----\n';
const file = JSON.stringify({ type: 'service_account', project_id: 'p1', client_email: 'x@p1.iam.gserviceaccount.com', private_key: key }, null, 2);
const want = { projectId: 'p1', clientEmail: 'x@p1.iam.gserviceaccount.com', privateKey: key };

describe('serviceAccount', () => {
  it('reads the key file as pasted', () => expect(serviceAccount({ FIREBASE_SERVICE_ACCOUNT: file })).toEqual(want));
  it('reads it base64-encoded on one line', () => expect(serviceAccount({ FIREBASE_SERVICE_ACCOUNT: Buffer.from(file).toString('base64') })).toEqual(want));
  it('copes with the private key’s \\n turned into real line breaks', () => {
    const mangled = file.replace(/\\n/g, '\n');
    expect(serviceAccount({ FIREBASE_SERVICE_ACCOUNT: mangled })!.privateKey).toBe(key);
  });
  it('copes with surrounding quotes', () => expect(serviceAccount({ FIREBASE_SERVICE_ACCOUNT: `'${file}'` })).toEqual(want));
  it('reads the three separate variables', () => expect(serviceAccount({ FIREBASE_PROJECT_ID: 'p1', FIREBASE_CLIENT_EMAIL: want.clientEmail, FIREBASE_PRIVATE_KEY: key.replace(/\n/g, '\\n') })).toEqual(want));
  it('explains a broken value', () => expect(() => serviceAccount({ FIREBASE_SERVICE_ACCOUNT: file.slice(0, -5) })).toThrow(/base64-encoded/));
  it('is null when nothing is set', () => expect(serviceAccount({})).toBeNull());
});

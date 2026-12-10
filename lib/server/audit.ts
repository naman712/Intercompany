import { prisma } from './db';
export async function audit(who: string, action: string, entity: string, before?: unknown, after?: unknown) {
  await prisma.auditLog.create({
    data: { who, action, entity, before: before === undefined ? null : JSON.stringify(before), after: after === undefined ? null : JSON.stringify(after) },
  });
}

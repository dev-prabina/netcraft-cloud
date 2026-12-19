import { prisma } from './prisma';

export interface AuditInput {
  userId?: string | null;
  actorId?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  details?: Record<string, unknown> | string;
  ipAddress?: string | null;
}

export async function recordAudit(input: AuditInput): Promise<void> {
  try {
    const detailsStr =
      typeof input.details === 'string'
        ? input.details
        : input.details
          ? JSON.stringify(input.details)
          : null;

    await prisma.auditLog.create({
      data: {
        userId: input.userId ?? null,
        actorId: input.actorId ?? null,
        action: input.action,
        targetType: input.targetType ?? null,
        targetId: input.targetId ?? null,
        details: detailsStr,
        ipAddress: input.ipAddress ?? null,
      },
    });
  } catch (err) {
    console.error('Failed to record audit log:', err);
  }
}

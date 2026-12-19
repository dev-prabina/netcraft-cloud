import { prisma } from './prisma';

export const ATLAS_M0_LIMITS = {
  storageMib: 512,
  transfer7dBytes: 10 * 1024 * 1024 * 1024, // 10 GB
  connections: 500,
  opsPerSec: 100,
} as const;

export const STORAGE_THRESHOLDS_MIB = {
  WARNING: 300,
  HIGH: 350,
  RESTRICT: 375,
  GROWTH_PROTECTION: 400,
} as const;

export type ProtectionMode =
  | 'NORMAL'
  | 'WARNING'
  | 'HIGH'
  | 'RESTRICTED'
  | 'GROWTH_PROTECTION'
  | 'UNAVAILABLE';

export interface DbHealthSnapshot {
  connected: boolean;
  logicalSizeMib: number | null;
  remainingBudgetMib: number | null;
  percentUsed: number | null;
  collections: number | null;
  indexes: number | null;
  objects: number | null;
  protectionMode: ProtectionMode;
  estimatedIncomingBytes: number;
  estimatedOutgoingBytes: number;
  estimatedOpsPerSec: number;
  checkedAt: string;
}

// In-memory application-side traffic & ops counters
let estIncomingBytes = 0;
let estOutgoingBytes = 0;
let opsWindowStart = Date.now();
let opsInWindow = 0;
let cachedHealth: { data: DbHealthSnapshot; expiresAt: number } | null = null;

export function recordDbTraffic(inBytes: number, outBytes: number): void {
  estIncomingBytes += Math.max(0, inBytes);
  estOutgoingBytes += Math.max(0, outBytes);
}

export function checkDbOpsRate(): boolean {
  const now = Date.now();
  if (now - opsWindowStart >= 1000) {
    opsWindowStart = now;
    opsInWindow = 1;
    return true;
  }
  opsInWindow += 1;
  // Conservative target: 50 ops/sec (half of M0's 100 ops/sec limit)
  return opsInWindow <= 50;
}

export function computeProtectionMode(logicalSizeMib: number | null): ProtectionMode {
  if (logicalSizeMib === null) return 'UNAVAILABLE';
  if (logicalSizeMib >= STORAGE_THRESHOLDS_MIB.GROWTH_PROTECTION) return 'GROWTH_PROTECTION';
  if (logicalSizeMib >= STORAGE_THRESHOLDS_MIB.RESTRICT) return 'RESTRICTED';
  if (logicalSizeMib >= STORAGE_THRESHOLDS_MIB.HIGH) return 'HIGH';
  if (logicalSizeMib >= STORAGE_THRESHOLDS_MIB.WARNING) return 'WARNING';
  return 'NORMAL';
}

export async function getDatabaseHealth(forceRefresh = false): Promise<DbHealthSnapshot> {
  const now = Date.now();
  if (!forceRefresh && cachedHealth && now < cachedHealth.expiresAt) {
    return cachedHealth.data;
  }

  try {
    const stats = (await prisma.$runCommandRaw({
      dbStats: 1,
      scale: 1048576, // MiB
    })) as Record<string, unknown>;

    const dataSize = typeof stats.dataSize === 'number' ? stats.dataSize : 0;
    const indexSize = typeof stats.indexSize === 'number' ? stats.indexSize : 0;
    const logicalSizeMib = Number((dataSize + indexSize).toFixed(2));
    const remainingBudgetMib = Number(
      Math.max(0, ATLAS_M0_LIMITS.storageMib - logicalSizeMib).toFixed(2)
    );
    const percentUsed = Number(((logicalSizeMib / ATLAS_M0_LIMITS.storageMib) * 100).toFixed(1));

    const snapshot: DbHealthSnapshot = {
      connected: true,
      logicalSizeMib,
      remainingBudgetMib,
      percentUsed,
      collections: typeof stats.collections === 'number' ? stats.collections : null,
      indexes: typeof stats.indexes === 'number' ? stats.indexes : null,
      objects: typeof stats.objects === 'number' ? stats.objects : null,
      protectionMode: computeProtectionMode(logicalSizeMib),
      estimatedIncomingBytes: estIncomingBytes,
      estimatedOutgoingBytes: estOutgoingBytes,
      estimatedOpsPerSec: opsInWindow,
      checkedAt: new Date().toISOString(),
    };

    cachedHealth = { data: snapshot, expiresAt: now + 60_000 };
    return snapshot;
  } catch {
    return {
      connected: false,
      logicalSizeMib: null,
      remainingBudgetMib: null,
      percentUsed: null,
      collections: null,
      indexes: null,
      objects: null,
      protectionMode: 'UNAVAILABLE',
      estimatedIncomingBytes: estIncomingBytes,
      estimatedOutgoingBytes: estOutgoingBytes,
      estimatedOpsPerSec: opsInWindow,
      checkedAt: new Date().toISOString(),
    };
  }
}

export async function assertDatabaseWriteAllowed(
  isEssentialAuthOrDelete = false
): Promise<{ allowed: boolean; reason?: string }> {
  if (isEssentialAuthOrDelete) return { allowed: true };
  const health = await getDatabaseHealth();
  if (health.protectionMode === 'GROWTH_PROTECTION') {
    return {
      allowed: false,
      reason:
        'Database growth-protection mode active (>= 400 MiB of 512 MiB Atlas M0 limit). Delete old data before adding new records.',
    };
  }
  return { allowed: true };
}

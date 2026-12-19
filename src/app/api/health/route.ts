import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export async function GET() {
  try {
    await prisma.$runCommandRaw({ ping: 1 });
    return NextResponse.json({
      status: 'ok',
      database: 'connected',
      provider: 'mongodb',
      timestamp: new Date().toISOString(),
    });
  } catch {
    return NextResponse.json(
      {
        status: 'error',
        database: 'disconnected',
        provider: 'mongodb',
        timestamp: new Date().toISOString(),
      },
      { status: 503 }
    );
  }
}

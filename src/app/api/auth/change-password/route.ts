import { NextResponse } from 'next/server';

export async function POST() {
  return NextResponse.json(
    {
      error:
        'Self-service password changes are disabled. Contact your administrator to reset user credentials.',
    },
    { status: 403 }
  );
}

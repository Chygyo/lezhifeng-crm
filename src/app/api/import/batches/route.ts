import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { listImportBatches } from '@/lib/commercial-service';
import { handleApiError } from '@/lib/http';

export async function GET() {
  try {
    const user = await requireUser();
    const batches = await listImportBatches(user);
    return NextResponse.json({ batches });
  } catch (err) {
    return handleApiError(err);
  }
}

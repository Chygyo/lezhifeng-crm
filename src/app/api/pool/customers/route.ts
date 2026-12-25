import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { listPoolCustomers } from '@/lib/crm-service';
import { checkRateLimit } from '@/lib/rate-limit';
import { handleApiError } from '@/lib/http';

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    checkRateLimit(`pool_list:${user.id}`);
    const { searchParams } = new URL(req.url);
    const hasPhoneRaw = searchParams.get('has_phone');
    const data = await listPoolCustomers(user, {
      pool_id: searchParams.get('pool_id') || null,
      keyword: searchParams.get('keyword') || undefined,
      province: searchParams.get('province') || undefined,
      city: searchParams.get('city') || undefined,
      district: searchParams.get('district') || undefined,
      entity_type: searchParams.get('entity_type') || undefined,
      intended_products: searchParams.getAll('intended_products').filter(Boolean),
      tier: searchParams.get('tier') || undefined,
      tags: searchParams.getAll('tags').filter(Boolean),
      lead_source: searchParams.get('lead_source') || undefined,
      import_batch_id: searchParams.get('import_batch_id') || undefined,
      has_phone: hasPhoneRaw === 'true' ? true : hasPhoneRaw === 'false' ? false : null,
      include_claimed: searchParams.get('include_claimed') === 'true',
      created_from: searchParams.get('created_from') || undefined,
      created_to: searchParams.get('created_to') || undefined,
      page: Number(searchParams.get('page') || 1),
      page_size: Number(searchParams.get('page_size') || 20),
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

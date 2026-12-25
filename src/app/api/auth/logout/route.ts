import { NextResponse } from 'next/server';
import { DEMO_USER_COOKIE, SESSION_COOKIE_NAME } from '@/lib/auth';
import { createSupabaseServerClient, isLocalPostgresConfigured, isSupabaseCloudConfigured } from '@/lib/supabase/server';
import { handleApiError } from '@/lib/http';

export async function POST() {
  try {
    if (isSupabaseCloudConfigured() && !isLocalPostgresConfigured()) {
      const supabase = await createSupabaseServerClient();
      await supabase.auth.signOut();
    }
    const res = NextResponse.json({ ok: true });
    res.cookies.delete(SESSION_COOKIE_NAME);
    res.cookies.delete(DEMO_USER_COOKIE);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}

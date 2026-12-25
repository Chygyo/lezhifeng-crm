import { NextResponse } from 'next/server';
import { getCurrentUser, isDemoSwitchEnabled, listAllUsers } from '@/lib/auth';
import { getVerifyCodeChannel } from '@/lib/auth-security';
import { getDbMode } from '@/lib/supabase/server';
import { handleApiError } from '@/lib/http';

export async function GET() {
  try {
    const user = await getCurrentUser();
    const mode = getDbMode();
    const demo_switch_enabled = isDemoSwitchEnabled();
    const demo_users = demo_switch_enabled ? await listAllUsers() : [];
    const verify_code_channel = getVerifyCodeChannel();
    return NextResponse.json({
      mode,
      user,
      demo_switch_enabled,
      demo_users,
      verify_code_channel,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

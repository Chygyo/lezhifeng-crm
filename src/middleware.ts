import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/session-token';

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // 放行 API（由各 route handler 的 requireUser() 返回规范 401）、静态资源
  if (pathname.startsWith('/api/') || pathname.startsWith('/_next/') || pathname === '/favicon.ico') {
    return NextResponse.next();
  }

  let response = NextResponse.next({ request });

  // 1. 检查统一的 HMAC-SHA256 登录会话 Cookie（本地模式 & Supabase 模式通用）
  const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  let isAuthenticated = Boolean(await verifySessionToken(sessionToken));

  // 2. Supabase 模式下同时刷新/兼容原有 Supabase Auth Session
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!isAuthenticated && url && key) {
    const supabase = createServerClient(url, key, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: Array<{ name: string; value: string; options: CookieOptions }>) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    });
    const {
      data: { user },
    } = await supabase.auth.getUser();
    isAuthenticated = Boolean(user);
  }

  // 3. 仅在显式开启 ENABLE_DEMO_SWITCH=true 且为本地模式时放行演示 Cookie
  if (!isAuthenticated && !url && process.env.ENABLE_DEMO_SWITCH === 'true') {
    if (request.cookies.get('lzf_demo_uid')?.value) {
      isAuthenticated = true;
    }
  }

  if (!isAuthenticated && pathname !== '/login') {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = '/login';
    const nextPath = `${pathname}${search || ''}`;
    if (nextPath && nextPath !== '/') {
      loginUrl.searchParams.set('next', nextPath);
    }
    return NextResponse.redirect(loginUrl);
  }

  if (isAuthenticated && pathname === '/login') {
    const homeUrl = request.nextUrl.clone();
    homeUrl.pathname = '/';
    homeUrl.search = '';
    return NextResponse.redirect(homeUrl);
  }

  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};

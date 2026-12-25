import { NextResponse } from 'next/server';
import { z } from 'zod';
import { HttpError, requireUser } from '@/lib/auth';
import { testAiConnection } from '@/lib/ai-provider';
import { handleApiError } from '@/lib/http';

const TestSchema = z.object({
  provider_type: z.enum(['gemini', 'openai_compatible', 'custom_http']).optional(),
  base_url: z.string().max(300).nullable().optional(),
  api_key: z.string().max(500).nullable().optional(),
  model: z.string().max(120).optional(),
  timeout_ms: z.number().int().min(3000).max(30000).optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    if (!['boss', 'admin'].includes(user.role)) {
      throw new HttpError(403, 'FORBIDDEN', '仅管理员可测试 AI 模型连通性');
    }
    const body = TestSchema.parse(await req.json().catch(() => ({})));
    const result = await testAiConnection(body);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}

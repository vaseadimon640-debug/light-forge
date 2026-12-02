import { guardAiRequest } from '../../../../../server/ai-guard.ts';
import { geminiService } from '../../../../../server/gemini-client.ts';
import { limitBody, RequestProblem } from '../../../../../server/request-body.ts';

export const runtime = 'nodejs';

const headers = { 'Cache-Control': 'no-store' };

export async function POST(request: Request): Promise<Response> {
  const refused = guardAiRequest(request);
  if (refused) return refused;

  let modelOverride: string | undefined;
  const mediaType = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (mediaType === 'application/json' && request.body) {
    try {
      const body = JSON.parse(new TextDecoder().decode(await limitBody(request, 4 * 1024))) as { model?: unknown };
      if (typeof body?.model === 'string' && body.model.trim()) {
        modelOverride = body.model.trim().slice(0, 80);
      }
    } catch (error) {
      if (error instanceof RequestProblem && error.status === 413) {
        return Response.json({ error: 'invalid_input', message: error.message }, { status: 413, headers });
      }
      // Ignore an empty or malformed optional body
    }
  }

  const result = await geminiService.testConnection(request.signal, { modelOverride });
  return Response.json(result, { status: 200, headers });
}

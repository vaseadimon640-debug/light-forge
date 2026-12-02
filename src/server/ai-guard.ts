import { hasAiConsent } from '../ai/gemini-contract.ts';

const headers = { 'Cache-Control': 'no-store' };

/**
 * Shared guard for every route that calls an external AI provider: same-site requests only, and
 * only with the explicit consent header sent by a user action. Returns a response to send back,
 * or `null` when the request may proceed.
 */
export function guardAiRequest(request: Request): Response | null {
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    return Response.json(
      { error: 'invalid_input', message: 'Cross-site requests are not allowed.' },
      { status: 403, headers },
    );
  }
  if (!hasAiConsent(request)) {
    return Response.json(
      {
        error: 'invalid_input',
        message: 'Запрос к внешнему AI выполняется только по явному действию пользователя (нет согласия в запросе).',
      },
      { status: 428, headers },
    );
  }
  return null;
}

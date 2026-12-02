import { buildQuickRfq, quickRfqRequestSchema, textQuickRfq } from '../../../../rfq/quick.ts';
import { createRfqRoute, safeFileCode } from '../../../../server/rfq-route.ts';

export const runtime = 'nodejs';

export const POST = createRfqRoute({
  schema: quickRfqRequestSchema,
  build: buildQuickRfq,
  text: textQuickRfq,
  filename: (input, language) => `${safeFileCode(input.project)}-quick-rfq-${language}.pdf`,
});

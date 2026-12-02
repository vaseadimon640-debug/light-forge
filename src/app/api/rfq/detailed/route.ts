import { buildDetailedRfq, detailedRfqRequestSchema, textDetailedRfq } from '../../../../rfq/detailed.ts';
import { createRfqRoute, safeFileCode } from '../../../../server/rfq-route.ts';

export const runtime = 'nodejs';

export const POST = createRfqRoute({
  schema: detailedRfqRequestSchema,
  build: buildDetailedRfq,
  text: textDetailedRfq,
  filename: (input, language) =>
    `${safeFileCode(input.project)}-detailed-rfq${input.revision ? `-v${input.revision}` : ''}-${language}.pdf`,
});

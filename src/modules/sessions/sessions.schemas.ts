import { z } from 'zod';
import { uuidSchema } from '../../shared/schemas/index.js';

export const sessionIdParamsSchema = z.object({
  id: uuidSchema,
});

export type SessionIdParams = z.infer<typeof sessionIdParamsSchema>;

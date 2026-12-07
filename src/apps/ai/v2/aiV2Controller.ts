import type { RequestHandler } from 'express';
import { sendAiV2Error } from './aiV2Error';

// TASK-V2-03 scaffold: no Model/Service/SDK imports, no DB access or fake success.
// Replace in TASK-V2-04 (reads), TASK-V2-05 (first turn), TASK-V2-07 (additional turn).
export const aiV2NotImplemented: RequestHandler = (req, res) => {
  sendAiV2Error(res, 501, 'NOT_IMPLEMENTED', req.method === 'POST' ? 'not_saved' : undefined);
};

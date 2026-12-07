import type { RequestHandler } from 'express';
import { sendAiV2Error } from './aiV2Error';
import { selectConversations, selectConversationHistory } from './aiV2Model';

export const aiV2ListConversations: RequestHandler = async (_req, res) => {
  try {
    const items = await selectConversations();
    res.status(200).json({ success: true, items });
  } catch {
    sendAiV2Error(res, 503, 'CONVERSATIONS_UNAVAILABLE');
  }
};

export const aiV2ListTurns: RequestHandler = async (_req, res) => {
  try {
    const history = await selectConversationHistory(res.locals.conversationId as string);
    if (history === null) { sendAiV2Error(res, 404, 'CONVERSATION_NOT_FOUND'); return; }
    res.status(200).json({ success: true, ...history });
  } catch {
    sendAiV2Error(res, 503, 'HISTORY_UNAVAILABLE');
  }
};

// POST remains a scaffold: no generation or saving before TASK-V2-05/07.
export const aiV2NotImplemented: RequestHandler = (req, res) => {
  sendAiV2Error(res, 501, 'NOT_IMPLEMENTED', req.method === 'POST' ? 'not_saved' : undefined);
};

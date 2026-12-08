import { aiV2AuditContext } from './aiV2Audit';
import express, { Router } from 'express';
import { aiV2ListConversations, aiV2ListTurns, createInitialConversationHandler } from './aiV2Controller';
import type { InitialConversationDependencies } from './aiV2Controller';
import { createAdditionalConversationHandler } from './aiV2Controller';
import type { AdditionalConversationDependencies } from './aiV2Controller';
import { aiV2FinalErrorHandler, sendAiV2Error } from './aiV2Error';
import { aiV2RequestContext, aiV2DemoGate, aiV2EncodingGuard, aiV2ContentTypeGuard } from './aiV2Middleware';
import { aiV2ValidateId, aiV2ValidatePrompt } from './aiV2Validation';

export function createAiV2Router(initialDependencies: Partial<InitialConversationDependencies> = {}, additionalDependencies: Partial<AdditionalConversationDependencies> = {}) {
  const aiV2Router = Router();
  aiV2Router.use(aiV2RequestContext);
  aiV2Router.use(aiV2AuditContext);
  aiV2Router.use(aiV2DemoGate);
  aiV2Router.use(aiV2EncodingGuard);
  aiV2Router.use(aiV2ContentTypeGuard);
  const json = express.json({ limit: 16384, strict: true, inflate: false });
  aiV2Router.use((req, res, next) => req.method === 'POST' ? json(req, res, next) : next());

  aiV2Router.get('/conversations', aiV2ListConversations);
  aiV2Router.post('/conversations', aiV2ValidatePrompt, createInitialConversationHandler(initialDependencies));
  aiV2Router.get('/conversations/:id/turns', aiV2ValidateId, aiV2ListTurns);
  aiV2Router.post('/conversations/:id/turns', aiV2ValidateId, aiV2ValidatePrompt, createAdditionalConversationHandler(additionalDependencies));
  aiV2Router.use((_req, res) => sendAiV2Error(res, 404, 'NOT_FOUND'));
  aiV2Router.use(aiV2FinalErrorHandler);
  return aiV2Router;
}

export const aiV2Router = createAiV2Router();

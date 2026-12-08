import { auditOperation } from './aiV2Audit';
import type { GoogleGenAI } from '@google/genai';
import { AiV2GenerationError, isPersistableAnswer } from './aiV2Service';
import type { AiV2Generator } from './aiV2Service';

export const V2_GEMINI = { model: 'gemini-3.5-flash-lite', inputBytes: 32768, inputTokens: 8192, outputTokens: 1024 } as const;
export class AiV2BudgetError extends Error {
  constructor(public readonly kind: 'input' | 'output') { super(kind); }
}

// Runtime SDK loading and credentials stay behind the gate and validated API call.
export async function createV2GeminiClient(): Promise<Pick<GoogleGenAI, 'models'>> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey?.trim()) throw new AiV2GenerationError('unavailable');
  const { GoogleGenAI } = await import('@google/genai');
  return new GoogleGenAI({ apiKey, vertexai: false, httpOptions: { retryOptions: { attempts: 1 } } });
}

export function createGeminiV2Generator(getClient = createV2GeminiClient): AiV2Generator {
  return async (contents, options) => {
    const abort = new AbortController();
    const onAbort = () => abort.abort();
    const started = performance.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (options.signal.aborted || options.timeoutMs <= 0) throw new AiV2GenerationError('timeout');
      if (Buffer.byteLength(JSON.stringify(contents), 'utf8') > V2_GEMINI.inputBytes) throw new AiV2BudgetError('input');
      options.signal.addEventListener('abort', onAbort, { once: true });
      const deadline = new Promise<never>((_resolve, reject) => {
        const fail = () => { reject(new AiV2GenerationError('timeout')); abort.abort(); };
        abort.signal.addEventListener('abort', () => reject(new AiV2GenerationError('timeout')), { once: true });
        timer = setTimeout(fail, options.timeoutMs);
      });
      const work = async () => {
        const client = await getClient();
        const remaining = () => {
          const ms = options.timeoutMs - (performance.now() - started);
          if (abort.signal.aborted || ms <= 0) throw new AiV2GenerationError('timeout');
          return Math.max(1, Math.floor(ms));
        };
        await auditOperation('ai.countTokens');
        const counted = await client.models.countTokens({ model: V2_GEMINI.model, contents,
          config: { abortSignal: abort.signal, httpOptions: { timeout: remaining(), retryOptions: { attempts: 1 } } } });
        remaining();
        if (!Number.isSafeInteger(counted.totalTokens) || counted.totalTokens! < 0) throw new AiV2GenerationError('unavailable');
        if (counted.totalTokens! > V2_GEMINI.inputTokens) throw new AiV2BudgetError('input');
        await auditOperation('ai.generateContent');
        const response = await client.models.generateContent({ model: V2_GEMINI.model, contents,
          config: { abortSignal: abort.signal, httpOptions: { timeout: remaining(), retryOptions: { attempts: 1 } },
            automaticContinuation: false, candidateCount: 1, maxOutputTokens: V2_GEMINI.outputTokens } });
        remaining();
        const candidates = response.candidates;
        const finish = candidates?.[0]?.finishReason;
        if (finish === 'MAX_TOKENS' || finish === 'CONTINUATION' || candidates?.[0]?.continuationToken) throw new AiV2BudgetError('output');
        if (candidates?.length !== 1 || finish !== 'STOP' || response.promptFeedback?.blockReason) throw new AiV2GenerationError('unavailable');
        const parts = candidates[0].content?.parts;
        if (!parts?.length || parts.some(part => !part.thought && (typeof part.text !== 'string' || part.functionCall || part.inlineData))) throw new AiV2GenerationError('unavailable');
        const answer = parts.filter(part => !part.thought).map(part => part.text ?? '').join('');
        if (!isPersistableAnswer(answer)) throw new AiV2GenerationError('unavailable');
        return answer.trim();
      };
      return await Promise.race([deadline, work()]);
    } catch (error: unknown) {
      if (error instanceof AiV2BudgetError || error instanceof AiV2GenerationError) throw error;
      const status = typeof error === 'object' && error !== null && 'status' in error ? error.status : undefined;
      const name = typeof error === 'object' && error !== null && 'name' in error ? error.name : undefined;
      throw new AiV2GenerationError(abort.signal.aborted || status === 408 || status === 504 || name === 'AbortError' || name === 'TimeoutError' ? 'timeout' : 'unavailable');
    } finally { clearTimeout(timer); options.signal.removeEventListener('abort', onAbort); }
  };
}

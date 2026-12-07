export interface AiV2Content {
  role: 'user' | 'model';
  parts: { text: string }[];
}
export type AiV2Generator = (contents: AiV2Content[], options: { signal: AbortSignal; timeoutMs: number }) => Promise<string>;

export class AiV2GenerationError extends Error {
  constructor(public readonly kind: 'unavailable' | 'timeout') { super(kind); }
}
export class AiV2RequestDeadlineError extends Error {}

// Fail closed until TASK-V2-08. No SDK, credentials or network here.
// Tests supply a generator through the server-side router factory only.
export const generateAiV2Answer: AiV2Generator = async () => {
  throw new AiV2GenerationError('unavailable');
};

export function initialContents(prompt: string): AiV2Content[] {
  return [{ role: 'user', parts: [{ text: prompt }] }];
}

export function conversationTitle(prompt: string): string {
  return Array.from(prompt.replace(/\s+/gu, ' ')).slice(0, 40).join('');
}

export function isPersistableAnswer(answer: unknown): answer is string {
  return typeof answer === 'string' && answer.trim().length > 0
    && Array.from(answer).every(character => {
      const code = character.codePointAt(0)!;
      return code !== 0 && (code < 0xD800 || code > 0xDFFF);
    });
}

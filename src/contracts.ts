export type ToolSpec = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};
export type ToolCall = { id: string; name: string; args: unknown };
export type ModelReply = {
  model: string;
  usage: { input: number; output: number; cached?: number };
  calls: ToolCall[];
  text: string;
};
// Only keep accounting data from a clipped response. Partial JSON must never
// enter the roster or appear in an error, a log or an exported span.
export class OutputLimit extends Error {
  constructor(readonly model: string, readonly usage: ModelReply['usage']) {
    super('Claude reached its output limit. No partial roster was accepted. Select a shorter excerpt.');
  }
}
export type Turn = { reply: ModelReply; outputs: string[] };
export type ModelRequest = {
  instructions: string;
  input: string;
  tools: ToolSpec[];
  history: Turn[];
  outputSchema: Record<string, unknown>;
  /** Ends the call when nobody waits for the answer any more. */
  signal?: AbortSignal;
};
export type Provider = {
  name: 'openai' | 'ollama' | 'anthropic';
  model: string;
  complete(req: ModelRequest): Promise<ModelReply>;
};

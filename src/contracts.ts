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
export type Turn = { reply: ModelReply; outputs: string[] };
export type ModelRequest = {
  instructions: string;
  input: string;
  tools: ToolSpec[];
  history: Turn[];
  outputSchema: Record<string, unknown>;
};
export type Provider = {
  name: 'openai' | 'ollama' | 'anthropic';
  model: string;
  complete(req: ModelRequest): Promise<ModelReply>;
};

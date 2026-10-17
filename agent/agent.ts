import { defineAgent } from 'eve';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
const fireworks = createOpenAICompatible({
  name: 'fireworks',
  baseURL: 'https://api.fireworks.ai/inference/v1',
  apiKey: process.env.FIREWORKS_API_KEY,
  includeUsage: true,
});
export default defineAgent({
  model: fireworks(process.env.FIREWORKS_MODEL || 'configure-FIREWORKS_MODEL'),
  modelContextWindowTokens: 32000,
  defaultTools: false,
});

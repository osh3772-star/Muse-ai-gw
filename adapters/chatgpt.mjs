// chatgpt.mjs — adapter #2 (SKELETON).
//
// Until the five phases are implemented this adapter exists so the
// provider is addressable and fails honestly with unsupported_yet
// instead of being mistaken for working.
//
// Expected surface (to verify live before implementing):
//   app: https://chatgpt.com/
//   editor: #prompt-textarea (contenteditable)
//   model picker: button[data-testid="model-switcher"] / header model label
//   send: button[data-testid="send-button"]
//   stop: button[data-testid="stop-button"]
//   responses: [data-message-author-role="assistant"]

import { GwError } from '../lib/contract.mjs';

export const chatgpt = {
  id: 'chatgpt',
  state: 'skeleton',
  async checkAuth() { throw new GwError('unsupported_yet', 'adapter_skeleton'); },
  async ensureModelAndReasoning() { throw new GwError('unsupported_yet', 'adapter_skeleton'); },
  async submitPrompt() { throw new GwError('unsupported_yet', 'adapter_skeleton'); },
  async waitForCompletion() { throw new GwError('unsupported_yet', 'adapter_skeleton'); },
  async extractMarkdown() { throw new GwError('unsupported_yet', 'adapter_skeleton'); },
};

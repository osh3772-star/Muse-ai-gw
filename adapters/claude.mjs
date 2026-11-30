// claude.mjs — adapter #3 (SKELETON).
//
// Until the five phases are implemented this adapter exists so the
// provider is addressable and fails honestly with unsupported_yet
// instead of being mistaken for working.
//
// Expected surface (to verify live before implementing):
//   app: https://claude.ai/ (note: distinct from muse.ai agent chats)
//   editor: div[contenteditable="true"].ProseMirror
//   model picker: button[data-testid="model-selector"]
//   responses: .font-claude-response / [data-testid="assistant-message"]

import { GwError } from '../lib/contract.mjs';

export const claude = {
  id: 'claude',
  state: 'skeleton',
  async checkAuth() { throw new GwError('unsupported_yet', 'adapter_skeleton'); },
  async ensureModelAndReasoning() { throw new GwError('unsupported_yet', 'adapter_skeleton'); },
  async submitPrompt() { throw new GwError('unsupported_yet', 'adapter_skeleton'); },
  async waitForCompletion() { throw new GwError('unsupported_yet', 'adapter_skeleton'); },
  async extractMarkdown() { throw new GwError('unsupported_yet', 'adapter_skeleton'); },
};

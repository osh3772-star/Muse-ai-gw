// index.mjs — provider registry.

import { gemini } from './gemini.mjs';
import { chatgpt } from './chatgpt.mjs';
import { claude } from './claude.mjs';

export const PROVIDERS = { gemini, chatgpt, claude };

export function getProvider(id) {
  return PROVIDERS[id] || null;
}

export function listProviders() {
  return Object.values(PROVIDERS).map(p => ({ id: p.id, state: p.state }));
}

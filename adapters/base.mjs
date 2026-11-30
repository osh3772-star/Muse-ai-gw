// base.mjs — the standard adapter shape and shared ask() runner.
//
// An adapter implements five phases against a provider's web app:
//   checkAuth -> ensureModelAndReasoning -> submitPrompt
//   -> waitForCompletion -> extractMarkdown
// The runner times the whole ask and stamps provider/model/reasoning onto
// any GwError so the CLI verdict line is complete even on failure.

import { GwError } from '../lib/contract.mjs';

export async function runAsk(adapter, ctx) {
  const started = Date.now();
  try {
    await adapter.checkAuth(ctx);
    const mode = await adapter.ensureModelAndReasoning(ctx);
    const submitted = await adapter.submitPrompt(ctx);
    const done = await adapter.waitForCompletion(ctx, submitted);
    const md = await adapter.extractMarkdown(ctx, done);
    if (!md || !md.trim()) throw new GwError('empty_response', 'empty_response');
    return {
      status: 'ok',
      provider: adapter.id,
      model: ctx.want.model,
      reasoning: ctx.want.reasoning,
      ms: Date.now() - started,
      mode: mode.describe,
      attempts: mode.attempts,
      turns: done.turns,
      chars: md.length,
      body: md,
      warnings: ctx.warnings,
      detail: { consent: mode.consent || null },
    };
  } catch (e) {
    if (e instanceof GwError) {
      e.detail = { provider: adapter.id, model: ctx.want.model, reasoning: ctx.want.reasoning, ms: Date.now() - started, ...(e.detail || {}) };
      throw e;
    }
    throw new GwError('internal_error', 'unclassified', { provider: adapter.id, cause: String(e && e.message || e) });
  }
}

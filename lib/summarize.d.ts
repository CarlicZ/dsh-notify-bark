/**
 * Model-backed notification summarization.
 *
 * The deployed plugin deliberately has no model picker: every summary uses the
 * Host's current default model (`ctx.agentDefaultModel.currentSelection()`),
 * exactly the route a fresh session would use. The call is a hand-built
 * one-shot request through `ctx.llm`, so it needs no Agent, Session, or
 * transcript — the notification pipeline can run from the `session/event`
 * firehose without touching the session log.
 *
 * When the `generateTitle` setting is on, the same call also returns the
 * notification title (a JSON object with `title` and `content`); otherwise it
 * only returns the body and the caller keeps the deterministic workspace-name
 * title. Failure is always soft: a missing `llm` service, an unconfigured
 * route, a timeout, or an empty/error finish resolves `undefined`, and the
 * caller falls back to its deterministic copy. Notifications are never blocked
 * or lost because the model call failed.
 * @module dsh-notify-bark/summarize
 */
import type { Context } from '@deepseek-ai/cordis';
/** End-to-end bound for one summary request, in milliseconds. */
export declare const SUMMARY_TIMEOUT_MS = 8000;
/** Input material bound, so a long assistant reply cannot balloon the request. */
export declare const SUMMARY_MAX_INPUT_CHARS = 4000;
/** Output-token cap; a title plus a 50-character body needs far less than this. */
export declare const SUMMARY_MAX_TOKENS = 256;
/** Sampling temperature for the one-shot summary. */
export declare const SUMMARY_TEMPERATURE = 0.3;
/** One material payload and the budgets its answer must satisfy. */
export interface SummaryRequest {
    /** JSON-serialized event material (already minimized by the caller). */
    material: string;
    /** Maximum body characters the answer may use. */
    contentLimit: number;
    /** When set, also ask for a title within this budget (opt-in). */
    titleLimit?: number;
}
/** One parsed answer; either field may be absent when the model skipped it. */
export interface SummaryResult {
    /** Model-generated title, already normalized and clipped. */
    title?: string;
    /** Model-generated body, already normalized and clipped. */
    content?: string;
}
/**
 * System instruction for the summarizer. Kept here (not in the customer-facing
 * locales) because it is a model contract, not UI copy.
 * @param contentLimit - body character budget.
 * @param titleLimit - title character budget; when present the answer is JSON.
 * @returns the system prompt.
 */
export declare function summarySystemPrompt(contentLimit: number, titleLimit?: number): string;
/**
 * Clean one model answer into a single-line notification body.
 * @param text - raw model text.
 * @param limit - body character budget.
 * @returns normalized text within the budget (possibly empty).
 */
export declare function normalizeSummary(text: string, limit: number): string;
/**
 * Clean one model answer into a single-line notification title.
 * Titles drop a leading label, wrapping quotes, and trailing punctuation.
 * @param text - raw model text.
 * @param limit - title character budget.
 * @returns normalized title within the budget (possibly empty).
 */
export declare function normalizeTitle(text: string, limit: number): string;
/**
 * Parse one model answer into a title and/or content.
 * @param text - raw model text.
 * @param request - budgets (and whether a title was requested).
 * @returns the parsed result, or undefined when no usable content remains.
 */
export declare function parseSummaryAnswer(text: string, request: SummaryRequest): SummaryResult | undefined;
/**
 * Ask the current default model for a short notification title/body.
 * @param ctx - Host context exposing `llm` and `agentDefaultModel`.
 * @param request - material payload and budgets.
 * @param signal - caller cancellation (plugin unload, pipeline deadline).
 * @returns the normalized answer, or undefined when no usable answer exists.
 */
export declare function summarizeNotification(ctx: Context, request: SummaryRequest, signal?: AbortSignal): Promise<SummaryResult | undefined>;
//# sourceMappingURL=summarize.d.ts.map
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

import type { Context } from '@deepseek-ai/cordis'
// Type-only: pulls the `ctx.llm` service merge from dsh-llm.
import type {} from '@deepseek-ai/dsh-llm'
// Type-only: pulls the `ctx.agentDefaultModel` service merge.
import type {} from '@deepseek-ai/dsh-agent-default-model'
import { clipChars, collapseWhitespace } from './text.ts'

/** End-to-end bound for one summary request, in milliseconds. */
export const SUMMARY_TIMEOUT_MS = 8000

/** Input material bound, so a long assistant reply cannot balloon the request. */
export const SUMMARY_MAX_INPUT_CHARS = 4000

/** Output-token cap; a title plus a 50-character body needs far less than this. */
export const SUMMARY_MAX_TOKENS = 256

/** Sampling temperature for the one-shot summary. */
export const SUMMARY_TEMPERATURE = 0.3

/** One material payload and the budgets its answer must satisfy. */
export interface SummaryRequest {
  /** JSON-serialized event material (already minimized by the caller). */
  material: string
  /** Maximum body characters the answer may use. */
  contentLimit: number
  /** When set, also ask for a title within this budget (opt-in). */
  titleLimit?: number
}

/** One parsed answer; either field may be absent when the model skipped it. */
export interface SummaryResult {
  /** Model-generated title, already normalized and clipped. */
  title?: string
  /** Model-generated body, already normalized and clipped. */
  content?: string
}

/**
 * System instruction for the summarizer. Kept here (not in the customer-facing
 * locales) because it is a model contract, not UI copy.
 * @param contentLimit - body character budget.
 * @param titleLimit - title character budget; when present the answer is JSON.
 * @returns the system prompt.
 */
export function summarySystemPrompt(contentLimit: number, titleLimit?: number): string {
  if (titleLimit === undefined) {
    return [
      '你是 DeepSeek Harness 的手机推送文案助手。根据给定的事件素材，写一条简体中文推送正文。',
      '只输出一行纯文本：不要 Markdown、代码块、引号、前缀、解释，也不要换行。',
      `正文不超过 ${contentLimit} 个字符（按用户感知的字符计：中文、英文字母、emoji 都算 1 个）。`,
      '先点明发生了什么（例如：任务完成、执行失败、等待授权、等待回答、计划待确认），再说明关键对象或原因。',
      '素材不足时按已有信息简短概括，不要编造素材里没有的命令、路径或结论。',
      '命令或路径太长时只保留最有辨识度的片段。',
    ].join('\n')
  }
  return [
    '你是 DeepSeek Harness 的手机推送文案助手。根据给定的事件素材，输出一个 JSON 对象，且只输出 JSON（不要代码块、不要解释）：',
    '{"title":"…","content":"…"}',
    `title 不超过 ${titleLimit} 个字符：点明事项（如“修复 Bark 设置页”），不要引号、不要结尾标点。`,
    `content 不超过 ${contentLimit} 个字符：先点明发生了什么（任务完成、执行失败、等待授权、等待回答、计划待确认等），再说明关键对象或原因。`,
    'title 和 content 都用简体中文，各自单行，不要换行。',
    '素材不足时按已有信息简短概括，不要编造素材里没有的命令、路径或结论；命令或路径太长时只保留最有辨识度的片段。',
  ].join('\n')
}

/**
 * Clean one model answer into a single-line notification body.
 * @param text - raw model text.
 * @param limit - body character budget.
 * @returns normalized text within the budget (possibly empty).
 */
export function normalizeSummary(text: string, limit: number): string {
  const firstLine = firstContentLine(text)
  const unquoted = firstLine.replace(/^[`"'“”‘’]+|[`"'“”‘’]+$/gu, '')
  return clipChars(collapseWhitespace(unquoted), limit)
}

/**
 * Clean one model answer into a single-line notification title.
 * Titles drop a leading label, wrapping quotes, and trailing punctuation.
 * @param text - raw model text.
 * @param limit - title character budget.
 * @returns normalized title within the budget (possibly empty).
 */
export function normalizeTitle(text: string, limit: number): string {
  let value = stripFences(text).trim()
  value = value.replace(/^(?:标题|title)\s*[:：]\s*/iu, '')
  const firstLine = value.split(/\r?\n/u).map((line) => line.trim()).find((line) => line.length > 0) ?? ''
  const cleaned = firstLine
    .replace(/^[`"'“”‘’]+|[`"'“”‘’]+$/gu, '')
    .replace(/[\s.。!！?？:：;；,，、]+$/u, '')
  return clipChars(collapseWhitespace(cleaned), limit)
}

/** Remove a wrapping fenced block, if the model added one. */
function stripFences(text: string): string {
  return text.trim().replace(/^```[A-Za-z0-9_-]*\s*/u, '').replace(/\s*```$/u, '')
}

/** First non-empty line with a leading answer label removed. */
function firstContentLine(text: string): string {
  let value = stripFences(text)
  value = value.replace(/^(?:正文|内容|摘要|通知|body|content|summary)\s*[:：]\s*/iu, '')
  return value.split(/\r?\n/u).map((line) => line.trim()).find((line) => line.length > 0) ?? ''
}

/**
 * Parse one model answer into a title and/or content.
 * @param text - raw model text.
 * @param request - budgets (and whether a title was requested).
 * @returns the parsed result, or undefined when no usable content remains.
 */
export function parseSummaryAnswer(text: string, request: SummaryRequest): SummaryResult | undefined {
  const content = normalizeSummary(text, request.contentLimit)
  if (request.titleLimit === undefined) {
    return content.length > 0 ? { content } : undefined
  }

  const cleaned = stripFences(text)
  // Preferred shape: the requested JSON object.
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(cleaned.slice(start, end + 1)) as { title?: unknown; content?: unknown }
      const title = typeof parsed.title === 'string' ? normalizeTitle(parsed.title, request.titleLimit) : ''
      const body = typeof parsed.content === 'string' ? normalizeSummary(parsed.content, request.contentLimit) : ''
      if (title.length > 0 || body.length > 0) {
        return {
          ...title.length > 0 ? { title } : {},
          ...body.length > 0 ? { content: body } : {},
        }
      }
    } catch {
      // Fall through to the label / line heuristics.
    }
  }

  // "标题：… / 内容：…" labels (also TITLE:/BODY:).
  const labelTitle = cleaned.match(/(?:^|\n)\s*(?:标题|title)\s*[:：]\s*(.+)/iu)?.[1] ?? ''
  const labelBody = cleaned.match(/(?:^|\n)\s*(?:内容|正文|body|content)\s*[:：]\s*(.+)/iu)?.[1] ?? ''
  if (labelTitle.length > 0 || labelBody.length > 0) {
    const title = normalizeTitle(labelTitle, request.titleLimit)
    const body = labelBody.length > 0 ? normalizeSummary(labelBody, request.contentLimit) : content
    return {
      ...title.length > 0 ? { title } : {},
      ...body.length > 0 ? { content: body } : {},
    }
  }

  // Two plain lines: the first is the title, the rest is the body.
  const lines = cleaned.split(/\r?\n/u).map((line) => line.trim()).filter((line) => line.length > 0)
  if (lines.length >= 2) {
    const title = normalizeTitle(lines[0] ?? '', request.titleLimit)
    const body = normalizeSummary(lines.slice(1).join(' '), request.contentLimit)
    if (title.length > 0 || body.length > 0) {
      return {
        ...title.length > 0 ? { title } : {},
        ...body.length > 0 ? { content: body } : {},
      }
    }
  }

  return content.length > 0 ? { content } : undefined
}

/**
 * Ask the current default model for a short notification title/body.
 * @param ctx - Host context exposing `llm` and `agentDefaultModel`.
 * @param request - material payload and budgets.
 * @param signal - caller cancellation (plugin unload, pipeline deadline).
 * @returns the normalized answer, or undefined when no usable answer exists.
 */
export async function summarizeNotification(
  ctx: Context,
  request: SummaryRequest,
  signal?: AbortSignal,
): Promise<SummaryResult | undefined> {
  if (signal?.aborted === true) return undefined

  const llm = ctx.get('llm')
  const defaults = ctx.get('agentDefaultModel')
  if (llm === undefined || defaults === undefined) return undefined

  let selection: { provider: string; model: string }
  try {
    selection = defaults.currentSelection()
  } catch {
    return undefined
  }
  if (selection.provider.length === 0 || selection.model.length === 0) return undefined

  const controller = new AbortController()
  const onAbort = (): void => controller.abort(signal?.reason)
  signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => controller.abort(new Error('summary timeout')), SUMMARY_TIMEOUT_MS)

  try {
    // Pick the route's least expensive reasoning effort: a one-shot summary
    // does not benefit from high effort, and reasoning tokens would delay the
    // notification (the official session-title path does the same).
    //
    // Every dispatch control must already be part of this prepared config:
    // `prepared.stream()` rejects a request whose provider/model/
    // reasoningEffort/temperature/maxTokens differ from what was prepared.
    const prepared = await llm.prepareCall(
      {
        provider: selection.provider,
        model: selection.model,
        maxTokens: SUMMARY_MAX_TOKENS,
        temperature: SUMMARY_TEMPERATURE,
      },
      controller.signal,
      (controls, model) => {
        const effort = model.reasoning?.efforts[0]?.id
        return effort === undefined ? controls : { ...controls, reasoningEffort: effort }
      },
    )

    const options = {
      ...prepared.config,
      system: summarySystemPrompt(request.contentLimit, request.titleLimit),
      messages: [{
        role: 'user' as const,
        content: [{ type: 'text' as const, text: clipChars(request.material, SUMMARY_MAX_INPUT_CHARS) }],
      }],
      signal: controller.signal,
    }

    let text = ''
    let failed = false
    for await (const chunk of prepared.stream(options)) {
      if (chunk.type === 'text-delta') text += chunk.text
      else if (chunk.type === 'finish') {
        if (chunk.reason.kind === 'error' || chunk.reason.kind === 'aborted') failed = true
      }
    }
    if (failed || controller.signal.aborted) return undefined

    return parseSummaryAnswer(text, request)
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeSummary,
  normalizeTitle,
  parseSummaryAnswer,
  summarizeNotification,
  summarySystemPrompt,
} from '../lib/summarize.js'

/** Minimal Host-context stub exposing only the two services under test. */
function fakeContext({ llm, defaults } = {}) {
  return {
    get: (key) => (key === 'llm' ? llm : key === 'agentDefaultModel' ? defaults : undefined),
  }
}

/** Default-model stub: one flash-like route. */
function defaults(selection = { provider: 'deepseek-official', model: 'deepseek-flash' }) {
  return { currentSelection: () => selection }
}

/** LLM stub that records its inputs and streams one scripted answer. */
function llmStub({ text = '已完成任务', finish = { kind: 'stop' }, capture } = {}) {
  return {
    async prepareCall(config, _signal, configure) {
      const model = { reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } }
      const controls = configure === undefined ? {} : configure({}, model)
      capture?.push({ prepare: config, controls })
      return {
        config: { ...config, ...controls },
        stream(options) {
          capture?.push({ options })
          return (async function* stream() {
            yield { type: 'text-delta', index: 0, text }
            yield { type: 'finish', reason: finish }
          })()
        },
      }
    },
  }
}

test('normalizeSummary strips labels, fences, quotes, and newlines', () => {
  assert.equal(normalizeSummary('正文：已修复设置页。\n第二行', 50), '已修复设置页。')
  assert.equal(normalizeSummary('```text\n✅ 任务完成\n```', 50), '✅ 任务完成')
  assert.equal(normalizeSummary('“完成”', 50), '完成')
  assert.equal(normalizeSummary('   ', 50), '')
  assert.equal(normalizeSummary('超过预算的一段话', 4), '超过预…')
})

test('normalizeTitle drops labels, quotes, trailing punctuation, and clips', () => {
  assert.equal(normalizeTitle('标题：修复 Bark 设置页。', 20), '修复 Bark 设置页')
  assert.equal(normalizeTitle('"完成。"', 20), '完成')
  assert.equal(normalizeTitle('TITLE: Fix the settings page!', 50), 'Fix the settings page')
  assert.equal(normalizeTitle('第一行\n第二行', 20), '第一行')
  assert.equal(normalizeTitle('一个很长很长很长的标题', 6), '一个很长很…')
  assert.equal(normalizeTitle('   ', 20), '')
})

test('summarySystemPrompt covers both the content-only and JSON (title) shapes', () => {
  const contentOnly = summarySystemPrompt(50)
  assert.ok(contentOnly.includes('只输出一行纯文本'))
  assert.ok(contentOnly.includes('不超过 50 个字符'))
  assert.ok(!contentOnly.includes('{"title"'))

  const withTitle = summarySystemPrompt(50, 20)
  assert.ok(withTitle.includes('{"title"'))
  assert.ok(withTitle.includes('不超过 20 个字符'))
  assert.ok(withTitle.includes('不超过 50 个字符'))
})

test('parseSummaryAnswer reads the JSON shape, label shape, and two-line fallback', () => {
  const request = { material: '{}', contentLimit: 50, titleLimit: 20 }
  assert.deepEqual(
    parseSummaryAnswer('```json\n{"title":"修复 Bark 设置页","content":"已修复标题开关"}\n```', request),
    { title: '修复 Bark 设置页', content: '已修复标题开关' },
  )
  assert.deepEqual(
    parseSummaryAnswer('说明文字 {"title":"修复设置页","content":"已修复"} 结束', request),
    { title: '修复设置页', content: '已修复' },
  )
  assert.deepEqual(
    parseSummaryAnswer('标题：修复设置页\n内容：已修复标题开关', request),
    { title: '修复设置页', content: '已修复标题开关' },
  )
  assert.deepEqual(
    parseSummaryAnswer('修复设置页\n已修复标题开关', request),
    { title: '修复设置页', content: '已修复标题开关' },
  )
  assert.deepEqual(parseSummaryAnswer('仅有一段正文', request), { content: '仅有一段正文' })
  assert.deepEqual(parseSummaryAnswer('{"title":"只有标题"}', request), { title: '只有标题' })
  assert.equal(parseSummaryAnswer('   ', request), undefined)
})

test('parseSummaryAnswer clips the title and body to their budgets', () => {
  const result = parseSummaryAnswer(
    '{"title":"一个很长很长很长的标题","content":"一段很长很长很长的正文"}',
    { material: '{}', contentLimit: 6, titleLimit: 4 },
  )
  assert.equal([...result.title].length, 4)
  assert.equal([...result.content].length, 6)
})

test('summarizeNotification uses the current default model for a content-only answer', async () => {
  const capture = []
  const ctx = fakeContext({ llm: llmStub({ text: '✅ 已修复设置页字数', capture }), defaults: defaults() })
  const result = await summarizeNotification(ctx, { material: '{"event":"completed"}', contentLimit: 50 })
  assert.deepEqual(result, { content: '✅ 已修复设置页字数' })

  const prepare = capture.find((entry) => entry.prepare !== undefined)
  assert.equal(prepare.prepare.provider, 'deepseek-official')
  assert.equal(prepare.prepare.model, 'deepseek-flash')
  assert.equal(prepare.prepare.temperature, 0.3)
  assert.equal(prepare.controls.reasoningEffort, 'low')

  const options = capture.find((entry) => entry.options !== undefined).options
  assert.equal(options.system, summarySystemPrompt(50))
  assert.equal(options.messages[0].content[0].text, '{"event":"completed"}')
  assert.equal(options.reasoningEffort, 'low')
  // `prepared.stream()` rejects a dispatch whose controls differ from the
  // prepared config, so every control must be identical in both objects.
  assert.equal(options.temperature, prepare.prepare.temperature)
  assert.equal(options.maxTokens, prepare.prepare.maxTokens)
})

test('summarizeNotification asks for and parses a title when a title budget is provided', async () => {
  const capture = []
  const ctx = fakeContext({
    llm: llmStub({ text: '{"title":"修复 Bark 设置页","content":"已修复标题开关并补充测试"}', capture }),
    defaults: defaults(),
  })
  const result = await summarizeNotification(ctx, { material: '{}', contentLimit: 50, titleLimit: 20 })
  assert.deepEqual(result, { title: '修复 Bark 设置页', content: '已修复标题开关并补充测试' })
  const options = capture.find((entry) => entry.options !== undefined).options
  assert.equal(options.system, summarySystemPrompt(50, 20))
})

test('summarizeNotification returns undefined on an error finish, an empty answer, or missing services', async () => {
  const errored = fakeContext({
    llm: llmStub({ finish: { kind: 'error', failure: { message: 'boom', code: 'X' } } }),
    defaults: defaults(),
  })
  assert.equal(await summarizeNotification(errored, { material: '{}', contentLimit: 50 }), undefined)

  const empty = fakeContext({ llm: llmStub({ text: '   ' }), defaults: defaults() })
  assert.equal(await summarizeNotification(empty, { material: '{}', contentLimit: 50 }), undefined)

  assert.equal(await summarizeNotification(fakeContext({}), { material: '{}', contentLimit: 50 }), undefined)
  assert.equal(
    await summarizeNotification(fakeContext({ llm: llmStub(), defaults: defaults({ provider: '', model: '' }) }), { material: '{}', contentLimit: 50 }),
    undefined,
  )
})

test('summarizeNotification refuses to start when the caller is already aborted', async () => {
  let called = false
  const llm = { prepareCall() { called = true; throw new Error('should not run') } }
  const controller = new AbortController()
  controller.abort()
  const result = await summarizeNotification(fakeContext({ llm, defaults: defaults() }), { material: '{}', contentLimit: 50 }, controller.signal)
  assert.equal(result, undefined)
  assert.equal(called, false)
})

test('summarizeNotification falls back silently when preparation throws', async () => {
  const llm = { prepareCall() { throw new Error('no route') } }
  assert.equal(await summarizeNotification(fakeContext({ llm, defaults: defaults() }), { material: '{}', contentLimit: 50 }), undefined)
})

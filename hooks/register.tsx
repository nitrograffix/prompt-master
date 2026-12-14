import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Card } from '../types'

// Prompt Master: improves a rough prompt before the person sends it.
// It only ever writes into the prompt box. It never submits anything.

const LABEL = '✦ Prompt Master'
const card = atom({ plugin: 'prompt-master', key: 'card' } as const, null as Card | null)

type Question = { header: string; question: string; options: string[] }
type Plan = { goal: string; questions: Question[] }
type Better = { prompt: string; note: string }

const ANALYZE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['goal', 'questions'],
  properties: {
    goal: { type: 'string' },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['header', 'question', 'options'],
        properties: {
          header: { type: 'string' },
          question: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
}

const BETTER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['prompt', 'note'],
  properties: {
    prompt: { type: 'string' },
    note: { type: 'string' },
  },
}

const ANALYZE_SYSTEM = `You help a person improve a rough prompt before they send it to Claude.

Read their rough prompt and work out what they are actually trying to get done (one short sentence: "goal").

Then decide which of these three things are BOTH important for this task AND missing from the prompt:
1. Audience: who it is for, or where they will use it.
2. Great result: what a great result looks like (an example, a tone, a goal).
3. Format: what format and length they want.

Rules:
- Ask only about what is genuinely missing and would change the answer. If the prompt already covers it, or it does not matter (a quick factual question, a one-line fix), do not ask. Zero questions is fine.
- At most 3 questions, in the order above.
- Each question: short (under 12 words), plain, ends with "?".
- Each question has 2 or 3 short answer options (1-5 words each) that fit THEIR prompt, so they can click one. Do not include "Skip" or "Other".
- "header": a 1-2 word label, 12 characters at most (e.g. "Audience", "Great result", "Format").
- Write the goal, questions and options in the same language as the rough prompt.
- Never invent facts about the person.

Reply with JSON only: {"goal": string, "questions": [{"header": string, "question": string, "options": string[]}]}`

const BETTER_SYSTEM = `You rewrite a person's rough prompt into a better prompt for Claude. You do not answer the prompt.

Write the better prompt with exactly these five sections, in this order, each starting on its own line with the label and a colon, a blank line between sections:

Role: who Claude should act as for this task ("You are ...").
Task: exactly what to do, in one or two clear sentences.
Context: who it is for, the details that matter, and the person's answers to the clarifying questions.
Format: length, structure (list, table, steps, paragraphs) and tone.
Quality check: what Claude should double-check before answering.

Rules:
- Keep the person's meaning, and keep their own words where they already work.
- Never invent facts about the person, their business, their product, their numbers, names or dates.
- Where something needed is still unknown, write it as [fill this in: what is needed] so they can see it.
- Keep the five labels exactly as above (Role, Task, Context, Format, Quality check). Write everything else in the same language as the rough prompt.
- Be concise: no filler, no preamble, no markdown headings or bold.

Also write "note": ONE short line (under 20 words) telling the person what you changed and why, in the same language as the rough prompt.

Reply with JSON only: {"prompt": string, "note": string}`

/** Pulls the first JSON object out of a reply, whatever is around it. */
function parseJson<T>(text: string): T | undefined {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return undefined
  try {
    return JSON.parse(text.slice(start, end + 1)) as T
  } catch {
    return undefined
  }
}

/** One model call, trying the next model if one is not available. */
async function ask(
  $: EngineInterface,
  models: readonly string[],
  system: string,
  prompt: string,
  schema: Record<string, unknown>,
  signal: AbortSignal,
): Promise<string> {
  let why = 'no reply'
  for (const model of models) {
    const r = await $.model.complete(
      { model, system, prompt, schema, maxTokens: 2048, effort: 'low' },
      { signal },
    ).catch((err: unknown) => {
      why = String(err)
      return undefined
    })
    if (!r) continue
    if (r.isAnswered) return r.text
    if (r.reason === 'aborted') throw new Error('cancelled')
    why = r.reason
  }
  throw new Error(why)
}

let busy = false
let stop = new AbortController()
let draft = ''

function setCard($: EngineInterface, next: Card | null) {
  return update($, card, () => next)
}

function setMessage($: EngineInterface, message: string) {
  return update($, card, c => (c ? { ...c, message } : c))
}

async function close($: EngineInterface) {
  stop.abort()
  busy = false
  await setCard($, null)
}

async function useText($: EngineInterface, text: string) {
  const r = await $.prompt.fill({ text, mode: 'replace' })
  if (!r.isFilled) {
    $.ui.toast('Could not reach the prompt box. Close any open dialog and press Use this again.')
    return
  }
  await setCard($, null)
}

/** The whole flow: read, ask, optimize, show. Never submits. */
async function improve($: EngineInterface, rough: string, restoreBox: boolean) {
  const original = rough.trim()
  if (!original) {
    $.ui.toast('Type your rough prompt first, then press ✦ Prompt Master.')
    return
  }
  if (busy) {
    $.ui.toast('Prompt Master is already working on a prompt.')
    return
  }
  busy = true
  stop = new AbortController()
  const signal = stop.signal

  try {
    // The slash command empties the box: put the original back under the card.
    if (restoreBox) {
      await $.clock.sleep(80)
      await $.prompt.fill({ text: original, mode: 'replace' })
    }

    await setCard($, {
      phase: 'working',
      original,
      improved: '',
      note: '',
      message: 'Reading your prompt…',
    })

    // 1. READ: work out the goal and what is missing.
    const planText = await ask(
      $,
      ['haiku', 'sonnet'],
      ANALYZE_SYSTEM,
      `Rough prompt:\n"""\n${original}\n"""`,
      ANALYZE_SCHEMA,
      signal,
    )
    const plan = parseJson<Plan>(planText) ?? { goal: '', questions: [] }
    const questions = (plan.questions ?? [])
      .filter(q => q && typeof q.question === 'string' && q.question.trim())
      .slice(0, 3)

    // 2. ASK: one at a time, clickable, with Skip and free text (Other).
    const answers: { question: string; answer: string }[] = []
    for (let i = 0; i < questions.length; i++) {
      if (signal.aborted) throw new Error('cancelled')
      const q = questions[i]
    if (!q) continue
      await setMessage($, `Question ${i + 1} of ${questions.length}`)
      const options = (q.options ?? [])
        .map(o => String(o).trim())
        .filter(o => o && o.toLowerCase() !== 'skip')
        .slice(0, 3)
      let answer: string
      try {
        answer = await $.ui.ask(q.question.trim(), {
          header: (q.header || 'Question').slice(0, 12),
          options: [...options, 'Skip'],
        })
      } catch {
        break // dismissed: stop asking, go on with what we have
      }
      if (answer.trim() && answer !== 'Skip') {
        answers.push({ question: q.question.trim(), answer: answer.trim() })
      }
    }

    // 3. OPTIMIZE.
    if (signal.aborted) throw new Error('cancelled')
    await setMessage($, 'Writing your better prompt…')
    const facts = [
      `Rough prompt:\n"""\n${original}\n"""`,
      plan.goal ? `What they are trying to get done: ${plan.goal}` : '',
      answers.length
        ? `Their answers to clarifying questions:\n${answers
            .map(a => `- ${a.question} ${a.answer}`)
            .join('\n')}`
        : 'They answered no clarifying questions.',
    ]
      .filter(Boolean)
      .join('\n\n')
    const betterText = await ask(
      $,
      ['sonnet', 'haiku'],
      BETTER_SYSTEM,
      facts,
      BETTER_SCHEMA,
      signal,
    )
    const better = parseJson<Better>(betterText)
    if (!better || !better.prompt?.trim()) throw new Error('the reply had no prompt')

    // 4. SHOW: the card above the box.
    if (signal.aborted) throw new Error('cancelled')
    await setCard($, {
      phase: 'ready',
      original,
      improved: better.prompt.trim(),
      note: (better.note ?? '').trim(),
      message: '',
    })
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    if (why === 'cancelled' || signal.aborted) {
      await setCard($, null)
    } else {
      await update($, card, (c): Card => ({
        phase: 'error',
        original: c?.original ?? original,
        improved: '',
        note: '',
        message: `Something went wrong (${why}). Your prompt is unchanged.`,
      }))
    }
  } finally {
    if (stop.signal === signal) busy = false
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'prompt-master',
      description: 'Improve your prompt before you send it (never sends on its own)',
      argumentHint: '<your rough prompt>',
    })
    return next(e)
  })

  // /prompt-master <rough prompt>
  on('command.run', { command: 'prompt-master' }, async ($, e) => {
    const rough = e.args.trim()
    if (!rough) {
      return {
        text: 'Type /prompt-master followed by your prompt, or write your prompt and press ✦ Prompt Master.',
        isTextDisplayOnly: true,
      }
    }
    void improve($, rough, true)
    return {
      text: '✦ Prompt Master is improving your prompt. Nothing is sent until you press send.',
      isTextDisplayOnly: true,
    }
  })

  // The row above the prompt box: the button while idle, the card while working.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const c = await read($, card)
    const { Box, Text, Button, Input } = $.ui.resolve(e)

    if (!c) {
      return (
        <Box flexDirection="row">
          <Button
            key="prompt-master"
            label={LABEL}
            hotkey="p"
            onPress={async () => {
              const box = await $.prompt.read()
              void improve($, box.text, false)
            }}
          />
        </Box>
      )
    }

    if (c.phase === 'working') {
      return (
        <Box flexDirection="row" gap={1}>
          <Text bold>{LABEL}</Text>
          <Text dimColor>{c.message}</Text>
          <Button key="cancel" label="Cancel" onPress={() => close($)} />
        </Box>
      )
    }

    if (c.phase === 'error') {
      return (
        <Box flexDirection="row" gap={1}>
          <Text bold>{LABEL}</Text>
          <Text>{c.message}</Text>
          <Button key="close" label="Close" onPress={() => close($)} />
        </Box>
      )
    }

    if (c.phase === 'editing') {
      const lines = c.improved.split('\n').length
      return (
        <Box flexDirection="column" gap={1}>
          <Text bold>{LABEL} · Edit, then press Use this</Text>
          <Input
            key="edit"
            rows={Math.max(4, Math.min(14, lines + 1))}
            value={c.improved}
            submitLabel="use this"
            autoFocus
            onInput={value => {
              draft = value
            }}
            onSubmit={value => useText($, value)}
          />
          <Box flexDirection="row" gap={1}>
            <Button key="use-edited" label="Use this" hotkey="u" onPress={() => useText($, draft)} />
            <Button key="keep" label="Keep mine" hotkey="k" onPress={() => close($)} />
          </Box>
        </Box>
      )
    }

    // ready
    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" gap={1}>
          <Text bold>{LABEL}</Text>
          {c.note ? <Text dimColor>{c.note}</Text> : null}
        </Box>
        <Text>{c.improved}</Text>
        <Box flexDirection="row" gap={1}>
          <Button key="use" label="Use this" hotkey="u" onPress={() => useText($, c.improved)} />
          <Button
            key="edit"
            label="Edit"
            hotkey="e"
            onPress={() => {
              draft = c.improved
              void update($, card, (x): Card | null => (x ? { ...x, phase: 'editing' } : x))
            }}
          />
          <Button key="keep" label="Keep mine" hotkey="k" onPress={() => close($)} />
        </Box>
      </Box>
    )
  })
}

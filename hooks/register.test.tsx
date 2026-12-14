import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

const ABOVE = {
  plugin: 'prompt-master',
  component: 'AbovePrompt',
  surface: 'desktop',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 30,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 29 },
    view: {},
  },
} as const

async function click($: Engine, surface: 'desktop' | 'terminal' | 'vscode' | 'mobile' = 'desktop') {
  const ui = await $.ui.mount({ ...ABOVE, surface })
  await ui.press({ key: 'prompt-master' })
  await ui.unmount()
}

const IMPROVED =
  'Role: You are a marketing copywriter.\n\nTask: Write a launch email.\n\nContext: For [fill this in: audience].\n\nFormat: 150 words, friendly.\n\nQuality check: No invented numbers.'

const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }

test('the button improves the draft, asks once, and only fills the box', async ($, on) => {
  const filled: string[] = []
  const submitted: string[] = []
  const asked: string[] = []
  const calls: string[] = []

  on('prompt.read', () => ({ value: { text: 'write email about launch', cursor: 0 } }))
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true, text: e.text, cursor: e.text.length }
  })
  on('prompt.submit', (_, e) => {
    submitted.push(e.text)
    return { text: e.text }
  })
  on('clock.sleep', () => ({ value: undefined }))
  on('model.complete', (_, e) => {
    calls.push(e.model)
    const text = calls.length === 1
      ? JSON.stringify({
          goal: 'A launch email',
          questions: [{ header: 'Audience', question: 'Who is it for?', options: ['Customers', 'Investors'] }],
        })
      : JSON.stringify({ prompt: IMPROVED, note: 'Added a role, format and a check.' })
    return { value: { isAnswered: true, text, usage, model: e.model } }
  })
  on('tool.call', (_, e) => {
    if (e.tool === 'AskUserQuestion') {
      const q = e.questions[0]!
      asked.push(q.question, ...q.options.map(o => o.label))
      return { result: { questions: e.questions, answers: { [q.question]: 'Customers' } } }
    }
    return { result: {} }
  })

  await click($)

  // Let the flow finish.
  let card
  for (let i = 0; i < 50; i++) {
    const ui = await $.ui.mount(ABOVE)
    card = await ui.find({ type: 'Text', text: /Quality check/ })
    await ui.unmount()
    if (card) break
  }
  expect(card?.text).toBe(IMPROVED)
  expect(asked).toEqual(['Who is it for?', 'Customers', 'Investors', 'Skip'])

  const ui = await $.ui.mount(ABOVE)
  expect((await ui.find({ type: 'Text', text: /Added a role/ }))?.text).toBe('Added a role, format and a check.')
  await ui.press({ key: 'use' })
  await ui.unmount()

  expect(filled).toEqual([IMPROVED])
  expect(submitted).toEqual([])
})

test('the button shows above the prompt box on every surface', async $ => {
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...ABOVE, surface })
    expect((await ui.find({ type: 'Button', key: 'prompt-master' }))?.text).toBe('✦ Prompt Master')
    await ui.unmount()
  }
})

test('an empty box only shows a hint', async ($, on) => {
  const toasts: string[] = []
  on('prompt.read', () => ({ value: { text: '   ', cursor: 0 } }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  await click($)
  expect(toasts.length).toBe(1)
})

test('/prompt-master puts the original back, and Edit lets the person change it first', async ($, on) => {
  const filled: string[] = []
  const submitted: string[] = []
  let calls = 0
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true, text: e.text, cursor: e.text.length }
  })
  on('prompt.submit', (_, e) => {
    submitted.push(e.text)
    return { text: e.text }
  })
  on('clock.sleep', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'prompt-master' } }))
  on('model.complete', (_, e) => {
    calls += 1
    const text = calls === 1
      ? JSON.stringify({ goal: 'Clear and complete already', questions: [] })
      : JSON.stringify({ prompt: IMPROVED, note: 'Structured it.' })
    return { value: { isAnswered: true, text, usage, model: e.model } }
  })

  const out = await $.command.run({
    command: 'prompt-master',
    args: 'write email about launch',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 100 },
  })
  expect(out.text).toMatch(/Nothing is sent/)

  let ui
  for (let i = 0; i < 50; i++) {
    ui = await $.ui.mount(ABOVE)
    if (await ui.find({ type: 'Button', key: 'edit' })) break
    await ui.unmount()
  }
  await ui!.press({ key: 'edit' })
  await ui!.unmount()

  const editing = await $.ui.mount(ABOVE)
  expect(await editing.find({ type: 'Input', key: 'edit' })).toBeDefined()
  await editing.input({ key: 'edit', text: 'My edited prompt', kind: 'submit' })
  await editing.unmount()

  expect(filled).toEqual(['write email about launch', 'My edited prompt'])
  expect(submitted).toEqual([])
})

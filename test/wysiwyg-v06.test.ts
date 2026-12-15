import { afterEach, describe, expect, it } from 'bun:test'
import {
  createAiAssistantExtension,
  createCommentsExtension,
  createMathExtension,
  createStatusBarExtension,
  createTemplatesExtension,
  createTocWidgetExtension,
  createTrackChangesExtension,
  createVariablesExtension,
  createVariableTrigger,
  createWysiwyg,
  renderVariables,
} from '../src/wysiwyg/index'

function makeHost(): HTMLDivElement {
  const host = document.createElement('div')
  document.body.appendChild(host)
  return host
}

function selectText(el: Node, start?: number, end?: number): Range {
  const r = document.createRange()
  if (el.nodeType === 3) {
    const len = (el as Text).data.length
    r.setStart(el, start ?? 0)
    r.setEnd(el, end ?? len)
  }
  else {
    r.selectNodeContents(el)
  }
  const sel = window.getSelection()!
  sel.removeAllRanges()
  sel.addRange(r)
  return r
}

function setCaret(node: Node, offset: number): Range {
  const r = document.createRange()
  r.setStart(node, offset)
  r.collapse(true)
  const sel = window.getSelection()!
  sel.removeAllRanges()
  sel.addRange(r)
  return r
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('ts-wysiwyg v0.6 Enterprise Pro extensions', () => {
  it('createCommentsExtension anchors threads, replies, resolves, focuses, and unwraps on delete', () => {
    let selectedId = ''
    let lastCount = 0
    const comments = createCommentsExtension({
      author: 'Chris',
      onChange: list => { lastCount = list.length },
      onSelect: t => { selectedId = t.id },
    })

    const editor = createWysiwyg({
      element: makeHost(),
      value: '<p>Review this paragraph carefully.</p>',
      extensions: [comments],
    })

    const textNode = editor.surface.querySelector('p')!.firstChild as Text
    selectText(textNode, 7, 21) // "this paragraph"
    const thread = comments.addComment('Tighten wording here')
    expect(thread).not.toBeNull()
    expect(thread!.quote).toBe('this paragraph')
    expect(thread!.author).toBe('Chris')
    expect(lastCount).toBe(1)

    const mark = editor.surface.querySelector<HTMLElement>('mark.wysiwyg-comment')!
    expect(mark.textContent).toBe('this paragraph')
    mark.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(selectedId).toBe(thread!.id)
    expect(mark.classList.contains('is-active')).toBe(true)

    const reply = comments.replyComment(thread!.id, 'Updated!', 'Glenn')
    expect(reply?.author).toBe('Glenn')
    expect(comments.getThreads()[0]!.replies.length).toBe(1)

    comments.resolveComment(thread!.id, true)
    expect(mark.classList.contains('is-resolved')).toBe(true)

    comments.deleteComment(thread!.id)
    expect(comments.getThreads().length).toBe(0)
    expect(editor.surface.querySelector('mark.wysiwyg-comment')).toBeNull()
    expect(editor.getText()).toBe('Review this paragraph carefully.')
    editor.destroy()
  })

  it('createTrackChangesExtension records <ins>/<del> suggestions and supports accept/reject', () => {
    const track = createTrackChangesExtension({ author: 'Editor', enabled: true })
    const editor = createWysiwyg({
      element: makeHost(),
      value: '<p>Hello world</p>',
      extensions: [track],
    })

    expect(track.isSuggesting()).toBe(true)
    expect(editor.root.classList.contains('is-suggesting')).toBe(true)

    // Type "!" at end of paragraph -> wrapped in <ins>
    const tn = editor.surface.querySelector('p')!.firstChild as Text
    setCaret(tn, tn.data.length)
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: '!', bubbles: true, cancelable: true }))
    expect(editor.surface.querySelector('ins.wysiwyg-ins')?.textContent).toBe('!')

    // Highlight "Hello" and press Backspace -> wrapped in <del>
    const firstText = editor.surface.querySelector('p')!.firstChild as Text
    selectText(firstText, 0, 5)
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }))
    expect(editor.surface.querySelector('del.wysiwyg-del')?.textContent).toBe('Hello')
    expect(track.getChanges().length).toBe(2)

    // Clicking a suggestion opens the Accept/Reject popover
    const ins = editor.surface.querySelector<HTMLElement>('ins.wysiwyg-ins')!
    ins.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    const popover = editor.root.querySelector<HTMLDivElement>('.wysiwyg-change-popover')!
    expect(popover.hidden).toBe(false)

    // Accept the insertion via popover button
    popover.querySelector<HTMLButtonElement>('[data-track-action="accept"]')!.click()
    expect(editor.surface.querySelector('ins.wysiwyg-ins')).toBeNull()
    expect(editor.getText()).toContain('!')

    // Reject the deletion via rejectAll() restores "Hello"
    expect(track.rejectAll()).toBe(1)
    expect(editor.surface.querySelector('del.wysiwyg-del')).toBeNull()
    expect(editor.getText()).toBe('Hello world!')
    editor.destroy()
  })

  it('createAiAssistantExtension streams completions and replaces highlighted text on Cmd/Ctrl+J', async () => {
    async function* fakeStream(prompt: string): AsyncIterable<string> {
      yield 'Polished '
      yield `(${prompt})`
    }

    const ai = createAiAssistantExtension({
      onPrompt: ctx => fakeStream(`${ctx.action}:${ctx.selectedText}`),
    })

    const editor = createWysiwyg({
      element: makeHost(),
      value: '<p>rough draft</p>',
      extensions: [ai],
    })

    const tn = editor.surface.querySelector('p')!.firstChild as Text
    selectText(tn, 0, tn.data.length)

    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', metaKey: true, bubbles: true, cancelable: true }))
    const panel = editor.root.querySelector<HTMLDivElement>('.wysiwyg-ai-panel')!
    expect(panel.hidden).toBe(false)

    panel.querySelector<HTMLButtonElement>('[data-ai-preset="improve"]')!.click()
    await new Promise(resolve => setTimeout(resolve, 20))

    const preview = panel.querySelector<HTMLDivElement>('.wysiwyg-ai-preview')!
    expect(preview.textContent).toBe('Polished (improve:rough draft)')

    panel.querySelector<HTMLButtonElement>('[data-ai-action="replace"]')!.click()
    expect(panel.hidden).toBe(true)
    expect(editor.getText()).toBe('Polished (improve:rough draft)')
    editor.destroy()
  })

  it('createVariablesExtension, createVariableTrigger, renderVariables, and createTemplatesExtension work together', () => {
    const vars = [
      { key: 'first_name', label: 'First Name', description: 'Recipient first name' },
      { key: 'company', label: 'Company' },
    ]
    const trigger = createVariableTrigger(vars)
    const found = trigger.onSearch('first') as Array<{ id: string }>
    expect(found[0]?.id).toBe('first_name')

    const editor = createWysiwyg({
      element: makeHost(),
      value: '<p>Hi </p>',
      extensions: [createVariablesExtension(vars), createTemplatesExtension()],
      triggers: [trigger],
    })

    const tn = editor.surface.querySelector('p')!.firstChild as Text
    setCaret(tn, tn.data.length)
    editor.exec('insertVariable', 'first_name')
    const pill = editor.surface.querySelector<HTMLSpanElement>('span.wysiwyg-var[data-var="first_name"]')
    expect(pill).not.toBeNull()
    expect(pill?.getAttribute('contenteditable')).toBe('false')

    const rendered = renderVariables(editor.getHtml(), { first_name: 'Glenn <Admin>' })
    expect(rendered).toContain('Glenn &lt;Admin&gt;')
    expect(renderVariables('Welcome {{first_name}} to {{company}}!', { first_name: 'Chris', company: 'Stacks' }))
      .toBe('Welcome Chris to Stacks!')

    // Templates extension inserts structured content
    editor.setHtml('<p><br></p>')
    editor.exec('insertTemplate', 'meeting-notes')
    expect(editor.surface.querySelector('h2')?.textContent).toBe('Meeting Notes')
    expect(editor.surface.querySelector('ul[data-task-list="true"]')).not.toBeNull()
    editor.destroy()
  })

  it('createStatusBarExtension, createTocWidgetExtension, and createMathExtension render and update live', () => {
    const tocHost = makeHost()
    const editor = createWysiwyg({
      element: makeHost(),
      format: 'markdown',
      value: '# Overview\n\n## Architecture\n\nHello world',
      extensions: [
        createStatusBarExtension({ maxLength: 30 }),
        createTocWidgetExtension({ mountTo: tocHost, title: 'Sections' }),
        createMathExtension({
          renderLatex: (tex, display) => `<span class="katex-mock" data-display="${display}">${tex}</span>`,
        }),
      ],
    })

    // Status bar metrics & over-limit class
    const statusBar = editor.root.querySelector<HTMLDivElement>('.wysiwyg-status-bar')!
    expect(statusBar.textContent).toContain('words')
    expect(statusBar.textContent).toContain('/ 30 chars')
    expect(statusBar.classList.contains('is-over-limit')).toBe(true)

    // ToC widget renders clickable heading outline
    const links = tocHost.querySelectorAll<HTMLButtonElement>('.wysiwyg-toc-link')
    expect(Array.from(links).map(b => b.textContent)).toEqual(['Overview', 'Architecture'])

    // Math inline & block insertion + click-to-edit popover
    const p = editor.surface.querySelector('p')!
    setCaret(p.firstChild!, 0)
    editor.exec('insertMath', { latex: 'a^2 + b^2 = c^2', display: false })
    const mathEl = editor.surface.querySelector<HTMLElement>('.wysiwyg-math')!
    expect(mathEl.getAttribute('data-latex')).toBe('a^2 + b^2 = c^2')
    expect(mathEl.querySelector('.katex-mock')?.textContent).toBe('a^2 + b^2 = c^2')

    mathEl.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    const pop = editor.root.querySelector<HTMLDivElement>('.wysiwyg-math-popover')!
    expect(pop.hidden).toBe(false)
    const input = pop.querySelector<HTMLInputElement>('input')!
    input.value = 'E = mc^2'
    pop.querySelector<HTMLButtonElement>('button')!.click()
    expect(mathEl.getAttribute('data-latex')).toBe('E = mc^2')
    expect(pop.hidden).toBe(true)

    editor.destroy()
    expect(tocHost.querySelector('.wysiwyg-toc')).toBeNull()
  })
})

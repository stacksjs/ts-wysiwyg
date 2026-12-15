import type { WysiwygEditorInstance, WysiwygExtension } from '../types'
import { getSelectionRange, setSelectionRange } from '../dom/transaction'
import { fromMarkdown } from '../../markdown'

export interface AiPromptContext {
  action: string
  prompt: string
  selectedText: string
  fullText: string
}

export interface AiAssistantOptions {
  /**
   * Bring-your-own LLM handler. Return a string (plain text or Markdown) or an
   * `AsyncIterable<string>` to stream tokens live into the preview card.
   */
  onPrompt: (context: AiPromptContext) => Promise<string> | AsyncIterable<string>
  /** Quick-action presets shown in the AI bar. */
  actions?: Array<{ id: string, label: string, prompt: string }>
  /** Shortcut key combined with Cmd/Ctrl. Default `'j'`. */
  shortcutKey?: string
}

const DEFAULT_AI_ACTIONS = [
  { id: 'improve', label: 'Improve', prompt: 'Improve clarity and tone' },
  { id: 'grammar', label: 'Fix grammar', prompt: 'Fix spelling and grammar' },
  { id: 'summarize', label: 'Summarize', prompt: 'Summarize concisely' },
  { id: 'shorter', label: 'Shorter', prompt: 'Make this shorter' },
  { id: 'longer', label: 'Longer', prompt: 'Expand with more detail' },
]

/**
 * Bring-your-own-LLM AI Writing Assistant (`Cmd/Ctrl+J` or `/ai`).
 * Streams completions into a non-destructive review bar with Replace, Insert
 * below, Retry, and Discard actions — zero API lock-in, zero dependencies.
 */
export function createAiAssistantExtension(options: AiAssistantOptions): WysiwygExtension {
  const actions = options.actions ?? DEFAULT_AI_ACTIONS
  const shortcut = (options.shortcutKey || 'j').toLowerCase()

  let panel: HTMLDivElement | null = null
  let input: HTMLInputElement | null = null
  let preview: HTMLDivElement | null = null
  let reviewRow: HTMLDivElement | null = null
  let savedRange: Range | null = null
  let lastAction = 'custom'
  let lastPrompt = ''
  let outputText = ''
  let runSeq = 0

  const openPanel = (editor: WysiwygEditorInstance): void => {
    if (!panel || !input) return
    const live = getSelectionRange(editor.surface)
    savedRange = live ? live.cloneRange() : null
    panel.hidden = false
    if (preview) {
      preview.textContent = ''
      preview.hidden = true
    }
    if (reviewRow) reviewRow.hidden = true
    input.focus()
  }

  const closePanel = (editor: WysiwygEditorInstance): void => {
    runSeq++
    if (panel) panel.hidden = true
    outputText = ''
    editor.focus()
  }

  const executePrompt = async (editor: WysiwygEditorInstance, actionId: string, promptText: string): Promise<void> => {
    if (!preview || !reviewRow) return
    const trimmed = promptText.trim()
    if (!trimmed) return
    lastAction = actionId
    lastPrompt = trimmed
    outputText = ''
    const seq = ++runSeq

    preview.hidden = false
    preview.textContent = 'Thinking…'
    reviewRow.hidden = true

    const ctx: AiPromptContext = {
      action: actionId,
      prompt: trimmed,
      selectedText: savedRange ? savedRange.toString() : '',
      fullText: editor.getText(),
    }

    try {
      const result = options.onPrompt(ctx)
      if (result && typeof (result as AsyncIterable<string>)[Symbol.asyncIterator] === 'function') {
        preview.textContent = ''
        for await (const chunk of result as AsyncIterable<string>) {
          if (seq !== runSeq) return
          outputText += chunk
          preview.textContent = outputText
        }
      }
      else {
        const text = await (result as Promise<string>)
        if (seq !== runSeq) return
        outputText = text || ''
        preview.textContent = outputText
      }
      if (seq === runSeq && outputText) reviewRow.hidden = false
    }
    catch (err) {
      if (seq === runSeq) {
        preview.textContent = err instanceof Error ? err.message : 'AI request failed'
      }
    }
  }

  const applyOutput = (editor: WysiwygEditorInstance, mode: 'replace' | 'insert'): void => {
    if (!outputText) return
    const doc = editor.surface.ownerDocument
    const html = fromMarkdown(outputText) || `<p>${outputText}</p>`
    const temp = doc.createElement('div')
    temp.innerHTML = html

    if (mode === 'replace' && savedRange && editor.surface.contains(savedRange.commonAncestorContainer)) {
      const range = savedRange.cloneRange()
      range.deleteContents()
      const nodes = temp.children.length === 1 && temp.firstElementChild?.tagName === 'P'
        ? Array.from(temp.firstElementChild.childNodes)
        : Array.from(temp.childNodes)
      const frag = doc.createDocumentFragment()
      let last: Node | null = null
      for (const n of nodes) {
        last = n
        frag.appendChild(n)
      }
      range.insertNode(frag)
      if (last) {
        const next = doc.createRange()
        next.setStartAfter(last)
        next.collapse(true)
        setSelectionRange(editor.surface, next)
      }
    }
    else {
      for (const child of Array.from(temp.childNodes)) {
        editor.surface.appendChild(child)
      }
    }

    editor.surface.dispatchEvent(new Event('input', { bubbles: true }))
    closePanel(editor)
  }

  return {
    name: 'aiAssistant',
    commands: {
      openAi: editor => openPanel(editor),
      closeAi: editor => closePanel(editor),
    },
    slashCommands: [
      { id: 'ai', label: 'Ask AI', description: 'Generate or rewrite with AI', keywords: ['ai', 'assistant', 'write', 'gpt'], icon: '✦', action: e => openPanel(e) },
    ],
    onInit(editor) {
      const doc = editor.root.ownerDocument
      panel = doc.createElement('div')
      panel.className = 'wysiwyg-ai-panel'
      panel.setAttribute('role', 'region')
      panel.setAttribute('aria-label', 'AI Assistant')
      panel.hidden = true

      const promptRow = doc.createElement('div')
      promptRow.className = 'wysiwyg-ai-row'
      input = doc.createElement('input')
      input.type = 'text'
      input.className = 'wysiwyg-ai-input'
      input.placeholder = 'Ask AI to write, edit, or summarize…'
      input.setAttribute('aria-label', 'AI prompt')
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          void executePrompt(editor, 'custom', input!.value)
        }
        else if (e.key === 'Escape') {
          e.preventDefault()
          closePanel(editor)
        }
      })

      const mkBtn = (id: string, label: string, fn: () => void, primary = false): HTMLButtonElement => {
        const b = doc.createElement('button')
        b.type = 'button'
        b.className = primary ? 'wysiwyg-ai-btn wysiwyg-ai-btn--primary' : 'wysiwyg-ai-btn'
        b.setAttribute('data-ai-action', id)
        b.textContent = label
        b.addEventListener('click', fn)
        return b
      }

      promptRow.append(
        input,
        mkBtn('run', 'Run', () => { void executePrompt(editor, 'custom', input!.value) }, true),
        mkBtn('close', '×', () => closePanel(editor)),
      )

      const presetsRow = doc.createElement('div')
      presetsRow.className = 'wysiwyg-ai-presets'
      for (const act of actions) {
        const b = doc.createElement('button')
        b.type = 'button'
        b.className = 'wysiwyg-ai-chip'
        b.setAttribute('data-ai-preset', act.id)
        b.textContent = act.label
        b.addEventListener('click', () => {
          void executePrompt(editor, act.id, act.prompt)
        })
        presetsRow.appendChild(b)
      }

      preview = doc.createElement('div')
      preview.className = 'wysiwyg-ai-preview'
      preview.setAttribute('aria-live', 'polite')
      preview.hidden = true

      reviewRow = doc.createElement('div')
      reviewRow.className = 'wysiwyg-ai-row'
      reviewRow.hidden = true
      reviewRow.append(
        mkBtn('replace', 'Replace', () => applyOutput(editor, 'replace'), true),
        mkBtn('insert', 'Insert below', () => applyOutput(editor, 'insert')),
        mkBtn('retry', 'Retry', () => { void executePrompt(editor, lastAction, lastPrompt) }),
        mkBtn('discard', 'Discard', () => closePanel(editor)),
      )

      panel.append(promptRow, presetsRow, preview, reviewRow)
      editor.root.prepend(panel)
    },
    onKeyDown(event, editor) {
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === shortcut) {
        event.preventDefault()
        openPanel(editor)
        return true
      }
      return false
    },
    onDestroy() {
      runSeq++
      panel?.remove()
      panel = null
      input = null
      preview = null
      reviewRow = null
    },
  }
}

import type { SlashCommandItem, TriggerConfig, WysiwygEditorInstance, WysiwygExtension } from '../types'
import { getSelectionRange, setSelectionRange } from '../dom/transaction'
import { fromMarkdown } from '../../markdown'

export interface TemplateVariable {
  key: string
  label?: string
  description?: string
  fallback?: string
}

export interface ContentTemplate {
  id: string
  label: string
  description?: string
  keywords?: string[]
  /** HTML or Markdown body inserted when the template is chosen. */
  content: string
  /** Content format. Default `'markdown'`. */
  format?: 'markdown' | 'html'
}

const DEFAULT_TEMPLATES: ContentTemplate[] = [
  {
    id: 'meeting-notes',
    label: 'Meeting Notes',
    description: 'Agenda, attendees, and action items',
    keywords: ['template', 'meeting', 'notes', 'agenda'],
    content: '## Meeting Notes\n\n- **Date:** TBD\n- **Attendees:** \n\n### Agenda\n\n- Topic 1\n\n### Action Items\n\n- [ ] Follow up',
  },
  {
    id: 'blog-post',
    label: 'Blog Post',
    description: 'Title, intro, key sections, and takeaway',
    keywords: ['template', 'blog', 'article', 'post'],
    content: '# Post Title\n\nShort hook introducing the topic.\n\n## Key Section\n\nWrite your main points here.\n\n## Conclusion\n\nFinal takeaway.',
  },
  {
    id: 'rfc',
    label: 'RFC / Spec',
    description: 'Problem statement, proposal, and tradeoffs',
    keywords: ['template', 'rfc', 'spec', 'design'],
    content: '# RFC: Proposal Title\n\n## Problem\n\nDescribe the problem.\n\n## Proposal\n\nOutline the solution.\n\n## Tradeoffs\n\n- ',
  },
]

function insertVariablePill(editor: WysiwygEditorInstance, variable: TemplateVariable): boolean {
  const doc = editor.surface.ownerDocument
  editor.focus()
  const range = getSelectionRange(editor.surface)
  if (!range) return false

  range.deleteContents()
  const pill = doc.createElement('span')
  pill.className = 'wysiwyg-var'
  pill.setAttribute('contenteditable', 'false')
  pill.setAttribute('data-var', variable.key)
  pill.textContent = `{{${variable.label || variable.key}}}`

  const space = doc.createTextNode(' ')
  range.insertNode(space)
  range.insertNode(pill)
  const next = doc.createRange()
  next.setStart(space, 1)
  next.collapse(true)
  setSelectionRange(editor.surface, next)
  editor.surface.dispatchEvent(new Event('input', { bubbles: true }))
  return true
}

/**
 * Create a `{` autocomplete trigger for inserting merge-tag variable pills
 * (`{{first_name}}`, `{{company}}`) via `options.triggers`.
 */
export function createVariableTrigger(variables: TemplateVariable[]): TriggerConfig {
  return {
    char: '{',
    minChars: 0,
    maxResults: 10,
    onSearch(query: string) {
      const q = query.replace(/^\{/, '').toLowerCase()
      return variables
        .filter(v => v.key.toLowerCase().includes(q) || (v.label || '').toLowerCase().includes(q))
        .map(v => ({
          id: v.key,
          label: `{{${v.key}}}`,
          description: v.description || v.label,
          value: v.key,
        }))
    },
    onSelect(item, editor) {
      const found = variables.find(v => v.key === item.id) || { key: item.id }
      insertVariablePill(editor, found)
    },
  }
}

/**
 * Merge Tags / Template Variables extension (TinyMCE Premium Merge Tags style).
 * Exposes `editor.exec('insertVariable', 'first_name')` and slash commands.
 */
export function createVariablesExtension(variables: TemplateVariable[]): WysiwygExtension {
  return {
    name: 'variables',
    commands: {
      insertVariable: (editor, val) => {
        const key = typeof val === 'string' ? val : (val as TemplateVariable | undefined)?.key
        if (!key) return
        const found = variables.find(v => v.key === key) || (typeof val === 'object' && val !== null ? val as TemplateVariable : { key })
        insertVariablePill(editor, found)
      },
    },
  }
}

/**
 * Render `{{variable}}` placeholders and `<span data-var="...">` pills in HTML
 * or Markdown using a plain key/value dictionary.
 */
export function renderVariables(content: string, values: Record<string, string | number | undefined>): string {
  const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return content
    .replace(/<span\b[^>]*data-var="([^"]+)"[^>]*>[\s\S]*?<\/span>/gi, (_m, key: string) => {
      const val = values[key]
      return val !== undefined ? esc(String(val)) : `{{${key}}}`
    })
    .replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_m, key: string) => {
      const val = values[key]
      return val !== undefined ? String(val) : `{{${key}}}`
    })
}

/**
 * Reusable Content Templates & Snippets extension (Notion / TinyMCE Premium style).
 * Registers `/template-...` slash commands and `editor.exec('insertTemplate', id)`.
 */
export function createTemplatesExtension(templates: ContentTemplate[] = DEFAULT_TEMPLATES): WysiwygExtension {
  const insert = (editor: WysiwygEditorInstance, tpl: ContentTemplate): void => {
    const html = tpl.format === 'html' ? tpl.content : fromMarkdown(tpl.content)
    const doc = editor.surface.ownerDocument
    const temp = doc.createElement('div')
    temp.innerHTML = html
    if (editor.isEmpty()) {
      editor.setHtml(html)
      return
    }
    for (const child of Array.from(temp.childNodes)) {
      editor.surface.appendChild(child)
    }
    editor.surface.dispatchEvent(new Event('input', { bubbles: true }))
  }

  const slashCommands: SlashCommandItem[] = templates.map(tpl => ({
    id: `template-${tpl.id}`,
    label: tpl.label,
    description: tpl.description || 'Insert template',
    keywords: tpl.keywords || ['template', tpl.id, tpl.label.toLowerCase()],
    icon: '⧉',
    action: editor => insert(editor, tpl),
  }))

  return {
    name: 'templates',
    slashCommands,
    commands: {
      insertTemplate: (editor, id) => {
        const found = templates.find(t => t.id === id)
        if (found) insert(editor, found)
      },
    },
  }
}

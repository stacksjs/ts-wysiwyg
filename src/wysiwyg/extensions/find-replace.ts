import type { WysiwygEditorInstance, WysiwygExtension } from '../types'
import { setSelectionRange } from '../dom/transaction'

interface TextMatch {
  node: Text
  start: number
  end: number
}

function collectMatches(surface: HTMLElement, query: string, caseSensitive: boolean): TextMatch[] {
  if (!query) return []
  const needle = caseSensitive ? query : query.toLowerCase()
  const matches: TextMatch[] = []
  const walker = surface.ownerDocument.createTreeWalker(surface, 4)
  let node = walker.nextNode() as Text | null
  while (node) {
    const hay = caseSensitive ? node.data : node.data.toLowerCase()
    let idx = hay.indexOf(needle)
    while (idx !== -1) {
      matches.push({ node, start: idx, end: idx + query.length })
      idx = hay.indexOf(needle, idx + Math.max(1, query.length))
    }
    node = walker.nextNode() as Text | null
  }
  return matches
}

/**
 * In-editor Find & Replace bar (`Cmd/Ctrl+F` and `Cmd/Ctrl+H`) with live match
 * counter, case-sensitive toggle, Next/Prev navigation, Replace, and Replace All.
 */
export function createFindReplaceExtension(): WysiwygExtension {
  let bar: HTMLDivElement | null = null
  let findInput: HTMLInputElement | null = null
  let replaceInput: HTMLInputElement | null = null
  let countEl: HTMLSpanElement | null = null
  let caseBtn: HTMLButtonElement | null = null
  let matches: TextMatch[] = []
  let activeIdx = -1
  let caseSensitive = false

  const selectMatch = (editor: WysiwygEditorInstance, match: TextMatch | undefined): void => {
    if (!match || !match.node.isConnected) return
    const range = editor.surface.ownerDocument.createRange()
    range.setStart(match.node, match.start)
    range.setEnd(match.node, match.end)
    setSelectionRange(editor.surface, range)
  }

  const refresh = (editor: WysiwygEditorInstance, selectFirst: boolean): void => {
    const q = findInput?.value || ''
    matches = collectMatches(editor.surface, q, caseSensitive)
    if (matches.length === 0) {
      activeIdx = -1
      if (countEl) countEl.textContent = q ? '0 / 0' : ''
      return
    }
    if (selectFirst || activeIdx < 0 || activeIdx >= matches.length) {
      activeIdx = 0
    }
    if (countEl) countEl.textContent = `${activeIdx + 1} / ${matches.length}`
    selectMatch(editor, matches[activeIdx])
  }

  const openBar = (editor: WysiwygEditorInstance, focusReplace: boolean): void => {
    if (!bar || !findInput || !replaceInput) return
    bar.hidden = false
    const sel = editor.root.ownerDocument.defaultView?.getSelection()
    if (sel && sel.rangeCount > 0 && !sel.getRangeAt(0).collapsed && editor.surface.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      const selectedText = sel.toString().trim()
      if (selectedText && !selectedText.includes('\n')) {
        findInput.value = selectedText
      }
    }
    refresh(editor, true)
    if (focusReplace) replaceInput.focus()
    else findInput.focus()
  }

  const closeBar = (editor: WysiwygEditorInstance): void => {
    if (!bar) return
    bar.hidden = true
    matches = []
    activeIdx = -1
    editor.focus()
  }

  return {
    name: 'findReplace',
    commands: {
      openFind: editor => openBar(editor, false),
      openFindReplace: editor => openBar(editor, true),
      closeFind: editor => closeBar(editor),
    },
    onInit(editor: WysiwygEditorInstance) {
      const doc = editor.root.ownerDocument
      bar = doc.createElement('div')
      bar.className = 'wysiwyg-find-bar'
      bar.setAttribute('role', 'region')
      bar.setAttribute('aria-label', 'Find and replace')
      bar.hidden = true

      findInput = doc.createElement('input')
      findInput.type = 'search'
      findInput.className = 'wysiwyg-find-input'
      findInput.placeholder = 'Find…'
      findInput.setAttribute('aria-label', 'Find text')

      replaceInput = doc.createElement('input')
      replaceInput.type = 'text'
      replaceInput.className = 'wysiwyg-find-input'
      replaceInput.placeholder = 'Replace…'
      replaceInput.setAttribute('aria-label', 'Replace with')

      countEl = doc.createElement('span')
      countEl.className = 'wysiwyg-find-count'
      countEl.setAttribute('aria-live', 'polite')

      const makeBtn = (text: string, label: string, action: string, onClick: () => void): HTMLButtonElement => {
        const b = doc.createElement('button')
        b.type = 'button'
        b.className = 'wysiwyg-find-btn'
        b.setAttribute('data-find-action', action)
        b.setAttribute('aria-label', label)
        b.title = label
        b.textContent = text
        b.addEventListener('click', onClick)
        return b
      }

      caseBtn = makeBtn('Aa', 'Match case', 'case', () => {
        caseSensitive = !caseSensitive
        caseBtn?.setAttribute('aria-pressed', String(caseSensitive))
        caseBtn?.classList.toggle('is-active', caseSensitive)
        refresh(editor, true)
      })
      caseBtn.setAttribute('aria-pressed', 'false')

      const prevBtn = makeBtn('↑', 'Previous match', 'prev', () => {
        if (matches.length === 0) return
        activeIdx = (activeIdx - 1 + matches.length) % matches.length
        if (countEl) countEl.textContent = `${activeIdx + 1} / ${matches.length}`
        selectMatch(editor, matches[activeIdx])
      })

      const nextBtn = makeBtn('↓', 'Next match', 'next', () => {
        if (matches.length === 0) return
        activeIdx = (activeIdx + 1) % matches.length
        if (countEl) countEl.textContent = `${activeIdx + 1} / ${matches.length}`
        selectMatch(editor, matches[activeIdx])
      })

      const replaceBtn = makeBtn('Replace', 'Replace match', 'replace', () => {
        if (matches.length === 0 || activeIdx < 0) return
        const m = matches[activeIdx]!
        const rep = replaceInput?.value ?? ''
        m.node.data = m.node.data.slice(0, m.start) + rep + m.node.data.slice(m.end)
        editor.surface.dispatchEvent(new Event('input', { bubbles: true }))
        refresh(editor, false)
      })

      const replaceAllBtn = makeBtn('All', 'Replace all', 'replaceAll', () => {
        const q = findInput?.value || ''
        if (!q) return
        const rep = replaceInput?.value ?? ''
        const found = collectMatches(editor.surface, q, caseSensitive)
        if (found.length === 0) return
        // Replace in reverse order per text node so offsets remain valid
        for (let i = found.length - 1; i >= 0; i--) {
          const m = found[i]!
          m.node.data = m.node.data.slice(0, m.start) + rep + m.node.data.slice(m.end)
        }
        editor.surface.dispatchEvent(new Event('input', { bubbles: true }))
        refresh(editor, true)
      })

      const closeBtn = makeBtn('×', 'Close find bar', 'close', () => closeBar(editor))

      findInput.addEventListener('input', () => refresh(editor, true))
      const onBarKeyDown = (e: KeyboardEvent): void => {
        if (e.key === 'Escape') {
          e.preventDefault()
          closeBar(editor)
        }
        else if (e.key === 'Enter' && e.target === findInput) {
          e.preventDefault()
          if (e.shiftKey) prevBtn.click()
          else nextBtn.click()
        }
      }
      bar.addEventListener('keydown', onBarKeyDown)

      bar.append(findInput, countEl, caseBtn, prevBtn, nextBtn, replaceInput, replaceBtn, replaceAllBtn, closeBtn)
      editor.root.prepend(bar)
    },
    onKeyDown(event: KeyboardEvent, editor: WysiwygEditorInstance) {
      const mod = event.metaKey || event.ctrlKey
      const key = event.key.toLowerCase()
      if (mod && !event.shiftKey && key === 'f') {
        event.preventDefault()
        openBar(editor, false)
        return true
      }
      if (mod && key === 'h') {
        event.preventDefault()
        openBar(editor, true)
        return true
      }
      return false
    },
    onDestroy() {
      bar?.remove()
      bar = null
      findInput = null
      replaceInput = null
      countEl = null
      caseBtn = null
      matches = []
    },
  }
}

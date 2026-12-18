import { afterEach, describe, expect, it } from 'bun:test'
import { fromMarkdown, stripFontFamilyMarkers, toMarkdown } from '../src/markdown'
import { createWysiwyg, htmlToJson, jsonToHtml, sanitizeHtml } from '../src/wysiwyg/index'

const hosts: HTMLElement[] = []

function createHost(): HTMLElement {
  const el = document.createElement('div')
  document.body.appendChild(el)
  hosts.push(el)
  return el
}

function setRange(startNode: Node, startOffset: number, endNode: Node = startNode, endOffset: number = startOffset): void {
  const range = document.createRange()
  range.setStart(startNode, startOffset)
  range.setEnd(endNode, endOffset)
  const sel = window.getSelection()!
  sel.removeAllRanges()
  sel.addRange(range)
  document.dispatchEvent(new Event('selectionchange'))
}

afterEach(() => {
  while (hosts.length) hosts.pop()!.remove()
})

describe('fontFamily in markdown', () => {
  it('round-trips {font:<id>} spans with bold, italic, and {size:N}', () => {
    const md = 'Intro {font:serif}**Charter lead**{/font} and {font:mono}{size:14}note{/size}{/font}.'
    const html = fromMarkdown(md, { inlineStyles: false })
    expect(html).toContain('<span data-font-family="serif"><strong>Charter lead</strong></span>')
    expect(html).toContain('<span data-font-family="mono"><span data-font-size="14">note</span></span>')
    expect(html).not.toContain('style=')
    expect(toMarkdown(html)).toBe(md)
  })

  it('omits wrapper for defaultFontFamily and strips markers cleanly', () => {
    expect(fromMarkdown('{font:sans}Plain{/font}', { inlineStyles: false })).toBe('<p>Plain</p>')
    expect(toMarkdown('<p><span data-font-family="sans">Plain</span></p>')).toBe('Plain')
    expect(stripFontFamilyMarkers('Hello {font:georgia}world{/font}!')).toBe('Hello world!')
  })

  it('emits inline style when inlineStyles is true and ignores invalid slugs', () => {
    const html = fromMarkdown('{font:georgia}Editorial{/font}')
    expect(html).toContain('data-font-family="georgia"')
    expect(html).toContain('style="font-family: Georgia')
    expect(fromMarkdown('{font:bad"quote}Safe{/font}', { inlineStyles: false })).toBe('<p>{font:bad&quot;quote}Safe{/font}</p>')
  })

  it('does not expand {font:...} inside inline code or fenced code blocks', () => {
    const html = fromMarkdown('`{font:serif}raw{/font}`\n\n```\n{font:mono}block{/font}\n```', { inlineStyles: false })
    expect(html).toContain('<code>{font:serif}raw{/font}</code>')
    expect(html).toContain('{font:mono}block{/font}')
    expect(html).not.toContain('data-font-family=')
  })
})

describe('fontFamily in WysiwygEditor', () => {
  it('applies, replaces, resets, and tracks mixed selection states like Google Docs', () => {
    const editor = createWysiwyg({
      element: createHost(),
      mode: 'toolbar',
      format: 'markdown',
      inlineStyles: false,
      toolbar: ['bold', 'italic', 'fontFamily', 'fontSize'],
      value: 'Alpha beta gamma',
    })

    const select = editor.toolbarElement!.querySelector<HTMLSelectElement>('[data-fontfamily-select]')!
    expect(select).not.toBeNull()
    expect(select.value).toBe('sans')

    // Apply Charter serif to "beta"
    const text = editor.surface.querySelector('p')!.firstChild as Text
    setRange(text, 6, text, 10)
    expect(editor.getFormatState().fontFamily).toBe('sans')

    select.value = 'serif'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    expect(editor.getMarkdown()).toBe('Alpha {font:serif}beta{/font} gamma')
    expect(editor.getFormatState().fontFamily).toBe('serif')
    expect(select.value).toBe('serif')

    // Combine with fontSize cleanly without losing fontFamily
    editor.setFontSize(24)
    expect(editor.getFormatState().fontFamily).toBe('serif')
    expect(editor.getFormatState().fontSize).toBe(24)
    expect(editor.getMarkdown()).toContain('{font:serif}')
    expect(editor.getMarkdown()).toContain('{size:24}')

    // Mixed selection across sans ("Alpha ") and serif ("beta") reports null / mixed "—"
    const p = editor.surface.querySelector('p')!
    setRange(p.firstChild!, 0, p.lastChild!, (p.lastChild as Text).data.length)
    expect(editor.getFormatState().fontFamily).toBeNull()
    expect(select.value).toBe('')

    // Reset full selection back to default "sans" strips all font-family spans cleanly
    editor.setFontFamily('sans')
    expect(editor.getFormatState().fontFamily).toBe('sans')
    expect(editor.surface.querySelector('[data-font-family]')).toBeNull()
    expect(editor.getMarkdown()).toBe('Alpha {size:24}beta{/size} gamma')

    editor.destroy()
  })

  it('composes pending fontFamily + bold + fontSize at a collapsed caret', () => {
    const editor = createWysiwyg({
      element: createHost(),
      mode: 'toolbar',
      format: 'markdown',
      inlineStyles: false,
      toolbar: ['bold', 'fontFamily', 'fontSize'],
      value: '',
    })

    const p = editor.surface.querySelector('p')!
    setRange(p, 0)
    editor.setFontFamily('palatino')
    editor.toggleBold()
    editor.setFontSize(20)

    const state = editor.getFormatState()
    expect(state.fontFamily).toBe('palatino')
    expect(state.bold).toBe(true)
    expect(state.fontSize).toBe(20)

    // Simulated typing into the pending ZWS anchor text node
    const range = window.getSelection()!.getRangeAt(0)
    const anchor = range.startContainer as Text
    anchor.data = `${anchor.data}Typed`
    range.setStart(anchor, anchor.data.length)
    range.collapse(true)
    editor.surface.dispatchEvent(new Event('input', { bubbles: true }))

    expect(editor.getMarkdown()).toBe('{font:palatino}{size:20}**Typed**{/size}{/font}')
    editor.destroy()
  })

  it('supports localized labels, JSON marks, sanitizer, and clearFormatting', () => {
    const editor = createWysiwyg({
      element: createHost(),
      mode: 'toolbar',
      inlineStyles: false,
      toolbar: ['fontFamily', 'clearFormat'],
      labels: {
        fontFamily: {
          label: 'Tipo de letra',
          options: { sans: 'Sans (Geist)', serif: 'Editorial' },
        },
      },
      value: '<p><span data-font-family="serif">Hello</span></p>',
    })

    const select = editor.toolbarElement!.querySelector<HTMLSelectElement>('[data-fontfamily-select]')!
    expect(select.getAttribute('aria-label')).toBe('Tipo de letra')
    expect(select.querySelector('option[value="sans"]')?.textContent).toBe('Sans (Geist)')
    expect(select.querySelector('option[value="serif"]')?.textContent).toBe('Editorial')

    const json = editor.getJson()
    expect(jsonToHtml(json)).toContain('<span data-font-family="serif">Hello</span>')
    expect(htmlToJson('<p><span data-font-family="mono">Code</span></p>').content[0]?.content?.[0]?.marks).toEqual([
      { type: 'fontFamily', attrs: { family: 'mono' } },
    ])
    expect(sanitizeHtml('<p><span data-font-family="georgia" data-font-size="24">Styled</span></p>'))
      .toBe('<p><span data-font-family="georgia"><span data-font-size="24">Styled</span></span></p>')

    const text = editor.surface.querySelector('span')!.firstChild as Text
    setRange(text, 0, text, 5)
    editor.clearFormatting()
    expect(editor.surface.querySelector('[data-font-family]')).toBeNull()

    editor.destroy()
  })
})

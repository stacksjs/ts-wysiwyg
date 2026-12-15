import { afterEach, describe, expect, it } from 'bun:test'
import {
  createDragHandleExtension,
  createEmojiTrigger,
  createFindReplaceExtension,
  createImageResizeExtension,
  createTableToolbarExtension,
  createWysiwyg,
  exportAsHtml,
  exportAsMarkdown,
  exportAsWordDoc,
  htmlToJson,
  jsonToHtml,
  sanitizeHtml,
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

describe('ts-wysiwyg v0.5 core parity features', () => {
  it('supports subscript & superscript marks, format state, markdown, and JSON round-trip', () => {
    const editor = createWysiwyg({
      element: makeHost(),
      value: '<p>H2O and x2</p>',
      toolbar: ['subscript', 'superscript'],
    })

    const textNode = editor.surface.querySelector('p')!.firstChild as Text
    selectText(textNode, 1, 2) // "2" in H2O
    editor.toggleSubscript()
    expect(editor.getHtml()).toContain('<sub>2</sub>')
    expect(editor.getFormatState().subscript).toBe(true)

    const tail = editor.surface.querySelector('p')!.lastChild as Text
    selectText(tail, tail.data.length - 1, tail.data.length) // "2" in x2
    editor.toggleSuperscript()
    expect(editor.getHtml()).toContain('<sup>2</sup>')
    expect(editor.getMarkdown()).toBe('H<sub>2</sub>O and x<sup>2</sup>')

    const json = htmlToJson(editor.surface)
    const rebuilt = jsonToHtml(json)
    expect(rebuilt).toContain('<sub>2</sub>')
    expect(rebuilt).toContain('<sup>2</sup>')
    editor.destroy()
  })

  it('supports nested lists via Tab / Shift+Tab and Backspace block unwrapping', () => {
    const editor = createWysiwyg({
      element: makeHost(),
      value: '<ul><li>First</li><li>Second</li></ul>',
    })

    const secondLi = editor.surface.querySelectorAll('li')[1]!
    setCaret(secondLi.firstChild!, 0)
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    expect(editor.surface.querySelector('ul > li > ul > li')?.textContent).toBe('Second')

    // Shift+Tab outdents back to top-level list
    const nestedLi = editor.surface.querySelector('ul > li > ul > li')!
    setCaret(nestedLi.firstChild!, 0)
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    expect(editor.surface.querySelectorAll(':scope > ul > li').length).toBe(2)

    // Backspace at offset 0 of a heading converts it back to <p>
    editor.setHtml('<h2>Title</h2>')
    const h2 = editor.surface.querySelector('h2')!
    setCaret(h2.firstChild!, 0)
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }))
    expect(editor.surface.querySelector('h2')).toBeNull()
    expect(editor.surface.querySelector('p')?.textContent).toBe('Title')
    editor.destroy()
  })

  it('splits non-empty task checklist items on Enter and supports <pre> Tab indent & exit', () => {
    const editor = createWysiwyg({
      element: makeHost(),
      format: 'markdown',
      value: '- [x] Ship v0.5',
    })

    const spanText = editor.surface.querySelector('li span')!.firstChild as Text
    setCaret(spanText, 4) // "Ship| v0.5"
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    const items = editor.surface.querySelectorAll('li')
    expect(items.length).toBe(2)
    expect(items[1]!.getAttribute('data-checked')).toBe('false')
    expect(items[1]!.textContent?.trim()).toBe('v0.5')

    // Code block Tab indent & double-newline exit
    editor.setHtml('<pre><code>const x = 1</code></pre>')
    const codeText = editor.surface.querySelector('pre code')!.firstChild as Text
    setCaret(codeText, 0)
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    expect(editor.surface.querySelector('pre code')?.textContent).toBe('  const x = 1')

    // Exit <pre> when caret follows \n\n
    editor.surface.querySelector('pre code')!.textContent = 'line 1\n\n'
    const endText = editor.surface.querySelector('pre code')!.firstChild as Text
    setCaret(endText, endText.data.length)
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(editor.surface.querySelector('pre code')?.textContent).toBe('line 1')
    expect(editor.surface.querySelector('p')).not.toBeNull()
    editor.destroy()
  })

  it('supports extended keyboard shortcuts, plain-text paste, and IME composition guard', () => {
    let changes = 0
    const editor = createWysiwyg({
      element: makeHost(),
      value: '<p>Hello</p>',
      onChange: () => { changes++ },
    })

    const pText = editor.surface.querySelector('p')!.firstChild as Text
    setCaret(pText, 5)

    // Cmd+Alt+2 -> H2
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: '2', metaKey: true, altKey: true, bubbles: true, cancelable: true }))
    expect(editor.surface.querySelector('h2')?.textContent).toBe('Hello')

    // Cmd+Alt+0 -> Paragraph
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: '0', metaKey: true, altKey: true, bubbles: true, cancelable: true }))
    expect(editor.surface.querySelector('p')?.textContent).toBe('Hello')

    // Cmd+Shift+8 -> Bullet list
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: '8', metaKey: true, shiftKey: true, bubbles: true, cancelable: true }))
    expect(editor.surface.querySelector('ul > li')?.textContent).toBe('Hello')

    // IME composition suppresses premature input commits until compositionend
    const before = changes
    editor.surface.dispatchEvent(new Event('compositionstart'))
    editor.surface.dispatchEvent(new Event('input'))
    expect(changes).toBe(before)
    editor.surface.dispatchEvent(new Event('compositionend'))
    expect(changes).toBe(before + 1)

    // Cmd+Shift+V forces plain-text paste (ignores text/html)
    editor.setHtml('<p></p>')
    setCaret(editor.surface.querySelector('p')!, 0)
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', metaKey: true, shiftKey: true, bubbles: true, cancelable: true }))
    const pasteEv = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent
    Object.defineProperty(pasteEv, 'clipboardData', {
      value: {
        files: [],
        getData: (type: string) => (type === 'text/html' ? '<strong>Bold</strong>' : 'Plain only'),
      },
    })
    editor.surface.dispatchEvent(pasteEv)
    expect(editor.getHtml()).not.toContain('<strong>')
    expect(editor.getText()).toContain('Plain only')
    editor.destroy()
  })

  it('applies smart typography in notion/medium modes and skips code blocks', () => {
    const editor = createWysiwyg({
      element: makeHost(),
      mode: 'notion',
      value: '<p>Wait--</p>',
    })

    const t = editor.surface.querySelector('p')!.firstChild as Text
    setCaret(t, t.data.length)
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
    expect(editor.getText()).toBe('Wait—')

    // Arrow shortcut
    editor.setHtml('<p>a -></p>')
    const t2 = editor.surface.querySelector('p')!.firstChild as Text
    setCaret(t2, t2.data.length)
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
    expect(editor.getText()).toBe('a →')

    // Skipped inside <pre>
    editor.setHtml('<pre><code>a -></code></pre>')
    const t3 = editor.surface.querySelector('pre code')!.firstChild as Text
    setCaret(t3, t3.data.length)
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
    expect(editor.surface.querySelector('pre code')?.textContent).toBe('a ->')
    editor.destroy()
  })

  it('inserts images (with upload hook), video embeds (with safe iframe sanitizer), and toggle details blocks', async () => {
    let uploadedName = ''
    const editor = createWysiwyg({
      element: makeHost(),
      value: '<p></p>',
      onUploadImage: async (file) => {
        uploadedName = file.name
        return { src: 'https://cdn.example.com/photo.webp', alt: file.name, width: '75%' }
      },
    })

    expect(editor.insertImage({ src: 'https://example.com/hero.png', alt: 'Hero', caption: 'Cover', width: '50%' })).toBe(true)
    const img = editor.surface.querySelector('figure.wysiwyg-image img') as HTMLImageElement
    expect(img.src).toBe('https://example.com/hero.png')
    expect(img.alt).toBe('Hero')
    expect(img.getAttribute('data-width')).toBe('50%')
    expect(editor.surface.querySelector('figcaption')?.textContent).toBe('Cover')

    // Paste image file invokes onUploadImage
    const fakeFile = new File(['abc'], 'pasted.png', { type: 'image/png' })
    const pasteEv = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent
    Object.defineProperty(pasteEv, 'clipboardData', {
      value: { files: [fakeFile], getData: () => '' },
    })
    editor.surface.dispatchEvent(pasteEv)
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(uploadedName).toBe('pasted.png')
    expect(editor.getHtml()).toContain('https://cdn.example.com/photo.webp')

    // Embeds: YouTube, Vimeo, Loom, MP4
    expect(editor.insertEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(true)
    expect(editor.surface.querySelector('iframe')?.src).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')
    expect(editor.insertEmbed('https://vimeo.com/123456789')).toBe(true)
    expect(editor.surface.querySelector('iframe[src*="player.vimeo.com/video/123456789"]')).not.toBeNull()
    expect(editor.insertEmbed('https://cdn.example.com/demo.mp4')).toBe(true)
    expect(editor.surface.querySelector('video[src="https://cdn.example.com/demo.mp4"]')).not.toBeNull()
    expect(editor.insertEmbed('https://evil.example.com/phish')).toBe(false)

    // Sanitizer strips untrusted iframes but keeps allowed embed hosts
    expect(sanitizeHtml('<iframe src="https://evil.example.com/x"></iframe>')).toBe('')
    expect(sanitizeHtml('<iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"></iframe>')).toContain('youtube-nocookie.com')

    // Collapsible <details> toggle block
    expect(editor.insertDetails('FAQ Question')).toBe(true)
    expect(editor.surface.querySelector('details.wysiwyg-details > summary')?.textContent).toBe('FAQ Question')
    expect(editor.getMarkdown()).toContain('<details>')
    expect(editor.getMarkdown()).toContain('<summary>FAQ Question</summary>')
    expect(editor.getJson().content.some(n => n.type === 'details')).toBe(true)
    editor.destroy()
  })

  it('extracts live Table of Contents with unique slugs, supports highlightCode, fullscreen, and source view', () => {
    const tocSnapshots: number[] = []
    const editor = createWysiwyg({
      element: makeHost(),
      format: 'markdown',
      value: '# Intro\n\n## Setup\n\n## Setup\n\n```ts\nconst a = 1\n```',
      onTocChange: items => tocSnapshots.push(items.length),
      highlightCode: (code, lang) => `<span class="hl-${lang}">${code}</span>`,
    })

    const toc = editor.getToc()
    expect(toc.map(i => `${i.level}:${i.id}`)).toEqual(['1:intro', '2:setup', '2:setup-2'])
    expect(tocSnapshots.at(-1)).toBe(3)
    expect(editor.surface.querySelector('pre code .hl-ts')?.textContent).toBe('const a = 1')

    // Fullscreen toggle + Escape exit
    expect(editor.isFullscreen()).toBe(false)
    editor.toggleFullscreen()
    expect(editor.isFullscreen()).toBe(true)
    expect(editor.root.classList.contains('is-fullscreen')).toBe(true)
    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(editor.isFullscreen()).toBe(false)

    // Source view two-way edit
    editor.toggleSourceView(true)
    expect(editor.isSourceView()).toBe(true)
    const ta = editor.root.querySelector<HTMLTextAreaElement>('textarea.wysiwyg-source')!
    expect(ta.hidden).toBe(false)
    expect(ta.value).toContain('# Intro')
    ta.value = '# Updated Title\n\nBody text'
    ta.dispatchEvent(new Event('input', { bubbles: true }))
    editor.toggleSourceView(false)
    expect(editor.isSourceView()).toBe(false)
    expect(editor.surface.querySelector('h1')?.textContent).toBe('Updated Title')
    editor.destroy()
  })
})

describe('ts-wysiwyg v0.5 tree-shakable Pro extensions', () => {
  it('createDragHandleExtension reorders, duplicates, and deletes top-level blocks', () => {
    const editor = createWysiwyg({
      element: makeHost(),
      value: '<p>First</p><p>Second</p>',
      extensions: [createDragHandleExtension()],
    })

    const secondP = editor.surface.querySelectorAll('p')[1]!
    secondP.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    const handleBtn = editor.root.querySelector<HTMLButtonElement>('.wysiwyg-drag-handle-btn')!
    handleBtn.click()

    editor.root.querySelector<HTMLButtonElement>('[data-block-action="moveUp"]')!.click()
    expect(Array.from(editor.surface.querySelectorAll('p')).map(p => p.textContent)).toEqual(['Second', 'First'])

    handleBtn.click()
    editor.root.querySelector<HTMLButtonElement>('[data-block-action="duplicate"]')!.click()
    expect(editor.surface.querySelectorAll('p').length).toBe(3)

    handleBtn.click()
    editor.root.querySelector<HTMLButtonElement>('[data-block-action="delete"]')!.click()
    expect(editor.surface.querySelectorAll('p').length).toBe(2)
    editor.destroy()
  })

  it('createTableToolbarExtension shows floating table controls inside tables and hides outside', () => {
    const editor = createWysiwyg({
      element: makeHost(),
      value: '<p>Outside</p>',
      extensions: [createTableToolbarExtension()],
    })

    const bar = editor.root.querySelector<HTMLDivElement>('.wysiwyg-table-bar')!
    expect(bar.hidden).toBe(true)

    editor.insertTable(2, 2)
    expect(bar.hidden).toBe(false)

    bar.querySelector<HTMLButtonElement>('[data-table-action="addRowAfter"]')!.click()
    expect(editor.surface.querySelectorAll('tr').length).toBe(3)

    bar.querySelector<HTMLButtonElement>('[data-table-action="deleteTable"]')!.click()
    expect(editor.surface.querySelector('table')).toBeNull()
    expect(bar.hidden).toBe(true)
    editor.destroy()
  })

  it('createFindReplaceExtension finds, counts, and replaces matches via Cmd/Ctrl+F', () => {
    const editor = createWysiwyg({
      element: makeHost(),
      value: '<p>Foo bar foo baz FOO</p>',
      extensions: [createFindReplaceExtension()],
    })

    editor.surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true, bubbles: true, cancelable: true }))
    const bar = editor.root.querySelector<HTMLDivElement>('.wysiwyg-find-bar')!
    expect(bar.hidden).toBe(false)

    const [findInput, replaceInput] = Array.from(bar.querySelectorAll<HTMLInputElement>('input'))
    const count = bar.querySelector('.wysiwyg-find-count')!
    findInput!.value = 'foo'
    findInput!.dispatchEvent(new Event('input', { bubbles: true }))
    expect(count.textContent).toBe('1 / 3')

    // Case sensitive toggle narrows to 1 match
    bar.querySelector<HTMLButtonElement>('[data-find-action="case"]')!.click()
    expect(count.textContent).toBe('1 / 1')

    // Turn off case sensitive and Replace All
    bar.querySelector<HTMLButtonElement>('[data-find-action="case"]')!.click()
    replaceInput!.value = 'qux'
    bar.querySelector<HTMLButtonElement>('[data-find-action="replaceAll"]')!.click()
    expect(editor.getText()).toBe('qux bar qux baz qux')
    expect(count.textContent).toBe('0 / 0')

    bar.querySelector<HTMLButtonElement>('[data-find-action="close"]')!.click()
    expect(bar.hidden).toBe(true)
    editor.destroy()
  })

  it('createEmojiTrigger resolves built-in & custom :shortcode: emojis', () => {
    const trigger = createEmojiTrigger({ custom: [['stacks', '🥞']] })
    expect(trigger.char).toBe(':')
    const rocket = trigger.onSearch('rock') as Array<{ id: string, value?: string }>
    expect(rocket.some(i => i.id === 'rocket' && i.value === '🚀')).toBe(true)
    const custom = trigger.onSearch('stack') as Array<{ id: string, value?: string }>
    expect(custom[0]?.value).toBe('🥞')
  })

  it('createImageResizeExtension resizes, updates alt text, and removes clicked images', () => {
    const editor = createWysiwyg({
      element: makeHost(),
      value: '<figure class="wysiwyg-image"><img src="https://example.com/a.png" alt="Old"></figure>',
      extensions: [createImageResizeExtension()],
    })

    const bar = editor.root.querySelector<HTMLDivElement>('.wysiwyg-image-bar')!
    expect(bar.hidden).toBe(true)

    const img = editor.surface.querySelector('img')!
    img.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(bar.hidden).toBe(false)

    bar.querySelector<HTMLButtonElement>('[data-image-width="50%"]')!.click()
    expect(img.getAttribute('data-width')).toBe('50%')
    expect(img.style.width).toBe('50%')

    const altInput = bar.querySelector<HTMLInputElement>('.wysiwyg-image-bar-alt')!
    altInput.value = 'New alt'
    altInput.dispatchEvent(new Event('input', { bubbles: true }))
    expect(img.alt).toBe('New alt')

    bar.querySelector<HTMLButtonElement>('[data-image-action="remove"]')!.click()
    expect(editor.surface.querySelector('img')).toBeNull()
    expect(bar.hidden).toBe(true)
    editor.destroy()
  })

  it('exportAsMarkdown, exportAsHtml, and exportAsWordDoc produce clean standalone documents', () => {
    const editor = createWysiwyg({
      element: makeHost(),
      value: '<h1>Report</h1><p><strong>Hello</strong> world</p>',
    })

    expect(exportAsMarkdown(editor)).toBe('# Report\n\n**Hello** world')
    const html = exportAsHtml(editor, { title: 'Q4 Report' })
    expect(html).toContain('<!DOCTYPE html>')
    expect(html).toContain('<title>Q4 Report</title>')
    expect(html).toContain('<strong>Hello</strong>')

    const word = exportAsWordDoc(editor, { title: 'Q4 Report' })
    expect(word).toContain('urn:schemas-microsoft-com:office:word')
    expect(word).toContain('<h1>Report</h1>')
    editor.destroy()
  })
})

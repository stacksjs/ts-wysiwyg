import type { WysiwygEditorInstance, WysiwygExtension } from '../types'
import { getSelectionRange, setSelectionRange } from '../dom/transaction'

export interface CommentReply {
  id: string
  author: string
  text: string
  createdAt: string
}

export interface CommentThread {
  id: string
  author: string
  text: string
  quote: string
  resolved: boolean
  createdAt: string
  replies: CommentReply[]
}

export interface CommentsExtensionOptions {
  /** Default author name for new comments/replies. Default `'Anonymous'`. */
  author?: string
  /** Initial threads to hydrate. */
  threads?: CommentThread[]
  /** Fired whenever threads are added, replied to, resolved, or deleted. */
  onChange?: (threads: CommentThread[]) => void
  /** Fired when the user clicks a highlighted comment inside the editor. */
  onSelect?: (thread: CommentThread) => void
}

export interface CommentsExtension extends WysiwygExtension {
  addComment: (text: string, author?: string) => CommentThread | null
  replyComment: (threadId: string, text: string, author?: string) => CommentReply | null
  resolveComment: (threadId: string, resolved?: boolean) => boolean
  deleteComment: (threadId: string) => boolean
  focusComment: (threadId: string) => boolean
  getThreads: () => CommentThread[]
  setThreads: (next: CommentThread[]) => void
}

let uid = 0
const nextId = (prefix: string): string => `${prefix}-${Date.now().toString(36)}-${++uid}`

/**
 * Inline Comments & Threads extension (Tiptap Pro / Google Docs style).
 * Highlight text and call `addComment()` (or `editor.exec('addComment', text)`)
 * to anchor a comment thread with replies, resolve/reopen, and focus support.
 */
export function createCommentsExtension(options: CommentsExtensionOptions = {}): CommentsExtension {
  let editorRef: WysiwygEditorInstance | null = null
  let threads: CommentThread[] = (options.threads || []).map(t => ({ ...t, replies: [...t.replies] }))
  const defaultAuthor = options.author || 'Anonymous'

  const notify = (): void => {
    options.onChange?.(threads.map(t => ({ ...t, replies: [...t.replies] })))
  }

  const emitDom = (): void => {
    editorRef?.surface.dispatchEvent(new Event('input', { bubbles: true }))
  }

  const markSelector = (id: string): string => `mark[data-comment-id="${id.replace(/"/g, '\\"')}"]`

  const addComment = (text: string, author: string = defaultAuthor): CommentThread | null => {
    const editor = editorRef
    const body = text.trim()
    if (!editor || !body) return null
    const range = getSelectionRange(editor.surface)
    if (!range || range.collapsed) return null

    const id = nextId('cmt')
    const quote = range.toString()
    const mark = editor.surface.ownerDocument.createElement('mark')
    mark.className = 'wysiwyg-comment'
    mark.setAttribute('data-comment-id', id)
    mark.appendChild(range.extractContents())
    range.insertNode(mark)

    const thread: CommentThread = {
      id,
      author,
      text: body,
      quote,
      resolved: false,
      createdAt: new Date().toISOString(),
      replies: [],
    }
    threads.push(thread)
    emitDom()
    notify()
    return thread
  }

  const replyComment = (threadId: string, text: string, author: string = defaultAuthor): CommentReply | null => {
    const thread = threads.find(t => t.id === threadId)
    const body = text.trim()
    if (!thread || !body) return null
    const reply: CommentReply = { id: nextId('rep'), author, text: body, createdAt: new Date().toISOString() }
    thread.replies.push(reply)
    notify()
    return reply
  }

  const resolveComment = (threadId: string, resolved: boolean = true): boolean => {
    const thread = threads.find(t => t.id === threadId)
    if (!thread) return false
    thread.resolved = resolved
    editorRef?.surface.querySelectorAll(markSelector(threadId)).forEach((el) => {
      el.classList.toggle('is-resolved', resolved)
    })
    notify()
    return true
  }

  const deleteComment = (threadId: string): boolean => {
    const idx = threads.findIndex(t => t.id === threadId)
    if (idx === -1) return false
    threads.splice(idx, 1)
    if (editorRef) {
      editorRef.surface.querySelectorAll(markSelector(threadId)).forEach((el) => {
        el.replaceWith(...Array.from(el.childNodes))
      })
      emitDom()
    }
    notify()
    return true
  }

  const focusComment = (threadId: string): boolean => {
    if (!editorRef) return false
    const mark = editorRef.surface.querySelector<HTMLElement>(markSelector(threadId))
    if (!mark) return false
    editorRef.surface.querySelectorAll('mark.wysiwyg-comment.is-active').forEach(el => el.classList.remove('is-active'))
    mark.classList.add('is-active')
    const range = editorRef.surface.ownerDocument.createRange()
    range.selectNodeContents(mark)
    setSelectionRange(editorRef.surface, range)
    mark.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
    const thread = threads.find(t => t.id === threadId)
    if (thread) options.onSelect?.(thread)
    return true
  }

  let onClick: ((_e: MouseEvent) => void) | null = null

  return {
    name: 'comments',
    addComment,
    replyComment,
    resolveComment,
    deleteComment,
    focusComment,
    getThreads: () => threads.map(t => ({ ...t, replies: [...t.replies] })),
    setThreads: (next: CommentThread[]) => {
      threads = next.map(t => ({ ...t, replies: [...t.replies] }))
      notify()
    },
    commands: {
      addComment: (_e, val) => {
        if (typeof val === 'string') addComment(val)
        else if (val && typeof val === 'object' && 'text' in val) {
          const v = val as { text: string, author?: string }
          addComment(v.text, v.author)
        }
      },
      resolveComment: (_e, val) => {
        if (typeof val === 'string') resolveComment(val, true)
      },
      deleteComment: (_e, val) => {
        if (typeof val === 'string') deleteComment(val)
      },
    },
    onInit(editor) {
      editorRef = editor
      onClick = (e: MouseEvent) => {
        const mark = (e.target as HTMLElement | null)?.closest?.('mark.wysiwyg-comment[data-comment-id]') as HTMLElement | null
        if (!mark || !editor.surface.contains(mark)) return
        const id = mark.getAttribute('data-comment-id')
        if (id) focusComment(id)
      }
      editor.surface.addEventListener('click', onClick)
    },
    onDestroy(editor) {
      if (onClick) editor.surface.removeEventListener('click', onClick)
      onClick = null
      editorRef = null
    },
  }
}

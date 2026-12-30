import type { ReactNode } from 'react'

function renderInlineText(value: string, keyPrefix: string): ReactNode[] {
  const parts: ReactNode[] = []
  const urls = /https?:\/\/[^\s<>"']+/g
  const cleanPunctuation = (text: string) => text.replace(/;\s*([a-z])/g, (_match, next: string) => `. ${next.toUpperCase()}`)
  let cursor = 0
  let index = 0
  for (const match of value.matchAll(urls)) {
    const start = match.index ?? 0
    const rawUrl = match[0]
    const url = rawUrl.replace(/[.,;!?]+$/, '')
    if (start > cursor) {
      parts.push(cleanPunctuation(value.slice(cursor, start)))
    }
    if (url) {
      parts.push(<a href={url} key={`${keyPrefix}-link-${index}`} rel="noreferrer" target="_blank">Open source ↗</a>)
      index += 1
    }
    const trailing = rawUrl.slice(url.length)
    if (trailing) parts.push(trailing)
    cursor = start + rawUrl.length
  }
  if (cursor < value.length) {
    parts.push(cleanPunctuation(value.slice(cursor)))
  }
  return parts.length ? parts : [cleanPunctuation(value)]
}

export function AgentMessage({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  let paragraph: string[] = []
  let bullets: string[] = []
  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push(<p key={`paragraph-${blocks.length}`}>{renderInlineText(paragraph.join(' '), `paragraph-${blocks.length}`)}</p>)
      paragraph = []
    }
  }
  const flushBullets = () => {
    if (bullets.length) {
      const listKey = `list-${blocks.length}`
      blocks.push(<ul key={listKey}>{bullets.map((bullet, index) => <li key={`${listKey}-${index}`}>{renderInlineText(bullet, `${listKey}-${index}`)}</li>)}</ul>)
      bullets = []
    }
  }

  text.split(/\r?\n/).forEach((line) => {
    const trimmed = line.trim()
    if (!trimmed) {
      flushParagraph()
      flushBullets()
    } else if (/^#{1,3}\s+/.test(trimmed)) {
      flushParagraph()
      flushBullets()
      blocks.push(<h3 key={`heading-${blocks.length}`}>{renderInlineText(trimmed.replace(/^#{1,3}\s+/, ''), `heading-${blocks.length}`)}</h3>)
    } else if (/^[-*]\s+/.test(trimmed)) {
      flushParagraph()
      bullets.push(trimmed.replace(/^[-*]\s+/, ''))
    } else {
      flushBullets()
      paragraph.push(trimmed)
    }
  })
  flushParagraph()
  flushBullets()
  return <div className="agent-message">{blocks}</div>
}

import { Fragment, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { parseMarkdown, type MarkdownBlock, type MarkdownInline, type MarkdownList, type MarkdownSpan } from './parseMarkdown'
import { useTooltip } from './Tooltip'

export interface MarkdownSource {
  title: string
  host: string
}

export interface MarkdownPiece {
  tag: 'h3' | 'h4' | 'h5' | 'p' | 'li' | 'tr' | 'blockquote'
  span: MarkdownSpan
  text: string
  className: string
  children: ReactNode
}

interface MarkdownProps {
  text: string
  sources?: readonly MarkdownSource[]
  size?: 'md' | 'lg'
  piece?: (piece: MarkdownPiece) => ReactNode
  lead?: ReactNode
}

const plainPiece = ({ tag: Tag, className, children }: MarkdownPiece) => <Tag className={className || undefined}>{children}</Tag>

function plainOf(nodes: MarkdownInline[]): string {
  return nodes
    .map((node) => {
      if (node.kind === 'bold') return plainOf(node.children)
      if (node.kind === 'source') return ''
      return node.text
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
}

interface Draw {
  piece: (piece: MarkdownPiece) => ReactNode
  lead?: ReactNode
  sources?: readonly MarkdownSource[]
}

const SIZE = { md: 'text-13', lg: 'text-14' } as const

const HEADING = {
  1: 'text-16 font-semi leading-snug',
  2: 'mt-sp-1 text-14 font-semi leading-snug',
  3: 'text-13 font-semi text-ink-2',
} as const

const LIST_BASE = 'm-0 flex flex-col gap-sp-1 pl-sp-5 marker:text-ink-3'
const LIST = { ul: `${LIST_BASE} list-disc`, ulSub: `${LIST_BASE} mt-sp-1 list-[circle]`, ol: `${LIST_BASE} list-decimal`, olSub: `${LIST_BASE} mt-sp-1 list-decimal` } as const

function SourceRef({ n, source }: { n: number; source?: MarkdownSource }) {
  const { t } = useTranslation()
  const text = source ? `${source.title} · ${source.host}` : t('markdown.source', { n })
  const { trigger, tip, id, open } = useTooltip(text)
  return (
    <>
      <sup
        ref={trigger.ref}
        tabIndex={0}
        aria-label={t('markdown.source', { n })}
        aria-describedby={open ? id : undefined}
        data-src={n}
        className="static mx-sp-0 inline-grid h-icon-xs min-w-sp-4 cursor-help place-items-center rounded-xs bg-sel px-sp-0 align-text-top text-11 leading-none text-ink-2 tabular-nums"
        onPointerEnter={trigger.onPointerEnter}
        onPointerLeave={trigger.onPointerLeave}
        onPointerDown={trigger.onPointerDown}
        onFocus={trigger.onFocus}
        onBlur={trigger.onBlur}
      >
        {n}
      </sup>
      {tip}
    </>
  )
}

function Inline({ nodes, sources }: { nodes: MarkdownInline[]; sources?: readonly MarkdownSource[] }) {
  return nodes.map((node, k): ReactNode => {
    switch (node.kind) {
      case 'text':
        return node.text
      case 'bold':
        return (
          <strong key={k} className="font-semi">
            <Inline nodes={node.children} sources={sources} />
          </strong>
        )
      case 'code':
        return (
          <code key={k} className="rounded-xs bg-field px-sp-1 font-mono text-[.92em]">
            {node.text}
          </code>
        )
      case 'link':
        return (
          <a key={k} href={node.href} target="_blank" rel="noopener noreferrer" className="text-accent underline underline-offset-[.2em]">
            {node.text}
          </a>
        )
      case 'source':
        return <SourceRef key={k} n={node.n} source={sources?.[node.n - 1]} />
    }
  })
}

function List({ list, draw, sub }: { list: MarkdownList; draw: Draw; sub?: boolean }) {
  const items = list.items.map((item, k) => (
    <Fragment key={k}>
      {draw.piece({
        tag: 'li',
        span: item.span,
        text: plainOf(item.inline),
        className: '',
        children: (
          <>
            {draw.lead}
            <Inline nodes={item.inline} sources={draw.sources} />
            {item.sub ? <List list={item.sub} draw={draw} sub /> : null}
          </>
        ),
      })}
    </Fragment>
  ))
  if (list.ordered) {
    return (
      <ol start={list.start === 1 ? undefined : list.start} className={sub ? LIST.olSub : LIST.ol}>
        {items}
      </ol>
    )
  }
  return <ul className={sub ? LIST.ulSub : LIST.ul}>{items}</ul>
}

function Block({ block, draw }: { block: MarkdownBlock; draw: Draw }) {
  const { piece, lead, sources } = draw
  switch (block.kind) {
    case 'heading': {
      const tag = block.level === 1 ? 'h3' : block.level === 2 ? 'h4' : 'h5'
      const children = (
        <>
          {lead}
          <Inline nodes={block.inline} sources={sources} />
        </>
      )
      return piece({ tag, span: block.span, text: plainOf(block.inline), className: HEADING[block.level], children })
    }
    case 'paragraph': {
      const children = (
        <>
          {lead}
          <Inline nodes={block.inline} sources={sources} />
        </>
      )
      return piece({ tag: 'p', span: block.span, text: plainOf(block.inline), className: '', children })
    }
    case 'list':
      return <List list={block} draw={draw} />
    case 'table':
      return (
        <div className="overflow-auto rounded-md bg-raised py-sp-1">
          <table className="w-full border-collapse text-12">
            <thead>
              <tr>
                {block.head.map((cell, k) => (
                  <th key={k} className="px-sp-3 py-sp-1 text-left text-11 font-med whitespace-nowrap text-ink-3">
                    <Inline nodes={cell} sources={sources} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <Fragment key={r}>
                  {piece({
                    tag: 'tr',
                    span: block.rowSpans[r],
                    text: row.map(plainOf).join(' · '),
                    className: '',
                    children: row.map((cell, k) => (
                      <td key={k} className="px-sp-3 pt-sp-1 pb-sp-2 align-top leading-snug">
                        {k === 0 ? lead : null}
                        <Inline nodes={cell} sources={sources} />
                      </td>
                    )),
                  })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )
    case 'quote': {
      const children = (
        <>
          <span aria-hidden="true" className="absolute -top-sp-1 left-0 font-display text-28 leading-none text-ink-3">
            “
          </span>
          {lead}
          <Inline nodes={block.inline} sources={sources} />
        </>
      )
      return piece({ tag: 'blockquote', span: block.span, text: plainOf(block.inline), className: 'relative m-0 pl-sp-5 text-ink-2', children })
    }
    case 'code':
      return (
        <pre className="m-0 overflow-auto rounded-md bg-field px-sp-3 py-sp-2 font-mono text-12 leading-snug">
          <code>{block.text}</code>
        </pre>
      )
  }
}

export function Markdown({ text, sources, size = 'md', piece = plainPiece, lead }: MarkdownProps) {
  const blocks = useMemo(() => parseMarkdown(text), [text])
  const draw = { piece, lead, sources }
  return (
    <div className={`flex min-w-0 flex-col gap-sp-2 leading-body ${SIZE[size]}`}>
      {blocks.map((block, k) => (
        <Block key={k} block={block} draw={draw} />
      ))}
    </div>
  )
}

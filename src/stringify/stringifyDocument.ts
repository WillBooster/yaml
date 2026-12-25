import type { Document } from '../doc/Document.ts'
import { isCollection, isNode, isPair } from '../nodes/identity.ts'
import type { Node } from '../nodes/Node.ts'
import type { ToStringOptions } from '../options.ts'
import {
  createStringifyContext,
  stringify,
  type LoneKeyKind,
  type StringifyContext
} from './stringify.ts'
import { indentComment, lineComment } from './stringifyComment.ts'

export function stringifyDocument(
  doc: Readonly<Document<Node, boolean>>,
  options: ToStringOptions
) {
  const lines: string[] = []
  let hasDirectives = options.directives === true
  if (options.directives !== false && doc.directives) {
    const dir = doc.directives.toString(doc)
    if (dir) {
      lines.push(dir)
      hasDirectives = true
    } else if (doc.directives.docStart) hasDirectives = true
  }
  if (hasDirectives) lines.push('---')

  const ctx: StringifyContext = createStringifyContext(doc, options)
  const { commentString } = ctx.options
  if (doc.comment) ctx.lastLoneKey = { kind: 'closed' }

  if (doc.commentBefore) {
    if (lines.length !== 1) lines.unshift('')
    const cs = commentString(doc.commentBefore)
    lines.unshift(indentComment(cs, ''))
  }

  const contentsAt = lines.length
  let chompKeep = false
  let contentComment = null
  if (doc.contents) {
    if (isNode(doc.contents)) {
      if (doc.contents.commentBefore) {
        const cs = commentString(doc.contents.commentBefore)
        lines.push(indentComment(cs, ''))
      }
      // top-level block scalars need to be indented if followed by a comment
      ctx.forceBlockIndent = !!doc.comment
      contentComment = doc.contents.comment
    }
    let body = stringify(
      doc.contents,
      ctx,
      () => (contentComment = null),
      () => (chompKeep = true)
    )
    if (contentComment) {
      const cs = commentString(contentComment)
      body = body ? body + lineComment(body, '', cs) : indentComment(cs, '')
      chompKeep = false
    }
    if (
      isNode(doc.contents) &&
      doc.contents.spaceBefore &&
      hasDirectives &&
      (body || lines.length > contentsAt)
    )
      lines.splice(contentsAt, 0, '')
    if (
      (body[0] === '|' || body[0] === '>') &&
      lines[lines.length - 1] === '---'
    ) {
      // Top-level block scalars with a preceding doc marker ought to use the
      // same line for their header.
      lines[lines.length - 1] = `--- ${body}`
    } else if (body || lines[lines.length - 1] !== '') lines.push(body)
  } else {
    lines.push(stringify(doc.contents, ctx))
  }
  const loneKey = getKindOfLastKey(doc.contents, ctx)
  const isKeyOpen =
    loneKey === 'open' || (loneKey === 'block scalar' && chompKeep)
  if (doc.directives?.docEnd || isKeyOpen) {
    const footer = doc.comment ? commentString(doc.comment) : ''
    if (!/[\r\n]/.test(footer)) {
      lines.push(footer ? `... ${footer}` : '...')
    } else if (isKeyOpen) {
      lines.push('...', indentComment(footer, ''))
    } else {
      // After the marker, the lines would belong to the next document
      if (loneKey === 'block scalar') lines.push('')
      pushFooter(lines, footer, chompKeep)
      lines.push('...')
    }
  } else {
    let dc = doc.comment
    if (dc && chompKeep) dc = dc.replace(/^\n+/, '')
    if (dc) {
      const last = lines[lines.length - 1]
      // The comment of an empty node may end with an empty line
      if ((!chompKeep || contentComment) && last && !last.endsWith('\n'))
        lines.push('')
      pushFooter(lines, commentString(dc), chompKeep)
    }
  }
  return lines.join('\n') + '\n'
}

function pushFooter(lines: string[], footer: string, chompKeep: boolean) {
  // Indentation would continue a block scalar, even in lines without a comment
  footer = footer.replace(/(^|[\r\n])[ \t]+/g, '$1')
  // A block scalar that keeps its line breaks would also keep the empty lines
  if (chompKeep) footer = footer.replace(/^[\r\n]+/, '')
  if (footer || !chompKeep) lines.push(indentComment(footer, ''))
}

function getKindOfLastKey(
  node: unknown,
  { lastLoneKey }: StringifyContext
): LoneKeyKind {
  while (lastLoneKey?.pair && isCollection(node)) {
    const item: unknown = node.items[node.items.length - 1]
    if (item === lastLoneKey.pair) return lastLoneKey.kind
    node = isPair(item) ? item.value : item
  }
  return 'closed'
}

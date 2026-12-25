import type { Document } from '../doc/Document.ts'
import { isNode, isScalar } from '../nodes/identity.ts'
import type { Node } from '../nodes/Node.ts'
import type { ToStringOptions } from '../options.ts'
import type { BlockScalar, Token } from '../parse/cst.ts'
import { Parser } from '../parse/parser.ts'
import {
  createStringifyContext,
  stringify,
  type StringifyContext
} from './stringify.ts'
import { indentComment, lineComment } from './stringifyComment.ts'

/**
 * A comment after the text may be read as a part of its last node: always if
 * the text ends `open`, and only without an empty line between them if it ends
 * with a `block scalar` as a key.
 */
type TextEnd = 'closed' | 'block scalar' | 'open' | 'empty'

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
  // Custom code may change the document while it is written
  const { comment } = doc
  if (comment) ctx.textEnd = { source: undefined }

  if (doc.commentBefore) {
    if (lines.length !== 1) lines.unshift('')
    const cs = commentString(doc.commentBefore)
    lines.unshift(indentComment(cs, ''))
  }

  const contentsAt = lines.length
  let chompKeep = false
  let contentComment = null
  let body = ''
  if (doc.contents) {
    if (isNode(doc.contents)) {
      if (doc.contents.commentBefore) {
        const cs = commentString(doc.contents.commentBefore)
        lines.push(indentComment(cs, ''))
      }
      // top-level block scalars need to be indented if followed by a comment
      ctx.forceBlockIndent = !!comment
      contentComment = doc.contents.comment
    }
    body = stringify(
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
  const hasMarker = !!doc.directives?.docEnd
  const footer = hasMarker && comment ? commentString(comment) : ''
  if (hasMarker && !/[\r\n]/.test(footer)) {
    lines.push(footer ? `... ${footer}` : '...')
    return lines.join('\n') + '\n'
  }
  if (!comment) return lines.join('\n') + '\n'

  const isRootScalar = isScalar(doc.contents)
  let end: TextEnd = ctx.textEnd?.source
    ? getTextEnd(parseContents(ctx.textEnd.source), isRootScalar)
    : 'closed'
  if (ctx.emptyNode === doc.contents) end = 'empty'
  // The comment would be that of the empty node
  if (hasMarker && isRootScalar && end === 'empty') end = 'open'
  if (end === 'open') {
    const text = footer || commentString(comment)
    if (/[\r\n]/.test(text)) lines.push('...', indentComment(text, ''))
    else lines.push(text ? `... ${text}` : '...')
  } else if (hasMarker) {
    // After the marker, the lines would belong to the next document
    if (end === 'block scalar') lines.push('')
    pushFooter(lines, footer, chompKeep)
    lines.push('...')
  } else {
    const source = chompKeep ? comment.replace(/^\n+/, '') : comment
    if (source) {
      const last = lines[lines.length - 1]
      // The comment of an empty node may end with an empty line
      if (
        (!chompKeep || contentComment) &&
        last &&
        (!last.endsWith('\n') || end === 'block scalar')
      )
        lines.push('')
      pushFooter(lines, commentString(source), chompKeep)
    }
  }
  return lines.join('\n') + '\n'
}

function getTextEnd(token: Token | undefined, isRoot: boolean): TextEnd {
  if (!token) return 'empty'
  switch (token.type) {
    case 'block-map': {
      const { key, sep, value } = token.items[token.items.length - 1]
      if (sep?.some(({ type }) => type === 'map-value-ind'))
        return value ? getTextEnd(value, false) : 'closed'
      if (key?.type === 'block-scalar')
        return getBlockScalarHeader(key).includes('+') ? 'open' : 'block scalar'
      return !key || key.type === 'block-map' || key.type === 'block-seq'
        ? 'open'
        : 'closed'
    }
    case 'block-seq': {
      const { value } = token.items[token.items.length - 1]
      return value ? getTextEnd(value, false) : 'closed'
    }
    case 'block-scalar':
      // Unindented lines may continue it
      return isRoot &&
        !/[1-9]/.test(getBlockScalarHeader(token)) &&
        !/^[ \r\n]* [^ \r\n]/.test(token.source)
        ? 'open'
        : 'closed'
    default:
      return 'closed'
  }
}

function getBlockScalarHeader({ props }: BlockScalar): string {
  const header = props.find(prop => prop.type === 'block-scalar-header')
  return header && 'source' in header ? header.source : ''
}

function parseContents(source: string): Token | undefined {
  for (const token of new Parser().parse(source))
    if (token.type === 'document') return token.value
  return undefined
}

function pushFooter(lines: string[], footer: string, chompKeep: boolean) {
  // Indentation would continue a block scalar, even in lines without a comment
  footer = footer.replace(/(^|[\r\n])[ \t]+/g, '$1')
  // A block scalar that keeps its line breaks would also keep the empty lines
  if (chompKeep) footer = footer.replace(/^[\r\n]+/, '')
  if (footer || !chompKeep) lines.push(indentComment(footer, ''))
}

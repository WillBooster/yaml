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
type TextEnd = 'closed' | 'block scalar' | 'open'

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
  // Formatting may add a comment to the document later
  const textEnd: StringifyContext['textEnd'] = { key: undefined }
  ctx.textEnd = textEnd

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
      ctx.forceBlockIndent = !!doc.comment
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
  // Formatting may change the document
  const { comment } = doc
  const footer = hasMarker && comment ? commentString(comment) : ''
  if (hasMarker && !/[\r\n]/.test(footer)) {
    lines.push(footer ? `... ${footer}` : '...')
    return lines.join('\n') + '\n'
  }
  if (!comment) return lines.join('\n') + '\n'

  const end = getTextEnd(doc, body, textEnd.key)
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

function getTextEnd(
  doc: Readonly<Document<Node, boolean>>,
  body: string,
  lastKey: string | undefined
): TextEnd {
  if (lastKey === undefined) {
    if (!isScalar(doc.contents) || isClosedScalar(body)) return 'closed'
    const token = parseContents(body)
    if (!token) return doc.directives?.docEnd ? 'open' : 'closed'
    if (token.type !== 'block-scalar') return 'closed'
    const header = getBlockScalarHeader(token)
    return isClosedScalar(`${header}\n${token.source}`) ? 'closed' : 'open'
  }
  // Custom tags may write any YAML
  const map = parseContents(lastKey)
  const key =
    map?.type === 'block-map' ? map.items[map.items.length - 1].key : undefined
  switch (key?.type) {
    case undefined:
    case 'block-map':
    case 'block-seq':
      return 'open'
    case 'block-scalar':
      return getBlockScalarHeader(key).includes('+') ? 'open' : 'block scalar'
    default:
      return 'closed'
  }
}

/**
 * @returns `true` if unindented lines can't continue the root scalar `body`.
 *   With a property, a comment, white space, or a byte order mark at its start,
 *   always `false`.
 */
const isClosedScalar = (body: string) =>
  /^(?:[^\uFEFF \t\r\n#&!|>]|[|>](?:[-+]?[1-9]|[^\r\n]*[\r\n][ \r\n]* [^ \r\n]))/.test(
    body
  )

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

import type { Document } from '../doc/Document.ts'
import type { Collection } from '../nodes/Collection.ts'
import { isCollection, isNode, isPair, isScalar } from '../nodes/identity.ts'
import type { Node } from '../nodes/Node.ts'
import type { Scalar } from '../nodes/Scalar.ts'
import type { ToStringOptions } from '../options.ts'
import {
  createStringifyContext,
  stringify,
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
  const loneKey = doc.comment ? getLoneKeyKind(doc.contents, options) : 'none'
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
  // A block scalar that keeps its line breaks would also keep the empty lines
  if (chompKeep)
    footer = footer.replace(/^(?:[ \t]*(?:\r\n?|\n))*(?:[ \t]+$)?/, '')
  // An indented line would continue a block scalar
  footer = footer.replace(/(^|[\r\n])[ \t]+(?=#)/g, '$1')
  if (footer || !chompKeep) lines.push(indentComment(footer, ''))
}

/**
 * If the last pair of `node` has only a key, a comment after an `open` one is read as a part of it, and so is one after a
 * `block scalar` without an empty line between them.
 */
function getLoneKeyKind(
  node: unknown,
  { collectionStyle = 'any' }: ToStringOptions
): 'none' | 'block scalar' | 'open' {
  const isBlock = ({ flow, items }: Collection) =>
    items.length > 0 &&
    (collectionStyle === 'any' ? !flow : collectionStyle === 'block')
  while (isCollection(node) && isBlock(node)) {
    const item: unknown = node.items[node.items.length - 1]
    if (!isPair(item)) node = item
    else if (item.value != null && !isNullInSet(item.value, node))
      node = item.value
    else {
      const { key } = item
      if (isCollection(key)) return isBlock(key) ? 'open' : 'none'
      if (isScalar(key)) return getScalarKind(key)
      return key == null || (!isNode(key) && typeof key === 'object')
        ? 'open'
        : 'none'
    }
  }
  return 'none'
}

const isNullInSet = (value: unknown, { tag }: Collection) =>
  tag === 'tag:yaml.org,2002:set' && isScalar(value) && value.value == null

function getScalarKind({ source, type, value }: Scalar) {
  if ((value == null && !source) || (value === '' && type === 'PLAIN'))
    return 'open'
  if (type === 'QUOTE_DOUBLE' || type === 'QUOTE_SINGLE') return 'none'
  return type === 'BLOCK_FOLDED' ||
    type === 'BLOCK_LITERAL' ||
    (typeof value === 'string' && value.includes('\n'))
    ? 'block scalar'
    : 'none'
}

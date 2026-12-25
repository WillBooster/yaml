import type { Document } from '../doc/Document.ts'
import { isCollection, isNode, isPair } from '../nodes/identity.ts'
import type { Node } from '../nodes/Node.ts'
import type { Pair } from '../nodes/Pair.ts'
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

  const docEndComment =
    doc.directives?.docEnd && doc.comment ? commentString(doc.comment) : ''
  const isCommentOnMarker =
    !!doc.directives?.docEnd && !/[\r\n]/.test(docEndComment)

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
      if (doc.comment && !isCommentOnMarker)
        ctx.pairBeforeComment = findLastPair(doc.contents)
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
  if (doc.directives?.docEnd) {
    if (isCommentOnMarker) {
      lines.push(docEndComment ? `... ${docEndComment}` : '...')
    } else {
      // After the marker, the lines would belong to the next document
      const footer = getFooter(docEndComment, chompKeep)
      if (footer || !chompKeep) lines.push(footer)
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
      const footer = getFooter(commentString(dc), chompKeep)
      if (footer || !chompKeep) lines.push(footer)
    }
  }
  return lines.join('\n') + '\n'
}

/** A block scalar that keeps its line breaks would also keep the empty lines at the start of the comment */
function getFooter(comment: string, chompKeep: boolean) {
  return indentComment(
    chompKeep ? comment.replace(/^(?:[ \t]*(?:\r\n?|\n))+/, '') : comment,
    ''
  )
}

function findLastPair(node: unknown): Pair | undefined {
  let last: Pair | undefined
  while (isCollection(node) && !node.flow) {
    const item: unknown = node.items[node.items.length - 1]
    last = isPair(item) ? item : undefined
    node = last ? last.value : item
  }
  return last
}

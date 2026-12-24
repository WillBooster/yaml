import type { Directives } from '../doc/directives.ts'
import { Document } from '../doc/Document.ts'
import { isCollection, isNode, isPair } from '../nodes/identity.ts'
import type { ParsedNode } from '../nodes/Node.ts'
import type {
  DocumentOptions,
  ParseOptions,
  SchemaOptions
} from '../options.ts'
import type { SourceToken } from '../parse/cst.ts'
import type * as CST from '../parse/cst.ts'
import { hasOnlyBuiltinTests } from '../schema/tags.ts'
import {
  type ComposeContext,
  composeEmptyNode,
  composeNode
} from './compose-node.ts'
import type { ComposeErrorHandler } from './composer.ts'
import { resolveEnd } from './resolve-end.ts'
import { resolveProps } from './resolve-props.ts'

export function composeDoc<
  Contents extends ParsedNode = ParsedNode,
  Strict extends boolean = true
>(
  options: ParseOptions & DocumentOptions & SchemaOptions,
  directives: Directives,
  { offset, start, value, end }: CST.Document,
  onError: ComposeErrorHandler
) {
  const opts = Object.assign({ _directives: directives }, options)
  const doc = new Document(undefined, opts) as Document.Parsed<Contents, Strict>
  const ctx: ComposeContext = {
    atKey: false,
    atRoot: true,
    directives: doc.directives,
    onlyBuiltinTests: hasOnlyBuiltinTests(doc.schema.tags),
    options: doc.options,
    schema: doc.schema
  }
  const props = resolveProps(start, {
    indicator: 'doc-start',
    next: value ?? end?.[0],
    offset,
    onError,
    parentIndent: 0,
    startOnNewline: true
  })
  if (props.found) {
    doc.directives.docStart = true
    if (
      value &&
      (value.type === 'block-map' || value.type === 'block-seq') &&
      !props.hasNewline
    )
      onError(
        props.end,
        'MISSING_CHAR',
        'Block collection cannot start on same line with directives-end marker'
      )
  }
  const contents = value
    ? composeNode(ctx, value, props, onError)
    : composeEmptyNode(ctx, props.end, start, null, props, onError)
  if (props.comment && (props.anchor || props.tag))
    splitComment(contents, start)
  // @ts-expect-error If Contents is set, let's trust the user
  doc.contents = contents

  const contentEnd = doc.contents.range[2]
  const re = resolveEnd(end, contentEnd, false, onError)
  if (re.comment) doc.comment = re.comment
  doc.range = [offset, contentEnd, re.offset]
  return doc
}

/**
 * Move the comment lines between the tag or anchor of a block collection and
 * its first item to the latter, so that they stay between them.
 */
function splitComment(contents: ParsedNode, start: SourceToken[]) {
  const first = getFirstLineNode(contents)
  if (first === contents) return
  let split = -1
  for (let i = 0; i < start.length; ++i) {
    const { type } = start[i]
    if (type === 'anchor' || type === 'tag') split = -1
    else if (type === 'newline' && split === -1) split = i + 1
  }
  if (split === -1) return
  const [before, after] = [start.slice(0, split), start.slice(split)].map(
    tokens =>
      resolveProps(tokens, {
        indicator: 'doc-start',
        next: null,
        offset: 0,
        onError: () => {},
        parentIndent: 0,
        startOnNewline: true
      })
  )
  if (!after.comment) return
  contents.commentBefore = before.comment || undefined
  contents.spaceBefore = before.spaceBefore || undefined
  prependComment(first, after.comment)
  if (after.spaceBefore) first.spaceBefore = true
}

/** @returns The node that starts on the first line of `node` */
export function getFirstLineNode(node: ParsedNode): ParsedNode {
  if (!isCollection(node) || node.flow || node.items.length === 0) return node
  const it = node.items[0]
  const first = isPair(it) ? it.key : it
  // Custom tags may add other values
  return isNode(first) ? first : node
}

export function prependComment(node: ParsedNode, comment: string) {
  const cb = node.commentBefore
  node.commentBefore = cb ? `${comment}\n${cb}` : comment
}

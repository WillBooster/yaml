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
import { resolveSplitComments } from './split-comment.ts'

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
    inKey: false,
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
  const parts =
    value && props.comment && (props.anchor || props.tag)
      ? splitComment(start)
      : undefined
  // A custom tag may set `spaceBefore`, too
  const spaceBefore = parts ? parts[0].spaceBefore : props.spaceBefore
  const contents = value
    ? composeNode(ctx, value, { ...props, spaceBefore }, onError)
    : composeEmptyNode(ctx, props.end, start, null, props, onError)
  if (parts && !moveComment(contents, parts) && props.spaceBefore)
    contents.spaceBefore = true
  // @ts-expect-error If Contents is set, let's trust the user
  doc.contents = contents

  const contentEnd = doc.contents.range[2]
  // A line break of an empty node may be between its range and `end`
  const endStart = end?.[0]?.offset ?? contentEnd
  const re = resolveEnd(end, endStart, false, onError)
  if (re.comment) doc.comment = re.comment
  doc.range = [offset, contentEnd, re.offset]
  return doc
}

export function moveSetComment(node: ParsedNode, start: SourceToken[]) {
  if (node.tag === 'tag:yaml.org,2002:set' && node.commentBefore) {
    const parts = splitComment(start)
    if (parts) moveComment(node, parts)
  }
}

/** Split at the line after that of the last tag or anchor, if comments follow */
function splitComment(start: SourceToken[]) {
  let split = -1
  for (let i = 0; i < start.length; ++i) {
    const { type } = start[i]
    if (type === 'anchor' || type === 'tag') split = -1
    else if (type === 'newline' && split === -1) split = i + 1
  }
  if (split === -1) return undefined
  const parts = resolveSplitComments(start, split)
  return parts[1].comment ? parts : undefined
}

/**
 * Move the comment lines between the tag or anchor of a block collection and
 * its first item to the latter, so that they stay between them.
 *
 * @returns `false` if there is no such item
 */
function moveComment(
  contents: ParsedNode,
  [before, after]: ReturnType<typeof resolveSplitComments>
) {
  const first = getFirstLineNode(contents)
  if (first === contents) return false
  contents.commentBefore = before.comment || undefined
  prependComment(first, after.comment)
  if (after.spaceBefore) first.spaceBefore = true
  return true
}

/** @returns The node that starts on the first line of `node` */
export function getFirstLineNode(node: ParsedNode): ParsedNode {
  if (!isCollection(node) || node.flow || node.items.length === 0) return node
  const it = node.items[0]
  const first = isPair(it) ? it.key : it
  // Custom tags may add other values, or freeze the nodes
  return isNode(first) && Object.isExtensible(first) ? first : node
}

export function prependComment(node: ParsedNode, comment: string) {
  const cb = node.commentBefore
  node.commentBefore = cb ? `${comment}\n${cb}` : comment
}

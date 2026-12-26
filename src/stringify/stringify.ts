import { anchorIsValid } from '../doc/anchors.ts'
import type { Document } from '../doc/Document.ts'
import type { Alias } from '../nodes/Alias.ts'
import {
  isAlias,
  isCollection,
  isNode,
  isPair,
  isScalar
} from '../nodes/identity.ts'
import type { Node } from '../nodes/Node.ts'
import { Pair } from '../nodes/Pair.ts'
import type { Scalar } from '../nodes/Scalar.ts'
import type { ToStringOptions } from '../options.ts'
import {
  hasCustomWriter,
  hasOnlyBuiltinTests,
  isUnresolvedBy
} from '../schema/tags.ts'
import type { CollectionTag, ScalarTag } from '../schema/types.ts'
import { stringifyComment } from './stringifyComment.ts'
import { stringifyString } from './stringifyString.ts'

export type StringifyContext = {
  actualString?: boolean
  allNullValues?: boolean
  inSet?: boolean
  anchors: Set<string>
  /** Indentation of a block scalar's contents, relative to its parent node */
  blockIndentSize?: number
  doc: Document
  forceBlockIndent?: boolean
  implicitKey?: boolean
  /**
   * The end of the text written so far if a comment after it may be read as a
   * part of it: a key without a value indicator, with its `?`, or a node that
   * custom code has written. Tracked if the document has a comment.
   */
  textEnd?: {
    isRoot?: boolean
    onlyBuiltinWriters: boolean
    root: unknown
    source: string | undefined
    /** The pair that ends the text, if it has no value, and how to close it */
    closer?: { pair: string; closed: string }
  }
  indent: string
  indentStep: string
  indentAtStart?: number
  inFlow: boolean | null
  inStringifyKey?: boolean
  /** The last node, if it was written without contents after its properties */
  emptyNode?: Node
  flowCollectionPadding: string
  /** If false, tags must be tested even if `mayMatchBuiltinTag()` is false */
  onlyBuiltinTests?: boolean
  options: Readonly<
    Required<Omit<ToStringOptions, 'collectionStyle' | 'indent'>>
  >
  resolvedAliases?: Set<Alias>
}

export function createStringifyContext(
  doc: Document,
  options: ToStringOptions
): StringifyContext {
  const opt = Object.assign(
    {
      blockQuote: true,
      commentString: stringifyComment,
      defaultKeyType: null,
      defaultStringType: 'PLAIN',
      directives: null,
      doubleQuotedAsJSON: false,
      doubleQuotedMinMultiLineLength: 40,
      falseStr: 'false',
      flowCollectionPadding: true,
      indentSeq: true,
      lineWidth: 80,
      minContentWidth: 20,
      nullStr: 'null',
      simpleKeys: false,
      singleQuote: null,
      trailingComma: false,
      trueStr: 'true',
      verifyAliasOrder: true
    },
    doc.schema.toStringOptions,
    options
  )

  let inFlow: boolean | null
  switch (opt.collectionStyle) {
    case 'block':
      inFlow = false
      break
    case 'flow':
      inFlow = true
      break
    default:
      inFlow = null
  }

  return {
    anchors: new Set(),
    doc,
    flowCollectionPadding: opt.flowCollectionPadding ? ' ' : '',
    indent: '',
    indentStep: typeof opt.indent === 'number' ? ' '.repeat(opt.indent) : '  ',
    inFlow,
    onlyBuiltinTests:
      hasOnlyBuiltinTests(doc.schema.tags) &&
      (!doc.schema.compat || hasOnlyBuiltinTests(doc.schema.compat)),
    options: opt
  }
}

function getTagObject(tags: Array<ScalarTag | CollectionTag>, item: Node) {
  if (item.tag) {
    // The writer of a built-in scalar tag can't stringify a collection
    const match = tags.filter(
      t =>
        t.tag === item.tag &&
        (t.collection ||
          !isCollection(item) ||
          !t.stringify ||
          hasCustomWriter(t, item))
    )
    // Resolvers of users may return strings that differ from their source
    const isUnresolved =
      isScalar(item) &&
      typeof item.value === 'string' &&
      match.every(t => isUnresolvedBy(t, item.value as string))
    if (match.length > 0 && !isUnresolved)
      return match.find(t => t.format === (item as Scalar).format) ?? match[0]
  }

  let tagObj: ScalarTag | CollectionTag | undefined = undefined
  let obj: unknown
  if (isScalar(item)) {
    obj = item.value
    // Prefer tags with a test, then with the same format, and then with none
    let hasTest = false
    let sameFormat = false
    for (const t of tags) {
      if (!t.identify?.(obj) || (hasTest && !t.test)) continue
      if (!hasTest && t.test) {
        hasTest = true
        sameFormat = false
        tagObj = undefined
      }
      if (!sameFormat && t.format === item.format) {
        sameFormat = true
        tagObj = t
      } else if (!t.format) tagObj ??= t
    }
  } else {
    obj = item
    tagObj = tags.find(t => t.nodeClass && obj instanceof t.nodeClass)
  }

  if (!tagObj) {
    const name =
      (obj as any)?.constructor?.name ?? (obj === null ? 'null' : typeof obj)
    throw new Error(`Tag not resolved for ${name} value`)
  }
  return tagObj
}

// needs to be called before value stringifier to allow for circular anchor refs
function stringifyProps(
  node: Node,
  tagObj: ScalarTag | CollectionTag,
  { anchors, doc }: StringifyContext
) {
  if (!doc.directives) return ''
  const props = []
  const anchor = (isScalar(node) || isCollection(node)) && node.anchor
  if (anchor && anchorIsValid(anchor)) {
    anchors.add(anchor)
    props.push(`&${anchor}`)
  }
  const tag = node.tag ?? (tagObj.default ? null : tagObj.tag)
  if (tag) props.push(doc.directives.tagString(tag))
  return props.join(' ')
}

export function stringify(
  item: unknown,
  ctx: StringifyContext,
  onComment?: () => void,
  onChompKeep?: () => void,
  /** Tag that has created `item`, if known */
  tagObj?: ScalarTag | CollectionTag
): string {
  if (isPair(item)) {
    const str = item.toString(ctx, onComment, onChompKeep)
    if (ctx.textEnd && item.toString !== Pair.prototype.toString)
      setCustomTextEnd(ctx.textEnd, ctx.indent + str, false)
    return str
  }
  const isRoot = ctx.textEnd?.root === item
  if (ctx.textEnd) {
    ctx.textEnd.source = undefined
    ctx.textEnd.closer = undefined
  }
  if (isAlias(item)) {
    if (ctx.doc.directives) return item.toString(ctx)

    if (ctx.resolvedAliases?.has(item)) {
      throw new TypeError(
        `Cannot stringify circular structure without alias nodes`
      )
    } else {
      if (ctx.resolvedAliases) ctx.resolvedAliases.add(item)
      else ctx.resolvedAliases = new Set([item])
      item = item.resolve(ctx.doc)
    }
  }

  const node = isNode(item)
    ? item
    : ctx.doc.createNode(item, { onTagObj: o => (tagObj = o) })
  tagObj ??= getTagObject(ctx.doc.schema.tags, node)

  const props = stringifyProps(node, tagObj, ctx)
  if (props.length > 0)
    ctx.indentAtStart = (ctx.indentAtStart ?? 0) + props.length + 1

  const str =
    typeof tagObj.stringify === 'function'
      ? tagObj.stringify(node as Scalar, ctx, onComment, onChompKeep)
      : isScalar(node)
        ? stringifyString(node, ctx, onComment, onChompKeep)
        : node.toString(ctx, onComment, onChompKeep)
  ctx.emptyNode = str === '' ? node : undefined
  if (
    ctx.textEnd &&
    !(ctx.textEnd.onlyBuiltinWriters && isScalar(node)) &&
    hasCustomWriter(tagObj, node)
  ) {
    setCustomTextEnd(ctx.textEnd, ctx.indent + str, isRoot)
  }
  if (!props) return str
  return isScalar(node) || str[0] === '{' || str[0] === '['
    ? `${props} ${str}`
    : `${props}\n${ctx.indent}${str}`
}

function setCustomTextEnd(
  textEnd: NonNullable<StringifyContext['textEnd']>,
  source: string,
  isRoot: boolean
) {
  textEnd.isRoot = isRoot
  textEnd.source = source
  // Custom code may have changed the text of the pair
  textEnd.closer = undefined
}

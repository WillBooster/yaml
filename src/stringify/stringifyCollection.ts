import { findCompatTag } from '../compose/compose-scalar.ts'
import type { Collection } from '../nodes/Collection.ts'
import { isNode, isPair, isScalar } from '../nodes/identity.ts'
import type { CollectionTag, ScalarTag } from '../schema/types.ts'
import type { StringifyContext } from './stringify.ts'
import { stringify } from './stringify.ts'
import { indentComment, lineComment } from './stringifyComment.ts'

interface StringifyCollectionOptions {
  blockItemPrefix: string
  flowChars: { start: '{'; end: '}' } | { start: '['; end: ']' }
  itemIndent: string
  onChompKeep?: () => void
  onComment?: () => void
}

export function stringifyCollection(
  collection: Readonly<Collection>,
  ctx: StringifyContext,
  options: StringifyCollectionOptions
) {
  const flow = ctx.inFlow ?? collection.flow
  const stringify = flow ? stringifyFlowCollection : stringifyBlockCollection
  return stringify(collection, ctx, options)
}

function stringifyBlockCollection(
  { comment, items }: Readonly<Collection>,
  ctx: StringifyContext,
  {
    blockItemPrefix,
    flowChars,
    itemIndent,
    onChompKeep,
    onComment
  }: StringifyCollectionOptions
) {
  const {
    indent,
    options: { commentString }
  } = ctx
  const itemCtx = {
    ...ctx,
    blockIndentSize: itemIndent.length - indent.length,
    indent: itemIndent
  }

  let afterLoneKey = false
  let chompKeep = false // flag for the preceding node's status
  const lines: string[] = []
  for (let i = 0; i < items.length; ++i) {
    const item = items[i]
    let comment: string | null = null
    if (isNode(item)) {
      if (!chompKeep && item.spaceBefore) lines.push('')
      addCommentBefore(ctx, lines, item.commentBefore, chompKeep)
      if (item.comment) comment = item.comment
    } else if (isPair(item)) {
      const ik = isNode(item.key) ? item.key : null
      if (ik) {
        if (!chompKeep && ik.spaceBefore) lines.push('')
        addCommentBefore(ctx, lines, ik.commentBefore, chompKeep)
      }
    }

    chompKeep = false
    let str = stringify(
      item,
      itemCtx,
      () => (comment = null),
      () => (chompKeep = true)
    )
    // Without its own `?`, an empty key would add a value to the previous key
    if (!blockItemPrefix && afterLoneKey) {
      if (/^:(?:[ \t\n]|$)/.test(str)) str = `? \n${indent}${str}`
      const closer = ctx.textEnd?.closer
      if (closer?.pair === str && closer.closed[0] === ':')
        closer.closed = `? \n${indent}${closer.closed}`
    }
    afterLoneKey = isPair(item) && item.value == null && str[0] === '?'
    if (comment) {
      const lc = lineComment(str, itemIndent, commentString(comment))
      str = str ? str + lc : lc.replace(/^ /, '')
    }
    if (chompKeep && comment) chompKeep = false
    lines.push(blockItemPrefix + str)
  }

  let str: string
  if (lines.length === 0) {
    str = flowChars.start + flowChars.end
  } else if (!indent) {
    str = lines.join('\n')
  } else {
    str = lines[0]
    for (let i = 1; i < lines.length; ++i) {
      const line = lines[i]
      str += line ? `\n${indent}${line}` : '\n'
    }
  }

  if (comment) {
    str += '\n' + indentComment(commentString(comment), indent)
    if (onComment) onComment()
  } else if (chompKeep && onChompKeep) onChompKeep()

  return str
}

function stringifyFlowCollection(
  { items }: Readonly<Collection>,
  ctx: StringifyContext,
  { flowChars, itemIndent }: StringifyCollectionOptions
) {
  const {
    indent,
    indentStep,
    flowCollectionPadding: fcPadding,
    options: { commentString }
  } = ctx
  itemIndent += indentStep
  const itemCtx: StringifyContext = {
    ...ctx,
    indent: itemIndent,
    inFlow: true
  }

  let reqNewline = false
  let linesAtValue = 0
  const lines: string[] = []
  for (let i = 0; i < items.length; ++i) {
    const item = items[i]
    let comment: string | null = null
    if (isNode(item)) {
      if (item.spaceBefore) lines.push('')
      addCommentBefore(ctx, lines, item.commentBefore, false)
      if (item.comment) comment = item.comment
    } else if (isPair(item)) {
      const ik = isNode(item.key) ? item.key : null
      if (ik) {
        if (ik.spaceBefore) lines.push('')
        addCommentBefore(ctx, lines, ik.commentBefore, false)
        if (ik.comment) reqNewline = true
      }

      const iv = isNode(item.value) ? item.value : null
      if (iv) {
        if (iv.comment) comment = iv.comment
        if (iv.commentBefore) reqNewline = true
      } else if (item.value == null && ik?.comment) {
        comment = ik.comment
      }
    }

    if (comment) reqNewline = true
    let str = stringify(item, itemCtx, () => (comment = null))
    // Without any text, there would be no item
    if (str === '' && !ctx.inStringifyKey) {
      const node = itemCtx.emptyNode
      str = isScalar(node) && node.value === '' ? '""' : getNullText(ctx)
    }
    reqNewline ||= lines.length > linesAtValue || str.includes('\n')
    if (i < items.length - 1) {
      str += ','
    } else if (ctx.options.trailingComma) {
      if (ctx.options.lineWidth > 0) {
        reqNewline ||=
          lines.reduce((sum, line) => sum + line.length + 2, 2) +
            (str.length + 2) >
          ctx.options.lineWidth
      }
      if (reqNewline) {
        str += ','
      }
    }
    if (comment) str += lineComment(str, itemIndent, commentString(comment))
    lines.push(str)
    linesAtValue = lines.length
  }

  // Nothing after the closing character can be a part of the last item
  if (ctx.textEnd) ctx.textEnd.source = undefined

  const { start, end } = flowChars
  if (lines.length === 0) {
    return start + end
  } else {
    if (!reqNewline) {
      const len = lines.reduce((sum, line) => sum + line.length + 2, 2)
      reqNewline = ctx.options.lineWidth > 0 && len > ctx.options.lineWidth
    }
    if (reqNewline) {
      let str = start
      for (const line of lines)
        str += line ? `\n${indentStep}${indent}${line}` : '\n'
      return `${str}\n${indent}${end}`
    } else {
      return `${start}${fcPadding}${lines.join(' ')}${fcPadding}${end}`
    }
  }
}

function getNullText(ctx: StringifyContext) {
  const { directives, schema } = ctx.doc
  for (const text of ['null', '~']) if (findNullTag(text, ctx)) return text
  const tag = schema.tags.find(t => resolvesToNull(t, '', ctx))
  return directives && tag ? directives.tagString(tag.tag) : 'null'
}

/** Whether a value without any text is null, also in the compatible schema. */
export function isEmptyValueNull(ctx: StringifyContext): boolean {
  const { compat } = ctx.doc.schema
  const tag = findNullTag('', ctx)
  if (!tag || !compat) return !!tag
  const compatTag = findCompatTag(compat, '')
  return compatTag?.tag === tag.tag && resolvesToNull(compatTag, '', ctx)
}

/** Finds the tag of a plain scalar without a tag if its value is null. */
function findNullTag(text: string, ctx: StringifyContext) {
  const tag = ctx.doc.schema.tags.find(
    t => t.default === true && t.test?.test(text)
  )
  return tag && resolvesToNull(tag, text, ctx) ? tag : undefined
}

function resolvesToNull(
  tag: ScalarTag | CollectionTag,
  text: string,
  { doc }: StringifyContext
) {
  if (tag.collection) return false
  let hasError = false
  try {
    const value = tag.resolve(text, () => (hasError = true), doc.options)
    return !hasError && (isScalar(value) ? value.value : value) === null
  } catch {
    return false
  }
}

function addCommentBefore(
  { indent, options: { commentString } }: StringifyContext,
  lines: string[],
  comment: string | null | undefined,
  chompKeep: boolean
) {
  if (comment && chompKeep) comment = comment.replace(/^\n+/, '')
  if (comment) {
    const ic = indentComment(commentString(comment), indent)
    lines.push(ic.trimStart()) // Avoid double indent on first line
  }
}

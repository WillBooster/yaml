import type { Document } from '../doc/Document.ts'
import { isNode, isPair } from '../nodes/identity.ts'
import type { Node } from '../nodes/Node.ts'
import type { ToStringOptions } from '../options.ts'
import { hasOnlyBuiltinWriters } from '../schema/tags.ts'
import type { CollectionTag, ScalarTag } from '../schema/types.ts'
import {
  type BlockScalar,
  type Document as CSTDocument,
  SCALAR,
  type Token
} from '../parse/cst.ts'
import { Lexer } from '../parse/lexer.ts'
import { Parser } from '../parse/parser.ts'
import {
  createStringifyContext,
  stringify,
  type StringifyContext
} from './stringify.ts'
import { isEmptyValueNull } from './stringifyCollection.ts'
import {
  indentComment,
  lineComment,
  stringifyComment
} from './stringifyComment.ts'

/**
 * How a comment after the text is read:
 * - `closed`: as the comment of the document
 * - `open`: as a part of the last node
 * - `open scalar`: as a part of the last value
 * - `kept scalar`: as in `closed`, but an empty line before it as a part of the
 *   last value
 * - `block scalar`: as in `open` without an empty line before it
 * - `empty scalar`: as in `open` without two empty lines before it
 * - `empty`: the text has no node
 */
type TextEnd =
  | 'closed'
  | 'open'
  | 'open scalar'
  | 'kept scalar'
  | 'block scalar'
  | 'empty scalar'
  | 'empty'

// Here, `\s` and `.` would differ from the white space and line breaks of YAML

/** Matches the first line of an item of a block collection. */
const ITEM =
  /^(?:[-?:](?:[ \t\r\n]|$)|(?:[!&][^ \t\r\n]*[ \t\r\n]+)*(?:"(?:[^"\\]|\\[^\r\n])*"[ \t\r\n]*|'(?:[^']|'')*'[ \t\r\n]*|[^"'|>][^\r\n]*?):(?:[ \t\r\n]|$))/

/** Matches what comes before the flow collection in a line. */
const FLOW_START =
  /^(?:---(?=[ \t]))?[ \t]*(?:[-?:][ \t]+)*(?:(?:[!&][^ \t\r\n]*[ \t\r\n]+)*(?:"(?:[^"\\]|\\[^\r\n])*"|'(?:[^']|'')*'|(?:[^ \t\r\n"'|>[{:#!&?-]|[-?:](?=[^ \t\r\n]))(?:[^: \t\r\n]|:(?=[^ \t\r\n])|[ \t]+(?![ \t#]))*):[ \t]+)?(?:[!&][^ \t\r\n]*[ \t\r\n]+)*(?=[[{])/

/** Matches a quoted scalar in a flow collection, but not quotes within a plain one. */
const QUOTED =
  /((?:[[{,][ \t]*(?:\?[ \t]+)?|:[ \t]+|[\]}][ \t]*:)(?:[!&][^ \t\r\n]*[ \t]+)*)(?:"(?:[^"\\]|\\[^\r\n])*"|'(?:[^']|'')*')(?:[ \t]*:[ \t]*(?:[!&][^ \t\r\n]*[ \t]+)*(?:"(?:[^"\\]|\\[^\r\n])*"|'(?:[^']|'')*'))?/g

export function stringifyDocument(
  doc: Readonly<Document<Node, boolean>>,
  options: ToStringOptions
) {
  const lines: string[] = []
  const ctx: StringifyContext = createStringifyContext(doc, options)
  const { directives } = ctx.options
  let hasDirectives = directives === true
  if (directives !== false && doc.directives) {
    const dir = doc.directives.toString(doc)
    if (dir) {
      lines.push(dir)
      hasDirectives = true
    } else if (doc.directives.docStart) hasDirectives = true
  }
  if (hasDirectives) lines.push('---')

  const { commentString } = ctx.options
  // Custom code may change the document while it is written
  const { comment } = doc
  // Users may set the contents to any value
  let rootTag: CollectionTag | ScalarTag | undefined
  const contents =
    isNode(doc.contents) || isPair(doc.contents)
      ? doc.contents
      : doc.createNode(doc.contents, { onTagObj: tag => (rootTag = tag) })
  if (comment)
    ctx.textEnd = {
      onlyBuiltinWriters: hasOnlyBuiltinWriters(doc.schema.tags),
      root: contents,
      source: undefined
    }

  if (doc.commentBefore) {
    if (lines.length !== 1) lines.unshift('')
    const cs = commentString(doc.commentBefore)
    lines.unshift(indentComment(cs, ''))
  }

  const contentsAt = lines.length
  let chompKeep = false
  let contentComment = null
  if (isNode(contents)) {
    if (contents.commentBefore) {
      const cs = commentString(contents.commentBefore)
      lines.push(indentComment(cs, ''))
    }
    contentComment = contents.comment
  }
  // top-level block scalars need to be indented if followed by a comment
  ctx.forceBlockIndent = !!comment
  let body = stringify(
    contents,
    ctx,
    () => (contentComment = null),
    () => (chompKeep = true),
    rootTag
  )
  if (contentComment) {
    const cs = ctx.options.commentString(contentComment)
    body = body ? body + lineComment(body, '', cs) : indentComment(cs, '')
    chompKeep = false
  }
  if (
    isNode(contents) &&
    contents.spaceBefore &&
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
  const hasMarker = !!doc.directives?.docEnd
  let footer = hasMarker && comment ? commentString(comment) : ''
  if (hasMarker && !/[\r\n]/.test(footer)) {
    lines.push(footer ? `... ${footer}` : '...')
    return lines.join('\n') + '\n'
  }
  if (!comment) return lines.join('\n') + '\n'

  const { isRoot = false, source: endSource } = ctx.textEnd ?? {}
  let end: TextEnd = endSource
    ? getTextEnd(parseDocument(getLastNode(endSource))?.value, isRoot)
    : 'closed'
  // The comment would be that of the empty node
  if (
    (hasMarker || body) &&
    ((ctx.emptyNode && !isPair(contents)) || (isRoot && end === 'empty'))
  )
    end = 'open'
  if (end !== 'open scalar' && endsWithOpenComment(lines[lines.length - 1]))
    end = 'open'
  // After the marker, the lines would belong to a document that follows
  const { closer } = ctx.textEnd ?? {}
  if (
    end === 'open' &&
    closer &&
    body.endsWith(closer.pair) &&
    isEmptyValueNull(ctx)
  ) {
    footer ||= commentString(comment)
    if (footer.trim() && (directives === false || /[\r\n]/.test(footer))) {
      lines[lines.length - 1] =
        lines[lines.length - 1].slice(0, -closer.pair.length) + closer.closed
      chompKeep = false
      end = 'closed'
    }
  }
  const isOpen = end === 'open' && (hasMarker || directives !== false)
  if (isOpen || end === 'open scalar') {
    const text = footer || commentString(comment)
    if (hasMarker || text.trim()) {
      if (/[\r\n]/.test(text)) lines.push('...', indentComment(text, ''))
      else lines.push(`... ${text}`)
    }
  } else {
    let last = lines[lines.length - 1]
    // Custom code may not tell that its text ends with such a scalar
    if (end === 'kept scalar' && endSource)
      chompKeep ||= endsWithScalar(last, endSource)
    // Neither does a node with a comment, which a formatter may write into it
    else if (
      end === 'closed' &&
      (commentString !== stringifyComment || /\s$/.test(last))
    )
      chompKeep ||= endsInKeptScalar(last)
    const source = chompKeep ? comment.replace(/^\n+/, '') : comment
    if (source) {
      if (!chompKeep) last = trimEndOfComment(last)
      lines[lines.length - 1] = last
      // The comment of an empty node may end with an empty line
      if (
        !chompKeep &&
        end !== 'open' &&
        last &&
        (!last.endsWith('\n') || end === 'block scalar')
      )
        lines.push('')
      if (end === 'empty scalar') lines.push('')
      pushFooter(lines, footer || commentString(source), chompKeep)
    }
    // After the marker, the lines would belong to the next document
    if (hasMarker) lines.push('...')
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
        return getBlockScalarHeader(key).includes('+')
          ? 'open'
          : /[^ \r\n]/.test(key.source)
            ? 'block scalar'
            : 'empty scalar'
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
        ? 'open scalar'
        : getBlockScalarHeader(token).includes('+')
          ? 'kept scalar'
          : 'closed'
    default:
      return 'closed'
  }
}

function getBlockScalarHeader({ props }: BlockScalar): string {
  const header = props.find(prop => prop.type === 'block-scalar-header')
  return header && 'source' in header ? header.source : ''
}

/** The comment of a node is a part of its scalar if custom code ignores it. */
function endsWithScalar(text: string, scalar: string): boolean {
  const source = scalar.trimStart()
  const comment = text.slice(text.lastIndexOf(source) + source.length)
  return !comment || endsInKeptScalar(scalar + comment)
}

function endsInKeptScalar(text: string): boolean {
  if (!text.includes('+')) return false
  const lastNode = getLastNode(text)
  // Without the header of such a scalar, there is no need for the lexer
  if (!/(?:^|\s)[|>][1-9]?\+[1-9]?(?:\s|$)/.test(lastNode)) return false
  const lexemes = [...new Lexer().lex(lastNode + '\n')]
  if (lexemes[lexemes.length - 2] !== SCALAR) return false
  // No lexeme between the header and the contents starts like a header
  let i = lexemes.length - 3
  while (i >= 0 && !/^[|>]/.test(lexemes[i])) i--
  return i >= 0 && lexemes[i].includes('+')
}

/** Whether a comment after the comment that ends `text` belongs to a node. */
function endsWithOpenComment(text: string): boolean {
  const trimmed = text.trimEnd()
  const lastLine = trimmed.slice(
    Math.max(trimmed.lastIndexOf('\n'), trimmed.lastIndexOf('\r')) + 1
  )
  if (!/^[ \t]*#/.test(lastLine)) return false
  const doc = parseDocument(getLastNode(text) + '\n\n#')
  return (
    (doc?.value?.type === 'block-map' || doc?.value?.type === 'block-seq') &&
    !doc.end?.some(({ type }) => type === 'comment')
  )
}

/**
 * Leaves out the lines that cannot decide how a written document ends: Only the
 * last node and the first lines of its parents can.
 */
function getLastNode(text: string): string {
  // The lines of a root scalar may be unindented
  const root = text.replace(
    /^(?:[ \t\r\n]+|#[^\r\n]*|(?:---|[!&][^ \t\r\n]*)(?=[ \t\r\n]))*/,
    ''
  )
  if (!/^[[{]/.test(root) && !ITEM.test(root)) return text
  if (text.includes('\r')) text = text.replace(/\r\n?/g, '\n')
  const lines: string[] = []
  let minIndent = Infinity
  // Whether the node may start in a line that is indented like its last one
  let isEndOfNode = false
  let isExplicitValue = false
  let end = text.length
  while ((minIndent > 0 || isEndOfNode) && end >= 0) {
    const start = end > 0 ? text.lastIndexOf('\n', end - 1) + 1 : 0
    let first = start
    while (text[first] === ' ') first++
    const char = first < end ? text[first] : ''
    const isFlowEnd = char === ']' || char === '}'
    if (!char || char === '#' || char === '\t') {
      // Such a line may be the first one of a block scalar and set its indent
      if (minIndent === Infinity || (char === '#' && first - start < minIndent))
        lines.push(text.slice(start, end))
    } else if (
      // Most lines are other items of the same list
      isEndOfNode ||
      first - start !== minIndent ||
      char !== '-' ||
      text[first + 1] !== ' '
    ) {
      const indent = first - start
      const line = text.slice(start, end)
      if (indent < minIndent || (isEndOfNode && indent === minIndent)) {
        const childIndent = isEndOfNode ? minIndent + 1 : minIndent
        const isKey =
          isExplicitValue && /^[ ?:-]*\?$/.test(line.slice(0, childIndent))
        lines.push(
          isKey
            ? line.slice(0, childIndent)
            : getFirstLineOfParent(line, childIndent)
        )
        minIndent = indent
        // The key of an explicit value, or the start of a flow collection
        isExplicitValue = /^:(?:[ \t]|$)/.test(line.slice(indent))
        isEndOfNode = isFlowEnd || isExplicitValue
      } else if (
        // The contents of a scalar may be indented like its first line
        indent === minIndent &&
        !isFlowEnd &&
        !ITEM.test(line.slice(indent))
      )
        lines.push(line)
    }
    end = start - 1
  }
  return lines.reverse().map(leaveOutFlowItems).join('\n')
}

function leaveOutFlowItems(line: string): string {
  const start = FLOW_START.exec(line)?.[0]
  if (start === undefined) return line
  let flow = line.slice(start.length)
  // A number sign in quotes or after another character starts no comment
  if (/#|[\]}][ \t]*:/.test(flow))
    flow = flow.replace(QUOTED, '$1""').replace(/([^ \t#])#+/g, '$1')
  const end = /^([^#]*[\]}])([ \t]+(?:#[^\r\n]*)?)?$/.exec(flow)
  // The end may be that of a plain value, with a flow collection as its key
  if (!end || /[\]}][ \t]*:/.test(end[1])) return line
  return `${start}[]${end[2] ?? ''}`
}

/** Leaves out another child, of which the next lines would be missing. */
function getFirstLineOfParent(line: string, childIndent: number): string {
  const indicators = /^ *(?:[-?:](?:[ \t]+|$))*/.exec(line)?.[0] ?? ''
  // With an indent of one, a scalar starts one column after its next lines
  const child = line.slice(childIndent).replace(/^[ \t]+/, '')
  if (indicators.length < childIndent || !ITEM.test(child)) return line
  const props = /^(?:[!&][^ \t\r\n]*[ \t\r\n]+)*/.exec(child)?.[0] ?? ''
  return line.slice(0, childIndent) + props
}

function parseDocument(source: string): CSTDocument | undefined {
  for (const token of new Parser().parse(source))
    if (token.type === 'document') return token
  return undefined
}

/**
 * Leaves at most one empty line after a comment that ends `text`, since more
 * would be read as a part of the comment that follows, which doesn't keep them.
 */
function trimEndOfComment(text: string): string {
  let end = text.length
  while (text[end - 1] === '\n') end--
  if (text.length - end < 2) return text
  const lastLine = text.slice(text.lastIndexOf('\n', end - 1) + 1, end)
  return lastLine.includes('#') ? text.slice(0, end + 1) : text
}

function pushFooter(lines: string[], footer: string, chompKeep: boolean) {
  // Indentation would continue a block scalar, even in lines without a comment
  footer = footer.replace(/(^|[\r\n])[ \t]+/g, '$1')
  // A block scalar that keeps its line breaks would also keep the empty lines
  if (chompKeep) footer = footer.replace(/^[\r\n]+/, '')
  if (footer || !chompKeep) lines.push(indentComment(footer, ''))
}

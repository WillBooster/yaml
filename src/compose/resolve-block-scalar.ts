import type { Range } from '../nodes/Node.ts'
import { Scalar } from '../nodes/Scalar.ts'
import type { BlockScalar } from '../parse/cst.ts'
import type { ComposeContext } from './compose-node.ts'
import type { ComposeErrorHandler } from './composer.ts'

export function resolveBlockScalar(
  ctx: ComposeContext,
  scalar: BlockScalar,
  onError: ComposeErrorHandler
): {
  value: string
  type: Scalar.BLOCK_FOLDED | Scalar.BLOCK_LITERAL | null
  comment: string
  range: Range
} {
  const start = scalar.offset
  const header = parseBlockScalarHeader(scalar, ctx.options.strict, onError)
  if (!header)
    return { value: '', type: null, comment: '', range: [start, start, start] }
  const type = header.mode === '>' ? Scalar.BLOCK_FOLDED : Scalar.BLOCK_LITERAL
  const lines = scalar.source ? splitLines(scalar.source) : []

  const bounds = contentBounds(lines, {
    base: scalar.indent,
    indicator: header.indent,
    offset: start + header.length,
    atRoot: ctx.atRoot
  }, onError)
  const { chompStart } = bounds

  // shortcut for empty contents
  if (chompStart === 0) {
    const value =
      header.chomp === '+' && lines.length > 0
        ? '\n'.repeat(Math.max(1, lines.length - 1))
        : ''
    let end = start + header.length
    if (scalar.source) end += scalar.source.length
    return { value, type, comment: header.comment, range: [start, end, end] }
  }

  let value = readBlockContent(
    lines, { ...bounds, type, explicit: !!header.indent }, onError
  )

  switch (header.chomp) {
    case '-':
      break
    case '+':
      value += '\n'.repeat(lines.length - chompStart)
      if (value[value.length - 1] !== '\n') value += '\n'
      break
    default:
      value += '\n'
  }

  const end = start + header.length + scalar.source.length
  return { value, type, comment: header.comment, range: [start, end, end] }
}

// code-gauge-allow functionCognitiveComplexity -- Explicit and inferred indentation share a scan for the first content line.
function contentBounds(
  lines: [string, string][],
  { base, indicator, offset, atRoot }: { base: number; indicator: number; offset: number; atRoot: boolean },
  onError: ComposeErrorHandler
) {
  let trimIndent = base + indicator
  let contentStart = 0
  while (contentStart < lines.length) {
    const [indent, content] = lines[contentStart]
    if (content !== '' && content !== '\r') {
      if (indent.length < trimIndent) {
        const message =
          'Block scalars with more-indented leading empty lines must use an explicit indentation indicator'
        onError(offset + indent.length, 'MISSING_CHAR', message)
      }
      if (!indicator) trimIndent = indent.length
      if (trimIndent === 0 && !atRoot) {
        onError(offset, 'BAD_INDENT', 'Block scalar values in collections must be indented')
      }
      break
    }
    if (indicator && indent.length > trimIndent) break
    if (!indicator) trimIndent = Math.max(trimIndent, indent.length)
    offset += indent.length + content.length + 1
    ++contentStart
  }

  const chompStart = contentEnd(lines, trimIndent)
  return { trimIndent, contentStart, chompStart, offset }
}

function contentEnd(lines: [string, string][], trimIndent: number) {
  let chompStart = lines.length
  while (chompStart > 0) {
    const [indent, content] = lines[chompStart - 1]
    if (indent.length > trimIndent || (content !== '' && content !== '\r')) break
    --chompStart
  }
  return chompStart
}

// code-gauge-allow functionCognitiveComplexity -- Folding carries the separator across blank and more-indented lines.
// code-gauge-allow functionNcss -- Offsets and folding both advance once per content line.
function readBlockContent(
  lines: [string, string][],
  bounds: ReturnType<typeof contentBounds> & { type: string; explicit: boolean },
  onError: ComposeErrorHandler
) {
  const { trimIndent, contentStart, chompStart, type, explicit } = bounds
  let offset = bounds.offset
  let value = ''
  let sep = ''
  let prevMoreIndented = false

  // leading whitespace is kept intact
  for (let i = 0; i < contentStart; ++i)
    value += lines[i][0].slice(trimIndent) + '\n'

  for (let i = contentStart; i < chompStart; ++i) {
    let [indent, content] = lines[i]
    offset += indent.length + content.length + 1
    const crlf = content[content.length - 1] === '\r'
    if (crlf) content = content.slice(0, -1)

    /* istanbul ignore if already caught in lexer */
    if (content && indent.length < trimIndent) {
      const src = explicit
        ? 'explicit indentation indicator'
        : 'first line'
      const message = `Block scalar lines must not be less indented than their ${src}`
      onError(offset - content.length - (crlf ? 2 : 1), 'BAD_INDENT', message)
      indent = ''
    }

    if (type === Scalar.BLOCK_LITERAL) {
      value += sep + indent.slice(trimIndent) + content
      sep = '\n'
    } else if (indent.length > trimIndent || content[0] === '\t') {
      // more-indented content within a folded block
      if (sep === ' ') sep = '\n'
      else if (!prevMoreIndented && sep === '\n') sep = '\n\n'
      value += sep + indent.slice(trimIndent) + content
      sep = '\n'
      prevMoreIndented = true
    } else if (content === '') {
      // empty line
      if (sep === '\n') value += '\n'
      else sep = '\n'
    } else {
      value += sep + content
      sep = ' '
      prevMoreIndented = false
    }
  }

  return value
}

// code-gauge-allow functionCognitiveComplexity -- Header tokens share indicator order and comment spacing checks.
// code-gauge-allow functionNcss -- Keep the offset calculation alongside the tokens responsible for diagnostics.
function parseBlockScalarHeader(
  { offset, props }: BlockScalar,
  strict: boolean,
  onError: ComposeErrorHandler
) {
  /* istanbul ignore if should not happen */
  if (props[0].type !== 'block-scalar-header') {
    onError(props[0], 'IMPOSSIBLE', 'Block scalar header not found')
    return null
  }
  const { source } = props[0]
  const mode = source[0] as '>' | '|'
  let indent = 0
  let chomp: '' | '-' | '+' = ''
  let error = -1
  for (let i = 1; i < source.length; ++i) {
    const ch = source[i]
    if (!chomp && (ch === '-' || ch === '+')) chomp = ch
    else {
      const n = Number(ch)
      if (!indent && n) indent = n
      else if (error === -1) error = offset + i
    }
  }
  if (error !== -1)
    onError(
      error,
      'UNEXPECTED_TOKEN',
      `Block scalar header includes extra characters: ${source}`
    )
  let hasSpace = false
  let comment = ''
  let length = source.length
  for (let i = 1; i < props.length; ++i) {
    const token = props[i]
    switch (token.type) {
      case 'space':
        hasSpace = true
      // fallthrough
      case 'newline':
        length += token.source.length
        break
      case 'comment':
        if (strict && !hasSpace) {
          const message =
            'Comments must be separated from other tokens by white space characters'
          onError(token, 'MISSING_CHAR', message)
        }
        length += token.source.length
        comment = token.source.substring(1)
        break
      case 'error':
        onError(token, 'UNEXPECTED_TOKEN', token.message)
        length += token.source.length
        break
      /* istanbul ignore next should not happen */
      default: {
        const message = `Unexpected token in block scalar header: ${token.type}`
        onError(token, 'UNEXPECTED_TOKEN', message)
        const ts = (token as any).source
        if (ts && typeof ts === 'string') length += ts.length
      }
    }
  }
  return { mode, indent, chomp, comment, length }
}

/** @returns Array of lines split up as `[indent, content]` */
function splitLines(source: string) {
  const lines: [string, string][] = []
  let start = 0
  let nl: number
  do {
    nl = source.indexOf('\n', start)
    const end = nl === -1 ? source.length : nl
    let i = start
    while (source[i] === ' ') ++i
    lines.push([source.slice(start, i), source.slice(i, end)])
    start = end + 1
  } while (nl !== -1)
  return lines
}

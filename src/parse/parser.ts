import type {
  SourceToken,
  Token,
  FlowScalar,
  FlowCollection,
  Document,
  BlockMap,
  BlockScalar,
  BlockSequence,
  DocumentEnd,
  TokenType
} from './cst.ts'
import { prettyToken, tokenType } from './cst.ts'
import { Lexer } from './lexer.ts'

function includesToken(list: SourceToken[], type: SourceToken['type']) {
  for (let i = 0; i < list.length; ++i) if (list[i].type === type) return true
  return false
}

const logToken =
  typeof process !== 'undefined' && process.env?.LOG_TOKENS
    ? (token: string) => console.log('|', prettyToken(token))
    : () => {}

function findNonEmptyIndex(list: SourceToken[]) {
  for (let i = 0; i < list.length; ++i) {
    switch (list[i].type) {
      case 'space':
      case 'comment':
      case 'newline':
        break
      default:
        return i
    }
  }
  return -1
}

/**
 * Find the newlines after an empty node, starting from the last token that
 * belongs to it. A comment does so if it has more than `indent`.
 */
function findTrailingNewlines(list: SourceToken[], indent: number) {
  const nl: number[] = []
  for (let i = 0; i < list.length; ++i) {
    const st = list[i]
    switch (st.type) {
      case 'newline':
        nl.push(i)
        break
      case 'space':
        break
      case 'comment':
        if (st.indent > indent) nl.length = 0
        break
      default:
        nl.length = 0
    }
  }
  return nl
}

/**
 * If the line after an empty node is a comment that is not a part of it, remove
 * that line and all after it from `list`.
 */
function splitAtComment(list: SourceToken[], indent: number) {
  const [first] = findTrailingNewlines(list, indent)
  if (first === undefined) return null
  let i = first + 1
  while (list[i]?.type === 'space') ++i
  return list[i]?.type === 'comment' ? list.splice(first + 1) : null
}

/**
 * If an empty node is followed by an empty line, remove that line and all after
 * it from `list`, for the next item of its collection or, via `pop()`, of the
 * parent of that. An empty line after a comment on its own line is a part of
 * the comment, which otherwise would move to the line of the node.
 */
function splitAtEmptyLine(list: SourceToken[], indent: number) {
  const [first, second] = findTrailingNewlines(list, indent)
  if (second === undefined) return null
  for (let i = first + 1; i < second; ++i)
    if (list[i].type !== 'space') return null
  let atNewline = false
  const indicator = list.findIndex(st => st.type === 'seq-item-ind')
  for (let i = indicator + 1; i < first; ++i) {
    const { type } = list[i]
    if (type === 'newline') atNewline = true
    else if (type === 'comment' && atNewline)
      return second + 1 < list.length ? list.splice(second + 1) : null
    else if (type !== 'space') atNewline = false
  }
  return list.splice(first + 1)
}

const isRootComment = (st: SourceToken) =>
  st.type === 'comment' && st.indent === 0

function isFlowToken(
  token: Token | null | undefined
): token is FlowScalar | FlowCollection {
  switch (token?.type) {
    case 'alias':
    case 'scalar':
    case 'single-quoted-scalar':
    case 'double-quoted-scalar':
    case 'flow-collection':
      return true
    default:
      return false
  }
}

function getPrevProps(parent: Token) {
  switch (parent.type) {
    case 'document':
      return parent.start
    case 'block-map': {
      const it = parent.items[parent.items.length - 1]
      return it.sep ?? it.start
    }
    case 'block-seq':
      return parent.items[parent.items.length - 1].start
    /* istanbul ignore next should not happen */
    default:
      return []
  }
}

/** Note: May modify input array */
function getFirstKeyStartProps(prev: SourceToken[]) {
  if (prev.length === 0) return []

  let i = prev.length
  loop: while (--i >= 0) {
    switch (prev[i].type) {
      case 'doc-start':
      case 'explicit-key-ind':
      case 'map-value-ind':
      case 'seq-item-ind':
      case 'newline':
        break loop
    }
  }
  while (prev[++i]?.type === 'space') {
    /* loop */
  }
  return prev.splice(i, prev.length)
}

/**
 * Most lists of tokens stay short, but pushing to an array reserves space for
 * at least 16 more items in V8. Note: May modify input array
 */
function addToken(list: SourceToken[], token: SourceToken) {
  switch (list.length) {
    case 0:
      return [token]
    case 1:
      return [list[0], token]
    case 2:
      return [list[0], list[1], token]
  }
  list.push(token)
  return list
}

function arrayPushArray(target: SourceToken[], source: SourceToken[]) {
  // May exhaust call stack with large `source` array
  if (source.length < 1e5) Array.prototype.push.apply(target, source)
  else for (let i = 0; i < source.length; ++i) target.push(source[i])
}

function fixFlowSeqItems(fc: FlowCollection) {
  if (fc.start.type === 'flow-seq-start') {
    for (let i = 0; i < fc.items.length; ++i) {
      const it = fc.items[i]
      if (
        it.sep &&
        !it.value &&
        !includesToken(it.start, 'explicit-key-ind') &&
        !includesToken(it.sep, 'map-value-ind')
      ) {
        const { start, key, sep } = it
        if (isFlowToken(key)) {
          if (key.end) arrayPushArray(key.end, sep)
          else key.end = sep
        } else arrayPushArray(start, sep)
        fc.items[i] = key ? { start, value: key } : { start }
      }
    }
  }
}

/**
 * A YAML concrete syntax tree (CST) parser
 *
 * ```ts
 * const src: string = ...
 * for (const token of new Parser().parse(src)) {
 *   // token: Token
 * }
 * ```
 *
 * To use the parser with a user-provided lexer:
 *
 * ```ts
 * function* parse(source: string, lexer: Lexer) {
 *   const parser = new Parser()
 *   for (const lexeme of lexer.lex(source))
 *     yield* parser.next(lexeme)
 *   yield* parser.end()
 * }
 *
 * const src: string = ...
 * const lexer = new Lexer()
 * for (const token of parse(src, lexer)) {
 *   // token: Token
 * }
 * ```
 */
export class Parser {
  private onNewLine?: (offset: number) => void

  /** If true, space and sequence indicators count as indentation */
  private atNewLine = true

  /** If true, next token is a scalar value */
  private atScalar = false

  /** Current indentation level */
  private indent = 0

  /** Current offset since the start of parsing */
  offset = 0

  /** On the same line with a block map key */
  private onKeyLine = false

  /** Top indicates the node that's currently being built */
  stack: Token[] = []

  /** The source of the current token, set in parse() */
  private source = ''

  /**
   * Completed tokens that are yet to be yielded. Collecting them here is much
   * faster than having each of the methods below be a generator.
   */
  private tokens: Token[] = []

  /** The type of the current token, set in parse() */
  private type = '' as TokenType

  /**
   * @param onNewLine - If defined, called separately with the start position of
   *   each new line (in `parse()`, including the start of input).
   */
  constructor(onNewLine?: (offset: number) => void) {
    this.onNewLine = onNewLine
  }

  /**
   * Parse `source` as a YAML stream.
   * If `incomplete`, a part of the last line may be left as a buffer for the next call.
   *
   * Errors are not thrown, but yielded as `{ type: 'error', message }` tokens.
   *
   * @returns A generator of tokens representing each directive, document, and other structure.
   */
  *parse(source: string, incomplete = false): Generator<Token, void> {
    if (this.onNewLine && this.offset === 0) this.onNewLine(0)
    for (const lexemes of this.lexer.lexInBatches(source, incomplete)) {
      for (let i = 0; i < lexemes.length; ++i) {
        this.advance(lexemes[i])
        if (this.tokens.length > 0) yield* this.takeTokens()
      }
    }
    if (!incomplete) yield* this.end()
  }

  /**
   * Advance the parser by the `source` of one lexical token.
   */
  *next(source: string): Generator<Token, void> {
    this.advance(source)
    yield* this.takeTokens()
  }

  private advance(source: string) {
    this.source = source
    logToken(source)

    if (this.atScalar) {
      this.atScalar = false
      this.addNewLines()
      this.step()
      this.offset += source.length
      return
    }

    const type = tokenType(source)
    if (!type) {
      const message = `Not a YAML token: ${source}`
      this.addNewLines()
      this.pop({ type: 'error', offset: this.offset, message, source })
      this.offset += source.length
    } else if (type === 'scalar') {
      this.atNewLine = false
      this.atScalar = true
      this.type = 'scalar'
    } else {
      this.type = type
      this.step()
      switch (type) {
        case 'single-quoted-scalar':
        case 'double-quoted-scalar':
          this.addNewLines()
          this.atNewLine = false
          break
        case 'newline':
          this.atNewLine = true
          this.indent = 0
          if (this.onNewLine) this.onNewLine(this.offset + source.length)
          break
        case 'space':
          if (this.atNewLine && source[0] === ' ') this.indent += source.length
          break
        case 'explicit-key-ind':
          if (!this.isInExplicitKey())
            this.explicitKeyDepth = this.stack.length - 1
          if (this.atNewLine) this.indent += source.length
          break
        case 'map-value-ind':
        case 'seq-item-ind':
          if (this.atNewLine) this.indent += source.length
          break
        case 'doc-mode':
        case 'flow-error-end':
          return
        default:
          this.atNewLine = false
      }
      this.offset += source.length
    }
  }

  private addNewLines() {
    if (!this.onNewLine) return
    let nl = this.source.indexOf('\n') + 1
    while (nl !== 0) {
      this.onNewLine(this.offset + nl)
      nl = this.source.indexOf('\n', nl) + 1
    }
  }

  // Must be defined after `next()`
  private lexer = new Lexer();

  /** Call at end of input to push out any remaining constructions */
  *end(): Generator<Token, void> {
    this.type = 'doc-end'
    this.popAll()
    this.moved = undefined
    yield* this.takeTokens()
  }

  private popAll() {
    while (this.stack.length > 0) {
      const top = this.peek(1)
      if (top.type === 'block-map' || top.type === 'block-seq')
        this.splitLastItem(top, 0)
      this.pop()
    }
  }

  private takeTokens() {
    const { tokens } = this
    this.tokens = []
    return tokens
  }

  private get sourceToken() {
    const st: SourceToken = {
      type: this.type as SourceToken['type'],
      offset: this.offset,
      indent: this.indent,
      source: this.source
    }
    return st
  }

  private isRepeated = false

  /** Pass the current token to the parent, without a call for each level of a deeply nested collection */
  private popAndRepeat() {
    this.pop()
    this.isRepeated = true
  }

  private step() {
    do {
      this.isRepeated = false
      this.stepOnce()
    } while (this.isRepeated)
    this.moved = undefined
  }

  private stepOnce(): void {
    const top = this.peek(1)
    if (this.type === 'doc-end' && top?.type !== 'doc-end') {
      this.popAll()
      this.stack.push({
        type: 'doc-end',
        offset: this.offset,
        source: this.source
      })
      return
    }
    if (!top) return this.stream()
    switch (top.type) {
      case 'document':
        return this.document(top)
      case 'alias':
      case 'scalar':
      case 'single-quoted-scalar':
      case 'double-quoted-scalar':
        return this.scalar(top)
      case 'block-scalar':
        return this.blockScalar(top)
      case 'block-map':
        return this.blockMap(top)
      case 'block-seq':
        return this.blockSequence(top)
      case 'flow-collection':
        return this.flowCollection(top)
      case 'doc-end':
        return this.documentEnd(top)
    }
    /* istanbul ignore next should not happen */
    this.pop()
  }

  private peek(n: number) {
    return this.stack[this.stack.length - n]
  }

  /** Separate what follows an empty last item from it */
  private splitLastItem(top: BlockMap | BlockSequence, indent: number) {
    const it = top.items[top.items.length - 1]
    if (it.value) return
    const isSeqItem =
      top.type === 'block-seq' &&
      !this.isMoved(it.start) &&
      includesToken(it.start, 'seq-item-ind')
    const list = isSeqItem ? it.start : it.sep
    if (!list || this.isInExplicitKey()) return
    const rootIndent = this.getIndentOfEndingDocument()
    let start = splitAtComment(
      list,
      rootIndent > 0 ? Math.min(top.indent, rootIndent - 1) : top.indent
    )
    if (!start && (this.type !== 'doc-end' || list.some(isRootComment)))
      start = splitAtEmptyLine(list, indent)
    if (start) top.items.push({ start })
  }

  /**
   * At the end of a document, comments with the indent of its contents or more
   * are never moved out of these, as they would move again when parsed again.
   *
   * @returns 0 if the document does not end, or if its contents have no indent
   */
  private getIndentOfEndingDocument() {
    if (this.type !== 'doc-start' && this.type !== 'doc-end') return 0
    const root = this.stack[1]
    return root?.type === 'block-map' || root?.type === 'block-seq'
      ? root.indent
      : 0
  }

  /** The position in `stack` of the outermost block map that may have an unfinished explicit key */
  private explicitKeyDepth = 0

  /**
   * Keys that are collections include their comments in their names as object
   * properties, so these must stay in the key when a part of it ends.
   */
  private isInExplicitKey() {
    const map = this.stack[this.explicitKeyDepth]
    if (map?.type !== 'block-map') return false
    const it = map.items[map.items.length - 1]
    return it.explicitKey === true && !it.sep
  }

  /** The space and comments that `pop()` last moved to a parent, maybe the first of many for this token */
  private moved?: { list: SourceToken[]; length: number; indent: number }

  private isMoved(list: SourceToken[]) {
    return this.moved?.list === list && this.moved.length === list.length
  }

  /** @returns the largest indent of the comments, or `NaN` if `list` has more than space and comments */
  private getCommentIndent(list: SourceToken[]) {
    if (this.moved && this.isMoved(list)) return this.moved.indent
    if (findNonEmptyIndex(list) !== -1) return NaN
    let indent = -1
    for (const st of list)
      if (st.type === 'comment') indent = Math.max(indent, st.indent)
    this.moved = { list, length: list.length, indent }
    return indent
  }

  private pop(error?: Token): void {
    const token = error ?? this.stack.pop()
    /* istanbul ignore if should not happen */
    if (!token) {
      const message = 'Tried to pop an empty stack'
      this.tokens.push({
        type: 'error',
        offset: this.offset,
        source: '',
        message
      })
    } else if (this.stack.length === 0) {
      this.tokens.push(token)
    } else {
      const top = this.peek(1)
      if (token.type === 'block-scalar') {
        // Block scalars use their parent rather than header indent
        token.indent = 'indent' in top ? top.indent : 0
      } else if (token.type === 'flow-collection' && top.type === 'document') {
        // Ignore all indent for top-level flow collections
        token.indent = 0
      }
      if (token.type === 'flow-collection') fixFlowSeqItems(token)
      switch (top.type) {
        case 'document':
          top.value = token
          break
        case 'block-scalar':
          top.props.push(token) // error
          break
        case 'block-map': {
          const it = top.items[top.items.length - 1]
          if (it.value) {
            top.items.push({ start: [], key: token, sep: [] })
            this.onKeyLine = true
            return
          } else if (it.sep) {
            it.value = token
          } else {
            Object.assign(it, { key: token, sep: [] })
            this.onKeyLine = !it.explicitKey
            return
          }
          break
        }
        case 'block-seq': {
          const it = top.items[top.items.length - 1]
          if (it.value) top.items.push({ start: [], value: token })
          else it.value = token
          break
        }
        case 'flow-collection': {
          const it = top.items[top.items.length - 1]
          if (!it || it.value)
            top.items.push({ start: [], key: token, sep: [] })
          else if (it.sep) it.value = token
          else Object.assign(it, { key: token, sep: [] })
          return
        }
        /* istanbul ignore next should not happen */
        default:
          this.pop()
          this.pop(token)
      }

      if (
        (top.type === 'document' ||
          top.type === 'block-map' ||
          top.type === 'block-seq') &&
        (token.type === 'block-map' || token.type === 'block-seq')
      ) {
        const last = token.items[token.items.length - 1]
        // A sequence may have the same indent as the map that it is a value of
        const maxIndent =
          top.type === 'block-map' &&
          top.indent === token.indent &&
          this.getIndentOfEndingDocument() !== top.indent &&
          !this.isInExplicitKey()
            ? token.indent
            : token.indent - 1
        if (
          last &&
          !last.sep &&
          !last.value &&
          last.start.length > 0 &&
          this.getCommentIndent(last.start) <=
            (token.indent === 0 ? Infinity : maxIndent)
        ) {
          if (top.type === 'document') top.end = last.start
          else top.items.push({ start: last.start })
          token.items.splice(-1, 1)
        }
      }
    }
  }

  private stream(): void {
    switch (this.type) {
      case 'directive-line':
        this.tokens.push({
          type: 'directive',
          offset: this.offset,
          source: this.source
        })
        return
      case 'byte-order-mark':
      case 'space':
      case 'comment':
      case 'newline':
        this.tokens.push(this.sourceToken)
        return
      case 'doc-mode':
      case 'doc-start': {
        const doc: Document = {
          type: 'document',
          offset: this.offset,
          start: []
        }
        if (this.type === 'doc-start') doc.start.push(this.sourceToken)
        this.stack.push(doc)
        return
      }
    }
    this.tokens.push({
      type: 'error',
      offset: this.offset,
      message: `Unexpected ${this.type} token in YAML stream`,
      source: this.source
    })
  }

  private document(doc: Document): void {
    if (doc.value) return this.lineEnd(doc)
    switch (this.type) {
      case 'doc-start': {
        if (findNonEmptyIndex(doc.start) !== -1) {
          this.popAndRepeat()
        } else doc.start.push(this.sourceToken)
        return
      }
      case 'anchor':
      case 'tag':
      case 'space':
      case 'comment':
      case 'newline':
        doc.start.push(this.sourceToken)
        return
    }
    const bv = this.startBlockValue(doc)
    if (bv) this.stack.push(bv)
    else {
      this.tokens.push({
        type: 'error',
        offset: this.offset,
        message: `Unexpected ${this.type} token in YAML document`,
        source: this.source
      })
    }
  }

  private scalar(scalar: FlowScalar) {
    if (this.type === 'map-value-ind') {
      const prev = getPrevProps(this.peek(2))
      const start = getFirstKeyStartProps(prev)

      let sep: SourceToken[]
      if (scalar.end) {
        sep = scalar.end
        sep.push(this.sourceToken)
        delete scalar.end
      } else sep = [this.sourceToken]

      const map: BlockMap = {
        type: 'block-map',
        offset: scalar.offset,
        indent: scalar.indent,
        items: [{ start, key: scalar, sep }]
      }
      this.onKeyLine = true
      this.stack[this.stack.length - 1] = map
    } else this.lineEnd(scalar)
  }

  private blockScalar(scalar: BlockScalar) {
    switch (this.type) {
      case 'space':
      case 'comment':
      case 'newline':
        scalar.props.push(this.sourceToken)
        return
      case 'scalar':
        scalar.source = this.source
        // block-scalar source includes trailing newline
        this.atNewLine = true
        this.indent = 0
        this.pop()
        break
      /* istanbul ignore next should not happen */
      default:
        this.popAndRepeat()
    }
  }

  private blockMap(map: BlockMap) {
    const it = map.items[map.items.length - 1]

    // it.sep is true-ish if pair already has key or : separator
    switch (this.type) {
      case 'newline':
        this.onKeyLine = false
        if (it.value) {
          const end = 'end' in it.value ? it.value.end : undefined
          const last = Array.isArray(end) ? end[end.length - 1] : undefined
          if (last?.type === 'comment') end?.push(this.sourceToken)
          else map.items.push({ start: [this.sourceToken] })
        } else if (it.sep) {
          it.sep = addToken(it.sep, this.sourceToken)
        } else {
          it.start = addToken(it.start, this.sourceToken)
        }
        return
      case 'space':
      case 'comment':
        if (it.value) {
          map.items.push({ start: [this.sourceToken] })
        } else if (it.sep) {
          it.sep = addToken(it.sep, this.sourceToken)
        } else {
          if (this.atIndentedComment(it.start, map.indent)) {
            const prev = map.items[map.items.length - 2]
            const end = (prev?.value as { end: SourceToken[] })?.end
            if (Array.isArray(end)) {
              arrayPushArray(end, it.start)
              end.push(this.sourceToken)
              map.items.pop()
              return
            }
          }
          it.start = addToken(it.start, this.sourceToken)
        }
        return
    }

    if (this.indent >= map.indent) {
      const atMapIndent = !this.onKeyLine && this.indent === map.indent
      const atNextItem =
        atMapIndent &&
        (it.sep || it.explicitKey) &&
        this.type !== 'seq-item-ind'

      // For empty nodes, assign newline-separated not indented empty tokens to following node
      let start: SourceToken[] = []
      if (atNextItem && it.sep && !it.value) {
        if (this.isInExplicitKey()) {
          // Where line breaks are is a part of the name of the key, too
          const [, second] = findTrailingNewlines(it.sep, map.indent)
          if (second !== undefined) start = it.sep.splice(second)
        } else
          start =
            splitAtComment(it.sep, map.indent) ??
            splitAtEmptyLine(it.sep, map.indent) ??
            []
      }

      switch (this.type) {
        case 'anchor':
        case 'tag':
          if (atNextItem || it.value) {
            start.push(this.sourceToken)
            map.items.push({ start })
            this.onKeyLine = true
          } else if (it.sep) {
            it.sep = addToken(it.sep, this.sourceToken)
          } else {
            it.start = addToken(it.start, this.sourceToken)
          }
          return

        case 'explicit-key-ind':
          if (!it.sep && !it.explicitKey) {
            it.start = addToken(it.start, this.sourceToken)
            it.explicitKey = true
          } else if (atNextItem || it.value) {
            start.push(this.sourceToken)
            map.items.push({ start, explicitKey: true })
          } else {
            this.stack.push({
              type: 'block-map',
              offset: this.offset,
              indent: this.indent,
              items: [{ start: [this.sourceToken], explicitKey: true }]
            })
          }
          this.onKeyLine = true
          return

        case 'map-value-ind':
          if (it.explicitKey) {
            if (!it.sep) {
              if (
                includesToken(it.start, 'newline') &&
                this.indent <= map.indent
              ) {
                Object.assign(it, { key: null, sep: [this.sourceToken] })
              } else {
                const start = getFirstKeyStartProps(it.start)
                this.stack.push({
                  type: 'block-map',
                  offset: this.offset,
                  indent: this.indent,
                  items: [{ start, key: null, sep: [this.sourceToken] }]
                })
              }
            } else if (it.value) {
              map.items.push({ start: [], key: null, sep: [this.sourceToken] })
            } else if (atMapIndent && includesToken(it.sep, 'map-value-ind')) {
              map.items.push({ start, key: null, sep: [this.sourceToken] })
            } else if (includesToken(it.sep, 'map-value-ind')) {
              const start = getFirstKeyStartProps(it.sep)
              this.stack.push({
                type: 'block-map',
                offset: this.offset,
                indent: this.indent,
                items: [{ start, key: null, sep: [this.sourceToken] }]
              })
            } else if (
              isFlowToken(it.key) &&
              !includesToken(it.sep, 'newline')
            ) {
              const start = getFirstKeyStartProps(it.start)
              const key = it.key
              const sep = it.sep
              sep.push(this.sourceToken)
              // @ts-expect-error type guard is wrong here
              delete it.key
              // @ts-expect-error type guard is wrong here
              delete it.sep
              this.stack.push({
                type: 'block-map',
                offset: this.offset,
                indent: this.indent,
                items: [{ start, key, sep }]
              })
            } else if (start.length > 0) {
              // Not actually at next item
              it.sep = it.sep.concat(start, this.sourceToken)
            } else {
              it.sep = addToken(it.sep, this.sourceToken)
            }
          } else {
            if (!it.sep) {
              Object.assign(it, { key: null, sep: [this.sourceToken] })
            } else if (it.value || atNextItem) {
              map.items.push({ start, key: null, sep: [this.sourceToken] })
            } else if (includesToken(it.sep, 'map-value-ind')) {
              // On the line of the outer key, they are those of the collection
              const start = includesToken(it.sep, 'newline')
                ? getFirstKeyStartProps(it.sep)
                : []
              this.stack.push({
                type: 'block-map',
                offset: this.offset,
                indent: this.indent,
                items: [{ start, key: null, sep: [this.sourceToken] }]
              })
            } else {
              it.sep = addToken(it.sep, this.sourceToken)
            }
          }
          this.onKeyLine = true
          return

        case 'alias':
        case 'scalar':
        case 'single-quoted-scalar':
        case 'double-quoted-scalar': {
          const fs = this.flowScalar(this.type)
          if (atNextItem || it.value) {
            map.items.push({ start, key: fs, sep: [] })
            this.onKeyLine = true
          } else if (it.sep) {
            this.stack.push(fs)
          } else {
            Object.assign(it, { key: fs, sep: [] })
            this.onKeyLine = true
          }
          return
        }

        default: {
          const bv = this.startBlockValue(map)
          if (bv) {
            if (bv.type === 'block-seq') {
              if (
                !it.explicitKey &&
                it.sep &&
                !includesToken(it.sep, 'newline')
              ) {
                this.pop({
                  type: 'error',
                  offset: this.offset,
                  message: 'Unexpected block-seq-ind on same line with key',
                  source: this.source
                })
                return
              }
            } else if (
              atMapIndent &&
              (it.sep || it.explicitKey || start.length > 0)
            ) {
              map.items.push({ start })
            }
            this.stack.push(bv)
            return
          }
          if (start.length > 0) map.items.push({ start })
        }
      }
    } else this.splitLastItem(map, this.indent)
    this.popAndRepeat()
  }

  private blockSequence(seq: BlockSequence) {
    if (this.indent <= seq.indent) {
      switch (this.type) {
        case 'space':
        case 'comment':
        case 'newline':
          break
        default:
          this.splitLastItem(seq, this.indent)
      }
    }
    this.blockSequenceItem(seq)
  }

  private blockSequenceItem(seq: BlockSequence) {
    const it = seq.items[seq.items.length - 1]
    switch (this.type) {
      case 'newline':
        if (it.value) {
          const end = 'end' in it.value ? it.value.end : undefined
          const last = Array.isArray(end) ? end[end.length - 1] : undefined
          if (last?.type === 'comment') end?.push(this.sourceToken)
          else seq.items.push({ start: [this.sourceToken] })
        } else it.start = addToken(it.start, this.sourceToken)
        return
      case 'space':
      case 'comment':
        if (it.value) seq.items.push({ start: [this.sourceToken] })
        else {
          if (this.atIndentedComment(it.start, seq.indent)) {
            const prev = seq.items[seq.items.length - 2]
            const end = (prev?.value as { end: SourceToken[] })?.end
            if (Array.isArray(end)) {
              arrayPushArray(end, it.start)
              end.push(this.sourceToken)
              seq.items.pop()
              return
            }
          }
          it.start = addToken(it.start, this.sourceToken)
        }
        return
      case 'anchor':
      case 'tag':
        if (it.value || this.indent <= seq.indent) break
        it.start = addToken(it.start, this.sourceToken)
        return
      case 'seq-item-ind':
        if (this.indent !== seq.indent) break
        if (it.value || includesToken(it.start, 'seq-item-ind'))
          seq.items.push({ start: [this.sourceToken] })
        else it.start = addToken(it.start, this.sourceToken)
        return
    }
    if (this.indent > seq.indent) {
      const bv = this.startBlockValue(seq)
      if (bv) {
        this.stack.push(bv)
        return
      }
    }
    this.popAndRepeat()
  }

  private flowCollection(fc: FlowCollection) {
    const it = fc.items[fc.items.length - 1]
    if (this.type === 'flow-error-end') {
      let top: Token | undefined
      do {
        this.pop()
        top = this.peek(1)
      } while (top?.type === 'flow-collection')
    } else if (fc.end.length === 0) {
      switch (this.type) {
        case 'comma':
        case 'explicit-key-ind':
          if (!it || it.sep) fc.items.push({ start: [this.sourceToken] })
          else it.start = addToken(it.start, this.sourceToken)
          return

        case 'map-value-ind':
          if (!it || it.value)
            fc.items.push({ start: [], key: null, sep: [this.sourceToken] })
          else if (it.sep) it.sep = addToken(it.sep, this.sourceToken)
          else Object.assign(it, { key: null, sep: [this.sourceToken] })
          return

        case 'space':
        case 'comment':
        case 'newline':
        case 'anchor':
        case 'tag':
          if (!it || it.value) fc.items.push({ start: [this.sourceToken] })
          else if (it.sep) it.sep = addToken(it.sep, this.sourceToken)
          else it.start = addToken(it.start, this.sourceToken)
          return

        case 'alias':
        case 'scalar':
        case 'single-quoted-scalar':
        case 'double-quoted-scalar': {
          const fs = this.flowScalar(this.type)
          if (!it || it.value) fc.items.push({ start: [], key: fs, sep: [] })
          else if (it.sep) this.stack.push(fs)
          else Object.assign(it, { key: fs, sep: [] })
          return
        }

        case 'flow-map-end':
        case 'flow-seq-end':
          fc.end.push(this.sourceToken)
          return
      }
      const bv = this.startBlockValue(fc)
      /* istanbul ignore else should not happen */
      if (bv) this.stack.push(bv)
      else {
        this.popAndRepeat()
      }
    } else {
      const parent = this.peek(2)
      if (
        parent.type === 'block-map' &&
        ((this.type === 'map-value-ind' && parent.indent === fc.indent) ||
          (this.type === 'newline' &&
            !parent.items[parent.items.length - 1].sep))
      ) {
        this.popAndRepeat()
      } else if (
        this.type === 'map-value-ind' &&
        parent.type !== 'flow-collection'
      ) {
        const prev = getPrevProps(parent)
        const start = getFirstKeyStartProps(prev)
        fixFlowSeqItems(fc)
        const sep = fc.end.splice(1, fc.end.length)
        sep.push(this.sourceToken)
        const map: BlockMap = {
          type: 'block-map',
          offset: fc.offset,
          indent: fc.indent,
          items: [{ start, key: fc, sep }]
        }
        this.onKeyLine = true
        this.stack[this.stack.length - 1] = map
      } else {
        this.lineEnd(fc)
      }
    }
  }

  private flowScalar(
    type: 'alias' | 'scalar' | 'single-quoted-scalar' | 'double-quoted-scalar'
  ) {
    return {
      type,
      offset: this.offset,
      indent: this.indent,
      source: this.source
    } as FlowScalar
  }

  private startBlockValue(parent: Token) {
    switch (this.type) {
      case 'alias':
      case 'scalar':
      case 'single-quoted-scalar':
      case 'double-quoted-scalar':
        return this.flowScalar(this.type)
      case 'block-scalar-header':
        return {
          type: 'block-scalar',
          offset: this.offset,
          indent: this.indent,
          props: [this.sourceToken],
          source: ''
        } as BlockScalar
      case 'flow-map-start':
      case 'flow-seq-start':
        return {
          type: 'flow-collection',
          offset: this.offset,
          indent: this.indent,
          start: this.sourceToken,
          items: [],
          end: []
        } as FlowCollection
      case 'seq-item-ind':
        return {
          type: 'block-seq',
          offset: this.offset,
          indent: this.indent,
          items: [{ start: [this.sourceToken] }]
        } as BlockSequence
      case 'explicit-key-ind': {
        this.onKeyLine = true
        const prev = getPrevProps(parent)
        const start = getFirstKeyStartProps(prev)
        start.push(this.sourceToken)
        return {
          type: 'block-map',
          offset: this.offset,
          indent: this.indent,
          items: [{ start, explicitKey: true }]
        } as BlockMap
      }
      case 'map-value-ind': {
        this.onKeyLine = true
        const prev = getPrevProps(parent)
        const start = getFirstKeyStartProps(prev)
        return {
          type: 'block-map',
          offset: this.offset,
          indent: this.indent,
          items: [{ start, key: null, sep: [this.sourceToken] }]
        } as BlockMap
      }
    }
    return null
  }

  private atIndentedComment(start: SourceToken[], indent: number) {
    if (this.type !== 'comment') return false
    if (this.indent <= indent) return false
    return start.every(st => st.type === 'newline' || st.type === 'space')
  }

  private documentEnd(docEnd: DocumentEnd) {
    if (this.type !== 'doc-mode') {
      if (docEnd.end) docEnd.end.push(this.sourceToken)
      else docEnd.end = [this.sourceToken]
      if (this.type === 'newline') this.pop()
    }
  }

  private lineEnd(token: Document | FlowCollection | FlowScalar) {
    switch (this.type) {
      case 'comma':
      case 'doc-start':
      case 'doc-end':
      case 'flow-seq-end':
      case 'flow-map-end':
      case 'map-value-ind':
        this.popAndRepeat()
        break
      case 'newline':
        this.onKeyLine = false
      // fallthrough
      case 'space':
      case 'comment':
      default:
        // all other values are errors
        if (token.end) token.end.push(this.sourceToken)
        else token.end = [this.sourceToken]
        if (this.type === 'newline') this.pop()
    }
  }
}

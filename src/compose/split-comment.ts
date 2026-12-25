import type { ParsedNode } from '../nodes/Node.ts'
import type { SourceToken } from '../parse/cst.ts'
import { resolveProps } from './resolve-props.ts'

/** Resolve the comments before and from `split` on, ignoring errors */
export const resolveSplitComments = (tokens: SourceToken[], split: number) =>
  [tokens.slice(0, split), tokens.slice(split)].map(part =>
    resolveProps(part, {
      indicator: 'doc-start',
      next: null,
      offset: 0,
      onError: () => {},
      parentIndent: 0,
      startOnNewline: true
    })
  )

/**
 * An empty item or key has all of its comments as `comment`. Move those before
 * its indicator, or all of them if it has none, to `commentBefore`.
 */
export function splitEmptyNodeComment(
  node: ParsedNode,
  start: SourceToken[],
  indicator: SourceToken | null
) {
  const split = indicator ? start.indexOf(indicator) : start.length
  const rest = start.slice(indicator ? split + 1 : split)
  const [before, after] = resolveSplitComments(
    start.slice(0, split).concat(rest),
    split
  )
  if (!before.comment) return
  node.commentBefore = before.comment
  node.comment = after.comment || undefined
}

export function prependComment(node: ParsedNode, comment: string) {
  const cb = node.commentBefore
  node.commentBefore = cb ? `${comment}\n${cb}` : comment
}

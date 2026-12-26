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

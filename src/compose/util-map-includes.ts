import { isScalar } from '../nodes/identity.ts'
import type { ParsedNode } from '../nodes/Node.ts'
import type { Pair } from '../nodes/Pair.ts'
import type { ComposeContext } from './compose-node.ts'

/**
 * Create a function that tells if a map already includes a key.
 *
 * It must be called exactly once for each key of the map, in order, as it
 * remembers the scalar keys to avoid comparing each key with all earlier ones.
 */
export function createMapIncludes(
  ctx: ComposeContext,
  items: Pair<ParsedNode>[]
): (search: ParsedNode) => boolean {
  const { uniqueKeys } = ctx.options
  if (uniqueKeys === false) return () => false
  if (typeof uniqueKeys === 'function')
    return search => items.some(pair => uniqueKeys(pair.key, search))
  const seen = new Set<unknown>()
  return search => {
    // Unlike for a Set, NaN is not equal to itself in YAML keys
    if (!isScalar(search) || Number.isNaN(search.value)) return false
    if (seen.has(search.value)) return true
    seen.add(search.value)
    return false
  }
}

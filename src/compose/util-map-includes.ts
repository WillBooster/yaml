import { isScalar } from '../nodes/identity.ts'
import type { ParsedNode } from '../nodes/Node.ts'
import type { Pair } from '../nodes/Pair.ts'
import type { ComposeContext } from './compose-node.ts'

/** Creating a set for a map with fewer keys is slower than comparing them */
const minSetSize = 8

/**
 * Create a function that tells if a map already includes a key.
 *
 * It must be called exactly once for each key of the map, in order, before
 * that key is added to `items`. For a large map, it remembers the scalar keys
 * to avoid comparing each key with all earlier ones.
 */
export function createMapIncludes(
  ctx: ComposeContext,
  items: Pair<ParsedNode>[]
): (search: ParsedNode) => boolean {
  const { uniqueKeys } = ctx.options
  if (uniqueKeys === false) return () => false
  if (typeof uniqueKeys === 'function')
    return search => items.some(pair => uniqueKeys(pair.key, search))
  let seen: Set<unknown> | undefined
  return search => {
    // Unlike for a Set, NaN is not equal to itself in YAML keys
    if (!isScalar(search) || Number.isNaN(search.value)) return false
    const { value } = search
    if (!seen) {
      if (items.length < minSetSize) return hasScalarKey(items, value)
      seen = new Set()
      for (const { key } of items) if (isScalar(key)) seen.add(key.value)
    }
    if (seen.has(value)) return true
    seen.add(value)
    return false
  }
}

function hasScalarKey(items: Pair<ParsedNode>[], value: unknown) {
  for (const { key } of items)
    if (isScalar(key) && key.value === value) return true
  return false
}

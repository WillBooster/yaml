import { YAMLParseError } from './errors.ts'
import { setObjectValue } from './nodes/addPairToJSMap.ts'
import { type AliasResolveCache, getAliasResolveCache } from './nodes/aliasResolveCache.ts'
import { isAlias, isMap, isScalar, isSeq } from './nodes/identity.ts'
import { parseDocument } from './public-api.ts'
import { schema } from './schema/core/schema.ts'
import type { ScalarTag } from './schema/types.ts'

// Keep implicit resolution unchanged, including plain strings like 0b10.
function explicitNumberTag(kind: string, extra: RegExp): ScalarTag {
  const tag = `tag:yaml.org,2002:${kind}`
  return {
    tag,
    resolve(value, onError, options) {
      const rule = schema.find(t => t.tag === tag && t.test?.test(value))
      if (rule && !rule.collection) return rule.resolve(value, onError, options)
      if (!extra.test(value)) return onError(`Invalid ${kind}: ${value}`)
      return (value.startsWith('-') ? -1 : 1) * Number(value.replace(/^[-+]/, ''))
    }
  }
}

const numbers = [
  explicitNumberTag('float', /^[-+]?\d+$/),
  explicitNumberTag('int', /^[-+]?0(?:b[01]+|o[0-7]+|x[\da-fA-F]+)$/)
]

/** Parse one document into a bounded tree of core scalar values, arrays and
 * objects. Reject parser diagnostics, complex keys and duplicate property names. */
export function parseStringKeyedTree(source: string): unknown {
  const doc = parseDocument(source, {
    schema: 'core',
    merge: false,
    resolveKnownTags: false,
    uniqueKeys: false,
    customTags: numbers
  })
  const problem = doc.errors[0] ?? doc.warnings[0]
  if (problem) throw problem
  try {
    const { targets } = getAliasResolveCache(doc)
    return convert(doc.contents, {
      targets,
      active: new Set(),
      remaining: Math.max(100_000, 16 * source.length)
    })
  } catch (error) {
    if (error instanceof RangeError) {
      throw new YAMLParseError([0, 0], 'RESOURCE_EXHAUSTION', error.message)
    }
    throw error
  }
}

interface TreeContext {
  targets: AliasResolveCache['targets']
  active: Set<object>
  remaining: number
}

function convert(input: unknown, ctx: TreeContext): unknown {
  if (--ctx.remaining < 0) {
    throw new YAMLParseError([0, 0], 'RESOURCE_EXHAUSTION', 'Excessive tree expansion')
  }
  const node = isAlias(input) ? ctx.targets.get(input) : input
  if (node === null) return null
  if (isScalar(node)) return node.value
  if (!isMap(node) && !isSeq(node)) throw new ReferenceError('Unresolved alias')
  if (ctx.active.has(node)) throw new ReferenceError('Circular alias')
  ctx.active.add(node)
  const value = isSeq(node)
    ? node.items.map(item => convert(item, ctx))
    : convertMap(node.items, ctx)
  ctx.active.delete(node)
  return value
}

function convertMap(
  items: { key: unknown; value: unknown }[],
  ctx: TreeContext
) {
  const result: Record<string, unknown> = {}
  for (const { key, value } of items) {
    const scalar = isAlias(key) ? ctx.targets.get(key) : key
    if (!isScalar(scalar)) throw new TypeError('Expected a scalar key')
    const name = String(scalar.value)
    if (Object.prototype.hasOwnProperty.call(result, name)) {
      throw new TypeError(`Duplicate property name: ${name}`)
    }
    setObjectValue(result, name, convert(value, ctx))
  }
  return result
}

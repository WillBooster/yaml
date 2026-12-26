import { type ErrorCode, prettifyError, YAMLParseError } from './errors.ts'
import { setObjectValue } from './nodes/addPairToJSMap.ts'
import { type AliasResolveCache, getAliasResolveCache } from './nodes/aliasResolveCache.ts'
import { isAlias, isMap, isNode, isScalar, isSeq } from './nodes/identity.ts'
import type { Scalar } from './nodes/Scalar.ts'
import { LineCounter } from './parse/line-counter.ts'
import { parseDocument } from './public-api.ts'
import { floatNaN } from './schema/core/float.ts'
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
  return parseTree(source, 'strict')
}

/** Like parseStringKeyedTree, preserving implicit overflow as text and rejecting explicit numeric overflow.
 * Allows anchors and aliases ending in a colon. Unresolved aliases still fail. */
export function parseStringKeyedTreePreservingOverflow(source: string): unknown {
  return parseTree(source, 'catalog')
}

function parseTree(source: string, mode: 'strict' | 'catalog'): unknown {
  const lineCounter = new LineCounter()
  const doc = parseDocument(source, {
    lineCounter,
    schema: 'core',
    merge: false,
    resolveKnownTags: false,
    uniqueKeys: false,
    customTags: numbers
  })
  const problem = doc.errors[0] ?? doc.warnings.find(
    warning =>
      mode === 'strict' ||
      warning.code !== 'BAD_ALIAS' ||
      source[warning.pos[0]] !== ':'
  )
  if (problem) throw problem
  try {
    const { targets } = getAliasResolveCache(doc)
    return convert(doc.contents, {
      scalarValue: mode === 'catalog' ? overflowSafeValue : node => node.value,
      targets,
      active: new Set(),
      remaining: Math.max(100_000, 16 * source.length)
    })
  } catch (error) {
    if (error instanceof RangeError) {
      throw new YAMLParseError([0, 0], 'RESOURCE_EXHAUSTION', error.message)
    }
    if (error instanceof YAMLParseError) prettifyError(source, lineCounter)(error)
    throw error
  }
}

interface TreeContext {
  scalarValue: (node: Scalar) => unknown
  targets: AliasResolveCache['targets']
  active: Set<object>
  remaining: number
}

function failure(input: unknown, code: ErrorCode, message: string) {
  const [start, end] = (isNode(input) && input.range) || [0, 0]
  return new YAMLParseError([start, end], code, message)
}

function resolve(input: unknown, ctx: TreeContext) {
  if (!isAlias(input)) return input
  const target = ctx.targets.get(input)
  if (!target) throw failure(input, 'BAD_ALIAS', `Unresolved alias: *${input.source}`)
  if (ctx.active.has(target)) {
    throw failure(input, 'BAD_ALIAS', `Circular alias: *${input.source}`)
  }
  return target
}

function overflowSafeValue(node: Scalar) {
  const { value, source } = node
  if (typeof value !== 'number' || Number.isFinite(value) || !source || floatNaN.test?.test(source)) return value
  if (node.tag) throw failure(node, 'TAG_RESOLVE_FAILED', 'Numeric scalar is out of range')
  return source
}

function convert(input: unknown, ctx: TreeContext): unknown {
  if (--ctx.remaining < 0) {
    throw failure(input, 'RESOURCE_EXHAUSTION', 'Excessive tree expansion')
  }
  const node = resolve(input, ctx)
  if (node === null) return null
  if (isScalar(node)) return ctx.scalarValue(node)
  if (!isMap(node) && !isSeq(node)) throw failure(input, 'IMPOSSIBLE', 'Unexpected node')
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
    const scalar = resolve(key, ctx)
    if (!isScalar(scalar)) throw failure(key, 'NON_STRING_KEY', 'Expected a scalar key')
    const name = String(ctx.scalarValue(scalar))
    if (Object.prototype.hasOwnProperty.call(result, name)) {
      throw failure(key, 'DUPLICATE_KEY', `Duplicate property name: ${name}`)
    }
    setObjectValue(result, name, convert(value, ctx))
  }
  return result
}

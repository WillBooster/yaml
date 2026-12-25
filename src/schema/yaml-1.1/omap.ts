import { isPair, isScalar } from '../../nodes/identity.ts'
import type { ToJSContext } from '../../nodes/toJS.ts'
import { toJS } from '../../nodes/toJS.ts'
import { YAMLMap } from '../../nodes/YAMLMap.ts'
import { YAMLSeq } from '../../nodes/YAMLSeq.ts'
import type { CreateNodeContext } from '../../util.ts'
import type { Schema } from '../Schema.ts'
import type { CollectionTag } from '../types.ts'
import { createPairs, resolvePairs } from './pairs.ts'

export class YAMLOMap extends YAMLSeq {
  static tag = 'tag:yaml.org,2002:omap'

  constructor(schema?: Schema) {
    super(schema)
    this.tag = YAMLOMap.tag
    for (const name of mapMethods) bindMapMethod(this, name)
  }

  declare add: typeof YAMLMap.prototype.add
  declare delete: typeof YAMLMap.prototype.delete
  declare get: typeof YAMLMap.prototype.get
  declare has: typeof YAMLMap.prototype.has
  declare set: typeof YAMLMap.prototype.set

  clone(schema?: Schema): YAMLOMap {
    const copy = super.clone(schema) as YAMLOMap
    // Users may have replaced some of the methods
    for (const name of mapMethods)
      if (boundMethods.has(copy[name])) bindMapMethod(copy, name)
    return copy
  }

  /**
   * If `ctx` is given, the return type is actually `Map<unknown, unknown>`,
   * but TypeScript won't allow widening the signature of a child method.
   */
  toJSON(_?: unknown, ctx?: ToJSContext): unknown[] {
    if (!ctx) return super.toJSON(_)
    const map = new Map()
    if (ctx?.onCreate) ctx.onCreate(map)
    for (const pair of this.items) {
      let key, value
      if (isPair(pair)) {
        key = toJS(pair.key, '', ctx)
        value = toJS(pair.value, key, ctx)
      } else {
        key = toJS(pair, '', ctx)
      }
      if (map.has(key))
        throw new Error('Ordered maps must not include duplicate keys')
      map.set(key, value)
    }
    return map as unknown as unknown[]
  }

  static from(
    schema: Schema,
    iterable: unknown,
    ctx: CreateNodeContext
  ): YAMLOMap {
    const pairs = createPairs(schema, iterable, ctx)
    const omap = new this(schema)
    omap.items = pairs.items
    return omap
  }
}

const mapMethods = ['add', 'delete', 'get', 'has', 'set'] as const
const boundMethods = new WeakSet<object>()

function bindMapMethod(omap: YAMLOMap, name: (typeof mapMethods)[number]) {
  const method = (YAMLMap.prototype[name] as () => unknown).bind(omap)
  boundMethods.add(method)
  ;(omap as unknown as Record<string, unknown>)[name] = method
}

export const omap: CollectionTag = {
  collection: 'seq',
  identify: value => value instanceof Map,
  nodeClass: YAMLOMap,
  default: false,
  tag: 'tag:yaml.org,2002:omap',

  resolve(seq, onError) {
    const pairs = resolvePairs(seq, onError)
    const seenKeys = new Set<unknown>()
    for (const { key } of pairs.items) {
      if (isScalar(key)) {
        if (seenKeys.has(key.value)) {
          onError(`Ordered maps must not include duplicate keys: ${key.value}`)
        } else {
          seenKeys.add(key.value)
        }
      }
    }
    return Object.assign(new YAMLOMap(seq.schema), pairs)
  },
  createNode: (schema, iterable, ctx) => YAMLOMap.from(schema, iterable, ctx)
}

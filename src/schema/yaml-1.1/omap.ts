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
    bindMapMethods(this, mapMethods)
  }

  declare add: typeof YAMLMap.prototype.add
  declare delete: typeof YAMLMap.prototype.delete
  declare get: typeof YAMLMap.prototype.get
  declare has: typeof YAMLMap.prototype.has
  declare set: typeof YAMLMap.prototype.set

  clone(schema?: Schema): YAMLOMap {
    const copy = super.clone(schema) as YAMLOMap
    rebindMapMethods(copy, this)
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

type MapMethod = 'add' | 'delete' | 'get' | 'has' | 'set'
const mapMethods: MapMethod[] = ['add', 'delete', 'get', 'has', 'set']
const boundMethods = new WeakMap<
  YAMLOMap,
  Partial<Record<MapMethod, unknown>>
>()

function bindMapMethods(omap: YAMLOMap, names: MapMethod[]) {
  const bound = { ...boundMethods.get(omap) }
  for (const name of names) {
    const value = (YAMLMap.prototype[name] as () => unknown).bind(omap)
    const isNew = !Object.prototype.hasOwnProperty.call(omap, name)
    // Users may have made a method read-only, which an assignment can't change
    const attributes = isNew && {
      configurable: true,
      enumerable: true,
      writable: true
    }
    if (Reflect.defineProperty(omap, name, { ...attributes, value }))
      bound[name] = value
  }
  boundMethods.set(omap, bound)
}

/** Binds the methods that were copied from `source`, but not those of users. */
function rebindMapMethods(copy: YAMLOMap, source: YAMLSeq) {
  if (!(source instanceof YAMLOMap)) return
  const bound = boundMethods.get(source)
  bindMapMethods(
    copy,
    mapMethods.filter(name => bound?.[name] === source[name])
  )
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
    const omap = Object.assign(new YAMLOMap(seq.schema), pairs)
    rebindMapMethods(omap, pairs)
    return omap
  },
  createNode: (schema, iterable, ctx) => YAMLOMap.from(schema, iterable, ctx)
}

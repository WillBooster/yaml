import type { Document } from '../doc/Document.ts'
import {
  type AliasResolveCache,
  getAliasResolveCache
} from './aliasResolveCache.ts'
import { hasAnchor, isCollection, isMap, MAP, SEQ } from './identity.ts'
import type { Node } from './Node.ts'

export interface AnchorData {
  aliasCount: number
  count: number
  /** If set, `aliasCount` is 0 and will not change */
  isEmpty?: boolean
  res: unknown
  /** The `countVersion` at which `aliasCount` was last found to be 0 */
  zeroCheckedAt?: number
}

export interface ToJSContext {
  anchors: Map<Node, AnchorData>
  /** The names of the nodes in `anchors` */
  anchorNames?: Set<string>
  aliasResolveCache?: AliasResolveCache
  doc: Document<Node, boolean>
  keep: boolean
  mapAsMap: boolean
  mapKeyWarned: boolean
  maxAliasCount: number
  onCreate?: (res: unknown) => void
  /** Set if the caller gets the values of all anchors */
  exposeAnchors?: boolean
  /**
   * Set while converting a collection of which only the type and the side
   * effects matter, so that the collection keys within it are not stringified.
   */
  valueUnused?: boolean
}

/**
 * Recursively convert any node or its contents to native JavaScript
 *
 * @param value - The input value
 * @param arg - If `value` defines a `toJSON()` method, use this
 *   as its first argument
 * @param ctx - Conversion context, originally set in Document#toJS(). If
 *   `{ keep: true }` is not set, output should be suitable for JSON
 *   stringification.
 */
export function toJS(value: any, arg: string | null, ctx?: ToJSContext): any {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-return
  if (Array.isArray(value)) return value.map((v, i) => toJS(v, String(i), ctx))
  if (value && typeof value.toJSON === 'function') {
    if (ctx?.valueUnused && !canLeaveUnused(value, ctx)) {
      ctx.valueUnused = false
      try {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-return
        return toJS(value, arg, ctx)
      } finally {
        ctx.valueUnused = true
      }
    }
    // eslint-disable-next-line @typescript-eslint/no-unsafe-call
    if (!ctx || !hasAnchor(value)) return value.toJSON(arg, ctx)
    const data: AnchorData = { aliasCount: 0, count: 1, res: undefined }
    ctx.anchors.set(value, data)
    ;(ctx.anchorNames ??= new Set()).add(value.anchor!)
    ctx.onCreate = res => {
      data.res = res
      delete ctx.onCreate
    }
    const res = value.toJSON(arg, ctx)
    if (ctx.onCreate) ctx.onCreate(res)
    return res
  }
  if (typeof value === 'bigint' && !ctx?.keep) return Number(value)
  return value
}

/**
 * Convert a collection key of a plain object.
 *
 * As the key is stringified from its nodes, its own collection keys would be
 * stringified in vain, again and again for each level of nesting.
 */
export function collectionKeyToJS(key: unknown, ctx: ToJSContext): unknown {
  if (ctx.valueUnused || ctx.exposeAnchors) return toJS(key, '', ctx)
  ctx.valueUnused = true
  try {
    return toJS(key, '', ctx)
  } finally {
    ctx.valueUnused = false
  }
}

/** Aliases share the value of their target, and custom classes may use it. */
function canLeaveUnused(value: unknown, ctx: ToJSContext) {
  if (!isCollection(value)) return true
  const { nodeClass } = ctx.doc.schema[isMap(value) ? MAP : SEQ]
  return (
    value.toJSON === nodeClass?.prototype.toJSON &&
    !(
      hasAnchor(value) &&
      getAliasResolveCache(ctx.doc, ctx).targetNodes.has(value)
    )
  )
}

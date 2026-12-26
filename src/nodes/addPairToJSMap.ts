import { warn } from '../log.ts'
import { addMergeToJSMap, isMergeKey } from '../schema/yaml-1.1/merge.ts'
import { createStringifyContext } from '../stringify/stringify.ts'
import { isCollection, isNode } from './identity.ts'
import type { Pair } from './Pair.ts'
import type { ToJSContext } from './toJS.ts'
import { collectionKeyToJS, toJS } from './toJS.ts'
import type { MapLike } from './YAMLMap.ts'

export function addPairToJSMap(
  ctx: ToJSContext | undefined,
  map: MapLike,
  { key, value }: Pair
): MapLike {
  if (isNode(key) && key.addToJSMap) key.addToJSMap(ctx, map, value)
  // TODO: Should drop this special case for bare << handling
  else if (isMergeKey(ctx, key)) addMergeToJSMap(ctx, map, value)
  else {
    const isObject = !(map instanceof Map || map instanceof Set)
    const jsKey =
      isObject && ctx?.doc && isCollection(key)
        ? collectionKeyToJS(key, ctx)
        : toJS(key, '', ctx)
    if (map instanceof Map) {
      map.set(jsKey, toJS(value, jsKey, ctx))
    } else if (map instanceof Set) {
      map.add(jsKey)
    } else {
      const stringKey = stringifyKey(key, jsKey, ctx)
      const jsValue = toJS(value, stringKey, ctx)
      setObjectValue(map, stringKey, jsValue)
    }
  }
  return map
}

function stringifyKey(
  key: unknown,
  jsKey: unknown,
  ctx: ToJSContext | undefined
) {
  if (jsKey === null) return ''
  // eslint-disable-next-line @typescript-eslint/no-base-to-string
  if (typeof jsKey !== 'object') return String(jsKey)
  if (isNode(key) && ctx?.doc) {
    if (ctx.valueUnused && isCollection(key)) return ''
    const strCtx = createStringifyContext(ctx.doc, {})
    strCtx.anchors = ctx.anchorNames ??= new Set()
    strCtx.inFlow = true
    strCtx.inStringifyKey = true
    const strKey = key.toString(strCtx)
    if (!ctx.mapKeyWarned) {
      let jsonStr = JSON.stringify(strKey)
      if (jsonStr.length > 40) jsonStr = jsonStr.substring(0, 36) + '..."'
      warn(
        ctx.doc.options.logLevel,
        `Keys with collection values will be stringified due to JS Object restrictions: ${jsonStr}. Set mapAsMap: true to use object keys.`
      )
      ctx.mapKeyWarned = true
    }
    return strKey
  }
  return JSON.stringify(jsKey)
}

export function setObjectValue(
  map: Record<string, unknown>,
  stringKey: string,
  jsValue: unknown
) {
  if (stringKey in map)
    Object.defineProperty(map, stringKey, {
      value: jsValue,
      writable: true,
      enumerable: true,
      configurable: true
    })
  else map[stringKey] = jsValue
}

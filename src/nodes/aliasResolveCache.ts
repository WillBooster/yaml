import type { Document } from '../doc/Document.ts'
import type { Alias } from './Alias.ts'
import { hasAnchor, isAlias, isCollection, isPair } from './identity.ts'
import type { Node } from './Node.ts'
import type { Scalar } from './Scalar.ts'
import type { ToJSContext } from './toJS.ts'
import type { YAMLMap } from './YAMLMap.ts'
import type { YAMLSeq } from './YAMLSeq.ts'

export interface AliasResolveCache {
  /** Changes when the `aliasCount` of any anchor does */
  countVersion: number
  /** The last node with each anchor name */
  lastAnchors: Map<string, Scalar | YAMLMap | YAMLSeq>
  /** Set when counting meets an alias to an anchor that is not counted yet */
  metUnsettled: boolean
  /** The values of `targets` */
  targetNodes: Set<unknown>
  /** The nodes that the aliases of the document refer to */
  targets: Map<Alias, Scalar | YAMLMap | YAMLSeq | undefined>
}

/** Find the alias targets with a single pass over the document */
export function getAliasResolveCache(
  doc: Document<Node, boolean>,
  ctx?: ToJSContext
): AliasResolveCache {
  if (ctx?.aliasResolveCache) return ctx.aliasResolveCache
  const lastAnchors: AliasResolveCache['lastAnchors'] = new Map()
  const targets: AliasResolveCache['targets'] = new Map()
  // Much faster than visit(), which keeps track of the path of each node
  const addNode = (node: unknown) => {
    if (isAlias(node)) {
      if (!targets.has(node)) targets.set(node, lastAnchors.get(node.source))
      return
    }
    if (hasAnchor(node)) lastAnchors.set(node.anchor!, node)
    if (isCollection(node)) for (const item of node.items) addNode(item)
    else if (isPair(node)) {
      addNode(node.key)
      addNode(node.value)
    }
  }
  addNode(doc.contents)
  const cache: AliasResolveCache = {
    countVersion: 0,
    lastAnchors,
    metUnsettled: false,
    targetNodes: new Set(targets.values()),
    targets
  }
  if (ctx) ctx.aliasResolveCache = cache
  return cache
}

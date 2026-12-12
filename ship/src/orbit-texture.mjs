import * as T from 'three'
import { finishSize, makeFinishTile } from './orbit-finish.mjs'

export function createFinishTexture() {
  const finish = new T.DataTexture(makeFinishTile(), finishSize, finishSize)
  finish.wrapS = finish.wrapT = T.RepeatWrapping
  finish.magFilter = T.LinearFilter
  finish.minFilter = T.LinearMipmapLinearFilter
  finish.generateMipmaps = true
  finish.needsUpdate = true
  return finish
}

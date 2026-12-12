import {Color, Quaternion, Vector3} from 'three'
import {worlds} from './voyage.mjs'

export const starDirection = new Vector3(-.54, .78, .43).normalize()

// A world fills a fraction of the sky proportional to its apparent area.
// Keep all three contributions continuous, even when the nearest world changes.
export function planetaryLight() {
  const inverse = new Quaternion(), origin = new Vector3()
  const colors = worlds.map(w => new Color(w.color))
  const directions = worlds.map(() => new Vector3())
  const radiance = worlds.map(() => new Color())
  const star = new Vector3()
  return {
    uniforms: {
      stellar: {value:star},
      planetDir: {value:directions},
      planetColor: {value:radiance},
    },
    update(position, ship) {
      origin.fromArray(position)
      ship.getWorldQuaternion(inverse).invert()
      star.copy(starDirection).applyQuaternion(inverse)
      for (let i = 0; i < worlds.length; i++) {
        const w = worlds[i]
        const dir = directions[i].fromArray(w.center).sub(origin)
        const area = Math.min(1, w.radius ** 2 / dir.lengthSq())
        radiance[i].copy(colors[i]).multiplyScalar(area)
        dir.normalize().applyQuaternion(inverse)
      }
    },
  }
}

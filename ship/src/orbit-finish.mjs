// P30 uses 100 source units per web unit. This tile is sampled in ship space,
// independent of the sky, the orientation of the ship or the current camera.
// R = coating variation, G = brushed finish, B = sparse polished scratches.
export const finishSize = 256;
export const finishSpan = .387;

export function makeFinishTile() {
  const size = finishSize;
  const data = new Uint8Array(size * size * 4);
  let seed = 807;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }

  // Interpolate periodic, power-of-two grids. Stretch the finer scales
  // along the rolling direction. All bands are mipmapped together.
  function layer(nx, ny, amplitude, dst) {
    const grid = Float32Array.from({length:nx*ny}, () => (random() - .5) * amplitude);
    for (let y = 0; y < size; y++) {
      const v = y * ny / size, iy = Math.floor(v);
      const a = iy * nx, b = ((iy + 1) % ny) * nx;
      const sy = (v - iy) ** 2 * (3 - 2 * (v - iy));
      for (let x = 0; x < size; x++) {
        const u = x * nx / size, ix = Math.floor(u), j = (ix + 1) % nx;
        const sx = (u - ix) ** 2 * (3 - 2 * (u - ix));
        const lo = grid[a + ix] * (1 - sx) + grid[a + j] * sx;
        const hi = grid[b + ix] * (1 - sx) + grid[b + j] * sx;
        dst[y * size + x] += lo * (1 - sy) + hi * sy;
      }
    }
  }
  const coat = new Float32Array(size * size), grain = new Float32Array(size * size);
  layer(4, 4, .56, coat);
  layer(12, 16, .39, coat);
  layer(32, 32, .26, coat);
  layer(72, 96, .22, coat);
  layer(8, 96, .51, grain);
  layer(20, 256, .66, grain);
  const byte = x => Math.round(255 * Math.max(0, Math.min(x, 1)));
  for (let i = 0; i < coat.length; ++i) {
    data[4*i] = byte(.5 + coat[i] + (random() - .5) * .14);
    data[4*i+1] = byte(.5 + grain[i] + (random() - .5) * .25);
    data[4*i+3] = 255;
  }

  // Short interrupted marks in small families. Wrap at both edges.
  for (let i = 0; i < 54; ++i) {
    const x = random()*size, y = random()*size, slope = (random() - .5) * .43;
    const length = 3 + Math.floor(random() ** 3 * 26);
    for (let row = 0; row < 3; ++row) {
      const power = (.38 + random() * .62) * (row ? .46 : 1);
      const offset = row * (2 + random() * 3);
      for (let j = 0; j < length; ++j) {
        if (random() < .2) continue;
        const v = (Math.floor(y + slope * j + offset) + size) % size;
        const k = (v * size + (Math.floor(x) + j) % size) * 4 + 2;
        const fade = Math.sin(Math.PI * (j + .5) / length);
        data[k] = Math.max(data[k], byte(power * fade * (.5 + random() * .5)));
      }
    }
  }
  return data;
}

// Keep the response reusable without importing a renderer. The V7 plates
// already carry baked corner occlusion and have their own modelled seams.
export const finishGLSL = `
  uniform sampler2D orbitFinish;
  vec3 finishSample(vec3 point, vec3 weights) {
    vec3 p = point / ${finishSpan};
    vec3 f = texture2D(orbitFinish, p.zy).rgb * weights.x
           + texture2D(orbitFinish, p.xz).rgb * weights.y
           + texture2D(orbitFinish, p.xy).rgb * weights.z;
    return f - vec3(.5, .5, 0.);
  }
  float finishTone(vec3 f) {
    return 1. + .36 * f.r + .10 * f.g + .58 * f.b;
  }
  float finishRoughness(vec3 f, float base) {
    return clamp(base + .29 * f.r + .15 * f.g - .27 * f.b, .22, .86);
  }
`;

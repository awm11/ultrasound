// Physics for the prenatal scan page:
//  * a material map rasterised from the anatomy drawing,
//  * a 2D acoustic wave solver (pressure + particle velocity on a staggered
//    grid) in which every cell has its own density and speed of sound, so
//    partial reflections at boundaries come from the real impedance mismatch,
//  * a fast ray model that builds the B-mode image for the "Scan" mode.

import {
  ALL_REGIONS,
  MAP_H,
  MAP_RES,
  MAP_W,
  MAP_X0,
  MAP_Y0,
  MAP_Y1,
  PX_PER_CM,
  TISSUES,
  WINDOW_PATH,
  impedance,
  type Region,
} from './prenatalAnatomy'

export const AIR = -1 // outside the body
export const GAS = -2 // gas inside the body (intestines)

// ---------------------------------------------------------------------------
// Material map: one region index per cell (AIR outside the body).
let cachedMap: Int16Array | null = null

export function getMaterialMap(): Int16Array {
  if (cachedMap) return cachedMap
  const canvas = document.createElement('canvas')
  canvas.width = MAP_W
  canvas.height = MAP_H
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const map = new Int16Array(MAP_W * MAP_H).fill(AIR)
  if (!context) return map
  const windowPath = new Path2D(WINDOW_PATH)
  ALL_REGIONS.forEach((region, index) => {
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, MAP_W, MAP_H)
    context.setTransform(MAP_RES, 0, 0, MAP_RES, -MAP_X0 * MAP_RES, -MAP_Y0 * MAP_RES)
    context.save()
    if (region.id !== 'body') context.clip(windowPath)
    context.fillStyle = '#000'
    context.fill(new Path2D(region.d))
    context.restore()
    const data = context.getImageData(0, 0, MAP_W, MAP_H).data
    const value = region.tissue === 'air' ? GAS : index
    for (let i = 0, j = 3; i < map.length; i += 1, j += 4) {
      if (data[j] >= 128) map[i] = value
    }
  })
  cachedMap = map
  return map
}

export function regionAt(map: Int16Array, x: number, y: number): number | 'outside' {
  const cx = Math.floor((x - MAP_X0) * MAP_RES)
  const cy = Math.floor((y - MAP_Y0) * MAP_RES)
  if (cx < 0 || cy < 0 || cx >= MAP_W || cy >= MAP_H) return 'outside'
  return map[cy * MAP_W + cx]
}

// ---------------------------------------------------------------------------
// Probe pose: the point where the face touches the skin, and the beam axis.
export type ProbePose = {
  x: number
  y: number
  ax: number // unit vector along the beam, into the body
  ay: number
}

export const FACE_RADIUS = 5 * PX_PER_CM // curved array, 5 cm radius
export const FACE_HALF_WIDTH = 23 // ≈ 5.8 cm footprint
export const SECTOR_HALF_ANGLE = 35 * Math.PI / 180
export const DISPLAY_DEPTH_CM = 20

// ---------------------------------------------------------------------------
// Wave solver.
export const COURANT = 0.34 // c0·dt/dx for soft tissue (bone runs at 0.66)
export const WAVELENGTH_CELLS = 8 // 6.25 mm: the wavelength is scaled up ~14×
export const PULSE_CYCLES = 4
const PACKET_LENGTH = (WAVELENGTH_CELLS * PULSE_CYCLES) / MAP_RES // scene units
const FOCUS_DEPTH = 12 * PX_PER_CM // transmit focus 12 cm below the skin
const APERTURE_HALF = 19 // active aperture half-width (scene units)
const PROBE_BACK = 34 // probe body depth that is simulated (scene units)
const BACKING_START = 25
const RECEIVER_DEPTH = -2 // receiver line, just inside the probe face
const PACKET_START = -1 // packet sits between v = -21 and v = -1 inside the probe
const RETENTION = 1
const SPONGE = 26
// Absorption in the solver uses each tissue's attenuation coefficient at this
// (scaled-down) frequency, so bone casts a shadow and echoes fade with depth.
export const SIM_FREQUENCY_MHZ = 1.2
const CELL_CM = 1 / MAP_RES / PX_PER_CM

// Steps from the start until an echo from depth d (cells below the face)
// reaches the receiver line.
const PACKET_CENTRE_CELLS = (PACKET_LENGTH / 2 - PACKET_START) * MAP_RES
const RECEIVER_CELLS = -RECEIVER_DEPTH * MAP_RES
export function depthCmFromStep(step: number) {
  const cells = (step * COURANT - PACKET_CENTRE_CELLS - RECEIVER_CELLS) / 2
  return cells / MAP_RES / PX_PER_CM
}
export function stepFromDepthCm(depthCm: number) {
  const cells = depthCm * PX_PER_CM * MAP_RES
  return (2 * cells + PACKET_CENTRE_CELLS + RECEIVER_CELLS) / COURANT
}
export const STEPS_PER_PERIOD = WAVELENGTH_CELLS / COURANT

export type WaveSimulation = {
  step: () => void
  stepCount: () => number
  pressure: Float64Array
  probeMask: Uint8Array
  signal: number[]
}

export function createWaveSimulation(map: Int16Array, probe: ProbePose): WaveSimulation {
  const W = MAP_W
  const H = MAP_H
  const N = W * H
  const rho = new Float64Array(N)
  const kp = new Float64Array(N)
  const isAir = new Uint8Array(N)
  const damp = new Float64Array(N).fill(1)
  const probeMask = new Uint8Array(N)

  const lx = -probe.ay // lateral unit vector
  const ly = probe.ax

  // Fill the material properties, painting the probe and gel over the air.
  for (let cy = 0; cy < H; cy += 1) {
    const y = MAP_Y0 + (cy + 0.5) / MAP_RES
    for (let cx = 0; cx < W; cx += 1) {
      const x = MAP_X0 + (cx + 0.5) / MAP_RES
      const i = cy * W + cx
      const region = map[i]
      const dx = x - probe.x
      const dy = y - probe.y
      const u = dx * lx + dy * ly
      const v = dx * probe.ax + dy * probe.ay
      const inProbe = Math.abs(u) <= FACE_HALF_WIDTH + 3 && v >= -PROBE_BACK && v <= 5 && (region === AIR || v < 0)
      let c = 0
      let r = 0
      if (inProbe) {
        probeMask[i] = 1
        c = TISSUES.gel.c / 1540
        r = TISSUES.gel.rho / 1000
        if (v < -BACKING_START) {
          const depth = (-BACKING_START - v) / (PROBE_BACK - BACKING_START)
          damp[i] = 1 - 0.35 * depth * depth
        }
        if (Math.abs(u) > FACE_HALF_WIDTH) {
          const side = (Math.abs(u) - FACE_HALF_WIDTH) / 3
          damp[i] = Math.min(damp[i], 1 - 0.3 * side)
        }
      } else if (region === AIR || region === GAS) {
        isAir[i] = 1
      } else {
        const tissue = TISSUES[ALL_REGIONS[region].tissue]
        c = tissue.c / 1540
        r = tissue.rho / 1000
        const dBPerStep = tissue.atten * SIM_FREQUENCY_MHZ * COURANT * c * CELL_CM
        damp[i] = Math.pow(10, -dBPerStep / 20)
      }
      rho[i] = r
      kp[i] = COURANT * r * c * c
      // Absorbing sponge on the edges of the simulated region (the body
      // carries on beyond the cut-away, so waves should leave, not bounce).
      const edge = Math.min(cx, cy, W - 1 - cx, H - 1 - cy)
      if (edge < SPONGE) {
        const depth = (SPONGE - edge) / SPONGE
        damp[i] = Math.min(damp[i], 1 - 0.18 * depth * depth)
      }
    }
  }

  const bx = new Float64Array(N)
  const by = new Float64Array(N)
  for (let cy = 0; cy < H; cy += 1) {
    for (let cx = 0; cx < W; cx += 1) {
      const i = cy * W + cx
      if (cx < W - 1) {
        const j = i + 1
        if (!(isAir[i] && isAir[j])) {
          const face = isAir[i] ? rho[j] : isAir[j] ? rho[i] : (rho[i] + rho[j]) / 2
          bx[i] = COURANT / face
        }
      }
      if (cy < H - 1) {
        const j = i + W
        if (!(isAir[i] && isAir[j])) {
          const face = isAir[i] ? rho[j] : isAir[j] ? rho[i] : (rho[i] + rho[j]) / 2
          by[i] = COURANT / face
        }
      }
    }
  }

  const p = new Float64Array(N)
  const vx = new Float64Array(N)
  const vy = new Float64Array(N)

  // Each row only needs updating between its first and last non-air cell
  // (plus one cell for the faces next to the air).
  const rowStart = new Int32Array(H).fill(W)
  const rowEnd = new Int32Array(H).fill(-1)
  for (let cy = 0; cy < H; cy += 1) {
    for (let cx = 0; cx < W; cx += 1) {
      if (isAir[cy * W + cx]) continue
      if (cx < rowStart[cy]) rowStart[cy] = cx
      rowEnd[cy] = cx
    }
    rowStart[cy] = Math.max(1, rowStart[cy] - 1)
    rowEnd[cy] = Math.min(W - 2, rowEnd[cy] + 1)
  }

  // Initial pulse: the bat's call shape (a few cycles inside a smooth sin^4
  // envelope, with a smooth angular taper) but squeezed into a narrow,
  // converging fan so that it focuses 12 cm below the skin.
  const fx = probe.x + probe.ax * FOCUS_DEPTH
  const fy = probe.y + probe.ay * FOCUS_DEPTH
  const maxAngle = Math.atan(APERTURE_HALF / FOCUS_DEPTH)
  const coreAngle = maxAngle * 0.45
  const rInner = FOCUS_DEPTH - PACKET_START
  const rOuter = rInner + PACKET_LENGTH

  function packet(x: number, y: number, radialShift: number) {
    const dx = x - fx
    const dy = y - fy
    const r = Math.hypot(dx, dy) + radialShift
    if (r < rInner || r > rOuter) return 0
    // Angle from the line joining the focus back to the probe.
    const along = -(dx * probe.ax + dy * probe.ay)
    const across = dx * lx + dy * ly
    const angle = Math.abs(Math.atan2(across, along))
    if (angle > maxAngle) return 0
    const radial = (r - rInner) / (rOuter - rInner)
    const envelope = Math.sin(Math.PI * radial) ** 4
    const taper = angle <= coreAngle ? 1 : (maxAngle - angle) / (maxAngle - coreAngle)
    const angular = taper * taper * (3 - 2 * taper)
    return Math.sin(radial * Math.PI * 2 * PULSE_CYCLES) * envelope * angular
  }

  const halfStep = (COURANT / 2) / MAP_RES // c·dt/2 in scene units
  for (let cy = 1; cy < H - 1; cy += 1) {
    const y = MAP_Y0 + (cy + 0.5) / MAP_RES
    for (let cx = 1; cx < W - 1; cx += 1) {
      const i = cy * W + cx
      if (!probeMask[i]) continue
      const x = MAP_X0 + (cx + 0.5) / MAP_RES
      const value = packet(x, y, 0)
      if (value === 0) continue
      p[i] = value
    }
  }
  // Velocities at t - dt/2 for a wave converging on the focus: v = p/(rho c),
  // pointing towards the focus.
  for (let cy = 1; cy < H - 1; cy += 1) {
    for (let cx = 1; cx < W - 1; cx += 1) {
      const i = cy * W + cx
      if (!probeMask[i]) continue
      const xFaceX = MAP_X0 + (cx + 1) / MAP_RES
      const yCentre = MAP_Y0 + (cy + 0.5) / MAP_RES
      const xCentre = MAP_X0 + (cx + 0.5) / MAP_RES
      const yFaceY = MAP_Y0 + (cy + 1) / MAP_RES
      const z = TISSUES.gel.rho / 1000 * TISSUES.gel.c / 1540
      const px = packet(xFaceX, yCentre, -halfStep)
      if (px !== 0) {
        const dx = fx - xFaceX
        const dy = fy - yCentre
        const d = Math.hypot(dx, dy) || 1
        vx[i] = (px / z) * (dx / d)
      }
      const py = packet(xCentre, yFaceY, -halfStep)
      if (py !== 0) {
        const dx = fx - xCentre
        const dy = fy - yFaceY
        const d = Math.hypot(dx, dy) || 1
        vy[i] = (py / z) * (dy / d)
      }
    }
  }

  // Receiver: the active aperture, weighted the same way as the transmit.
  const receiverIndex: number[] = []
  const receiverWeight: number[] = []
  {
    const samples = Math.round(APERTURE_HALF * 2 * MAP_RES)
    let total = 0
    for (let k = 0; k <= samples; k += 1) {
      const u = -APERTURE_HALF + (k / samples) * APERTURE_HALF * 2
      const x = probe.x + lx * u + probe.ax * RECEIVER_DEPTH
      const y = probe.y + ly * u + probe.ay * RECEIVER_DEPTH
      const cx = Math.floor((x - MAP_X0) * MAP_RES)
      const cy = Math.floor((y - MAP_Y0) * MAP_RES)
      if (cx < 0 || cy < 0 || cx >= W || cy >= H) continue
      const t = Math.abs(u) / APERTURE_HALF
      const weight = Math.cos(t * Math.PI / 2) ** 2
      receiverIndex.push(cy * W + cx)
      receiverWeight.push(weight)
      total += weight
    }
    for (let k = 0; k < receiverWeight.length; k += 1) receiverWeight[k] /= total || 1
  }

  // Only cells the disturbance could have reached are updated.
  let x0 = 1
  let x1 = W - 2
  let y0 = 1
  let y1 = H - 2
  // Start with a box around the probe; it grows faster than any wave travels.
  {
    let bx0 = W
    let bx1 = 0
    let by0 = H
    let by1 = 0
    for (let cy = 0; cy < H; cy += 1) {
      for (let cx = 0; cx < W; cx += 1) {
        if (!probeMask[cy * W + cx]) continue
        if (cx < bx0) bx0 = cx
        if (cx > bx1) bx1 = cx
        if (cy < by0) by0 = cy
        if (cy > by1) by1 = cy
      }
    }
    x0 = Math.max(1, bx0 - 4)
    x1 = Math.min(W - 2, bx1 + 4)
    y0 = Math.max(1, by0 - 4)
    y1 = Math.min(H - 2, by1 + 4)
  }
  let growth = 0
  const growthPerStep = 0.7
  let steps = 0
  const signal: number[] = []

  function step() {
    growth += growthPerStep
    if (growth >= 1) {
      const grow = Math.floor(growth)
      growth -= grow
      x0 = Math.max(1, x0 - grow)
      y0 = Math.max(1, y0 - grow)
      x1 = Math.min(W - 2, x1 + grow)
      y1 = Math.min(H - 2, y1 + grow)
    }
    // Fused sweep: update the velocities on row cy, then the pressure on
    // row cy - 1, whose inputs (vx on cy - 1, vy on cy - 1 and cy - 2) are
    // all up to date by then. One pass keeps the arrays in cache.
    for (let cy = y0 - 1; cy <= y1 + 1; cy += 1) {
      if (cy <= y1) {
        const row = cy * W
        const a = Math.max(x0 - 1, rowStart[cy])
        const b = Math.min(x1, rowEnd[cy])
        for (let i = row + a, end = row + b; i <= end; i += 1) {
          const pi = p[i]
          const d = damp[i]
          vx[i] = (vx[i] - bx[i] * (p[i + 1] - pi)) * d
          vy[i] = (vy[i] - by[i] * (p[i + W] - pi)) * d
        }
      }
      const pr = cy - 1
      if (pr >= y0) {
        const row = pr * W
        const a = Math.max(x0, rowStart[pr])
        const b = Math.min(x1, rowEnd[pr])
        for (let i = row + a, end = row + b; i <= end; i += 1) {
          const k = kp[i]
          if (k === 0) continue
          p[i] = (p[i] - k * (vx[i] - vx[i - 1] + vy[i] - vy[i - W])) * damp[i]
        }
      }
    }
    let sum = 0
    for (let k = 0; k < receiverIndex.length; k += 1) sum += p[receiverIndex[k]] * receiverWeight[k]
    signal.push(sum)
    steps += 1
  }

  return { step, stepCount: () => steps, pressure: p, probeMask, signal }
}

// Envelope of the received signal (quadrature demodulation at the pulse
// frequency, then a one-period moving average).
export function envelope(signal: ArrayLike<number>) {
  const n = signal.length
  const omega = (2 * Math.PI) / STEPS_PER_PERIOD
  const iPrefix = new Float64Array(n + 1)
  const qPrefix = new Float64Array(n + 1)
  for (let k = 0; k < n; k += 1) {
    iPrefix[k + 1] = iPrefix[k] + signal[k] * Math.cos(omega * k)
    qPrefix[k + 1] = qPrefix[k] + signal[k] * Math.sin(omega * k)
  }
  const half = Math.round(STEPS_PER_PERIOD / 2)
  const out = new Float32Array(n)
  for (let k = 0; k < n; k += 1) {
    const a = Math.max(0, k - half)
    const b = Math.min(n, k + half + 1)
    const count = b - a
    const iv = (iPrefix[b] - iPrefix[a]) / count
    const qv = (qPrefix[b] - qPrefix[a]) / count
    out[k] = 2 * Math.hypot(iv, qv)
  }
  return out
}

// Time-gain compensation for the simulated signal: undoes the solver's gentle
// loss and the spreading of the echoes.
export function simulationGain(step: number, axisLossDb?: Float32Array) {
  const depth = Math.max(0, depthCmFromStep(step))
  let gain = Math.pow(RETENTION, -step) * (1 + depth * 0.06)
  if (axisLossDb) {
    const index = Math.min(axisLossDb.length - 1, Math.max(0, Math.round(depth * 20)))
    gain *= Math.pow(10, (0.9 * axisLossDb[index]) / 20)
  }
  return gain
}

// Two-way absorption (dB) suffered by an echo from each depth (0.5 mm steps)
// along the beam axis, from soft tissue: what time-gain compensation undoes.
export function axisAbsorption(map: Int16Array, probe: ProbePose) {
  const samples = DISPLAY_DEPTH_CM * 20 + 40
  const out = new Float32Array(samples)
  let total = 0
  for (let k = 1; k < samples; k += 1) {
    const d = (k / 20) * PX_PER_CM
    const region = regionAt(map, probe.x + probe.ax * d, probe.y + probe.ay * d)
    // Like a real scanner, compensate soft-tissue absorption only: bone
    // still casts a shadow.
    if (typeof region === 'number' && region >= 0) {
      const tissue = ALL_REGIONS[region].tissue
      if (tissue !== 'bone' && tissue !== 'fetalBone') {
        total += 2 * TISSUES[tissue].atten * SIM_FREQUENCY_MHZ * 0.05
      }
    }
    out[k] = total
  }
  return out
}

// ---------------------------------------------------------------------------
// Echo list along the beam axis (used to label the A-scan).
export type AxisEcho = { depthCm: number; name: string; reflection: number }

const FLUIDS = new Set(['amniotic', 'urine', 'csf', 'fetalFluid', 'blood'])

function regionName(region: number) {
  if (region === GAS) return 'gas in the intestines'
  if (region === AIR) return 'air'
  return ALL_REGIONS[region].echoName ?? TISSUES[ALL_REGIONS[region].tissue].name
}

// Name an echo after the structure that makes it: a bone if either side is
// bone, otherwise the solid side of a fluid boundary, otherwise the tissue the
// pulse is entering.
function boundaryName(from: number, to: number) {
  const tissueOf = (region: number) => (region < 0 ? 'air' : ALL_REGIONS[region].tissue)
  const fromTissue = tissueOf(from)
  const toTissue = tissueOf(to)
  if (to < 0) return regionName(to)
  if (toTissue === 'bone' || toTissue === 'fetalBone') return regionName(to)
  if (fromTissue === 'bone' || fromTissue === 'fetalBone') return regionName(from)
  if (FLUIDS.has(toTissue) && !FLUIDS.has(fromTissue)) return regionName(from)
  return regionName(to)
}

export function axisEchoes(map: Int16Array, probe: ProbePose): AxisEcho[] {
  const result: AxisEcho[] = []
  let previous: number | 'start' = 'start'
  let previousZ = impedance(TISSUES.gel)
  const stepPx = 0.25
  let entered = false
  for (let d = 0; d <= DISPLAY_DEPTH_CM * PX_PER_CM; d += stepPx) {
    const x = probe.x + probe.ax * d
    const y = probe.y + probe.ay * d
    const region = regionAt(map, x, y)
    if (region === 'outside') break
    if (region === AIR && !entered) continue
    entered = true
    if (region === previous) continue
    const z = region < 0 ? 0 : impedance(TISSUES[ALL_REGIONS[region].tissue])
    const reflection = (z - previousZ) / (z + previousZ || 1)
    if (previous === 'start') {
      result.push({ depthCm: d / PX_PER_CM, name: regionName(region), reflection })
    } else if (Math.abs(reflection) > 0.004) {
      result.push({ depthCm: d / PX_PER_CM, name: boundaryName(previous, region), reflection })
    }
    previous = region
    previousZ = z
    if (region < 0) break
  }
  return result
}

// ---------------------------------------------------------------------------
// Ray model for the B-mode image (Scan mode). Echo amplitude along each scan
// line = specular reflection at boundaries (impedance mismatch, strongest when
// the beam meets the boundary square on) + speckle from scattering inside
// tissues, reduced by attenuation and by everything reflected on the way in.
export const SCAN_LINES = 128
export const SCAN_SAMPLES = 400 // 0.5 mm per sample over 20 cm
const FREQUENCY_MHZ = 3.5

type RegionAcoustics = { z: Float32Array; attenuation: Float32Array; scatter: Float32Array }
let acoustics: RegionAcoustics | null = null
function getAcoustics() {
  if (acoustics) return acoustics
  const z = new Float32Array(ALL_REGIONS.length)
  const attenuation = new Float32Array(ALL_REGIONS.length)
  const scatter = new Float32Array(ALL_REGIONS.length)
  ALL_REGIONS.forEach((region: Region, index) => {
    const tissue = TISSUES[region.tissue]
    z[index] = impedance(tissue)
    attenuation[index] = tissue.atten
    scatter[index] = tissue.scatter
  })
  acoustics = { z, attenuation, scatter }
  return acoustics
}

let speckle: Float32Array | null = null
function getSpeckle() {
  if (speckle) return speckle
  speckle = new Float32Array(MAP_W * MAP_H)
  let seed = 1234567
  for (let i = 0; i < speckle.length; i += 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0
    const u = (seed + 1) / 4294967297
    speckle[i] = Math.sqrt(-2 * Math.log(u)) * 0.8 // Rayleigh distributed
  }
  return speckle
}

export function scanLineDirection(probe: ProbePose, angle: number) {
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  // Positive angles fan towards the mother's feet when the probe points down.
  return {
    x: probe.ax * cos + probe.ay * sin,
    y: probe.ay * cos - probe.ax * sin,
  }
}

export function lineAngle(index: number) {
  return -SECTOR_HALF_ANGLE + (index / (SCAN_LINES - 1)) * SECTOR_HALF_ANGLE * 2
}

export function computeScanLine(map: Int16Array, probe: ProbePose, angle: number, out: Float32Array) {
  const { z, attenuation, scatter } = getAcoustics()
  const noise = getSpeckle()
  const dir = scanLineDirection(probe, angle)
  const apexX = probe.x - probe.ax * FACE_RADIUS
  const apexY = probe.y - probe.ay * FACE_RADIUS
  const sampleCm = DISPLAY_DEPTH_CM / SCAN_SAMPLES
  const stepPx = sampleCm * PX_PER_CM
  const gelZ = impedance(TISSUES.gel)
  const softIndex = 0 // 'body' region: soft tissue beyond the map
  let transmit = 1
  let previous = -2
  let previousZ = gelZ
  let insideCount = 0
  out.fill(0)
  for (let k = 0; k < SCAN_SAMPLES; k += 1) {
    if (transmit < 1e-5) break
    const radius = FACE_RADIUS + k * stepPx
    const x = apexX + dir.x * radius
    const y = apexY + dir.y * radius
    const cx = Math.floor((x - MAP_X0) * MAP_RES)
    const cy = Math.floor((y - MAP_Y0) * MAP_RES)
    let region: number
    if (cx < 0 || cx >= MAP_W) region = softIndex
    else if (cy >= MAP_H || y > MAP_Y1) region = AIR
    else if (cy < 0) region = AIR
    else region = map[cy * MAP_W + cx]
    if (region === AIR && insideCount < 8) continue // gel fills the gap under the probe
    if (region < 0) {
      // Gas or air: almost total reflection, nothing gets through.
      out[k] += transmit * 0.9
      transmit = 0
      break
    }
    insideCount += 1
    const regionZ = z[region]
    if (region !== previous && previous !== -2) {
      const reflection = (regionZ - previousZ) / (regionZ + previousZ)
      if (Math.abs(reflection) > 1e-4) {
        // Boundary normal from the impedance gradient around this point.
        let gx = 0
        let gy = 0
        if (cx > 2 && cy > 2 && cx < MAP_W - 3 && cy < MAP_H - 3) {
          const at = (ox: number, oy: number) => {
            const r = map[(cy + oy) * MAP_W + cx + ox]
            return r < 0 ? 0 : z[r]
          }
          gx = at(2, 0) - at(-2, 0) + 0.5 * (at(2, 1) - at(-2, 1) + at(2, -1) - at(-2, -1))
          gy = at(0, 2) - at(0, -2) + 0.5 * (at(1, 2) - at(1, -2) + at(-1, 2) - at(-1, -2))
        }
        const g = Math.hypot(gx, gy)
        const facing = g > 0 ? Math.abs(gx * dir.x + gy * dir.y) / g : 1
        const specular = Math.abs(reflection) * (0.12 + 0.88 * facing ** 6)
        out[k] += transmit * specular * 2.2
        transmit *= 1 - reflection * reflection
      }
    }
    if (previous === -2) previousZ = gelZ
    previous = region
    previousZ = regionZ
    // Two-way attenuation over this sample.
    const dB = 2 * attenuation[region] * FREQUENCY_MHZ * sampleCm
    transmit *= Math.pow(10, -dB / 20)
    const n = cx >= 0 && cy >= 0 && cx < MAP_W && cy < MAP_H ? noise[cy * MAP_W + cx] : 1
    out[k] += transmit * scatter[region] * 0.028 * n
  }
  // Smooth along the line (pulse length) and apply time-gain compensation.
  let a = 0
  let b = 0
  for (let k = 0; k < SCAN_SAMPLES; k += 1) {
    const value = out[k]
    const smoothed = 0.5 * value + 0.25 * a + 0.25 * b
    b = a
    a = value
    const depthCm = k * sampleCm
    const tgc = Math.pow(10, (2 * 0.5 * FREQUENCY_MHZ * depthCm * 0.62) / 20)
    out[k] = smoothed * tgc
  }
}

// Log compression to display brightness (0–1).
export function brightness(amplitude: number, dynamicRange = 52, gainDb = 0) {
  if (amplitude <= 0) return 0
  const dB = 20 * Math.log10(amplitude) + gainDb
  return Math.max(0, Math.min(1, (dB + dynamicRange) / dynamicRange))
}

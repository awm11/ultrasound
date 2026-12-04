// Geometry and acoustic properties for the prenatal ultrasound cross-section.
//
// Everything is drawn in one scene coordinate system (SVG user units). The
// scale is 8 units per centimetre, so the anatomy can be checked against real
// measurements. The same path strings are drawn in the SVG and rasterised into
// the material map used by the wave simulation and the B-mode image, so what
// you see is exactly what the sound travels through.
//
// Mother: mid-sagittal section, lying on her back (supine), head to the left.
// Pregnancy: 32 weeks, single baby, head down (cephalic), back towards the
// mother's front (occipito-anterior), placenta on the back wall of the uterus.
//
// Sizes used (32 weeks unless stated):
//   symphysis–fundal height ≈ 32 cm (cm ≈ weeks from 20 to 36 weeks)
//   baby's head: biparietal diameter ≈ 8.2 cm, occipito-frontal ≈ 10 cm,
//     skull ≈ 3–4 mm thick
//   crown–rump length ≈ 28 cm, abdominal circumference ≈ 28 cm, femur ≈ 6.2 cm
//   placenta ≈ 3.2 cm thick (≈ 1 mm per week)
//   uterine wall (myometrium) ≈ 9 mm, thinner (≈ 5 mm) in the lower segment
//   abdominal wall: skin ≈ 2 mm, fat ≈ 1–1.2 cm, linea alba/rectus ≈ 5 mm
//   back skin to front of lumbar vertebrae ≈ 10–11 cm

export const SCENE_W = 1104
export const SCENE_H = 780
export const PX_PER_CM = 8
export const BACK_Y = 708
export const COUCH_Y = 712

// Region of the scene covered by the material map and the wave simulation.
export const MAP_X0 = 455
export const MAP_Y0 = 405
export const MAP_X1 = 845
export const MAP_Y1 = 712
export const MAP_RES = 1.6 // cells per scene unit (0.78 mm per cell)
export const MAP_W = Math.round((MAP_X1 - MAP_X0) * MAP_RES)
export const MAP_H = Math.round((MAP_Y1 - MAP_Y0) * MAP_RES)

export const WINDOW_LEFT = 470
export const WINDOW_RIGHT = 845

// ---------------------------------------------------------------------------
// Tissues. c in m/s, rho in kg/m^3, attenuation in dB/cm/MHz, backscatter is
// a relative speckle brightness for the B-mode image.
export type TissueId =
  | 'air' | 'gel' | 'skin' | 'fat' | 'muscle' | 'soft' | 'liver' | 'bowel'
  | 'blood' | 'bone' | 'disc' | 'csf' | 'urine' | 'myometrium' | 'amniotic'
  | 'placenta' | 'cord' | 'fetalSoft' | 'fetalBone' | 'fetalBrain'
  | 'fetalHeart' | 'fetalFluid'

export type Tissue = {
  name: string
  c: number
  rho: number
  atten: number
  scatter: number
}

export const TISSUES: Record<TissueId, Tissue> = {
  air: { name: 'Air', c: 330, rho: 1.2, atten: 0, scatter: 0 },
  gel: { name: 'Coupling gel', c: 1540, rho: 1000, atten: 0.02, scatter: 0 },
  skin: { name: 'Skin', c: 1600, rho: 1090, atten: 1.0, scatter: 0.55 },
  fat: { name: 'Fat', c: 1450, rho: 950, atten: 0.6, scatter: 0.3 },
  muscle: { name: 'Muscle', c: 1580, rho: 1070, atten: 1.0, scatter: 0.5 },
  soft: { name: 'Soft tissue', c: 1550, rho: 1050, atten: 0.7, scatter: 0.42 },
  liver: { name: 'Liver', c: 1580, rho: 1060, atten: 0.7, scatter: 0.55 },
  bowel: { name: 'Intestines', c: 1550, rho: 1040, atten: 0.8, scatter: 0.6 },
  blood: { name: 'Blood', c: 1575, rho: 1060, atten: 0.18, scatter: 0.03 },
  bone: { name: 'Bone', c: 3000, rho: 1850, atten: 12, scatter: 0.9 },
  disc: { name: 'Cartilage', c: 1660, rho: 1100, atten: 1.2, scatter: 0.35 },
  csf: { name: 'Spinal fluid', c: 1530, rho: 1007, atten: 0.05, scatter: 0.04 },
  urine: { name: 'Urine', c: 1535, rho: 1005, atten: 0.02, scatter: 0 },
  myometrium: { name: 'Uterine muscle', c: 1570, rho: 1060, atten: 0.9, scatter: 0.48 },
  amniotic: { name: 'Amniotic fluid', c: 1535, rho: 1010, atten: 0.02, scatter: 0.01 },
  placenta: { name: 'Placenta', c: 1580, rho: 1045, atten: 0.8, scatter: 0.68 },
  cord: { name: 'Umbilical cord', c: 1570, rho: 1040, atten: 0.3, scatter: 0.22 },
  fetalSoft: { name: "Baby's soft tissue", c: 1560, rho: 1045, atten: 0.6, scatter: 0.46 },
  fetalBone: { name: "Baby's bone", c: 2400, rho: 1600, atten: 3, scatter: 0.85 },
  fetalBrain: { name: "Baby's brain", c: 1530, rho: 1030, atten: 0.4, scatter: 0.17 },
  fetalHeart: { name: "Baby's heart", c: 1575, rho: 1055, atten: 0.3, scatter: 0.16 },
  fetalFluid: { name: 'Fluid', c: 1535, rho: 1008, atten: 0.02, scatter: 0 },
}

export function impedance(tissue: Tissue) {
  return tissue.c * tissue.rho / 1e6 // MRayl
}

// ---------------------------------------------------------------------------
// Small geometry helpers.
type Pt = { x: number; y: number }
type Bez = [number, number, number, number, number, number, number, number]

function bezPoint(b: Bez, t: number): Pt {
  const u = 1 - t
  const a = u * u * u
  const bb = 3 * u * u * t
  const c = 3 * u * t * t
  const d = t * t * t
  return {
    x: a * b[0] + bb * b[2] + c * b[4] + d * b[6],
    y: a * b[1] + bb * b[3] + c * b[5] + d * b[7],
  }
}

// Front surface of the abdomen inside the cut-away (left = towards the head).
const SKIN_BEZIERS: Bez[] = [
  [470, 556, 500, 549, 522, 521, 560, 489],
  [560, 489, 595, 460, 625, 448, 655, 448],
  [655, 448, 700, 448, 736, 468, 760, 500],
  [760, 500, 774, 519, 783, 543, 796, 557],
  [796, 557, 806, 566, 822, 569, 845, 571],
]

export const SKIN_PATH = `M${SKIN_BEZIERS[0][0]},${SKIN_BEZIERS[0][1]} ${SKIN_BEZIERS
  .map((b) => `C${b[2]},${b[3]} ${b[4]},${b[5]} ${b[6]},${b[7]}`)
  .join(' ')}`

export type SkinSample = Pt & { nx: number; ny: number; s: number }

// Dense samples along the skin, each with the inward (into the body) normal
// and the arc length s from the left end, in scene units.
export const SKIN_SAMPLES: SkinSample[] = (() => {
  const raw: Pt[] = []
  SKIN_BEZIERS.forEach((b, index) => {
    const steps = 120
    for (let i = index === 0 ? 0 : 1; i <= steps; i += 1) raw.push(bezPoint(b, i / steps))
  })
  const samples: SkinSample[] = []
  let s = 0
  for (let i = 0; i < raw.length; i += 1) {
    const prev = raw[Math.max(0, i - 1)]
    const next = raw[Math.min(raw.length - 1, i + 1)]
    const tx = next.x - prev.x
    const ty = next.y - prev.y
    const length = Math.hypot(tx, ty) || 1
    if (i > 0) s += Math.hypot(raw[i].x - raw[i - 1].x, raw[i].y - raw[i - 1].y)
    samples.push({ x: raw[i].x, y: raw[i].y, nx: -ty / length, ny: tx / length, s })
  }
  return samples
})()

export const SKIN_LENGTH = SKIN_SAMPLES[SKIN_SAMPLES.length - 1].s

export function skinAt(s: number): SkinSample {
  const clamped = Math.max(0, Math.min(SKIN_LENGTH, s))
  let lo = 0
  let hi = SKIN_SAMPLES.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (SKIN_SAMPLES[mid].s < clamped) lo = mid
    else hi = mid
  }
  const a = SKIN_SAMPLES[lo]
  const b = SKIN_SAMPLES[hi]
  const t = b.s === a.s ? 0 : (clamped - a.s) / (b.s - a.s)
  const nx = a.nx + (b.nx - a.nx) * t
  const ny = a.ny + (b.ny - a.ny) * t
  const n = Math.hypot(nx, ny) || 1
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    nx: nx / n,
    ny: ny / n,
    s: clamped,
  }
}

export function nearestSkinS(x: number, y: number) {
  let best = 0
  let bestDistance = Infinity
  for (const sample of SKIN_SAMPLES) {
    const distance = (sample.x - x) ** 2 + (sample.y - y) ** 2
    if (distance < bestDistance) {
      bestDistance = distance
      best = sample.s
    }
  }
  return best
}

function smoothstep(a: number, b: number, x: number) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

// Thickness of each abdominal wall layer (scene units) as a function of the
// skin's x position.
const SKIN_T = 2
function fatThickness(x: number) {
  // About 1.1 cm over the upper abdomen, stretched to 1 cm over the bump,
  // thicker (≈ 2.8 cm) over the pubic bone.
  return 9 - 1 * smoothstep(520, 570, x) + 15 * smoothstep(770, 815, x)
}
function muscleThickness(x: number) {
  // Linea alba / rectus sheath, inserting on the pubic bone.
  return 4 * (1 - smoothstep(792, 814, x))
}
function wallDepth(x: number) {
  return SKIN_T + fatThickness(x) + muscleThickness(x)
}

function offsetPoints(depth: (x: number) => number, xFrom: number, xTo: number) {
  return SKIN_SAMPLES
    .filter((p) => p.x >= xFrom && p.x <= xTo)
    .map((p) => {
      const d = depth(p.x)
      return { x: p.x + p.nx * d, y: p.y + p.ny * d }
    })
}

function pointsToPath(points: Pt[], start = true) {
  return points
    .map((p, i) => `${i === 0 && start ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ')
}

function bandPath(inner: (x: number) => number, outer: (x: number) => number, xFrom: number, xTo: number) {
  const a = offsetPoints(inner, xFrom, xTo)
  const b = offsetPoints(outer, xFrom, xTo).reverse()
  return `${pointsToPath(a)} ${pointsToPath(b, false)} Z`
}

function ellipsePath(cx: number, cy: number, rx: number, ry: number, rotation = 0) {
  const steps = 48
  const cos = Math.cos(rotation * Math.PI / 180)
  const sin = Math.sin(rotation * Math.PI / 180)
  const points: Pt[] = []
  for (let i = 0; i < steps; i += 1) {
    const a = (i / steps) * Math.PI * 2
    const x = Math.cos(a) * rx
    const y = Math.sin(a) * ry
    points.push({ x: cx + x * cos - y * sin, y: cy + x * sin + y * cos })
  }
  return `${pointsToPath(points)} Z`
}

// A rounded bar from (x1,y1) to (x2,y2): a bone or a limb segment.
function capsulePath(x1: number, y1: number, x2: number, y2: number, r1: number, r2 = r1) {
  const dx = x2 - x1
  const dy = y2 - y1
  const length = Math.hypot(dx, dy) || 1
  const nx = -dy / length
  const ny = dx / length
  const points: Pt[] = []
  const steps = 10
  for (let i = 0; i <= steps; i += 1) {
    const a = Math.PI / 2 + (i / steps) * Math.PI
    const cx = Math.cos(a)
    const sy = Math.sin(a)
    points.push({ x: x1 + (dx / length) * cx * r1 + nx * sy * r1, y: y1 + (dy / length) * cx * r1 + ny * sy * r1 })
  }
  for (let i = 0; i <= steps; i += 1) {
    const a = -Math.PI / 2 + (i / steps) * Math.PI
    const cx = Math.cos(a)
    const sy = Math.sin(a)
    points.push({ x: x2 + (dx / length) * cx * r2 + nx * sy * r2, y: y2 + (dy / length) * cx * r2 + ny * sy * r2 })
  }
  return `${pointsToPath(points)} Z`
}

// ---------------------------------------------------------------------------
// Mother's outline (the whole body in section), drawn outside the cut-away in
// plain skin tone with clothing over the chest and a sheet over the legs.
export const MOTHER_OUTLINE = [
  'M24,648',
  'C20,604 40,566 82,551', // crown to forehead
  'C100,545 118,544 130,549', // forehead
  'C134,551 136,552 138,551', // bridge of nose
  'L151,532', // nose
  'C153,536 154,540 153,544', // tip of nose to nostril
  'C157,546 161,547 164,546', // upper lip
  'C167,548 169,551 170,553',
  'C173,552 176,553 178,556', // lower lip
  'C184,557 190,558 194,563', // chin
  'C200,574 214,594 238,604', // under the chin and front of neck
  'C252,608 262,606 272,602', // base of neck
  'C300,590 330,566 362,555', // upper chest
  'C392,545 420,548 442,559', // chest (under a top)
  'C454,563 463,560 470,556',
  SKIN_PATH.replace(/^M[^C]+/, ''),
  `L845,${BACK_Y} L230,${BACK_Y}`,
  'C190,706 152,703 122,700', // back of neck
  'C80,698 28,690 24,648 Z', // back of the head on the pillow
].join(' ')

// The cut-away window showing the inside of the abdomen and pelvis.
export const WINDOW_PATH = `${SKIN_PATH} L${WINDOW_RIGHT},${BACK_Y} L${WINDOW_LEFT},${BACK_Y} Z`

// Front of the lumbar spine: lordosis brings L3 furthest forward.
function spineFront(x: number) {
  return 620 + 0.0012 * (x - 650) ** 2
}

// ---------------------------------------------------------------------------
// Uterus.
const uterusOuterFront = offsetPoints((x) => wallDepth(x) + 1, 552, 768)
const uterusInnerFront = offsetPoints((x) => wallDepth(x) + 8, 558, 762)

function uterusOuterPath() {
  const first = uterusOuterFront[0]
  const last = uterusOuterFront[uterusOuterFront.length - 1]
  return [
    pointsToPath(uterusOuterFront),
    `C${last.x + 14},${last.y + 26} 786,572 788,600`, // front of the lower segment
    'C790,612 800,620 812,626', // cervix, front lip
    'L826,636', // external os
    'C824,646 812,648 800,644', // cervix, back lip
    'C788,640 778,632 764,628', // back of the lower segment
    'C740,622 712,612 680,607', // back wall over L4/L5
    'C640,603 600,602 575,598',
    'C552,594 540,574 540,552', // fundus
    `C540,532 ${first.x - 12},${first.y + 10} ${first.x},${first.y}`,
    'Z',
  ].join(' ')
}

function uterusCavityPath() {
  const first = uterusInnerFront[0]
  const last = uterusInnerFront[uterusInnerFront.length - 1]
  return [
    pointsToPath(uterusInnerFront),
    `C${last.x + 12},${last.y + 24} 780,574 782,598`,
    'C784,606 786,611 788,614', // internal os (cervix closed)
    'C780,618 770,619 760,618',
    'C738,614 712,604 680,600',
    'C640,596 600,595 577,591',
    'C556,588 547,572 547,552',
    `C547,536 ${first.x - 8},${first.y + 8} ${first.x},${first.y}`,
    'Z',
  ].join(' ')
}

// ---------------------------------------------------------------------------
// Region list, in painting order (later regions cover earlier ones).
export type Region = {
  id: string
  tissue: TissueId
  d: string
  fill: string
  stroke?: string
  strokeWidth?: number
  // Name used when labelling an echo from the front surface of this region.
  echoName?: string
  hidden?: boolean // in the material map only
}

const vertebrae: Region[] = []
const discs: Region[] = []
const spinous: Region[] = []
const levelNames = ['T9', 'T10', 'T11', 'T12', 'L1', 'L2', 'L3', 'L4', 'L5']
levelNames.forEach((name, index) => {
  const left = 464 + index * 30
  const right = left + 24
  const centre = (left + right) / 2
  const top = spineFront(centre)
  const corner = 3
  vertebrae.push({
    id: `vertebra-${name}`,
    tissue: 'bone',
    fill: '#efe6cf',
    stroke: '#b9a77f',
    strokeWidth: 0.8,
    echoName: "mother's spine",
    d: `M${left + corner},${spineFront(left) + 0.5} L${right - corner},${spineFront(right) + 0.5} Q${right},${spineFront(right) + 0.5} ${right},${spineFront(right) + corner} L${right},${top + 27} L${left},${top + 27} L${left},${spineFront(left) + corner} Q${left},${spineFront(left) + 0.5} ${left + corner},${spineFront(left) + 0.5} Z`,
  })
  const discLeft = right
  const discRight = right + 6
  const discTop = spineFront((discLeft + discRight) / 2)
  discs.push({
    id: `disc-${name}`,
    tissue: 'disc',
    fill: '#8fb8cc',
    d: `M${discLeft},${discTop + 1} L${discRight},${discTop + 1} L${discRight},${discTop + 26} L${discLeft},${discTop + 26} Z`,
  })
  const spTop = top + 41
  spinous.push({
    id: `spinous-${name}`,
    tissue: 'bone',
    fill: '#efe6cf',
    stroke: '#b9a77f',
    strokeWidth: 0.8,
    d: `M${left + 2},${spTop} L${right + 2},${spTop} L${right + 9},${spTop + 22} Q${right + 10},${697} ${right + 4},${697} L${centre + 2},${697} Q${centre - 3},${697} ${centre - 2},${spTop + 24} Z`,
  })
})

function canalPath() {
  const top: Pt[] = []
  const bottom: Pt[] = []
  for (let x = 455; x <= 740; x += 5) {
    top.push({ x, y: spineFront(x) + 28 })
    bottom.push({ x, y: spineFront(x) + 40 })
  }
  bottom.reverse()
  return `${pointsToPath(top)} ${pointsToPath(bottom, false)} Z`
}

function aortaPath() {
  const top: Pt[] = []
  const bottom: Pt[] = []
  for (let x = 455; x <= 686; x += 4) {
    top.push({ x, y: spineFront(x) - 18 })
    bottom.push({ x, y: spineFront(x) - 2 })
  }
  bottom.reverse()
  return `${pointsToPath(top)} Q694,${spineFront(690) - 10} ${bottom[0].x},${bottom[0].y} ${pointsToPath(bottom, false).replace(/^L[^L]+/, '')} Z`
}

const backMuscle = `M455,${spineFront(455) + 40} ${Array.from({ length: 58 }, (_, i) => {
  const x = 455 + i * 5
  return `L${x},${spineFront(x) + 40}`
}).join(' ')} L845,690 L845,${BACK_Y - 8} L455,${BACK_Y - 8} Z`

export const REGIONS: Region[] = [
  // The whole body, everywhere outside the cut-away, is generic soft tissue.
  { id: 'body', tissue: 'soft', d: MOTHER_OUTLINE, fill: '#e2ab92', hidden: true },
  { id: 'window', tissue: 'soft', d: WINDOW_PATH, fill: '#c98e86' },
  { id: 'back-muscle', tissue: 'muscle', d: backMuscle, fill: '#a24c4b', echoName: 'back muscle' },
  {
    id: 'back-fat',
    tissue: 'fat',
    d: `M455,${BACK_Y - 9} L845,${BACK_Y - 9} L845,${BACK_Y - 2} L455,${BACK_Y - 2} Z`,
    fill: '#e8c56f',
  },
  {
    id: 'back-skin',
    tissue: 'skin',
    d: `M455,${BACK_Y - 2} L845,${BACK_Y - 2} L845,${BACK_Y} L455,${BACK_Y} Z`,
    fill: '#d9967b',
  },
  {
    id: 'liver',
    tissue: 'liver',
    d: `${pointsToPath(offsetPoints((x) => wallDepth(x) + 1, 455, 530))} C533,548 528,574 506,584 C492,590 476,589 455,587 Z`,
    fill: '#7c3b33',
    stroke: '#5b2924',
    strokeWidth: 1,
    echoName: 'liver',
  },
  {
    id: 'bowel',
    tissue: 'bowel',
    d: 'M455,588 C478,590 494,590 508,585 C526,578 536,566 541,552 C541,570 548,588 566,597 C588,605 610,605 640,605 C620,612 560,620 520,624 C490,628 470,632 455,634 Z',
    fill: '#d49a86',
    stroke: '#a96f5f',
    strokeWidth: 1,
    echoName: 'intestines',
  },
  { id: 'gas-1', tissue: 'air', d: ellipsePath(497, 604, 4, 3), fill: '#1b2633', echoName: 'gas in the intestines' },
  { id: 'gas-2', tissue: 'air', d: ellipsePath(522, 612, 3.5, 2.6), fill: '#1b2633', echoName: 'gas in the intestines' },
  { id: 'gas-3', tissue: 'air', d: ellipsePath(472, 618, 3, 2.4), fill: '#1b2633', echoName: 'gas in the intestines' },
  { id: 'aorta', tissue: 'blood', d: aortaPath(), fill: '#b3262b', stroke: '#7d171b', strokeWidth: 1, echoName: 'aorta' },
  { id: 'canal', tissue: 'csf', d: canalPath(), fill: '#a9d4e6', echoName: 'spinal canal' },
  ...discs,
  ...vertebrae,
  ...spinous,
  {
    id: 'sacrum',
    tissue: 'bone',
    d: 'M734,631 Q790,647 845,687 L845,703 Q790,700 748,697 Q722,690 712,668 Q706,648 734,631 Z',
    fill: '#efe6cf',
    stroke: '#b9a77f',
    strokeWidth: 0.8,
    echoName: 'sacrum',
  },
  {
    id: 'rectum',
    tissue: 'bowel',
    d: 'M784,648 C805,648 828,656 845,664 L845,676 C826,669 804,661 784,660 C778,657 778,650 784,648 Z',
    fill: '#c98577',
    stroke: '#97594d',
    strokeWidth: 1,
    echoName: 'rectum',
  },
  {
    id: 'symphysis',
    tissue: 'bone',
    d: capsulePath(825, 594, 836, 628, 8, 7),
    fill: '#efe6cf',
    stroke: '#b9a77f',
    strokeWidth: 0.8,
    echoName: 'pubic bone',
  },
  {
    id: 'bladder',
    tissue: 'urine',
    d: ellipsePath(805, 596, 12, 8, -12),
    fill: '#ecdf84',
    stroke: '#b8a548',
    strokeWidth: 1.4,
    echoName: 'bladder',
  },
  // Abdominal wall, outside in.
  {
    id: 'skin',
    tissue: 'skin',
    d: bandPath(() => 0, () => SKIN_T, 455, 845),
    fill: '#d9967b',
    echoName: 'skin',
  },
  {
    id: 'fat',
    tissue: 'fat',
    d: bandPath(() => SKIN_T, (x) => SKIN_T + fatThickness(x), 455, 845),
    fill: '#e8c56f',
    echoName: 'fat',
  },
  {
    id: 'abdominal-muscle',
    tissue: 'muscle',
    d: bandPath((x) => SKIN_T + fatThickness(x), (x) => wallDepth(x), 455, 812),
    fill: '#a24c4b',
    echoName: 'abdominal muscle',
  },
  { id: 'uterus', tissue: 'myometrium', d: uterusOuterPath(), fill: '#c4626a', stroke: '#8f3a43', strokeWidth: 1, echoName: 'uterus wall' },
  { id: 'cavity', tissue: 'amniotic', d: uterusCavityPath(), fill: '#2f6f8c', echoName: 'amniotic fluid' },
  {
    id: 'placenta',
    tissue: 'placenta',
    d: 'M547,560 C549,580 560,590 577,592 C600,596 640,597 694,601 C678,590 652,572 620,570 C592,568 568,560 556,546 Z',
    fill: '#8e2f45',
    stroke: '#6a1f33',
    strokeWidth: 1,
    echoName: 'placenta',
  },
]

// ---------------------------------------------------------------------------
// The baby. Head down, back towards the mother's front, face towards her back.
const HEAD = { cx: 744, cy: 562, rx: 36, ry: 41, rotation: -24 }

function fetalBodyPath() {
  return [
    'M722,523', // nape of the neck
    'C706,503 676,487 644,484', // upper back
    'C612,481 586,492 573,511', // lower back
    'C561,528 562,550 577,558', // rump
    'C596,566 622,563 646,559', // belly
    'C664,556 680,560 694,569', // chest
    'C704,575 712,579 718,581', // under the chin
    'Z',
  ].join(' ')
}

function fetalFacePath() {
  // Profile on the lower left of the head: forehead, nose, lips, chin.
  return [
    'M742,598',
    'C736,604 730,606 727,604', // forehead
    'L724,609', // brow and nasal bridge
    'C722,612 718,612 716,610', // nose
    'C715,612 713,613 712,612', // lips
    'C710,614 707,613 706,611',
    'C703,610 702,606 703,603', // chin
    'C706,594 714,586 724,582',
    'Z',
  ].join(' ')
}

const fetalSpine: Region[] = []
// Spine: a curved row of small ossified vertebrae just under the back skin.
const spineCurve: Bez = [716, 528, 690, 504, 640, 491, 610, 494]
const spineCurve2: Bez = [610, 494, 588, 497, 574, 514, 577, 536]
;[spineCurve, spineCurve2].forEach((curve, curveIndex) => {
  const count = curveIndex === 0 ? 13 : 8
  for (let i = 0; i < count; i += 1) {
    const t = (i + 0.5) / count
    const p = bezPoint(curve, t)
    const ahead = bezPoint(curve, Math.min(1, t + 0.02))
    const angle = Math.atan2(ahead.y - p.y, ahead.x - p.x) * 180 / Math.PI
    const size = curveIndex === 1 ? 2.6 - i * 0.12 : 3
    fetalSpine.push({
      id: `fetal-vertebra-${curveIndex}-${i}`,
      tissue: 'fetalBone',
      d: ellipsePath(p.x, p.y, size * 1.05, size * 0.85, angle),
      fill: '#f6f0dd',
      echoName: "baby's spine",
    })
  }
})

export const FETAL_REGIONS: Region[] = [
  {
    id: 'cord',
    tissue: 'cord',
    d: 'M628,556 C634,566 626,572 632,580 C638,588 646,584 652,590 C656,594 660,596 664,594 L668,588 C660,590 656,586 652,582 C646,576 640,580 638,572 C636,564 642,558 638,552 Z',
    fill: '#d8c3b8',
    stroke: '#9b8073',
    strokeWidth: 1,
    echoName: 'umbilical cord',
  },
  {
    id: 'fetal-body',
    tissue: 'fetalSoft',
    d: fetalBodyPath(),
    fill: '#e8a48c',
    stroke: '#b56f59',
    strokeWidth: 1,
    echoName: "baby's skin",
  },
  // Legs folded in front of the tummy, arms near the face.
  { id: 'fetal-thigh', tissue: 'fetalSoft', d: capsulePath(588, 550, 634, 580, 11, 9), fill: '#e8a48c', stroke: '#b56f59', strokeWidth: 1, echoName: "baby's leg" },
  { id: 'fetal-shin', tissue: 'fetalSoft', d: capsulePath(634, 581, 594, 590, 8, 6), fill: '#e8a48c', stroke: '#b56f59', strokeWidth: 1, echoName: "baby's leg" },
  { id: 'fetal-foot', tissue: 'fetalSoft', d: ellipsePath(588, 586, 5, 8, -20), fill: '#e8a48c', stroke: '#b56f59', strokeWidth: 1, echoName: "baby's foot" },
  { id: 'fetal-upper-arm', tissue: 'fetalSoft', d: capsulePath(690, 531, 682, 565, 7, 6), fill: '#e8a48c', stroke: '#b56f59', strokeWidth: 1, echoName: "baby's arm" },
  { id: 'fetal-forearm', tissue: 'fetalSoft', d: capsulePath(682, 566, 698, 576, 5.5, 4.5), fill: '#e8a48c', stroke: '#b56f59', strokeWidth: 1, echoName: "baby's arm" },
  {
    id: 'fetal-head',
    tissue: 'fetalSoft',
    d: ellipsePath(HEAD.cx, HEAD.cy, HEAD.rx + 1.5, HEAD.ry + 1.5, HEAD.rotation),
    fill: '#e8a48c',
    stroke: '#b56f59',
    strokeWidth: 1,
    echoName: "baby's head",
  },
  { id: 'fetal-face', tissue: 'fetalSoft', d: fetalFacePath(), fill: '#e8a48c', stroke: '#b56f59', strokeWidth: 1, echoName: "baby's face" },
  {
    id: 'fetal-skull',
    tissue: 'fetalBone',
    d: ellipsePath(HEAD.cx, HEAD.cy, HEAD.rx, HEAD.ry, HEAD.rotation),
    fill: '#f6f0dd',
    echoName: "baby's skull",
  },
  {
    id: 'fetal-brain',
    tissue: 'fetalBrain',
    d: ellipsePath(HEAD.cx, HEAD.cy, HEAD.rx - 3.2, HEAD.ry - 3.2, HEAD.rotation),
    fill: '#f0c9c1',
    echoName: "baby's brain",
  },
  { id: 'fetal-jaw', tissue: 'fetalBone', d: capsulePath(707, 607, 722, 596, 1.6), fill: '#f6f0dd', echoName: "baby's jaw" },
  ...fetalSpine,
  { id: 'fetal-femur', tissue: 'fetalBone', d: capsulePath(594, 552, 628, 575, 2.2), fill: '#f6f0dd', echoName: "baby's thigh bone" },
  { id: 'fetal-tibia', tissue: 'fetalBone', d: capsulePath(628, 583, 600, 589, 1.8), fill: '#f6f0dd', echoName: "baby's shin bone" },
  { id: 'fetal-humerus', tissue: 'fetalBone', d: capsulePath(689, 537, 683, 560, 1.7), fill: '#f6f0dd', echoName: "baby's arm bone" },
  { id: 'fetal-heart', tissue: 'fetalHeart', d: ellipsePath(672, 532, 10, 8, 30), fill: '#b5303a', stroke: '#7d1c25', strokeWidth: 1, echoName: "baby's heart" },
  { id: 'fetal-stomach', tissue: 'fetalFluid', d: ellipsePath(637, 530, 7, 5.5, -10), fill: '#3a7a99', stroke: '#24546b', strokeWidth: 1, echoName: "baby's stomach" },
  { id: 'fetal-bladder', tissue: 'fetalFluid', d: ellipsePath(592, 540, 4.5, 4), fill: '#3a7a99', stroke: '#24546b', strokeWidth: 1, echoName: "baby's bladder" },
]

export const ALL_REGIONS: Region[] = [...REGIONS, ...FETAL_REGIONS]

// ---------------------------------------------------------------------------
// Labels: text position, and the point the leader line points at.
export type AnatomyLabel = { text: string; x: number; y: number; ax: number; ay: number; anchor?: 'start' | 'end' | 'middle' }

export const ANATOMY_LABELS: AnatomyLabel[] = [
  // Abdominal wall, stacked above the left slope of the bump.
  { text: 'Skin', x: 528, y: 452, ax: 556.6, ay: 492.8, anchor: 'end' },
  { text: 'Fat', x: 528, y: 468, ax: 559.7, ay: 496.7, anchor: 'end' },
  { text: 'Abdominal muscle', x: 528, y: 484, ax: 563.6, ay: 501.5, anchor: 'end' },
  { text: 'Uterus wall (muscle)', x: 528, y: 500, ax: 567.5, ay: 506.4, anchor: 'end' },
  // Above the bump.
  { text: "Baby's back", x: 528, y: 420, ax: 683, ay: 489, anchor: 'end' },
  { text: "Baby's spine", x: 528, y: 436, ax: 632, ay: 492, anchor: 'end' },
  // Right-hand column.
  { text: 'Amniotic fluid', x: 868, y: 514, ax: 783, ay: 540, anchor: 'start' },
  { text: "Baby's skull", x: 868, y: 536, ax: 778, ay: 557, anchor: 'start' },
  { text: "Baby's brain", x: 868, y: 558, ax: 752, ay: 568, anchor: 'start' },
  { text: 'Bladder', x: 868, y: 592, ax: 806, ay: 596, anchor: 'start' },
  { text: 'Pubic bone', x: 868, y: 614, ax: 832, ay: 611, anchor: 'start' },
  { text: 'Cervix', x: 868, y: 636, ax: 818, ay: 636, anchor: 'start' },
  { text: 'Rectum', x: 868, y: 660, ax: 828, ay: 664, anchor: 'start' },
  { text: 'Sacrum (base of the spine)', x: 868, y: 684, ax: 800, ay: 684, anchor: 'start' },
  // Left-hand column.
  { text: 'Placenta', x: 452, y: 548, ax: 586, ay: 588, anchor: 'end' },
  { text: 'Liver', x: 452, y: 572, ax: 490, ay: 575, anchor: 'end' },
  { text: 'Intestines (with gas)', x: 452, y: 596, ax: 497, ay: 604, anchor: 'end' },
  { text: 'Aorta (main artery)', x: 452, y: 618, ax: 522, ay: 626, anchor: 'end' },
  { text: "Mother's spine", x: 452, y: 640, ax: 596, ay: 642, anchor: 'end' },
  { text: 'Spinal canal', x: 452, y: 662, ax: 560, ay: 663, anchor: 'end' },
  { text: 'Back muscle', x: 452, y: 684, ax: 520, ay: 688, anchor: 'end' },
]

// Small parts of the baby are numbered, with a key, to keep the drawing clear.
export const NUMBERED_LABELS: { text: string; x: number; y: number }[] = [
  { text: "Baby's heart", x: 672, y: 532 },
  { text: "Baby's stomach (fluid)", x: 637, y: 530 },
  { text: "Baby's bladder (fluid)", x: 592, y: 540 },
  { text: 'Umbilical cord', x: 654, y: 589 },
  { text: "Baby's thigh bone (femur)", x: 611, y: 563 },
  { text: "Baby's arm", x: 686, y: 548 },
  { text: "Baby's face", x: 712, y: 604 },
]

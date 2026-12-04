import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import './PrenatalScan.css'
import { PageSwitcher } from '../PageSwitcher'
import {
  ALL_REGIONS,
  ANATOMY_LABELS,
  BACK_Y,
  COUCH_Y,
  MAP_H,
  MAP_W,
  MAP_X0,
  MAP_X1,
  MAP_Y0,
  MAP_Y1,
  MOTHER_OUTLINE,
  NUMBERED_LABELS,
  PX_PER_CM,
  SCENE_H,
  SCENE_W,
  SKIN_SAMPLES,
  WINDOW_LEFT,
  WINDOW_PATH,
  WINDOW_RIGHT,
  nearestSkinS,
  skinAt,
} from './prenatalAnatomy'
import {
  DISPLAY_DEPTH_CM,
  FACE_HALF_WIDTH,
  FACE_RADIUS,
  SCAN_LINES,
  SCAN_SAMPLES,
  SECTOR_HALF_ANGLE,
  axisAbsorption,
  axisEchoes,
  brightness,
  computeScanLine,
  createWaveSimulation,
  depthCmFromStep,
  envelope,
  getMaterialMap,
  lineAngle,
  scanLineDirection,
  simulationGain,
  stepFromDepthCm,
  type AxisEcho,
  type ProbePose,
} from './prenatalScanPhysics'

type Mode = 'pulse' | 'scan'

// ---------------------------------------------------------------------------
// Probe placement along the bump.
const PROBE_S_MIN = SKIN_SAMPLES.find((p) => p.x >= 572)?.s ?? 0
const PROBE_S_MAX = SKIN_SAMPLES.find((p) => p.x >= 772)?.s ?? 0
const PROBE_S_START = SKIN_SAMPLES.find((p) => p.x >= 764.4)?.s ?? 0
const TILT_START = 35 // aimed through the middle of the baby's head
const TILT_LIMIT = 35
const SCAN_DYNAMIC_RANGE = 54
const SCAN_GAIN = 22
const PULSE_END_STEP = Math.ceil(stepFromDepthCm(DISPLAY_DEPTH_CM + 1))

function probePose(s: number, tiltDegrees: number): ProbePose {
  const skin = skinAt(s)
  const base = Math.atan2(skin.ny, skin.nx)
  // Positive tilt rocks the beam towards the mother's feet.
  const angle = base - (tiltDegrees * Math.PI) / 180
  return { x: skin.x, y: skin.y, ax: Math.cos(angle), ay: Math.sin(angle) }
}

// ---------------------------------------------------------------------------
// Monitor geometry (scene units).
const MONITOR = { x: 688, y: 8, w: 404, h: 384 }
const SCREEN = { x: 702, y: 22, w: 376, h: 358 }
const FAN_APEX = { x: 890, y: 34 }
const FAN_SCALE = 0.98 // scene units per mm on the monitor
const FAN_FACE = FACE_RADIUS / PX_PER_CM * 10 * FAN_SCALE
const FAN_RADIUS = FAN_FACE + DISPLAY_DEPTH_CM * 10 * FAN_SCALE
const FAN_BOX = { x: 744, y: 70, w: 292, h: 212 }
const FAN_CANVAS_SCALE = 2
const ASCAN = { x: 718, y: 290, w: 344, h: 70 }

const monitorLookup = (() => {
  const w = FAN_BOX.w * FAN_CANVAS_SCALE
  const h = FAN_BOX.h * FAN_CANVAS_SCALE
  const line = new Float32Array(w * h).fill(-1)
  const sample = new Float32Array(w * h).fill(-1)
  for (let py = 0; py < h; py += 1) {
    for (let px = 0; px < w; px += 1) {
      const x = FAN_BOX.x + (px + 0.5) / FAN_CANVAS_SCALE - FAN_APEX.x
      const y = FAN_BOX.y + (py + 0.5) / FAN_CANVAS_SCALE - FAN_APEX.y
      const r = Math.hypot(x, y)
      const theta = Math.atan2(x, y)
      if (r < FAN_FACE || r > FAN_RADIUS || Math.abs(theta) > SECTOR_HALF_ANGLE) continue
      const i = py * w + px
      line[i] = ((theta + SECTOR_HALF_ANGLE) / (2 * SECTOR_HALF_ANGLE)) * (SCAN_LINES - 1)
      sample[i] = ((r - FAN_FACE) / (FAN_RADIUS - FAN_FACE)) * (SCAN_SAMPLES - 1)
    }
  }
  return { w, h, line, sample }
})()

function fanPoint(angle: number, depthCm: number) {
  const r = FAN_FACE + depthCm * 10 * FAN_SCALE
  return { x: FAN_APEX.x + Math.sin(angle) * r, y: FAN_APEX.y + Math.cos(angle) * r }
}

function sectorPath(apexX: number, apexY: number, inner: number, outer: number, rotation: number, half: number) {
  const point = (r: number, a: number) => ({
    x: apexX + Math.sin(a + rotation) * r,
    y: apexY + Math.cos(a + rotation) * r,
  })
  const a = point(inner, -half)
  const b = point(outer, -half)
  const c = point(outer, half)
  const d = point(inner, half)
  return `M${a.x.toFixed(1)},${a.y.toFixed(1)} L${b.x.toFixed(1)},${b.y.toFixed(1)} A${outer},${outer} 0 0 0 ${c.x.toFixed(1)},${c.y.toFixed(1)} L${d.x.toFixed(1)},${d.y.toFixed(1)} A${inner},${inner} 0 0 1 ${a.x.toFixed(1)},${a.y.toFixed(1)} Z`
}

// ---------------------------------------------------------------------------
// The wave field over the cut-away.
type PulseFieldProps = {
  pose: ProbePose
  runId: number
  enabled: boolean
  paused: boolean
  speed: number
  onSignal: (signal: number[]) => void
  onPhase: (phase: string) => void
}

const FIELD_SCENE = { x: MAP_X0, y: MAP_Y0, w: MAP_X1 - MAP_X0, h: MAP_Y1 - MAP_Y0 }

function PulseField({ pose, runId, enabled, paused, speed, onSignal, onPhase }: PulseFieldProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const pausedRef = useRef(paused)
  const speedRef = useRef(speed)
  useEffect(() => { pausedRef.current = paused }, [paused])
  useEffect(() => { speedRef.current = speed }, [speed])

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return
    context.clearRect(0, 0, MAP_W, MAP_H)
    if (!enabled) return

    const map = getMaterialMap()
    const simulation = createWaveSimulation(map, pose)
    const image = context.createImageData(MAP_W, MAP_H)
    const pixels = image.data
    let animationFrame = 0
    let lastTime = performance.now()
    let accumulator = 0
    let lastReport = 0
    let reportedPhase = ''
    const fixedStepMs = 1000 / 330
    const echoStartStep = stepFromDepthCm(1.5)

    function report(phase: string) {
      if (phase === reportedPhase) return
      reportedPhase = phase
      onPhase(phase)
    }

    function render() {
      const p = simulation.pressure
      const mask = simulation.probeMask
      // Display gain rises with time (like the scanner's time-gain
      // compensation) so the weakening pulse stays visible as it goes deeper.
      const displayGain = Math.min(6, 1 + simulation.stepCount() / 320)
      for (let i = 0, j = 0; i < p.length; i += 1, j += 4) {
        const value = p[i]
        const amplitude = Math.abs(value) * displayGain
        if (amplitude < 0.01 || mask[i]) {
          pixels[j + 3] = 0
          continue
        }
        const gate = Math.min(1, (amplitude - 0.01) / 0.02)
        const strength = Math.pow(Math.min(1, amplitude * 2.5), 0.5) * gate * gate * (3 - 2 * gate)
        if (value > 0) {
          pixels[j] = 120
          pixels[j + 1] = 244
          pixels[j + 2] = 255
          pixels[j + 3] = Math.round(strength * 250)
        } else {
          pixels[j] = 4
          pixels[j + 1] = 18
          pixels[j + 2] = 44
          pixels[j + 3] = Math.round(strength * 235)
        }
      }
      context!.putImageData(image, 0, 0)
    }

    function animate(now: number) {
      if (!pausedRef.current) accumulator += Math.min(50, now - lastTime) * speedRef.current
      lastTime = now
      let substeps = 0
      while (accumulator >= fixedStepMs && substeps < 18 && simulation.stepCount() < PULSE_END_STEP) {
        simulation.step()
        accumulator -= fixedStepMs
        substeps += 1
      }
      const count = simulation.stepCount()
      if (substeps > 0 || count === 0) render()
      if (count < echoStartStep) report('Sending a pulse')
      else if (count < PULSE_END_STEP * 0.5) report('Pulse travelling in, echoes returning')
      else if (count < PULSE_END_STEP) report('Echoes from deeper boundaries')
      else report('All echoes received')
      if (now - lastReport > 40 || count >= PULSE_END_STEP) {
        lastReport = now
        onSignal(simulation.signal.slice())
      }
      if (count < PULSE_END_STEP) animationFrame = requestAnimationFrame(animate)
      else accumulator = 0
    }

    render()
    report('Sending a pulse')
    onSignal([])
    animationFrame = requestAnimationFrame(animate)
    return () => cancelAnimationFrame(animationFrame)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, runId])

  return (
    <canvas
      ref={canvasRef}
      className="scan-wave-canvas"
      width={MAP_W}
      height={MAP_H}
      aria-hidden="true"
    />
  )
}

// ---------------------------------------------------------------------------
// Monitor image (the fan), drawn straight from the polar data buffer.
let monitorImage: ImageData | null = null
function drawMonitor(canvas: HTMLCanvasElement | null, data: Float32Array) {
  const context = canvas?.getContext('2d')
  if (!canvas || !context) return
  if (!monitorImage) monitorImage = context.createImageData(monitorLookup.w, monitorLookup.h)
  const pixels = monitorImage.data
  const { line, sample } = monitorLookup
  for (let i = 0, j = 0; i < line.length; i += 1, j += 4) {
    const l = line[i]
    if (l < 0) {
      pixels[j + 3] = 0
      continue
    }
    const s = sample[i]
    const l0 = Math.floor(l)
    const s0 = Math.floor(s)
    const l1 = Math.min(SCAN_LINES - 1, l0 + 1)
    const s1 = Math.min(SCAN_SAMPLES - 1, s0 + 1)
    const fl = l - l0
    const fs = s - s0
    const a = data[l0 * SCAN_SAMPLES + s0] * (1 - fs) + data[l0 * SCAN_SAMPLES + s1] * fs
    const b = data[l1 * SCAN_SAMPLES + s0] * (1 - fs) + data[l1 * SCAN_SAMPLES + s1] * fs
    const value = a * (1 - fl) + b * fl
    const grey = Math.round(Math.pow(value, 1.15) * 255)
    pixels[j] = grey
    pixels[j + 1] = grey
    pixels[j + 2] = Math.min(255, grey + 6)
    pixels[j + 3] = 255
  }
  context.putImageData(monitorImage, 0, 0)
}

// ---------------------------------------------------------------------------
// The probe drawn in its own frame: x lateral, y outwards (negative = away
// from the skin).
function ProbeGraphic() {
  const face: string[] = []
  for (let i = 0; i <= 16; i += 1) {
    const u = -FACE_HALF_WIDTH + (i / 16) * FACE_HALF_WIDTH * 2
    const sag = FACE_RADIUS - Math.sqrt(FACE_RADIUS * FACE_RADIUS - u * u)
    face.push(`${u.toFixed(1)},${(-sag).toFixed(1)}`)
  }
  return (
    <>
      <path className="scan-gel" d={`M${-FACE_HALF_WIDTH - 4},-6 Q0,9 ${FACE_HALF_WIDTH + 4},-6 Q0,3 ${-FACE_HALF_WIDTH - 4},-6 Z`} />
      <path
        className="scan-probe-body"
        d={`M${face.join(' L')} L18,-42 C14,-56 11,-66 10,-92 L-10,-92 C-11,-66 -14,-56 -18,-42 Z`}
      />
      <path className="scan-probe-face" d={`M${face.join(' L')}`} />
      <path className="scan-probe-grip" d="M-8,-60 L8,-60 M-8.5,-68 L8.5,-68 M-9,-76 L9,-76" />
      <rect className="scan-probe-strain" x="-6" y="-104" width="12" height="13" rx="3" />
    </>
  )
}

// ---------------------------------------------------------------------------
export default function PrenatalScanScreen({
  onIndustrialTesting,
  onBatEcholocation,
}: {
  onIndustrialTesting: () => void
  onBatEcholocation: () => void
}) {
  const sceneRef = useRef<SVGSVGElement>(null)
  const [mode, setMode] = useState<Mode>('pulse')
  const [probeS, setProbeS] = useState(PROBE_S_START)
  const [tilt, setTilt] = useState(TILT_START)
  const [dragging, setDragging] = useState(false)
  const [paused, setPaused] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [labels, setLabels] = useState(true)
  const [runId, setRunId] = useState(0)
  const [pulseActive, setPulseActive] = useState(false)
  const [phase, setPhase] = useState('Ready')
  const [signal, setSignal] = useState<number[]>([])
  const monitorCanvasRef = useRef<HTMLCanvasElement>(null)
  const [scanLine, setScanLine] = useState(0)
  const monitorData = useMemo(() => new Float32Array(SCAN_LINES * SCAN_SAMPLES), [])
  const lineBuffer = useMemo(() => new Float32Array(SCAN_SAMPLES), [])
  const [pulsePose, setPulsePose] = useState<ProbePose>(() => probePose(PROBE_S_START, TILT_START))

  const pose = useMemo(() => probePose(probeS, tilt), [probeS, tilt])
  const map = useMemo(() => (typeof document === 'undefined' ? null : getMaterialMap()), [])
  const echoes = useMemo<AxisEcho[]>(() => (map ? axisEchoes(map, pulsePose) : []), [map, pulsePose])
  const axisLoss = useMemo(() => (map ? axisAbsorption(map, pulsePose) : undefined), [map, pulsePose])

  const sendPulse = useCallback(() => {
    setMode('pulse')
    setPulsePose(probePose(probeS, tilt))
    monitorData.fill(0)
    drawMonitor(monitorCanvasRef.current, monitorData)
    setSignal([])
    setPaused(false)
    setPulseActive(true)
    setRunId((id) => id + 1)
  }, [monitorData, probeS, tilt])

  // Start with one pulse so the page is alive straight away.
  useEffect(() => {
    const timer = window.setTimeout(() => sendPulse(), 350)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Pulse mode: paint the received echoes down the centre line of the fan.
  useEffect(() => {
    if (mode !== 'pulse') return
    monitorData.fill(0)
    if (signal.length > 0) {
      const env = envelope(signal)
      const centre = (SCAN_LINES - 1) / 2
      for (let k = 0; k < SCAN_SAMPLES; k += 1) {
        const depthCm = (k / SCAN_SAMPLES) * DISPLAY_DEPTH_CM
        const step = Math.round(stepFromDepthCm(depthCm))
        if (step >= env.length) break
        const value = brightness(env[step] * simulationGain(step, axisLoss), 50, 12)
        for (let l = Math.floor(centre - 1.5); l <= Math.ceil(centre + 1.5); l += 1) {
          const edge = Math.abs(l - centre) > 1 ? 0.55 : 1
          monitorData[l * SCAN_SAMPLES + k] = value * edge
        }
      }
    }
    drawMonitor(monitorCanvasRef.current, monitorData)
  }, [axisLoss, mode, monitorData, signal])

  // Scan mode: sweep the beam across the fan, building the image line by line.
  useEffect(() => {
    if (mode !== 'scan' || !map) return
    let frame = 0
    let last = performance.now()
    let line = 0
    let carry = 0
    const currentPose = pose
    function tick(now: number) {
      const elapsed = Math.min(60, now - last)
      last = now
      if (!paused) {
        carry += (elapsed / 1000) * SCAN_LINES * 0.9 * speed
        let todo = Math.floor(carry)
        carry -= todo
        todo = Math.min(todo, SCAN_LINES)
        for (let n = 0; n < todo; n += 1) {
          computeScanLine(map!, currentPose, lineAngle(line), lineBuffer)
          for (let k = 0; k < SCAN_SAMPLES; k += 1) {
            monitorData[line * SCAN_SAMPLES + k] = brightness(lineBuffer[k], SCAN_DYNAMIC_RANGE, SCAN_GAIN)
          }
          line = (line + 1) % SCAN_LINES
        }
        if (todo > 0) {
          setScanLine(line)
          drawMonitor(monitorCanvasRef.current, monitorData)
        }
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [lineBuffer, map, mode, monitorData, paused, pose, speed])

  // Entering scan mode: draw a complete frame at once so the image appears.
  useEffect(() => {
    if (mode !== 'scan' || !map) return
    setPulseActive(false)
    setPhase('Scanning: the beam sweeps across the fan')
    for (let line = 0; line < SCAN_LINES; line += 1) {
      computeScanLine(map, pose, lineAngle(line), lineBuffer)
      for (let k = 0; k < SCAN_SAMPLES; k += 1) {
        monitorData[line * SCAN_SAMPLES + k] = brightness(lineBuffer[k], SCAN_DYNAMIC_RANGE, SCAN_GAIN)
      }
    }
    drawMonitor(monitorCanvasRef.current, monitorData)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode])

  // ---- probe dragging -------------------------------------------------------
  function scenePoint(event: ReactPointerEvent<Element>) {
    const svg = sceneRef.current
    if (!svg) return null
    const matrix = svg.getScreenCTM()
    if (!matrix) return null
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    return { x: point.x, y: point.y }
  }

  function moveProbeTo(x: number, y: number) {
    const s = nearestSkinS(x, y)
    setProbeS(Math.max(PROBE_S_MIN, Math.min(PROBE_S_MAX, s)))
  }

  function handleProbePointerDown(event: ReactPointerEvent<SVGGElement>) {
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(true)
    if (mode === 'pulse') {
      setPulseActive(false)
      setPhase('Move the probe, then let go to send a pulse')
    }
  }

  function handleProbePointerMove(event: ReactPointerEvent<SVGGElement>) {
    if (!dragging) return
    const point = scenePoint(event)
    if (point) moveProbeTo(point.x, point.y)
  }

  function handleProbePointerUp(event: ReactPointerEvent<SVGGElement>) {
    if (!dragging) return
    setDragging(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (mode === 'pulse') sendPulse()
  }

  // ---- keyboard ---------------------------------------------------------------
  const keyState = useRef({ mode, sendPulse })
  keyState.current = { mode, sendPulse }
  const nudgeTimer = useRef<number | null>(null)
  useEffect(() => {
    function scheduleRepulse() {
      if (keyState.current.mode !== 'pulse') return
      if (nudgeTimer.current) window.clearTimeout(nudgeTimer.current)
      setPulseActive(false)
      nudgeTimer.current = window.setTimeout(() => {
        if (keyState.current.mode === 'pulse') keyState.current.sendPulse()
      }, 420)
    }
    function handleKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null
      if (target?.closest('input, select, textarea, [contenteditable="true"]')) return
      if (event.key === ' ' || event.code === 'Space') {
        event.preventDefault()
        keyState.current.sendPulse()
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        const delta = (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 12 : 4)
        setProbeS((s) => Math.max(PROBE_S_MIN, Math.min(PROBE_S_MAX, s + delta)))
        scheduleRepulse()
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault()
        const delta = event.key === 'ArrowUp' ? -2 : 2
        setTilt((t) => Math.max(-TILT_LIMIT, Math.min(TILT_LIMIT, t + delta)))
        scheduleRepulse()
      } else if (event.key === 'm' || event.key === 'M') {
        setMode((m) => (m === 'pulse' ? 'scan' : 'pulse'))
      } else if (event.key === 'l' || event.key === 'L') {
        setLabels((on) => !on)
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => {
      window.removeEventListener('keydown', handleKey)
      if (nudgeTimer.current) window.clearTimeout(nudgeTimer.current)
    }
  }, [])

  // ---- derived drawing data ---------------------------------------------------
  const probeAngle = (Math.atan2(pose.ay, pose.ax) * 180) / Math.PI - 90
  const apex = { x: pose.x - pose.ax * FACE_RADIUS, y: pose.y - pose.ay * FACE_RADIUS }
  const axisRotation = -Math.atan2(pose.ax, pose.ay) // rotation for sectorPath (angle measured from +y)
  const fovPath = sectorPath(apex.x, apex.y, FACE_RADIUS, FACE_RADIUS + DISPLAY_DEPTH_CM * PX_PER_CM, axisRotation, SECTOR_HALF_ANGLE)
  const sweepDirection = scanLineDirection(pose, lineAngle(Math.max(0, scanLine - 1)))
  const cableStart = { x: pose.x - pose.ax * 104, y: pose.y - pose.ay * 104 }
  const cablePath = `M${cableStart.x.toFixed(1)},${cableStart.y.toFixed(1)} C${(cableStart.x - pose.ax * 40).toFixed(1)},${(cableStart.y - pose.ay * 40).toFixed(1)} ${MONITOR.x + 60},${MONITOR.y + MONITOR.h + 40} ${MONITOR.x + 60},${MONITOR.y + MONITOR.h - 6}`

  // Probe label sits beside the probe, on the side towards the feet.
  const probeLabel = (() => {
    const rx = pose.ay
    const ry = -pose.ax
    const side = rx >= 0 ? 1 : -1
    const ax = pose.x - pose.ax * 40 + rx * 13 * side
    const ay = pose.y - pose.ay * 40 + ry * 13 * side
    return { ax, ay, x: ax + 22, y: Math.max(ay + 4, MONITOR.y + MONITOR.h + 14) }
  })()

  // Scan mode: the A-scan shows the centre line of the picture.
  const scanCentreLine = useMemo(() => {
    if (mode !== 'scan' || !map) return ''
    const line = new Float32Array(SCAN_SAMPLES)
    computeScanLine(map, pose, 0, line)
    const points: string[] = []
    const columns = 300
    for (let c = 0; c <= columns; c += 1) {
      const k0 = Math.floor((c / columns) * (SCAN_SAMPLES - 1))
      const k1 = Math.min(SCAN_SAMPLES - 1, Math.floor(((c + 1) / columns) * (SCAN_SAMPLES - 1)))
      let value = 0
      for (let k = k0; k <= k1; k += 1) value = Math.max(value, brightness(line[k], SCAN_DYNAMIC_RANGE, SCAN_GAIN - 12))
      const x = ASCAN.x + 10 + (c / columns) * (ASCAN.w - 20)
      const y = ASCAN.y + ASCAN.h - 8 - value * (ASCAN.h - 16)
      points.push(`${c === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
    }
    return points.join(' ')
  }, [map, mode, pose])

  // A-scan trace (echo strength against depth).
  const aScan = useMemo(() => {
    if (mode !== 'pulse' || signal.length === 0) return { path: '', received: 0, peaks: [] as { x: number; y: number; name: string }[] }
    const env = envelope(signal)
    const points: string[] = []
    const columns = 300
    const yOf = (value: number) => ASCAN.y + ASCAN.h - 8 - Math.min(1, Math.pow(value, 0.42)) * (ASCAN.h - 16)
    for (let c = 0; c <= columns; c += 1) {
      const depthCm = (c / columns) * DISPLAY_DEPTH_CM
      const center = Math.round(stepFromDepthCm(depthCm))
      if (center >= env.length) break
      let value = 0
      const span = Math.max(1, Math.round(stepFromDepthCm(DISPLAY_DEPTH_CM / columns) - stepFromDepthCm(0)))
      for (let k = Math.max(0, center - span); k <= Math.min(env.length - 1, center + span); k += 1) {
        value = Math.max(value, env[k] * simulationGain(k, axisLoss) * 1.6)
      }
      const x = ASCAN.x + 10 + (c / columns) * (ASCAN.w - 20)
      points.push(`${c === 0 ? 'M' : 'L'}${x.toFixed(1)},${yOf(value).toFixed(1)}`)
    }
    const received = depthCmFromStep(signal.length)
    // Label the strongest boundaries that have already sent their echo back.
    const candidates = echoes
      .filter((echo) => echo.depthCm > 0.35 && echo.depthCm < DISPLAY_DEPTH_CM && echo.depthCm < received)
      .filter((echo) => Math.abs(echo.reflection) >= 0.03)
      .sort((a, b) => Math.abs(b.reflection) - Math.abs(a.reflection))
    const chosen: AxisEcho[] = []
    for (const echo of candidates) {
      if (chosen.length >= 5) break
      if (chosen.some((other) => Math.abs(other.depthCm - echo.depthCm) < 1.6)) continue
      if (chosen.some((other) => other.name === echo.name && Math.abs(other.depthCm - echo.depthCm) < 4)) continue
      chosen.push(echo)
    }
    chosen.sort((a, b) => a.depthCm - b.depthCm)
    const peaks = chosen.map((echo) => ({
      x: ASCAN.x + 10 + (echo.depthCm / DISPLAY_DEPTH_CM) * (ASCAN.w - 20),
      y: ASCAN.y + 12,
      name: echo.name,
    }))
    return { path: points.join(' '), received, peaks }
  }, [axisLoss, echoes, mode, signal])

  const regionsToDraw = ALL_REGIONS.filter((region) => !region.hidden)

  return (
    <main className="scan-screen">
      <header className="scan-header">
        <div aria-hidden="true" />
        <div className="scan-heading">
          <span>How ultrasound works in medicine</span>
          <h1>Seeing an unborn baby with echoes</h1>
        </div>
        <PageSwitcher
          active="scan"
          onIndustrialTesting={onIndustrialTesting}
          onBatEcholocation={onBatEcholocation}
        />
      </header>

      <div className="scan-layout">
        <section className="scan-scene-wrap" aria-label="Interactive prenatal ultrasound scan">
          <svg
            ref={sceneRef}
            className={`scan-scene ${dragging ? 'is-dragging' : ''}`}
            viewBox={`0 0 ${SCENE_W} ${SCENE_H}`}
            role="img"
            aria-labelledby="scan-title scan-description"
          >
            <title id="scan-title">Cross-section of a pregnant mother having an ultrasound scan</title>
            <desc id="scan-description">
              A cut-away through the middle of a mother lying on her back, 32 weeks pregnant, with the baby head down. An ultrasound probe on her abdomen sends a narrow pulse that is partly reflected at each boundary between tissues. The echoes are shown on the monitor.
            </desc>
            <defs>
              <linearGradient id="scan-room" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#0b1a2c" />
                <stop offset="1" stopColor="#173451" />
              </linearGradient>
              <linearGradient id="scan-sheet" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#d9e6f2" />
                <stop offset="1" stopColor="#a9bdd1" />
              </linearGradient>
              <linearGradient id="scan-top" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stopColor="#3a7d8c" />
                <stop offset="1" stopColor="#2f6977" />
              </linearGradient>
              <linearGradient id="scan-monitor-bezel" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#3a4658" />
                <stop offset="1" stopColor="#1d2532" />
              </linearGradient>
              <clipPath id="scan-window-clip">
                <path d={WINDOW_PATH} />
              </clipPath>
              <clipPath id="scan-body-clip">
                <path d={MOTHER_OUTLINE} />
              </clipPath>
            </defs>

            <rect className="scan-room" x="0" y="0" width={SCENE_W} height={SCENE_H} rx="18" />

            {/* Monitor stand, behind everything */}
            <path className="scan-stand" d={`M${MONITOR.x + MONITOR.w / 2 - 8},${MONITOR.y + MONITOR.h} L${MONITOR.x + MONITOR.w / 2 - 8},${COUCH_Y - 10} L${MONITOR.x + MONITOR.w / 2 + 8},${COUCH_Y - 10} L${MONITOR.x + MONITOR.w / 2 + 8},${MONITOR.y + MONITOR.h} Z`} />

            {/* Couch and pillow */}
            <rect className="scan-couch" x="0" y={COUCH_Y} width={SCENE_W} height="26" rx="8" />
            <rect className="scan-couch-base" x="0" y={COUCH_Y + 26} width={SCENE_W} height="8" />
            <path className="scan-couch-leg" d={`M70,${COUCH_Y + 34} L70,${SCENE_H} M1034,${COUCH_Y + 34} L1034,${SCENE_H}`} />
            <path className="scan-pillow" d={`M8,${COUCH_Y} C8,${COUCH_Y - 24} 40,${COUCH_Y - 28} 120,${COUCH_Y - 26} C200,${COUCH_Y - 24} 236,${COUCH_Y - 20} 240,${COUCH_Y} Z`} />

            {/* Legs under a sheet (beyond the plane of the cut) */}
            <path className="scan-legs" d={`M820,575 C880,574 960,580 1104,586 L1104,${BACK_Y} L820,${BACK_Y} Z`} />

            {/* Mother: the body outline outside the cut-away */}
            <path className="scan-mother" d={MOTHER_OUTLINE} />
            <path className="scan-hair" d="M24,648 C20,604 40,566 82,551 C70,560 58,580 56,604 C54,630 64,664 92,690 C120,700 70,700 52,694 C30,684 25,668 24,648 Z" />
            <path className="scan-ponytail" d="M44,690 C30,700 18,706 8,710 C24,712 50,710 72,702 Z" />
            <ellipse className="scan-ear" cx="96" cy="626" rx="9" ry="14" transform="rotate(-10 96 626)" />
            <path className="scan-ear-inner" d="M93,618 C99,620 100,630 95,634" />
            <path className="scan-eye" d="M114,566 Q122,570 130,566" />
            <path className="scan-brow" d="M112,559 Q121,555 131,559" />
            <path className="scan-mouth" d="M166,551 Q170,553 174,553" />

            {/* Top pulled up above the bump (a layer of fabric over the chest) */}
            <g clipPath="url(#scan-body-clip)">
              <path className="scan-top" d="M258,612 C266,606 270,603 272,602 C300,590 330,566 362,555 C392,545 420,548 442,559 C454,563 463,560 471,556" />
              <path className="scan-top" d={`M258,${BACK_Y} L474,${BACK_Y}`} />
            </g>
            <path className="scan-top-hem" d="M466,552 C474,548 482,552 484,559 C486,566 478,570 472,566" />
            <path className="scan-top-hem" d="M258,602 C262,612 262,700 258,708" />
            {/* The cut-away: inside of the abdomen and pelvis */}
            <g clipPath="url(#scan-window-clip)">
              {regionsToDraw.map((region) => (
                <path
                  key={region.id}
                  d={region.d}
                  fill={region.fill}
                  stroke={region.stroke}
                  strokeWidth={region.strokeWidth}
                  strokeLinejoin="round"
                />
              ))}
              <g className="scan-bowel-loops">
                <path d="M478,600 c10,-8 22,-6 26,4 M506,594 c12,-6 22,2 22,10 M486,616 c8,6 20,6 28,-2 M530,606 c4,8 0,14 -6,16" />
              </g>
            </g>
            <path className="scan-cut-edge" d={`M${WINDOW_LEFT},556 L${WINDOW_LEFT},${BACK_Y}`} />
            <path className="scan-cut-edge" d={`M${WINDOW_RIGHT},571 L${WINDOW_RIGHT},${BACK_Y}`} />

            {/* Sheet over the hips and legs */}
            <path className="scan-sheet" d={`M846,566 C900,560 980,566 1104,574 L1104,${BACK_Y + 4} L846,${BACK_Y + 4} Z`} />
            <path className="scan-sheet-fold" d="M880,600 C930,594 990,600 1060,612 M900,650 C950,642 1010,646 1080,660" />

            {/* Field of view of the scan (Scan mode) */}
            {mode === 'scan' && (
              <g clipPath="url(#scan-window-clip)">
                <path className="scan-fov" d={fovPath} />
                <line
                  className="scan-sweep"
                  x1={apex.x + sweepDirection.x * FACE_RADIUS}
                  y1={apex.y + sweepDirection.y * FACE_RADIUS}
                  x2={apex.x + sweepDirection.x * (FACE_RADIUS + DISPLAY_DEPTH_CM * PX_PER_CM)}
                  y2={apex.y + sweepDirection.y * (FACE_RADIUS + DISPLAY_DEPTH_CM * PX_PER_CM)}
                />
              </g>
            )}

            {/* Pressure waves */}
            <foreignObject className="scan-wave-object" x={FIELD_SCENE.x} y={FIELD_SCENE.y} width={FIELD_SCENE.w} height={FIELD_SCENE.h}>
              <div className="scan-wave-layer">
                <PulseField
                  pose={pulsePose}
                  runId={runId}
                  enabled={mode === 'pulse' && pulseActive && !dragging}
                  paused={paused}
                  speed={speed}
                  onSignal={setSignal}
                  onPhase={setPhase}
                />
              </div>
            </foreignObject>

            {/* Probe cable and probe */}
            <path className="scan-cable" d={cablePath} />
            <g
              className="scan-probe"
              transform={`translate(${pose.x.toFixed(2)} ${pose.y.toFixed(2)}) rotate(${probeAngle.toFixed(2)})`}
              onPointerDown={handleProbePointerDown}
              onPointerMove={handleProbePointerMove}
              onPointerUp={handleProbePointerUp}
              onPointerCancel={handleProbePointerUp}
            >
              <rect className="scan-probe-hit" x="-34" y="-110" width="68" height="118" rx="16" />
              <ProbeGraphic />
            </g>

            {/* Monitor */}
            <g className="scan-monitor">
              <rect className="scan-monitor-bezel" x={MONITOR.x} y={MONITOR.y} width={MONITOR.w} height={MONITOR.h} rx="14" />
              <rect className="scan-monitor-screen" x={SCREEN.x} y={SCREEN.y} width={SCREEN.w} height={SCREEN.h} rx="6" />
              <text className="scan-monitor-text" x={SCREEN.x + 10} y={SCREEN.y + 16}>OB · 32 wks</text>
              <text className="scan-monitor-text" x={SCREEN.x + 10} y={SCREEN.y + 30}>3.5 MHz</text>
              <text className="scan-monitor-text" x={SCREEN.x + 10} y={SCREEN.y + 44}>Depth 20 cm</text>
              <text className="scan-monitor-mode" x={SCREEN.x + SCREEN.w - 10} y={SCREEN.y + 16} textAnchor="end">
                {mode === 'pulse' ? 'PULSE' : 'B-MODE · LIVE'}
              </text>
              <text className="scan-monitor-text" x={SCREEN.x + SCREEN.w - 10} y={SCREEN.y + 30} textAnchor="end">
                {mode === 'pulse' ? 'single line' : `${SCAN_LINES} lines`}
              </text>
              <foreignObject x={FAN_BOX.x} y={FAN_BOX.y} width={FAN_BOX.w} height={FAN_BOX.h}>
                <div className="scan-monitor-layer">
                  <canvas
                    ref={monitorCanvasRef}
                    className="scan-monitor-canvas"
                    width={monitorLookup.w}
                    height={monitorLookup.h}
                    aria-hidden="true"
                  />
                </div>
              </foreignObject>
              <path
                className="scan-fan-outline"
                d={sectorPath(FAN_APEX.x, FAN_APEX.y, FAN_FACE, FAN_RADIUS, 0, SECTOR_HALF_ANGLE)}
              />
              {Array.from({ length: 5 }, (_, i) => {
                const depth = (i + 1) * 4
                const point = fanPoint(SECTOR_HALF_ANGLE, depth)
                return (
                  <g key={depth}>
                    <line className="scan-depth-tick" x1={point.x} y1={point.y} x2={point.x + 5} y2={point.y} />
                    <text className="scan-depth-label" x={point.x + 8} y={point.y + 3}>{depth}</text>
                  </g>
                )
              })}
              <text className="scan-monitor-text" x={fanPoint(SECTOR_HALF_ANGLE, 0).x + 8} y={fanPoint(SECTOR_HALF_ANGLE, 0).y + 3}>cm</text>
              <text className="scan-monitor-orient" x={fanPoint(-SECTOR_HALF_ANGLE, 0).x - 6} y={fanPoint(-SECTOR_HALF_ANGLE, 0).y - 4} textAnchor="end">head</text>
              <text className="scan-monitor-orient" x={fanPoint(SECTOR_HALF_ANGLE, 0).x + 4} y={fanPoint(SECTOR_HALF_ANGLE, 0).y - 12}>feet</text>

              {/* A-scan */}
              <rect className="scan-ascan-bg" x={ASCAN.x} y={ASCAN.y} width={ASCAN.w} height={ASCAN.h} rx="4" />
              <line className="scan-ascan-axis" x1={ASCAN.x + 10} y1={ASCAN.y + ASCAN.h - 8} x2={ASCAN.x + ASCAN.w - 10} y2={ASCAN.y + ASCAN.h - 8} />
              <text className="scan-ascan-title" x={ASCAN.x + 10} y={ASCAN.y + ASCAN.h + 12}>
                {mode === 'pulse'
                  ? 'Echo strength along the beam  →  depth (time for the echo to return)'
                  : 'Echo strength along the centre line of the picture  →  depth'}
              </text>
              {mode === 'pulse' && aScan.path && <path className="scan-ascan-trace" d={aScan.path} />}
              {mode === 'scan' && scanCentreLine && <path className="scan-ascan-trace" d={scanCentreLine} />}
              {mode === 'pulse' && aScan.peaks.map((peak, index) => (
                <g key={`${peak.name}-${index}`}>
                  <line className="scan-ascan-marker" x1={peak.x} y1={peak.y + 3} x2={peak.x} y2={ASCAN.y + ASCAN.h - 8} />
                  <text
                    className="scan-ascan-label"
                    x={peak.x}
                    y={peak.y + (index % 2) * 10}
                    textAnchor={peak.x > ASCAN.x + ASCAN.w - 60 ? 'end' : peak.x < ASCAN.x + 60 ? 'start' : 'middle'}
                  >
                    {peak.name}
                  </text>
                </g>
              ))}
            </g>

            {/* Labels */}
            {labels && (
              <g className="scan-labels">
                {ANATOMY_LABELS.map((label) => (
                  <g key={label.text}>
                    <line className="scan-leader" x1={label.x + (label.anchor === 'end' ? 3 : label.anchor === 'start' ? -3 : 0)} y1={label.y - 4} x2={label.ax} y2={label.ay} />
                    <circle className="scan-leader-dot" cx={label.ax} cy={label.ay} r="1.8" />
                    <text className="scan-label" x={label.x} y={label.y} textAnchor={label.anchor ?? 'start'}>{label.text}</text>
                  </g>
                ))}
                {NUMBERED_LABELS.map((label, index) => (
                  <g key={label.text} className="scan-number">
                    <circle cx={label.x} cy={label.y} r="5.6" />
                    <text x={label.x} y={label.y + 3}>{index + 1}</text>
                  </g>
                ))}
                <g className="scan-number-key" transform="translate(300 230)">
                  <rect x="-12" y="-22" width="232" height={NUMBERED_LABELS.length * 17 + 30} rx="10" />
                  <text className="scan-number-key-title" x="0" y="-4">The baby</text>
                  {NUMBERED_LABELS.map((label, index) => (
                    <g key={label.text} className="scan-number" transform={`translate(8 ${14 + index * 17})`}>
                      <circle cx="0" cy="-4" r="5.6" />
                      <text x="0" y="-1">{index + 1}</text>
                      <text className="scan-number-key-text" x="14" y="0">{label.text}</text>
                    </g>
                  ))}
                </g>
                <text className="scan-label scan-label-major" x="104" y="512" textAnchor="middle">MOTHER'S HEAD</text>
                <text className="scan-label" x="360" y="532" textAnchor="middle">Top (clothing)</text>
                <text className="scan-label" x="1092" y="612" textAnchor="end">Legs under a sheet</text>
                <text className="scan-label" x="300" y={COUCH_Y + 18} textAnchor="middle">Examination couch</text>
                <g>
                  <line className="scan-leader" x1={probeLabel.x - 3} y1={probeLabel.y - 4} x2={probeLabel.ax} y2={probeLabel.ay} />
                  <text className="scan-label scan-label-major" x={probeLabel.x} y={probeLabel.y}>ULTRASOUND PROBE</text>
                  <text className="scan-label" x={probeLabel.x} y={probeLabel.y + 14}>with gel, so no air gap</text>
                </g>
                <text className="scan-label scan-label-major" x={MONITOR.x + MONITOR.w / 2} y={MONITOR.y + MONITOR.h - 2} textAnchor="middle">MONITOR</text>
              </g>
            )}

            {/* Orientation key */}
            <g className="scan-orientation" transform="translate(170 150)">
              <text className="scan-orient-title" x="0" y="-104" textAnchor="middle">Cross-section through the middle of the body</text>
              <text className="scan-orient-sub" x="0" y="-88" textAnchor="middle">seen from the mother's right side · she lies on her back</text>
              <line className="scan-orient-arrow" x1="0" y1="0" x2="0" y2="-56" markerEnd="url(#scan-arrowhead)" />
              <line className="scan-orient-arrow" x1="0" y1="0" x2="0" y2="56" markerEnd="url(#scan-arrowhead)" />
              <line className="scan-orient-arrow" x1="0" y1="0" x2="-70" y2="0" markerEnd="url(#scan-arrowhead)" />
              <line className="scan-orient-arrow" x1="0" y1="0" x2="70" y2="0" markerEnd="url(#scan-arrowhead)" />
              <text className="scan-orient-label" x="0" y="-62" textAnchor="middle">Front (tummy)</text>
              <text className="scan-orient-label" x="0" y="72" textAnchor="middle">Back (spine)</text>
              <text className="scan-orient-label" x="-76" y="4" textAnchor="end">Head</text>
              <text className="scan-orient-label" x="76" y="4">Feet</text>
            </g>
            <defs>
              <marker id="scan-arrowhead" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0,0 L10,5 L0,10 Z" fill="#cfe9f5" />
              </marker>
            </defs>

            <g className="scan-wave-legend" transform="translate(40 300)">
              <rect x="-8" y="-14" width="200" height="40" rx="8" />
              <rect className="scan-legend-pos" x="0" y="-6" width="14" height="8" rx="2" />
              <text x="20" y="1">compression (high pressure)</text>
              <rect className="scan-legend-neg" x="0" y="8" width="14" height="8" rx="2" />
              <text x="20" y="15">rarefaction (low pressure)</text>
            </g>
          </svg>
        </section>

        <section className="scan-controls" aria-label="Scan controls">
          <div className="scan-mode-switch" role="radiogroup" aria-label="Mode">
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'pulse'}
              className={mode === 'pulse' ? 'active' : ''}
              onClick={(event) => { setMode('pulse'); event.currentTarget.blur() }}
            >
              Pulse
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'scan'}
              className={mode === 'scan' ? 'active' : ''}
              onClick={(event) => { setMode('scan'); event.currentTarget.blur() }}
            >
              Scan
            </button>
          </div>
          <button
            className="scan-send-button"
            type="button"
            onClick={(event) => { sendPulse(); event.currentTarget.blur() }}
          >
            Send a pulse
          </button>
          <button
            className="scan-pause-button"
            type="button"
            onClick={(event) => { setPaused((p) => !p); event.currentTarget.blur() }}
            aria-pressed={paused}
          >
            {paused ? '▶ Resume' : '⏸ Pause'}
          </button>
          <label className="scan-slider-control">
            <span>animation speed</span>
            <input
              type="range"
              min="0.3"
              max="3"
              step="0.05"
              value={speed}
              onChange={(event) => setSpeed(Number(event.target.value))}
              onPointerUp={(event) => event.currentTarget.blur()}
            />
          </label>
          <label className="scan-slider-control">
            <span>probe angle: {tilt > 0 ? `${tilt}° towards feet` : tilt < 0 ? `${-tilt}° towards head` : 'straight in'}</span>
            <input
              type="range"
              min={-TILT_LIMIT}
              max={TILT_LIMIT}
              step="1"
              value={tilt}
              onChange={(event) => {
                setTilt(Number(event.target.value))
                if (mode === 'pulse') setPulseActive(false)
              }}
              onPointerUp={(event) => {
                event.currentTarget.blur()
                if (mode === 'pulse') sendPulse()
              }}
              onKeyUp={() => {
                if (mode === 'pulse') sendPulse()
              }}
            />
          </label>
          <label className="scan-toggle-control">
            <span>Labels</span>
            <input type="checkbox" checked={labels} onChange={(event) => { setLabels(event.target.checked); event.currentTarget.blur() }} />
            <span className="scan-toggle-track" aria-hidden="true" />
          </label>
          <p className="scan-hint">
            {mode === 'pulse'
              ? 'Each boundary between two materials reflects part of the pulse. The bigger the difference in acoustic impedance, the stronger the echo.'
              : 'The probe sends a pulse along one line after another. Each line of echoes becomes one line of the picture.'}
          </p>
          <p className="scan-keyboard-hint">
            <span><kbd>Space</kbd>: pulse</span>
            <span><kbd>← →</kbd>: slide probe (or drag it)</span>
            <span><kbd>↑ ↓</kbd>: tilt probe</span>
            <span><kbd>M</kbd>: mode · <kbd>L</kbd>: labels</span>
          </p>
          <div className="scan-phase" aria-live="polite">
            <span className="scan-phase-dot" />
            {phase}
          </div>
        </section>
      </div>
    </main>
  )
}

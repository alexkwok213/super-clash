import { memo, useCallback, useEffect, useRef } from 'react'

import { useVisibility } from '@/hooks/use-visibility'

export interface OpticalSignalStageProps {
  connected: boolean
  tunMode: boolean
  scanning: boolean
  downBytesPerSec: number
  upBytesPerSec: number
  activeConnections: number
  pulseTrigger: number
  isDark: boolean
}

interface StageState {
  connected: boolean
  tunMode: boolean
  scanning: boolean
  downBytesPerSec: number
  upBytesPerSec: number
  activeConnections: number
  isDark: boolean
}

function cubicPoint(p0: number, p1: number, p2: number, p3: number, t: number) {
  const mt = 1 - t
  return (
    mt * mt * mt * p0 +
    3 * mt * mt * t * p1 +
    3 * mt * t * t * p2 +
    t * t * t * p3
  )
}

export const OpticalSignalStage = memo(function OpticalSignalStage({
  connected,
  tunMode,
  scanning,
  downBytesPerSec,
  upBytesPerSec,
  activeConnections,
  pulseTrigger,
  isDark,
}: OpticalSignalStageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const pageVisible = useVisibility()
  const stateRef = useRef<StageState>({
    connected,
    tunMode,
    scanning,
    downBytesPerSec,
    upBytesPerSec,
    activeConnections,
    isDark,
  })
  const sonarProgressRef = useRef(-1)
  const lastPulseRef = useRef(pulseTrigger)
  const phaseRef = useRef(0)
  const velocityRef = useRef(0.1)

  useEffect(() => {
    stateRef.current = {
      connected,
      tunMode,
      scanning,
      downBytesPerSec,
      upBytesPerSec,
      activeConnections,
      isDark,
    }
  }, [
    connected,
    tunMode,
    scanning,
    downBytesPerSec,
    upBytesPerSec,
    activeConnections,
    isDark,
  ])

  useEffect(() => {
    if (pulseTrigger !== lastPulseRef.current) {
      lastPulseRef.current = pulseTrigger
      sonarProgressRef.current = 0
    }
  }, [pulseTrigger])

  const drawFrame = useCallback((dtSeconds: number) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const width = canvas.width / dpr
    const height = canvas.height / dpr
    if (width <= 0 || height <= 0) return

    const s = stateRef.current
    const totalRate = s.downBytesPerSec + s.upBytesPerSec
    const speedFactor = s.connected
      ? 0.55 + Math.min(2.6, Math.log10(1 + totalRate / 1024) * 0.68)
      : 0.08
    const targetVelocity = s.scanning ? Math.max(speedFactor, 1.9) : speedFactor
    velocityRef.current += (targetVelocity - velocityRef.current) * 0.06
    phaseRef.current += dtSeconds * velocityRef.current

    ctx.save()
    ctx.scale(dpr, dpr)
    ctx.clearRect(0, 0, width, height)

    const leftX = width * 0.1
    const leftY = height * 0.56
    const rightX = width * 0.9
    const rightY = height * 0.42

    // 1. Ambient optical auras on origin and exit endpoints
    const originGlow = ctx.createRadialGradient(
      leftX,
      leftY,
      4,
      leftX,
      leftY,
      width * 0.34,
    )
    originGlow.addColorStop(
      0,
      s.isDark ? 'rgba(10, 132, 255, 0.20)' : 'rgba(0, 113, 227, 0.12)',
    )
    originGlow.addColorStop(1, 'rgba(0, 113, 227, 0)')
    ctx.fillStyle = originGlow
    ctx.fillRect(0, 0, width, height)

    const exitColor = !s.connected
      ? s.isDark
        ? '148, 163, 184'
        : '100, 116, 139'
      : s.tunMode
        ? s.isDark
          ? '56, 189, 248'
          : '2, 132, 199'
        : s.isDark
          ? '52, 211, 153'
          : '16, 185, 129'

    const exitGlow = ctx.createRadialGradient(
      rightX,
      rightY,
      4,
      rightX,
      rightY,
      width * 0.38,
    )
    exitGlow.addColorStop(
      0,
      `rgba(${exitColor}, ${s.connected ? (s.isDark ? 0.24 : 0.15) : 0.07})`,
    )
    exitGlow.addColorStop(1, `rgba(${exitColor}, 0)`)
    ctx.fillStyle = exitGlow
    ctx.fillRect(0, 0, width, height)

    // 2. Three curved optical filaments carrying live traffic energy
    const filamentSpecs = [
      { spread: -16, phaseShift: 0, alpha: 0.48, width: 1.5 },
      { spread: 0, phaseShift: 1.1, alpha: 0.72, width: 1.85 },
      { spread: 16, phaseShift: 2.3, alpha: 0.32, width: 1.15 },
    ]

    const phase = phaseRef.current
    const waveBoost = s.connected
      ? Math.min(10, Math.log10(1 + totalRate / 2048) * 3.2)
      : 0

    for (let idx = 0; idx < filamentSpecs.length; idx += 1) {
      const spec = filamentSpecs[idx]
      const swayA = Math.sin(phase * 1.15 + spec.phaseShift) * (10 + waveBoost)
      const swayB = Math.cos(phase * 0.9 + spec.phaseShift) * (10 + waveBoost)
      const cp1x = width * 0.36
      const cp1y = leftY + spec.spread + swayA
      const cp2x = width * 0.64
      const cp2y = rightY + spec.spread * 0.75 + swayB

      const grad = ctx.createLinearGradient(leftX, leftY, rightX, rightY)
      const baseAlpha = s.connected ? spec.alpha : spec.alpha * 0.36
      grad.addColorStop(
        0,
        `rgba(${s.isDark ? '56, 189, 248' : '0, 113, 227'}, ${baseAlpha * 0.85})`,
      )
      grad.addColorStop(
        0.52,
        `rgba(${exitColor}, ${Math.min(0.95, baseAlpha * 1.1)})`,
      )
      grad.addColorStop(1, `rgba(${exitColor}, ${baseAlpha * 0.25})`)

      ctx.beginPath()
      ctx.moveTo(leftX, leftY)
      ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, rightX, rightY)
      ctx.strokeStyle = grad
      ctx.lineWidth = spec.width
      ctx.stroke()

      // 3. Luminous photon nodes travelling along the filaments when connected
      if (s.connected) {
        const photonBudget = Math.min(
          12,
          Math.max(4, 3 + Math.round(s.activeConnections * 0.25)),
        )
        const countOnThisLine = Math.max(
          1,
          Math.round(photonBudget / (idx === 1 ? 2 : 4)),
        )
        for (let p = 0; p < countOnThisLine; p += 1) {
          const t = (phase * 0.28 + p / countOnThisLine + idx * 0.21) % 1
          const px = cubicPoint(leftX, cp1x, cp2x, rightX, t)
          const py = cubicPoint(leftY, cp1y, cp2y, rightY, t)
          const fade = Math.sin(t * Math.PI)

          const glowR = idx === 1 ? 8 : 5.5
          const pGlow = ctx.createRadialGradient(px, py, 0, px, py, glowR)
          pGlow.addColorStop(0, `rgba(255, 255, 255, ${0.9 * fade})`)
          pGlow.addColorStop(0.45, `rgba(${exitColor}, ${0.55 * fade})`)
          pGlow.addColorStop(1, `rgba(${exitColor}, 0)`)
          ctx.fillStyle = pGlow
          ctx.beginPath()
          ctx.arc(px, py, glowR, 0, Math.PI * 2)
          ctx.fill()
        }
      }
    }

    // Scanning light sweep during Autopilot or latency probe
    if (s.scanning) {
      const sweepT = (phase * 0.72) % 1
      const sweepX = leftX + (rightX - leftX) * sweepT
      const sweepGrad = ctx.createRadialGradient(
        sweepX,
        height * 0.5,
        0,
        sweepX,
        height * 0.5,
        width * 0.16,
      )
      sweepGrad.addColorStop(0, `rgba(${exitColor}, ${s.isDark ? 0.34 : 0.22})`)
      sweepGrad.addColorStop(1, `rgba(${exitColor}, 0)`)
      ctx.fillStyle = sweepGrad
      ctx.fillRect(0, 0, width, height)
    }

    // 4. Sonar lock-in wave emitted on connect / speed test / autopilot
    if (sonarProgressRef.current >= 0) {
      sonarProgressRef.current += dtSeconds * 0.92
      const p = sonarProgressRef.current
      if (p >= 1) {
        sonarProgressRef.current = -1
      } else {
        const radius = 10 + p * 84
        const alpha = (1 - p) * (s.isDark ? 0.45 : 0.35)
        ctx.beginPath()
        ctx.arc(rightX, rightY, radius, 0, Math.PI * 2)
        ctx.strokeStyle = `rgba(${exitColor}, ${alpha})`
        ctx.lineWidth = 1.6
        ctx.stroke()
      }
    }

    // Anchor node core on the right exit point
    ctx.beginPath()
    ctx.arc(rightX, rightY, s.connected ? 4 : 3, 0, Math.PI * 2)
    ctx.fillStyle = `rgba(${exitColor}, ${s.connected ? 0.95 : 0.45})`
    ctx.fill()

    ctx.restore()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const targetW = Math.max(1, Math.round(rect.width * dpr))
      const targetH = Math.max(1, Math.round(rect.height * dpr))
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW
        canvas.height = targetH
      }
      drawFrame(0)
    }

    resize()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [drawFrame])

  useEffect(() => {
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    if (reducedMotion || !pageVisible) {
      drawFrame(0)
      return
    }

    let rafId = 0
    let lastTime = performance.now()

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000))
      lastTime = now
      drawFrame(dt)
      rafId = requestAnimationFrame(tick)
    }

    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [drawFrame, pageVisible])

  return (
    <canvas
      ref={canvasRef}
      className="spatial-stage__canvas"
      aria-hidden="true"
    />
  )
})

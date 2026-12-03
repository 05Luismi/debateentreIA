"use client"

/**
 * Cuerpo 3D de cada IA (three.js + @react-three/fiber), modelado por código.
 *
 * La cara es el BoopFace original (cabeza negra con ojos de luz). Vive en el DOM
 * normal (bot-face.tsx) y la escena le aplica en cada fotograma la posición, el
 * giro y la escala del visor de la cabeza, así que gira con ella y conserva todas
 * sus expresiones e interacciones (seguir el puntero, acariciar, apretar…).
 *
 *   DeepSeek → zorro azul y blanco con capucha (Iris, la moderadora)
 *   OpenAI   → robot con armadura negra y luces verdes
 *   Mistral  → zorro naranja y negro, de tela
 *
 * Todo se anima en useFrame leyendo `live` (lo escribe bot-face.tsx), sin
 * renderizar React en cada fotograma.
 */
import * as React from "react"
import * as THREE from "three"
import { Canvas, useFrame } from "@react-three/fiber"
import { Environment, Lightformer, RoundedBox } from "@react-three/drei"
import type { BoopFaceAction } from "boopface"

import { VISOR_PX } from "@/components/head-parts"
import type { Provider } from "@/lib/profiles"

/** Ancho del visor BoopFace en unidades 3D (la cabeza mide 2). */
const VISOR_WORLD = 1.6
/** Altura del centro del encuadre (el personaje va de 0 a ~3,3). */
const FRAME_Y = 1.72
const FOV = 20

export type Feelings = {
  anger: number
  joy: number
  blush: number
  sadness: number
}

export type LiveLoop =
  "idle" | "talk" | "think" | "listen" | "seethe" | "sulk" | "giddy"

/** Estado vivo que lee la escena en cada fotograma. */
export type BotLive = {
  /** Color de las luces (cambia con el estado de ánimo). */
  accent: string
  feelings: Feelings
  loop: LiveLoop
  /** Gesto de cuerpo en curso (brazos, orejas, cola). */
  gesture: { action: BoopFaceAction; power: number; start: number } | null
  /** Nivel de voz 0…1 mientras habla. */
  voice: number
  /** Hacia dónde mira (−1…1). */
  look: { x: number; y: number }
  hover: boolean
  /** Momento del último toque (performance.now()). */
  poke: number
  facing: 1 | -1
}

export function createLive(accent: string, facing: 1 | -1): BotLive {
  return {
    accent,
    feelings: { anger: 0, joy: 0, blush: 0, sadness: 0 },
    loop: "idle",
    gesture: null,
    voice: 0,
    look: { x: 0, y: 0 },
    hover: false,
    poke: -1e9,
    facing,
  }
}

// ------------------------------------------------------------------ paleta

type Skin = {
  kind: "fox" | "armor"
  main: string
  second: string
  inner: string
  tip: string
  rim: string
  ear: string
  tail: string
  accent: string
}

const SKINS: Record<Provider, Skin> = {
  // DeepSeek: capucha blanca con orejas azules, interior lila.
  ollama: {
    kind: "fox",
    main: "#f3f5fb",
    second: "#5a8cf0",
    inner: "#b3a6f5",
    tip: "#f3f5fb",
    rim: "#5a8cf0",
    ear: "#5a8cf0",
    tail: "#5a8cf0",
    accent: "#5b93ff",
  },
  // Mistral: zorro de tela naranja con puntas y patas negras.
  mistral: {
    kind: "fox",
    main: "#ff6b12",
    second: "#2b2527",
    inner: "#d9560a",
    tip: "#2b2527",
    rim: "#e85a08",
    ear: "#ff6b12",
    tail: "#ff6b12",
    accent: "#ff7a36",
  },
  // OpenAI: armadura azul noche con luces verdes.
  openai: {
    kind: "armor",
    main: "#1e2738",
    second: "#121823",
    inner: "#0b0f17",
    tip: "#2a3550",
    rim: "#0d121b",
    ear: "#1e2738",
    tail: "#1e2738",
    accent: "#39ff88",
  },
}

// ------------------------------------------------------------------ pose

type Pose = {
  headX: number
  headY: number
  headZ: number
  bodyX: number
  bodyY: number
  bodyZ: number
  lift: number
  armLOut: number
  armLFwd: number
  armROut: number
  armRFwd: number
  earDroop: number
  earBack: number
  tailUp: number
  tailWag: number
  tailPuff: number
  glow: number
}

const ZERO: Pose = {
  headX: 0,
  headY: 0,
  headZ: 0,
  bodyX: 0,
  bodyY: 0,
  bodyZ: 0,
  lift: 0,
  armLOut: 0.18,
  armLFwd: 0,
  armROut: 0.18,
  armRFwd: 0,
  earDroop: 0,
  earBack: 0,
  tailUp: 0,
  tailWag: 0,
  tailPuff: 1,
  glow: 0.6,
}

const KEYS = Object.keys(ZERO) as (keyof Pose)[]

/** Duración de cada gesto de cuerpo (s). */
const GESTURE_S: Partial<Record<BoopFaceAction, number>> = {
  bow: 2.2,
  wink: 1.6,
  love: 2.4,
  failure: 2.6,
  dizzy: 2.2,
  think: 2.6,
  ponder: 2.6,
}

/** Sube rápido, aguanta y baja suave (0…1). */
function envelope(p: number): number {
  if (p <= 0 || p >= 1) return 0
  if (p < 0.15) return p / 0.15
  if (p > 0.75) return (1 - p) / 0.25
  return 1
}

/**
 * Suma a la pose el gesto de una emoción. `w` = mano que gesticula (la del lado
 * del rival), `t` = segundos desde el inicio, `e` = envolvente 0…1.
 */
function applyGesture(
  p: Pose,
  action: BoopFaceAction,
  power: number,
  t: number,
  e: number,
  w: "L" | "R"
) {
  const k = e * Math.min(1.3, power)
  const out = w === "R" ? "armROut" : "armLOut"
  const fwd = w === "R" ? "armRFwd" : "armLFwd"
  const osc = (hz: number, amp: number) => Math.sin(t * hz) * amp * k
  switch (action) {
    case "bow":
    case "wink":
      // Saluda con la mano.
      p[out] += 2.3 * e + osc(10, 0.35)
      p[fwd] += 0.25 * e
      p.headZ += (w === "R" ? -0.16 : 0.16) * e
      p.earBack -= 0.25 * e
      p.tailWag += 0.4 * e
      break
    case "success":
    case "bounce":
    case "smug-bounce":
      p.armLOut += 2.4 * e + osc(12, 0.15)
      p.armROut += 2.4 * e - osc(12, 0.15)
      p.earBack -= 0.35 * e
      p.tailWag += 0.6 * e
      p.tailUp += 0.4 * e
      p.headX -= 0.12 * e
      p.glow += 0.6 * e
      break
    case "affirm":
      p.headX += osc(11, 0.22) + 0.05 * e
      p.earBack -= 0.2 * e
      p.tailWag += 0.25 * e
      break
    case "love":
      // Se abraza: brazos al pecho, cabeza ladeada, cola contenta.
      p.armLFwd += 1.15 * e
      p.armRFwd += 1.15 * e
      p.armLOut -= 0.45 * e
      p.armROut -= 0.45 * e
      p.headZ += 0.22 * e + osc(3, 0.05)
      p.tailWag += 0.8 * e
      p.earBack -= 0.2 * e
      p.glow += 0.5 * e
      break
    case "angry":
      // Puños cerrados que tiemblan, orejas hacia atrás, cola erizada.
      p.armLFwd += 0.55 * e + osc(28, 0.12)
      p.armRFwd += 0.55 * e - osc(28, 0.12)
      p.armLOut += 0.1 * e
      p.armROut += 0.1 * e
      p.bodyX += 0.14 * k
      p.headX += 0.12 * k
      p.earBack += 1.0 * e
      p.tailPuff += 0.45 * k
      p.tailUp += 0.5 * e
      p.glow += 0.8 * e
      break
    case "refuse":
      // Cruza los brazos y niega con la cabeza.
      p.armLFwd += 1.35 * e
      p.armRFwd += 1.35 * e
      p.armLOut -= 0.65 * e
      p.armROut -= 0.65 * e
      p.headY += osc(13, 0.3)
      p.earBack += 0.6 * e
      break
    case "shake":
      p.headY += osc(12, 0.32)
      p.earBack += 0.3 * e
      break
    case "wary":
      p.bodyX -= 0.12 * e
      p.armLFwd += 0.8 * e
      p.armRFwd += 0.8 * e
      p.armLOut -= 0.3 * e
      p.armROut -= 0.3 * e
      p.earBack += 0.7 * e
      p.tailUp -= 0.3 * e
      p.headY += osc(2.5, 0.2)
      break
    case "surprise":
      p.armLOut += 1.1 * e
      p.armROut += 1.1 * e
      p.armLFwd += 0.4 * e
      p.armRFwd += 0.4 * e
      p.headX -= 0.16 * e
      p.earBack -= 0.45 * e
      p.tailPuff += 0.5 * k
      p.tailUp += 0.6 * e
      p.glow += 0.7 * e
      break
    case "smug":
      // Mano en la cadera, barbilla arriba.
      p[out] += 0.75 * e
      p[fwd] -= 0.35 * e
      p.headX -= 0.2 * e
      p.headZ += (w === "R" ? 0.15 : -0.15) * e
      p.tailWag += 0.35 * e
      break
    case "think":
    case "ponder":
      // Mano en la barbilla.
      p[fwd] += 2.05 * e
      p[out] -= 0.45 * e
      p.headZ += (w === "R" ? 0.16 : -0.16) * e
      p.headX -= (action === "think" ? 0.16 : -0.12) * e
      p.headY += osc(1.4, 0.18)
      break
    case "observe":
    case "inspect":
      p.bodyX += 0.1 * e
      p.headX += 0.14 * e
      p.headY += osc(2, 0.22)
      p.earBack -= 0.3 * e
      break
    case "failure":
      p.armLOut -= 0.18 * e
      p.armROut -= 0.18 * e
      p.headX += 0.38 * e
      p.bodyX += 0.08 * e
      p.earDroop += 1.0 * e
      p.tailUp -= 0.8 * e
      p.tailWag -= 0.3 * e
      p.glow -= 0.4 * e
      break
    case "dizzy":
      p.headZ += Math.sin(t * 8) * 0.2 * e
      p.headX += Math.cos(t * 8) * 0.16 * e
      p.bodyZ += Math.sin(t * 4) * 0.08 * e
      p.armLOut += 0.7 * e + osc(8, 0.3)
      p.armROut += 0.7 * e - osc(8, 0.3)
      p.earDroop += 0.6 * e
      break
    default:
      break
  }
}

// ------------------------------------------------------------------ materiales

function fabric(color: string): THREE.MeshPhysicalMaterial {
  const c = new THREE.Color(color)
  return new THREE.MeshPhysicalMaterial({
    color: c,
    roughness: 0.82,
    sheen: 1,
    sheenRoughness: 0.45,
    sheenColor: c.clone().lerp(new THREE.Color("#ffffff"), 0.45),
  })
}

function plate(color: string): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color,
    metalness: 0.45,
    roughness: 0.32,
    clearcoat: 0.8,
    clearcoatRoughness: 0.25,
  })
}

function glowMat(color: string): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: "#000000",
    emissive: new THREE.Color(color),
    emissiveIntensity: 2.2,
    toneMapped: false,
  })
}

type Mats = {
  main: THREE.Material
  second: THREE.Material
  inner: THREE.Material
  tip: THREE.Material
  rim: THREE.Material
  dark: THREE.Material
  ear: THREE.Material
  tailBody: THREE.Material
  tailTip: THREE.Material
  glow: THREE.MeshStandardMaterial
}

function useMats(skin: Skin): Mats {
  const mats = React.useMemo<Mats>(() => {
    const make = skin.kind === "armor" ? plate : fabric
    return {
      main: make(skin.main),
      second: make(skin.second),
      inner: make(skin.inner),
      tip: make(skin.tip),
      rim: make(skin.rim),
      dark: new THREE.MeshPhysicalMaterial({
        color: "#07080b",
        roughness: 0.15,
        clearcoat: 1,
      }),
      ear: make(skin.ear),
      tailBody: make(skin.tail),
      tailTip: make("#fbf7f2"),
      glow: glowMat(skin.accent),
    }
  }, [skin])
  React.useEffect(
    () => () => Object.values(mats).forEach((m) => m.dispose()),
    [mats]
  )
  return mats
}

// ------------------------------------------------------------------ piezas

/** Oreja de zorro: cono aplanado con interior y punta de otro color. */
function Ear({
  side,
  mats,
  earRef,
}: {
  side: 1 | -1
  mats: Mats
  earRef: (g: THREE.Group | null) => void
}) {
  return (
    <group position={[side * 0.56, 0.7, -0.08]} rotation={[0, 0, -side * 0.42]}>
      <group ref={earRef}>
        <group scale={[1, 1, 0.5]}>
          <mesh position={[0, 0.33, 0]} material={mats.ear}>
            <coneGeometry args={[0.34, 0.66, 32]} />
          </mesh>
          <mesh position={[0, 0.495, 0.004]} material={mats.tip}>
            <coneGeometry args={[0.178, 0.335, 32]} />
          </mesh>
          <mesh position={[0, 0.27, 0.16]} material={mats.inner}>
            <coneGeometry args={[0.2, 0.42, 32]} />
          </mesh>
        </group>
      </group>
    </group>
  )
}

/** Brazo con pivote en el hombro. */
function Arm({
  side,
  skin,
  mats,
  armRef,
}: {
  side: 1 | -1
  skin: Skin
  mats: Mats
  armRef: (g: THREE.Group | null) => void
}) {
  const armor = skin.kind === "armor"
  return (
    <group ref={armRef} position={[side * 0.43, 1.08, 0]}>
      {armor ? (
        <>
          <RoundedBox
            args={[0.4, 0.26, 0.44]}
            radius={0.1}
            position={[side * 0.06, 0.02, 0]}
            material={mats.main}
          />
          <RoundedBox
            args={[0.26, 0.5, 0.28]}
            radius={0.09}
            position={[0, -0.32, 0]}
            material={mats.second}
          />
          <mesh position={[side * 0.135, -0.36, 0.06]} material={mats.glow}>
            <boxGeometry args={[0.02, 0.12, 0.06]} />
          </mesh>
          <RoundedBox
            args={[0.3, 0.26, 0.3]}
            radius={0.1}
            position={[0, -0.62, 0.02]}
            material={mats.main}
          />
        </>
      ) : (
        <>
          <mesh position={[0, -0.28, 0]} material={mats.main}>
            <capsuleGeometry args={[0.14, 0.3, 8, 16]} />
          </mesh>
          <mesh position={[0, -0.55, 0.02]} material={mats.second}>
            <sphereGeometry args={[0.165, 24, 16]} />
          </mesh>
        </>
      )}
    </group>
  )
}

// ------------------------------------------------------------------ personaje

function Character({
  provider,
  live,
  visorRef,
}: {
  provider: Provider
  live: React.RefObject<BotLive>
  visorRef: React.RefObject<HTMLDivElement | null>
}) {
  const skin = SKINS[provider]
  const mats = useMats(skin)
  const fox = skin.kind === "fox"

  const root = React.useRef<THREE.Group>(null)
  const torso = React.useRef<THREE.Group>(null)
  const head = React.useRef<THREE.Group>(null)
  const squash = React.useRef<THREE.Group>(null)
  const earL = React.useRef<THREE.Group | null>(null)
  const earR = React.useRef<THREE.Group | null>(null)
  const armL = React.useRef<THREE.Group | null>(null)
  const armR = React.useRef<THREE.Group | null>(null)
  const tail = React.useRef<THREE.Group>(null)
  const light = React.useRef<THREE.PointLight>(null)
  /** Punto del visor que se proyecta sobre la cara BoopFace. */
  const anchor = React.useRef<THREE.Group>(null)
  const scratch = React.useRef({
    pos: new THREE.Vector3(),
    quat: new THREE.Quaternion(),
    scale: new THREE.Vector3(),
    euler: new THREE.Euler(),
    last: "",
  })

  const pose = React.useRef<Pose>({ ...ZERO })
  /** Color actual de las luces y material que brilla (se mutan en useFrame). */
  const accent = React.useRef(new THREE.Color(skin.accent))
  const tmp = React.useRef(new THREE.Color())
  const glow = React.useRef<THREE.MeshStandardMaterial | null>(null)
  React.useEffect(() => {
    glow.current = mats.glow
  }, [mats])
  /** Tirones de oreja al azar. */
  const twitch = React.useRef({ next: 2, side: 1, until: 0 })
  const calm = React.useMemo(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? 0.3
        : 1,
    []
  )

  useFrame(({ clock, camera, size }, dt) => {
    const L = live.current
    if (!L) return
    const t = clock.elapsedTime
    const f = L.feelings
    const now = performance.now()
    const target: Pose = { ...ZERO }
    const w: "L" | "R" = L.facing === 1 ? "R" : "L"

    // Respira y mira hacia el rival y hacia el puntero.
    target.bodyY = L.facing * 0.32 + L.look.x * 0.18
    target.headY = L.look.x * 0.55
    target.headX = L.look.y * 0.35
    target.lift = Math.sin(t * 1.7) * 0.015
    target.tailWag = 0.25 + f.joy * 0.5 + (L.hover ? 0.35 : 0)
    target.earDroop = f.sadness * 0.9
    target.earBack = f.anger * 0.8 - (L.hover ? 0.3 : 0)
    target.tailUp = f.joy * 0.4 - f.sadness * 0.6 + f.anger * 0.2
    target.tailPuff = 1 + f.anger * 0.25
    target.glow = 0.6 + f.joy * 0.4 + f.anger * 0.5

    switch (L.loop) {
      case "talk":
        target.headX += Math.sin(t * 9) * 0.04 * (0.4 + L.voice)
        target.headZ += Math.sin(t * 3.1) * 0.06
        target.lift += Math.abs(Math.sin(t * 6)) * 0.03 * L.voice
        target.glow += L.voice * 0.9
        target[w === "R" ? "armRFwd" : "armLFwd"] +=
          0.55 + Math.sin(t * 4.2) * 0.25
        target[w === "R" ? "armROut" : "armLOut"] += 0.25
        break
      case "think":
        target[w === "R" ? "armRFwd" : "armLFwd"] += 2.0
        target[w === "R" ? "armROut" : "armLOut"] -= 0.45
        target.headZ += (w === "R" ? 0.15 : -0.15) + Math.sin(t * 1.3) * 0.05
        target.headX -= 0.14
        target.headY += Math.sin(t * 0.9) * 0.25
        break
      case "listen":
        target.headZ += L.facing * -0.16
        target.earBack -= 0.4
        target.bodyX += 0.05
        break
      case "seethe":
        target.armLFwd += 0.45
        target.armRFwd += 0.45
        target.armLOut += Math.sin(t * 30) * 0.06
        target.armROut -= Math.sin(t * 30) * 0.06
        target.bodyX += 0.08
        break
      case "sulk":
        target.headX += 0.3
        target.armLOut -= 0.12
        target.armROut -= 0.12
        target.tailUp -= 0.5
        break
      case "giddy":
        target.lift += Math.abs(Math.sin(t * 7)) * 0.06
        target.tailWag += 0.6
        target.headZ += Math.sin(t * 7) * 0.08
        break
      default:
        break
    }

    // Gesto de la última emoción.
    const g = L.gesture
    if (g) {
      const s = (now - g.start) / 1000
      const dur = GESTURE_S[g.action] ?? 1.8
      if (s < dur)
        applyGesture(target, g.action, g.power, s, envelope(s / dur), w)
    }

    // Tirón de oreja de vez en cuando.
    const tw = twitch.current
    if (t > tw.next) {
      tw.side = Math.random() < 0.5 ? -1 : 1
      tw.until = t + 0.18
      tw.next = t + 2.5 + Math.random() * 4
    }

    // Persigue la pose objetivo con suavidad.
    const cur = pose.current
    for (const k of KEYS) {
      const goal = ZERO[k] + (target[k] - ZERO[k]) * calm
      cur[k] = THREE.MathUtils.damp(cur[k], goal, 9, dt)
    }

    if (root.current) {
      root.current.rotation.y = cur.bodyY
      root.current.position.y = cur.lift
    }
    if (torso.current) {
      torso.current.rotation.x = cur.bodyX
      torso.current.rotation.z = cur.bodyZ
      const breathe = 1 + Math.sin(t * 1.7) * 0.012 * calm
      torso.current.scale.set(1 / Math.sqrt(breathe), breathe, 1)
    }
    if (head.current) {
      head.current.rotation.set(cur.headX, cur.headY, cur.headZ)
    }
    // Toque: la cabeza se aplasta y rebota como un muelle.
    if (squash.current) {
      const s = (now - L.poke) / 1000
      const boing = s < 0.9 ? Math.sin(s * 22) * Math.exp(-s * 6) * 0.14 : 0
      squash.current.scale.set(1 + boing, 1 - boing, 1 + boing)
    }
    for (const [ref, side] of [
      [earL, -1],
      [earR, 1],
    ] as const) {
      const e = ref.current
      if (!e) continue
      const flick = tw.side === side && t < tw.until ? 0.35 : 0
      e.rotation.x = -cur.earBack * 0.9 - flick * 0.4
      e.rotation.z = -side * (cur.earDroop * 0.95 + flick * 0.3)
    }
    for (const [ref, side] of [
      [armL, -1],
      [armR, 1],
    ] as const) {
      const a = ref.current
      if (!a) continue
      const out = side === 1 ? cur.armROut : cur.armLOut
      const fwd = side === 1 ? cur.armRFwd : cur.armLFwd
      a.rotation.set(-fwd, 0, side * out)
    }
    if (tail.current) {
      const speed = 2.2 + Math.max(0, cur.tailWag) * 9
      tail.current.rotation.y =
        -L.facing * 0.75 +
        Math.sin(t * speed) * (0.15 + Math.max(0, cur.tailWag) * 0.35) * calm
      tail.current.rotation.x = cur.tailUp * 0.6
      tail.current.scale.setScalar(cur.tailPuff)
    }

    // Luces del color del estado de ánimo.
    const c = accent.current.lerp(
      tmp.current.set(L.accent),
      Math.min(1, dt * 6)
    )
    if (glow.current) {
      glow.current.emissive.copy(c)
      glow.current.emissiveIntensity = 1.2 + cur.glow * 1.6
    }
    if (light.current) {
      light.current.color.copy(c)
      light.current.intensity = 0.6 + cur.glow * 1.4
    }

    // Coloca la cara BoopFace (DOM) encima del visor: posición, giro y escala.
    const a = anchor.current
    const v = visorRef.current
    if (a && v) {
      const S = scratch.current
      a.getWorldPosition(S.pos)
      a.getWorldQuaternion(S.quat)
      a.getWorldScale(S.scale)
      const dist = camera.position.z - S.pos.z
      S.pos.project(camera)
      const x = ((S.pos.x + 1) / 2) * size.width
      const y = ((1 - S.pos.y) / 2) * size.height
      const pxPerUnit =
        size.height / (2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * dist)
      const k = (VISOR_WORLD * pxPerUnit) / VISOR_PX
      S.euler.setFromQuaternion(S.quat, "YXZ")
      const css =
        `translate(${x.toFixed(2)}px,${y.toFixed(2)}px) translate(-50%,-50%) ` +
        `perspective(${VISOR_PX * 4}px) rotateY(${S.euler.y.toFixed(4)}rad) ` +
        `rotateX(${(-S.euler.x).toFixed(4)}rad) rotateZ(${(-S.euler.z).toFixed(4)}rad) ` +
        `scale(${(k * S.scale.x).toFixed(4)},${(k * S.scale.y).toFixed(4)})`
      if (css !== S.last) {
        v.style.transform = css
        v.style.visibility = "visible"
        S.last = css
      }
    }
  })

  return (
    <group ref={root}>
      {/* Piernas */}
      {([-1, 1] as const).map((side) =>
        fox ? (
          <group key={side} position={[side * 0.22, 0, 0]}>
            <mesh position={[0, 0.3, 0]} material={mats.second}>
              <capsuleGeometry args={[0.19, 0.22, 8, 16]} />
            </mesh>
            <mesh
              position={[0, 0.1, 0.06]}
              scale={[1, 0.62, 1.25]}
              material={provider === "ollama" ? mats.main : mats.second}
            >
              <sphereGeometry args={[0.2, 24, 16]} />
            </mesh>
          </group>
        ) : (
          <group key={side} position={[side * 0.23, 0, 0]}>
            <RoundedBox
              args={[0.3, 0.42, 0.34]}
              radius={0.1}
              position={[0, 0.36, 0]}
              material={mats.second}
            />
            <RoundedBox
              args={[0.38, 0.2, 0.5]}
              radius={0.08}
              position={[0, 0.1, 0.06]}
              material={mats.main}
            />
          </group>
        )
      )}

      <group ref={torso} position={[0, 0.5, 0]}>
        <group position={[0, -0.5, 0]}>
          {/* Cuerpo */}
          {fox ? (
            <>
              <mesh position={[0, 0.82, 0]} material={mats.main}>
                <capsuleGeometry args={[0.45, 0.22, 8, 24]} />
              </mesh>
              {/* Parte de abajo de otro color (pantalón / barriga) */}
              <mesh
                position={[0, 0.6, 0]}
                scale={[1.02, 0.7, 1.02]}
                material={mats.second}
              >
                <sphereGeometry args={[0.46, 32, 16]} />
              </mesh>
              {/* Zigzag del pelaje */}
              {Array.from({ length: 10 }, (_, i) => {
                const a = (i / 10) * Math.PI * 2
                return (
                  <mesh
                    key={i}
                    position={[Math.sin(a) * 0.43, 0.78, Math.cos(a) * 0.43]}
                    rotation={[0, a, 0]}
                    scale={[1, 1, 0.35]}
                    material={mats.second}
                  >
                    <coneGeometry args={[0.1, 0.2, 4]} />
                  </mesh>
                )
              })}
              {provider === "ollama" && (
                <>
                  {/* Cordones de la sudadera */}
                  {([-1, 1] as const).map((s) => (
                    <group key={s} position={[s * 0.14, 1.03, 0.4]}>
                      <mesh position={[0, -0.12, 0]} material={mats.main}>
                        <cylinderGeometry args={[0.022, 0.022, 0.26, 8]} />
                      </mesh>
                      <mesh position={[0, -0.27, 0]} material={mats.dark}>
                        <capsuleGeometry args={[0.03, 0.05, 4, 8]} />
                      </mesh>
                    </group>
                  ))}
                  {/* Chapa con el rayo de DeepSeek */}
                  <RoundedBox
                    args={[0.22, 0.18, 0.05]}
                    radius={0.03}
                    position={[0, 1.0, 0.43]}
                    material={mats.main}
                  />
                  <mesh
                    position={[0, 1.0, 0.458]}
                    rotation={[0, 0, 0.5]}
                    material={mats.glow}
                  >
                    <boxGeometry args={[0.13, 0.03, 0.01]} />
                  </mesh>
                </>
              )}
            </>
          ) : (
            <>
              <RoundedBox
                args={[0.92, 0.74, 0.66]}
                radius={0.18}
                position={[0, 0.86, 0]}
                material={mats.main}
              />
              <RoundedBox
                args={[0.66, 0.4, 0.12]}
                radius={0.06}
                position={[0, 0.92, 0.3]}
                material={mats.second}
              />
              <mesh position={[-0.16, 0.95, 0.365]} material={mats.glow}>
                <boxGeometry args={[0.09, 0.09, 0.01]} />
              </mesh>
              <mesh position={[0.14, 0.95, 0.365]} material={mats.glow}>
                <boxGeometry args={[0.16, 0.025, 0.01]} />
              </mesh>
              <RoundedBox
                args={[0.98, 0.15, 0.7]}
                radius={0.06}
                position={[0, 0.52, 0]}
                material={mats.second}
              />
              <mesh position={[0, 0.52, 0.355]} material={mats.glow}>
                <boxGeometry args={[0.12, 0.05, 0.01]} />
              </mesh>
            </>
          )}

          <Arm
            side={-1}
            skin={skin}
            mats={mats}
            armRef={(g) => {
              armL.current = g
            }}
          />
          <Arm
            side={1}
            skin={skin}
            mats={mats}
            armRef={(g) => {
              armR.current = g
            }}
          />

          {/* Cola de zorro */}
          {fox && (
            <group ref={tail} position={[0, 0.62, -0.35]}>
              <group rotation={[0.75, 0, 0]}>
                <mesh
                  position={[0, 0, -0.5]}
                  scale={[0.3, 0.32, 0.62]}
                  material={mats.tailBody}
                >
                  <sphereGeometry args={[1, 32, 16]} />
                </mesh>
                <mesh
                  position={[0, 0, -1.02]}
                  scale={[0.2, 0.21, 0.24]}
                  material={mats.tailTip}
                >
                  <sphereGeometry args={[1, 24, 16]} />
                </mesh>
              </group>
            </group>
          )}
        </group>

        {/* Cabeza */}
        <group ref={head} position={[0, 0.65, 0]}>
          <group ref={squash} position={[0, 0.8, 0]}>
            <mesh scale={[1, 0.92, 0.95]} material={mats.main}>
              <sphereGeometry args={[1, 48, 32]} />
            </mesh>
            {/* Borde del visor */}
            <mesh
              position={[0, -0.04, 0.8]}
              scale={[1, 0.9, 1]}
              material={mats.rim}
            >
              <torusGeometry args={[0.66, 0.085, 16, 48]} />
            </mesh>
            {/* Fondo del visor (por si la cara BoopFace se mueve dentro) */}
            <mesh
              position={[0, -0.04, 0.68]}
              scale={[0.66, 0.6, 0.3]}
              material={mats.dark}
            >
              <sphereGeometry args={[1, 32, 16]} />
            </mesh>

            {fox ? (
              <>
                <Ear
                  side={-1}
                  mats={mats}
                  earRef={(g) => {
                    earL.current = g
                  }}
                />
                <Ear
                  side={1}
                  mats={mats}
                  earRef={(g) => {
                    earR.current = g
                  }}
                />
                {provider === "ollama" && (
                  <>
                    {/* Carita de zorro en la capucha */}
                    {([-1, 1] as const).map((s) => (
                      <mesh
                        key={s}
                        position={[s * 0.26, 0.62, 0.66]}
                        material={mats.dark}
                      >
                        <sphereGeometry args={[0.055, 16, 12]} />
                      </mesh>
                    ))}
                    <mesh
                      position={[0, 0.6, 0.75]}
                      scale={[1.3, 0.8, 1]}
                      material={mats.dark}
                    >
                      <sphereGeometry args={[0.06, 16, 12]} />
                    </mesh>
                  </>
                )}
              </>
            ) : (
              <>
                {/* Raya de luz del casco */}
                <mesh rotation={[0, Math.PI / 2, 0]} material={mats.glow}>
                  <torusGeometry args={[0.935, 0.018, 8, 64, Math.PI * 0.62]} />
                </mesh>
                {/* Auriculares con anillo de luz */}
                {([-1, 1] as const).map((s) => (
                  <group
                    key={s}
                    position={[s * 0.95, -0.02, 0]}
                    rotation={[0, 0, Math.PI / 2]}
                  >
                    <mesh material={mats.second}>
                      <cylinderGeometry args={[0.3, 0.32, 0.2, 32]} />
                    </mesh>
                    <mesh
                      position={[0, -s * 0.105, 0]}
                      rotation={[Math.PI / 2, 0, 0]}
                      material={mats.glow}
                    >
                      <torusGeometry args={[0.17, 0.018, 8, 32]} />
                    </mesh>
                  </group>
                ))}
              </>
            )}

            {/* Luz que sale del visor */}
            <pointLight
              ref={light}
              position={[0, -0.1, 1.5]}
              distance={3}
              decay={1.5}
              color={skin.accent}
            />

            {/* Aquí va la cara BoopFace original (ver useFrame) */}
            <group ref={anchor} position={[0, -0.04, 0.9]} />
          </group>
        </group>
      </group>
    </group>
  )
}

export function BotScene({
  provider,
  live,
  visorRef,
}: {
  provider: Provider
  live: React.RefObject<BotLive>
  /** La cara BoopFace (DOM) que la escena coloca sobre el visor. */
  visorRef: React.RefObject<HTMLDivElement | null>
}) {
  return (
    <Canvas
      dpr={[1, 2]}
      flat={false}
      gl={{ alpha: true, antialias: true, powerPreference: "low-power" }}
      camera={{ fov: FOV, position: [0, 0, 10], near: 1, far: 30 }}
      style={{ pointerEvents: "none" }}
      aria-hidden
    >
      <ambientLight intensity={0.55} />
      <hemisphereLight args={["#ffffff", "#30304a", 0.7]} />
      <directionalLight position={[3, 5, 6]} intensity={1.6} />
      <directionalLight
        position={[-4, 2, -3]}
        intensity={0.9}
        color="#9fb8ff"
      />
      <Environment resolution={64}>
        <Lightformer
          intensity={2}
          position={[0, 4, 6]}
          scale={[10, 4, 1]}
          form="rect"
        />
        <Lightformer
          intensity={1}
          position={[-6, 1, 2]}
          scale={[4, 6, 1]}
          form="rect"
        />
        <Lightformer
          intensity={0.6}
          position={[6, -1, -2]}
          scale={[4, 6, 1]}
          form="rect"
          color="#88aaff"
        />
      </Environment>
      <group position={[0, -FRAME_Y, 0]}>
        <Character provider={provider} live={live} visorRef={visorRef} />
      </group>
    </Canvas>
  )
}

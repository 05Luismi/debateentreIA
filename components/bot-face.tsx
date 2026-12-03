"use client"

import * as React from "react"
import type { BoopFace, BoopFaceAction, BoopFaceWaitingOptions } from "boopface"

import {
  BotScene,
  createLive,
  type BotLive,
  type LiveLoop,
} from "@/components/bot-3d"
import {
  TONE_LABEL,
  boopAction,
  expressionName,
  isExpression,
  toneOf,
  type Expression,
  type Tone,
} from "@/lib/expressions"
import {
  ACCENT,
  BASE_EYES,
  FaceFx,
  HeadFx,
  VISOR_PX,
  VisorMarks,
  type MouthShape,
} from "@/components/head-parts"
import type { Provider } from "@/lib/profiles"
import { cn } from "@/lib/utils"

/** Lo que el debate puede pedirle a una cara. */
export type BotFaceHandle = {
  /** Pensando: espera la respuesta del modelo. */
  think(): void
  /** Hablando: el texto está llegando. */
  speak(): void
  /** Cada trozo de texto mueve los ojos, como si vocalizara. */
  voice(chars: number): void
  /** El público está escribiendo la pregunta. */
  typing(active: boolean): void
  /**
   * Reproduce una emoción: ojos BoopFace + boca + cejas + color + movimiento + efectos.
   * `power` va de 0.5 (suave) a 1.5 (muy intensa). `quiet` no cambia el rótulo.
   */
  react(action: BoopFaceAction, power?: number, quiet?: boolean): void
  /**
   * Reproduce exactamente una expresión del catálogo (avatar.play(turno.expresion)):
   * la de BoopFace (o la base de una emoción fuerte), más boca, cejas, color,
   * efectos y gesto del cuerpo 3D. El rótulo muestra su nombre.
   * Con `talkMs`, después "dice" la intervención durante ese tiempo con el tono
   * de la expresión: gritando de furia, sollozando, riendo…
   */
  play(action: Expression, talkMs?: number): void
  /** Vuelve al reposo y olvida el estado de ánimo. */
  reset(): void
}

/** Cada IA espera a su manera. */
const WAITING: Record<Provider, BoopFaceWaitingOptions["variant"]> = {
  openai: "spin",
  mistral: "wave",
  ollama: "bloom",
}

/** Halo detrás de la cara cuando habla (clases completas para Tailwind). */
const GLOW: Record<Provider, string> = {
  openai: "bg-openai",
  mistral: "bg-mistral",
  ollama: "bg-deepseek",
}

type Motion =
  | "jump"
  | "hop2"
  | "crouch"
  | "recoil"
  | "stomp"
  | "tremble"
  | "lean"
  | "bow"
  | "wiggle"
  | "spin"
  | "float"
  | "deflate"
  | "charge"

/** Posición de las cejas (ver [data-brows] en globals.css). */
type Brows =
  | "neutral"
  | "angry"
  | "furious"
  | "sad"
  | "worried"
  | "up"
  | "happy"
  | "skeptic"
  | "focus"

type Loop = "idle" | "talk" | "think" | "listen"

/**
 * Estado de ánimo acumulado (0…1). Sube con cada reacción y se apaga solo:
 * así la ira o la alegría se notan durante varios turnos, no solo un instante.
 */
type Feelings = { anger: number; joy: number; blush: number; sadness: number }

/** Ojos de un color concreto durante un momento (sorpresa, miedo…). */
type EyeFlash = { color: string; until: number }

type Emotion = {
  caption: string
  motion?: Motion
  mouth?: MouthShape
  brows?: Brows
  /** Gota de sudor. */
  sweat?: boolean
  /** Expresiones BoopFace que siguen a la principal. `strong` solo si es intensa. */
  then?: BoopFaceAction[]
  strong?: BoopFaceAction[]
  /** Cuánto cambia cada sentimiento (se multiplica por la intensidad). */
  feel?: Partial<Feelings>
  /** Color de ojos momentáneo. */
  eyes?: string
}

/** Qué hace cada emoción con los ojos, la boca, las cejas, el color y el movimiento. */
const EMOTION: Partial<Record<BoopFaceAction | Expression, Emotion>> = {
  // ---- Emociones fuertes (se apoyan en una expresión BoopFace, ver lib/expressions.ts)
  irritated: {
    caption: "Se molesta",
    motion: "tremble",
    mouth: "snarl",
    brows: "angry",
    feel: { anger: 0.38, joy: -0.2 },
    eyes: "#ffd28a",
  },
  frustrated: {
    caption: "Se frustra",
    motion: "stomp",
    mouth: "grit",
    brows: "worried",
    sweat: true,
    feel: { anger: 0.45, sadness: 0.25, joy: -0.3 },
    eyes: "#ffb38a",
  },
  shout: {
    caption: "¡Grita!",
    motion: "charge",
    mouth: "shout",
    brows: "furious",
    feel: { anger: 0.7, joy: -0.4, blush: -0.4 },
    eyes: "#ff8a5c",
  },
  furious: {
    caption: "¡Furia!",
    motion: "stomp",
    mouth: "shout",
    brows: "furious",
    then: ["refuse", "angry"],
    feel: { anger: 1, joy: -0.6, blush: -0.6, sadness: -0.3 },
    eyes: "#ff5a3c",
  },
  disappointed: {
    caption: "Se decepciona",
    motion: "deflate",
    mouth: "pout",
    brows: "sad",
    feel: { sadness: 0.38, joy: -0.3, anger: -0.1 },
    eyes: "#c3cbe0",
  },
  sad: {
    caption: "Se entristece",
    motion: "deflate",
    mouth: "frown",
    brows: "sad",
    feel: { sadness: 0.6, joy: -0.5, anger: -0.3 },
    eyes: "#9fc0ff",
  },
  cry: {
    caption: "Llora",
    motion: "deflate",
    mouth: "sob",
    brows: "worried",
    feel: { sadness: 1, joy: -0.7, anger: -0.5 },
    eyes: "#8fb8ff",
  },
  nervous: {
    caption: "Se pone nervioso",
    motion: "tremble",
    mouth: "chatter",
    brows: "worried",
    sweat: true,
    feel: { blush: 0.2, sadness: 0.12 },
    eyes: "#e8f1ff",
  },
  laugh: {
    caption: "Se ríe",
    motion: "hop2",
    mouth: "laugh",
    brows: "happy",
    then: ["bounce"],
    feel: { joy: 0.8, anger: -0.4, sadness: -0.4 },
    eyes: "#fff3b0",
  },

  angry: {
    caption: "Se indigna",
    motion: "stomp",
    mouth: "grit",
    brows: "angry",
    strong: ["refuse"],
    feel: { anger: 0.4, joy: -0.3, blush: -0.3 },
  },
  refuse: {
    caption: "Se niega",
    motion: "tremble",
    mouth: "flat",
    brows: "angry",
    feel: { anger: 0.2 },
  },
  shake: {
    caption: "Discrepa",
    motion: "wiggle",
    mouth: "frown",
    brows: "skeptic",
    strong: ["refuse"],
    feel: { anger: 0.12 },
  },
  wary: {
    caption: "Desconfía",
    motion: "tremble",
    mouth: "wavy",
    brows: "sad",
    sweat: true,
    then: ["inspect"],
    feel: { anger: 0.06, sadness: 0.12 },
    eyes: "#e8f1ff",
  },
  surprise: {
    caption: "¡Sorpresa!",
    motion: "recoil",
    mouth: "O",
    brows: "up",
    then: ["observe"],
    eyes: "#fff3b0",
  },
  smug: {
    caption: "Presume",
    motion: "spin",
    mouth: "smirk",
    brows: "skeptic",
    strong: ["smug-bounce"],
    feel: { joy: 0.18, anger: -0.1 },
    eyes: "#e2c6ff",
  },
  "smug-bounce": {
    caption: "Se crece",
    motion: "hop2",
    mouth: "grin",
    brows: "happy",
    feel: { joy: 0.2 },
  },
  wink: {
    caption: "Guiña",
    motion: "wiggle",
    mouth: "smirk",
    brows: "skeptic",
    feel: { blush: 0.2, joy: 0.1 },
  },
  love: {
    caption: "Le encanta",
    motion: "float",
    mouth: "cat",
    brows: "happy",
    then: ["wink"],
    feel: { blush: 0.55, joy: 0.25, anger: -0.45 },
  },
  success: {
    caption: "Se alegra",
    motion: "jump",
    mouth: "grin",
    brows: "happy",
    strong: ["bounce"],
    feel: { joy: 0.35, anger: -0.25, sadness: -0.3 },
  },
  bounce: {
    caption: "¡Lo tiene claro!",
    motion: "hop2",
    mouth: "grin",
    brows: "up",
    feel: { joy: 0.4, sadness: -0.3 },
  },
  affirm: {
    caption: "Asiente",
    motion: "jump",
    mouth: "smile",
    brows: "happy",
    feel: { joy: 0.12, anger: -0.2 },
  },
  observe: { caption: "Lee", motion: "lean", mouth: "rest", brows: "focus" },
  inspect: {
    caption: "Analiza",
    motion: "lean",
    mouth: "flat",
    brows: "focus",
  },
  think: {
    caption: "Lo piensa",
    motion: "lean",
    mouth: "hmm",
    brows: "skeptic",
    then: ["ponder"],
  },
  ponder: {
    caption: "Reflexiona",
    motion: "crouch",
    mouth: "hmm",
    brows: "skeptic",
  },
  failure: {
    caption: "Ha fallado",
    motion: "deflate",
    mouth: "frown",
    brows: "sad",
    strong: ["dizzy"],
    feel: { sadness: 0.7, joy: -0.5, anger: -0.3 },
  },
  dizzy: {
    caption: "Se marea",
    motion: "spin",
    mouth: "wavy",
    brows: "up",
    feel: { sadness: 0.1 },
  },
  bow: {
    caption: "Saluda",
    motion: "bow",
    mouth: "smile",
    brows: "happy",
    feel: { anger: -0.35, sadness: -0.2 },
  },
}

/** Boca y cejas de las expresiones que no tienen emoción propia arriba. */
const EXTRA_MOUTH: Partial<Record<Expression, MouthShape>> = {
  idle: "rest",
  bored: "flat",
  "waiting-spin": "hmm",
  "waiting-wrap": "hmm",
  "waiting-wave": "wavy",
  input: "flat",
  random: "O",
  sleep: "flat",
  wake: "O",
}
const EXTRA_BROWS: Partial<Record<Expression, Brows>> = {
  idle: "neutral",
  bored: "sad",
  "waiting-spin": "skeptic",
  "waiting-wrap": "skeptic",
  "waiting-wave": "up",
  input: "focus",
  random: "up",
  sleep: "sad",
  wake: "up",
}

/** Boca y cejas según lo que esté haciendo. */
const LOOP_FACE: Record<Loop, { mouth: MouthShape; brows: Brows }> = {
  idle: { mouth: "rest", brows: "neutral" },
  talk: { mouth: "talk", brows: "neutral" },
  think: { mouth: "hmm", brows: "skeptic" },
  listen: { mouth: "smile", brows: "up" },
}

/** Cómo habla según el tono: boca, cejas y movimiento del cuerpo. */
const TALK_FACE: Record<
  Tone,
  { mouth: MouthShape; brows: Brows; loop: LiveLoop }
> = {
  calm: { mouth: "talk", brows: "neutral", loop: "talk" },
  angry: { mouth: "snarl", brows: "angry", loop: "rant" },
  furious: { mouth: "shout", brows: "furious", loop: "rant" },
  sad: { mouth: "frown", brows: "sad", loop: "weep" },
  crying: { mouth: "sob", brows: "worried", loop: "weep" },
  happy: { mouth: "laugh", brows: "happy", loop: "giddy" },
  nervous: { mouth: "chatter", brows: "worried", loop: "fidget" },
}

/** Expresión BoopFace que se repite mientras habla con ese tono (los ojos no se calman). */
const TALK_EYES: Partial<Record<Tone, BoopFaceAction[]>> = {
  angry: ["angry", "shake"],
  furious: ["angry", "refuse"],
  sad: ["failure"],
  crying: ["failure"],
  happy: ["bounce", "success"],
  nervous: ["wary"],
}
/** Cada cuánto repite la expresión de los ojos mientras habla con tono. */
const TALK_EYES_MS = 2600

/** Estado de ánimo visible (indicador bajo el personaje). */
function moodTone(f: Feelings): Tone {
  if (f.anger > 0.75) return "furious"
  if (f.anger > 0.35) return "angry"
  if (f.sadness > 0.75) return "crying"
  if (f.sadness > 0.32) return "sad"
  if (f.joy > 0.45 || f.blush > 0.5) return "happy"
  return "calm"
}

const NO_FEELINGS: Feelings = { anger: 0, joy: 0, blush: 0, sadness: 0 }
/** Cada cuánto se apagan los sentimientos y cuánto queda de ellos. */
const TICK_MS = 300
const DECAY: Feelings = { anger: 0.975, joy: 0.95, blush: 0.95, sadness: 0.975 }
/** Cuánto dura un gesto (boca, cejas) antes de volver al de reposo. */
const GESTURE_MS = 2400

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

/** Mezcla dos colores hex (#rrggbb) en la proporción `t`. */
function mix(from: string, to: string, t: number): string {
  const a = parseInt(from.slice(1), 16)
  const b = parseInt(to.slice(1), 16)
  const ch = (shift: number) => {
    const x = (a >> shift) & 255
    const y = (b >> shift) & 255
    return Math.round(x + (y - x) * t)
  }
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, "0")}`
}

/** Color de las luces: rojo de ira, rosa de cariño, dorado de alegría, gris de pena. */
function holoColor(
  base: string,
  { anger: a, joy: j, blush: b, sadness: s }: Feelings
): string {
  let c = base
  if (j > 0.05) c = mix(c, "#ffd84d", clamp01(j * 0.6))
  if (b > 0.05) c = mix(c, "#ff5fc8", clamp01(b * 0.9))
  if (s > 0.05) c = mix(c, "#7c8aa6", clamp01(s * 1.1))
  if (a > 0.05) c = mix(c, "#ff3b2f", clamp01(a * 1.2))
  return c
}

/** Color de ojos del sentimiento dominante (null = el de calma). */
function moodEyes({
  anger: a,
  joy: j,
  blush: b,
  sadness: s,
}: Feelings): string | null {
  const top = Math.max(a, j, b, s)
  if (top < 0.35) return null
  if (top === a) return "#fff07a"
  if (top === b) return "#ffd0f0"
  if (top === s) return "#bcd6ff"
  return "#fff3b8"
}

/** Boca y cejas de fondo según cómo se siente cuando no está gesticulando. */
function moodFace(
  f: Feelings,
  loop: Loop
): { mouth: MouthShape; brows: Brows } {
  // Hablando, el ánimo acumulado se nota: con rabia grita, con pena solloza.
  if (loop === "talk") return TALK_FACE[moodTone(f)]
  if (loop !== "idle") return LOOP_FACE[loop]
  if (f.anger > 0.8) return { mouth: "snarl", brows: "furious" }
  if (f.anger > 0.6) return { mouth: "grit", brows: "angry" }
  if (f.anger > 0.3) return { mouth: "flat", brows: "angry" }
  if (f.sadness > 0.75) return { mouth: "sob", brows: "worried" }
  if (f.sadness > 0.5) return { mouth: "frown", brows: "sad" }
  if (f.blush > 0.5) return { mouth: "cat", brows: "happy" }
  if (f.joy > 0.55) return { mouth: "smile", brows: "happy" }
  return LOOP_FACE.idle
}

export function BotFace({
  ref,
  provider,
  size = 80,
  active = false,
  facing = 1,
  className,
}: {
  ref?: React.Ref<BotFaceHandle>
  provider: Provider
  /** Ancho del personaje en px (el alto es 1,2 veces el ancho). */
  size?: number
  /** Le toca hablar: se ilumina el halo. */
  active?: boolean
  /** Hacia dónde mira: 1 derecha, -1 izquierda (para dirigirse al rival). */
  facing?: 1 | -1
  className?: string
}) {
  const height = Math.round(size * 1.2)
  const baseEyes = BASE_EYES[provider]
  const baseHolo = ACCENT[provider]
  /** Lo que lee la escena 3D en cada fotograma. */
  const live = React.useRef<BotLive>(createLive(baseHolo, facing))
  React.useEffect(() => {
    live.current.facing = facing
  }, [facing])

  const root = React.useRef<HTMLDivElement>(null)
  const el = React.useRef<BoopFace>(null)
  const body = React.useRef<HTMLDivElement>(null)
  const loopEl = React.useRef<HTMLDivElement>(null)
  const shadow = React.useRef<HTMLSpanElement>(null)
  const rage = React.useRef<HTMLSpanElement>(null)
  const moodEl = React.useRef<HTMLSpanElement>(null)
  /** Tono con el que está diciendo su intervención (null = no la está diciendo). */
  const talkTone = React.useRef<Tone | null>(null)
  const talkTimers = React.useRef<ReturnType<typeof setTimeout>[]>([])
  const blushL = React.useRef<HTMLSpanElement>(null)
  const blushR = React.useRef<HTMLSpanElement>(null)
  /** La cara BoopFace; la escena 3D la coloca sobre el visor. */
  const visorEl = React.useRef<HTMLDivElement>(null)
  const [caption, setCaption] = React.useState<string | null>(null)
  const [mouth, setMouth] = React.useState<MouthShape>("rest")

  const feelings = React.useRef<Feelings>({ ...NO_FEELINGS })
  const eyeFlash = React.useRef<EyeFlash | null>(null)
  const baseLoop = React.useRef<Loop>("idle")
  /** Gesto puntual en curso (si no, el que toca por estado de ánimo). */
  const gestureNow = React.useRef<{ mouth?: MouthShape; brows?: Brows } | null>(
    null
  )
  /** Lo último aplicado, para no tocar el DOM si nada cambia. */
  const applied = React.useRef({
    eyes: "",
    holo: "",
    brows: "",
    loop: "",
    fx: "",
    mood: "",
    tint: "",
  })
  /** Cada reacción nueva cancela la cadena de expresiones de la anterior. */
  const token = React.useRef(0)
  const timers = React.useRef(new Set<ReturnType<typeof setTimeout>>())
  const captionTimer = React.useRef<ReturnType<typeof setTimeout>>(undefined)
  const gestureTimer = React.useRef<ReturnType<typeof setTimeout>>(undefined)
  const voiceTimer = React.useRef<ReturnType<typeof setTimeout>>(undefined)

  /** Pinta el estado de ánimo: color, ojos, cejas, boca, rubor y efectos. */
  const paint = React.useCallback(() => {
    const node = root.current
    if (!node) return
    const f = feelings.current
    const last = applied.current

    const holo = holoColor(baseHolo, f)
    live.current.feelings = f
    if (holo !== last.holo) {
      node.style.setProperty("--holo", holo)
      live.current.accent = holo
      last.holo = holo
    }
    const flash = eyeFlash.current
    const eyes =
      (flash && flash.until > Date.now() ? flash.color : moodEyes(f)) ??
      baseEyes
    if (eyes !== last.eyes) {
      node.style.setProperty("--eye", eyes)
      if (el.current && customElements.get("boop-face"))
        el.current.setEyeColor(eyes)
      last.eyes = eyes
    }

    const g = gestureNow.current
    const tone = talkTone.current
    const face = tone ? TALK_FACE[tone] : moodFace(f, baseLoop.current)
    const brows = g?.brows ?? face.brows
    if (brows !== last.brows) {
      node.dataset.brows = brows
      // Párpados de luz: cierran los ojos por dentro (ira) o por fuera (pena).
      node.dataset.lids =
        brows === "angry" || brows === "furious"
          ? brows
          : brows === "sad" || brows === "worried"
            ? "sad"
            : "none"
      last.brows = brows
    }
    setMouth(g?.mouth ?? face.mouth)

    // Tinte de la pantalla: rojo de rabia, azul de pena.
    const tint = `${clamp01((f.anger - 0.25) * 1.4).toFixed(2)}|${clamp01((f.sadness - 0.25) * 1.3).toFixed(2)}`
    if (tint !== last.tint) {
      const [r, b] = tint.split("|")
      node.style.setProperty("--rage", r)
      node.style.setProperty("--gloom", b)
      last.tint = tint
    }

    // Indicador de ánimo bajo el personaje.
    const mood = tone && tone !== "calm" ? tone : moodTone(f)
    if (mood !== last.mood && moodEl.current) {
      const m = TONE_LABEL[mood]
      moodEl.current.dataset.mood = mood
      moodEl.current.textContent = `${m.icon} ${m.name}`
      last.mood = mood
    }

    const blush = clamp01(f.blush * 1.4).toFixed(2)
    if (blushL.current) blushL.current.style.opacity = blush
    if (blushR.current) blushR.current.style.opacity = blush
    if (rage.current)
      rage.current.style.opacity = clamp01((f.anger - 0.45) * 1.6).toFixed(2)

    // Efectos según la emoción acumulada.
    const fx = {
      steam: f.anger > 0.68,
      vein: f.anger > 0.42,
      glitch: f.anger > 0.85,
      tears: f.sadness > 0.55 || tone === "crying",
      streams: f.sadness > 0.85 || tone === "crying",
      sparkle: f.joy > 0.55 || f.blush > 0.6,
      talking: !!tone,
    }
    const fxKey = JSON.stringify(fx)
    if (fxKey !== last.fx) {
      for (const [k, on] of Object.entries(fx)) {
        if (on) node.dataset[k] = ""
        else delete node.dataset[k]
      }
      last.fx = fxKey
    }

    // Movimiento continuo: si no habla ni piensa, refleja cómo se siente.
    let loop: LiveLoop = baseLoop.current
    if (tone) loop = TALK_FACE[tone].loop
    else if (loop === "talk") {
      const mt = moodTone(f)
      if (mt !== "calm" && mt !== "happy") loop = TALK_FACE[mt].loop
    } else if (loop === "idle") {
      if (f.anger > 0.7) loop = "seethe"
      else if (f.sadness > 0.5) loop = "sulk"
      else if (f.joy > 0.65) loop = "giddy"
    }
    live.current.loop = loop
    if (loop !== last.loop && loopEl.current) {
      loopEl.current.dataset.loop = loop
      last.loop = loop
    }
  }, [baseEyes, baseHolo])

  // Carga BoopFace (solo en el navegador), apaga los sentimientos poco a poco
  // y hace que la cabeza 3D mire hacia el puntero.
  React.useEffect(() => {
    import("boopface")
      .then(() => customElements.whenDefined("boop-face"))
      .then(() => {
        applied.current.eyes = ""
        paint()
      })
      .catch(() => {})
    const pending = timers.current
    const tick = setInterval(() => {
      const f = feelings.current
      for (const k of Object.keys(f) as (keyof Feelings)[])
        f[k] = f[k] < 0.01 ? 0 : f[k] * DECAY[k]
      paint()
    }, TICK_MS)

    let frame = 0
    const onPointer = (e: PointerEvent) => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const box = root.current?.getBoundingClientRect()
        if (!box) return
        const dx = (e.clientX - (box.left + box.width / 2)) / window.innerWidth
        const dy = (e.clientY - (box.top + box.height / 2)) / window.innerHeight
        live.current.look.x = Math.max(-1, Math.min(1, dx * 2))
        live.current.look.y = Math.max(-1, Math.min(1, dy * 2))
      })
    }
    window.addEventListener("pointermove", onPointer, { passive: true })

    return () => {
      clearInterval(tick)
      cancelAnimationFrame(frame)
      window.removeEventListener("pointermove", onPointer)
      pending.forEach(clearTimeout)
      talkTimers.current.forEach(clearTimeout)
      clearTimeout(captionTimer.current)
      clearTimeout(gestureTimer.current)
      clearTimeout(voiceTimer.current)
    }
  }, [paint])

  React.useImperativeHandle(ref, () => {
    const later = (fn: () => void, ms: number) => {
      const t = setTimeout(() => {
        timers.current.delete(t)
        fn()
      }, ms)
      timers.current.add(t)
    }
    const withFace = (fn: (face: BoopFace) => unknown) => {
      customElements
        .whenDefined("boop-face")
        .then(() => el.current && fn(el.current))
        .catch(() => {})
    }
    /** Muestra un rótulo; si `ms` se indica, desaparece solo. */
    const label = (text: string | null, ms?: number) => {
      clearTimeout(captionTimer.current)
      setCaption(text)
      if (text && ms)
        captionTimer.current = setTimeout(() => setCaption(null), ms)
    }
    /** Deja de "decir" la intervención con tono. */
    const endTalk = () => {
      talkTimers.current.forEach(clearTimeout)
      talkTimers.current = []
      talkTone.current = null
      live.current.voice = 0
    }
    const setLoop = (loop: Loop) => {
      endTalk()
      baseLoop.current = loop
      gestureNow.current = null
      clearTimeout(gestureTimer.current)
      paint()
    }
    /** Boca y cejas durante un rato; luego vuelven a las del estado de ánimo. */
    const gesture = (mouthShape?: MouthShape, brows?: Brows) => {
      clearTimeout(gestureTimer.current)
      gestureNow.current = { mouth: mouthShape, brows }
      gestureTimer.current = setTimeout(() => {
        gestureNow.current = null
        paint()
      }, GESTURE_MS)
    }
    /** Reinicia la animación CSS aunque sea la misma que la anterior. */
    const move = (motion: Motion, power: number) => {
      for (const node of [body.current, shadow.current]) {
        if (!node) continue
        node.style.setProperty("--power", String(power))
        delete node.dataset.motion
        void node.offsetWidth
        node.dataset.motion = motion
      }
    }
    const feel = (delta: Partial<Feelings> | undefined, power: number) => {
      if (!delta) return
      const f = feelings.current
      for (const [k, v] of Object.entries(delta) as [keyof Feelings, number][])
        f[k] = clamp01(f[k] + v * (v > 0 ? power : 1))
    }
    /** Gota de sudor (se reinicia si ya estaba cayendo). */
    const sweat = () => {
      const node = root.current
      if (!node) return
      delete node.dataset.sweat
      void node.offsetWidth
      node.dataset.sweat = ""
      later(() => delete node.dataset.sweat, 3100)
    }
    /** Encadena expresiones BoopFace: espera a que acabe cada una. */
    const playChain = (actions: BoopFaceAction[]) => {
      const mine = ++token.current
      withFace(async (face) => {
        for (const a of actions) {
          if (token.current !== mine) return
          const done = face.play(a)
          await (done instanceof Promise
            ? done.catch(() => {})
            : new Promise((r) => setTimeout(r, 1100)))
        }
      })
    }

    return {
      think: () => {
        label("Pensando…")
        setLoop("think")
        token.current++
        withFace((f) => f.startWaiting({ variant: WAITING[provider] }))
      },
      speak: () => {
        label("Hablando")
        setLoop("talk")
        token.current++
        withFace((f) => f.startSpeaking())
      },
      voice: (chars) => {
        // Sube con cada trozo de texto y baja enseguida: parece que vocaliza.
        const level = Math.min(1, 0.35 + chars / 30)
        live.current.voice = level
        withFace((f) =>
          f.setVoiceLevel([level * (0.7 + Math.random() * 0.3), level])
        )
        clearTimeout(voiceTimer.current)
        voiceTimer.current = setTimeout(() => {
          live.current.voice = 0.15
          withFace((f) => f.setVoiceLevel(0.15))
        }, 140)
      },
      typing: (on) => {
        label(on ? "Escucha" : null)
        setLoop(on ? "listen" : "idle")
        token.current++
        withFace((f) => f.input(on))
      },
      react: (action, power = 1, quiet = false) => {
        const e = EMOTION[action]
        const strong = power > 1.15
        const f = feelings.current

        // Al límite de la ira, otro ataque le hace perder los papeles: se marea.
        const snaps = action === "angry" && f.anger > 0.85 && strong
        const chain: BoopFaceAction[] = snaps
          ? ["dizzy", "angry"]
          : [action, ...(e?.then ?? []), ...(strong ? (e?.strong ?? []) : [])]

        if (!quiet)
          label(snaps ? "¡Pierde los papeles!" : (e?.caption ?? null), 2800)
        endTalk()
        baseLoop.current = "idle"
        feel(e?.feel, power)
        if (e?.eyes)
          eyeFlash.current = { color: e.eyes, until: Date.now() + 1400 }
        gesture(snaps ? "grit" : e?.mouth, snaps ? "angry" : e?.brows)
        if (e?.sweat || (action === "surprise" && strong)) sweat()
        paint()

        // Brazos, orejas y cola del personaje 3D.
        live.current.gesture = {
          action: snaps ? "dizzy" : action,
          power,
          start: performance.now(),
        }

        // Un ataque muy fuerte: además de pisotear, se lanza hacia el rival.
        if (action === "angry" && power > 1.2) {
          move("charge", power)
          later(() => move("stomp", power), 650)
        } else if (e?.motion) {
          move(e.motion, power)
        }
        playChain(chain)
      },
      play: (action, talkMs = 0) => {
        const base = boopAction(action)
        const e = EMOTION[action] ?? EMOTION[base]
        const tone = toneOf(action)
        label(isExpression(action) ? expressionName(action) : action, 2800)
        endTalk()
        baseLoop.current = "idle"
        feel(e?.feel, 1)
        if (e?.eyes)
          eyeFlash.current = {
            color: e.eyes,
            until: Date.now() + (tone === "furious" ? 3200 : 1600),
          }
        gesture(
          e?.mouth ?? EXTRA_MOUTH[action],
          e?.brows ?? EXTRA_BROWS[action]
        )
        if (e?.sweat) sweat()
        paint()
        live.current.gesture = { action, power: 1, start: performance.now() }
        if (action === "furious") {
          // La furia se lanza hacia el rival y luego pisotea.
          move("charge", 1.4)
          later(() => move("stomp", 1.4), 650)
        } else if (e?.motion) move(e.motion, tone === "calm" ? 1 : 1.25)
        // Sale de "pensando/hablando" y reproduce la expresión pedida.
        const mine = ++token.current
        withFace(async (face) => {
          if (token.current !== mine) return
          face.stopWaiting()
          // "Despertar" solo se ve si estaba dormido (p. ej. al retroceder a ese turno).
          if (action === "wake") {
            await face.sleep()
            await new Promise((r) => setTimeout(r, 700))
            if (token.current !== mine) return
          }
          await face.play(base)
          // Las emociones fuertes encadenan su remate (p. ej. furia: niega y se enfada otra vez).
          if (action === base) return
          for (const next of e?.then ?? []) {
            if (token.current !== mine) break
            await face.play(next)
          }
        })

        // Después de la expresión, "dice" la intervención con su tono.
        if (talkMs <= 0) return
        const startAt = 1300
        const t0 = setTimeout(() => {
          if (token.current !== mine) return
          talkTone.current = tone
          gestureNow.current = null
          paint()
          // Los ojos repiten la emoción mientras habla (furia, llanto, risa…).
          const eyes = TALK_EYES[tone]
          if (eyes) {
            let i = 0
            const again = () => {
              if (token.current !== mine || !talkTone.current) return
              const a = eyes[i++ % eyes.length]
              withFace((f) => f.play(a))
              talkTimers.current.push(setTimeout(again, TALK_EYES_MS))
            }
            talkTimers.current.push(setTimeout(again, TALK_EYES_MS))
          }
          // Nivel de voz para el cuerpo 3D: fuerte y rápido con furia, flojo con pena.
          const loud =
            tone === "furious"
              ? 1
              : tone === "angry"
                ? 0.8
                : tone === "sad" || tone === "crying"
                  ? 0.3
                  : 0.55
          const pulse = () => {
            if (token.current !== mine || !talkTone.current) return
            live.current.voice = loud * (0.45 + Math.random() * 0.55)
            talkTimers.current.push(
              setTimeout(pulse, tone === "furious" ? 110 : 170)
            )
          }
          pulse()
          talkTimers.current.push(
            setTimeout(() => {
              if (token.current !== mine) return
              endTalk()
              paint()
            }, talkMs)
          )
        }, startAt)
        talkTimers.current.push(t0)
      },
      reset: () => {
        label(null)
        endTalk()
        feelings.current = { ...NO_FEELINGS }
        eyeFlash.current = null
        live.current.gesture = null
        live.current.voice = 0
        setLoop("idle")
        token.current++
        withFace((f) => f.reset())
      },
    }
  }, [provider, paint])

  /** Toque en el personaje: rebota y, si está libre, hace una gracia. */
  const poke = () => {
    live.current.poke = performance.now()
    const g = live.current.gesture
    const busy = g && performance.now() - g.start < 2600
    if (baseLoop.current !== "idle" || busy) return
    const fun: BoopFaceAction[] = ["wink", "love", "smug-bounce", "surprise"]
    const action = fun[Math.floor(Math.random() * fun.length)]
    live.current.gesture = { action, power: 0.9, start: performance.now() }
    if (customElements.get("boop-face")) el.current?.play(action)
  }

  const vars = {
    "--dir": facing,
    "--holo": baseHolo,
    "--eye": baseEyes,
  } as React.CSSProperties

  // La cara: el BoopFace original (cabeza negra y ojos) + cejas, boca y efectos.
  const visor = (
    <div
      ref={visorEl}
      className="bf-visor"
      style={{
        ...vars,
        width: VISOR_PX,
        height: VISOR_PX,
        visibility: "hidden",
      }}
    >
      {/* La pantalla se recorta con la forma del aro del visor: nunca se sale de la cabeza */}
      <div className="bf-screen">
        <boop-face
          ref={el}
          size={VISOR_PX}
          eye-color={baseEyes}
          antenna="false"
          auto-sleep="60000"
          aria-hidden
          style={{ display: "block", width: "100%", height: "100%" }}
        />
        <VisorMarks mouth={mouth} />
        <FaceFx blushL={blushL} blushR={blushR} />
      </div>
    </div>
  )

  return (
    <div
      ref={root}
      className={cn("relative shrink-0", className)}
      data-provider={provider}
      data-brows="neutral"
      data-lids="none"
      style={{ ...vars, width: size, height }}
      onPointerDown={poke}
      onPointerEnter={() => (live.current.hover = true)}
      onPointerLeave={() => (live.current.hover = false)}
    >
      {/* Sombra en el suelo */}
      <span
        ref={shadow}
        aria-hidden
        className="bf-shadow pointer-events-none absolute -bottom-1 left-1/2 h-2 w-3/5 -translate-x-1/2 rounded-[100%] blur-[3px]"
        style={{
          ...vars,
          background: "color-mix(in oklab, var(--holo) 45%, transparent)",
        }}
      />
      {/* Halo cuando habla */}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-[12%] scale-110 rounded-full blur-2xl transition-opacity duration-500",
          GLOW[provider],
          active ? "opacity-60" : "opacity-0"
        )}
      />
      {/* Pulso rojo de furia */}
      <span
        ref={rage}
        aria-hidden
        className="bf-rage pointer-events-none absolute inset-[12%] rounded-full bg-red-500/60 opacity-0 blur-2xl transition-opacity duration-500"
      />

      {/* Movimiento puntual > movimiento continuo > personaje 3D */}
      <div ref={body} className="bf-motion absolute inset-0" style={vars}>
        <div
          ref={loopEl}
          className="bf-loop absolute inset-0"
          data-loop="idle"
          style={vars}
        >
          {/* El lienzo sobresale de la caja para que quepan orejas, brazos y cola */}
          <div className="bf-stage">
            <BotScene provider={provider} live={live} visorRef={visorEl} />
            {visor}
          </div>
          <HeadFx />
        </div>
      </div>

      {/* Estado de ánimo: se lee de un vistazo si está furioso, triste o contento */}
      <span ref={moodEl} aria-hidden data-mood="calm" className="bf-mood">
        ● Tranquilo
      </span>

      {caption && (
        <span
          key={caption}
          role="status"
          className="pointer-events-none absolute -top-3 left-1/2 z-10 -translate-x-1/2 animate-rise rounded-full border border-neon/40 bg-background/90 px-2 py-0.5 text-[9px] font-semibold whitespace-nowrap text-foreground shadow"
        >
          {caption}
        </span>
      )}
    </div>
  )
}

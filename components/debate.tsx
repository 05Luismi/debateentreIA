"use client"

import * as React from "react"
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Copy01Icon,
  Download04Icon,
  PauseIcon,
  PlayIcon,
  RefreshIcon,
  RepeatIcon,
  SentIcon,
  Share08Icon,
  StopIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

import { BotFace, type BotFaceHandle } from "@/components/bot-face"
import { BotHead } from "@/components/bot-head"
import { NeuInput } from "@/components/neu-input"
import { ThemeToggle } from "@/components/theme-toggle"
import { describeDebater, makeTurn, tidyReply } from "@/lib/debate"
import {
  DEMO_MODERATION,
  DEMO_PROFILES,
  DEMO_QUESTION,
  DEMO_TURNS,
} from "@/lib/demo"
import {
  EXPRESSION_IDS,
  TONE_LABEL,
  expressionName,
  toneOf,
} from "@/lib/expressions"
import {
  DEBATERS,
  DEBATE_ROUNDS,
  DEBATE_TOTAL_TURNS,
  DEFAULT_PROFILES,
  MAX_QUESTION_CHARS,
  MEDIATOR,
  MEDIATOR_NAME,
  MODEL_ID,
  PROFILES,
  PROVIDER_LABEL,
  getProfile,
  speakerAt,
  type DebateError,
  type DebateState,
  type DebateTurn,
  type DebaterId,
  type Moderation,
  type ProfileId,
  type Provider,
} from "@/lib/profiles"
import {
  ReplyError,
  checkOllama,
  requestSynthesis,
  streamReply,
} from "@/lib/stream-reply"
import { cn } from "@/lib/utils"

type Status = "idle" | "running" | "done" | "error" | "stopped"
/** Lo que está pasando ahora mismo mientras se genera el debate. */
type Phase =
  | { kind: "checking" }
  | { kind: "turn"; index: number; provider: DebaterId; text: string }
  | { kind: "synthesis" }
  | null
type Filter = "all" | Provider
/**
 * Una intervención en el visor (la que se está escribiendo va marcada como `live`).
 * La conclusión de la moderadora es el último elemento (`conclusion`).
 */
type Item = { turn: DebateTurn; live?: boolean; conclusion?: Moderation }

const MAX_ATTEMPTS = 2
/** Pausa tras cada turno para que se vea la expresión que ha elegido el modelo. */
const REACTION_MS = 2200

/** Nombre de la personalidad, o "Moderadora" para Iris. */
const profileName = (turn: DebateTurn) =>
  turn.profile ? getProfile(turn.profile).name : "Moderadora"
const ALL: Provider[] = [...DEBATERS, MEDIATOR]

/** Espera `ms`, o falla en cuanto se detiene el debate. */
function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal.addEventListener(
      "abort",
      () => (clearTimeout(t), reject(signal.reason)),
      { once: true }
    )
  })
}

/** Tiempo de lectura de una intervención durante la reproducción automática. */
const readingMs = (text: string) =>
  Math.min(12_000, Math.max(3_000, 1_500 + text.length * 30))

/** Cuánto rato "dice" el avatar su intervención con el tono de la expresión. */
const talkingMs = (text: string) =>
  Math.max(1_800, Math.min(text.length * 45, readingMs(text) - 1_800))

const EXAMPLES = [
  "¿Debería prohibirse el uso de IA en las pruebas prácticas de programación?",
  "¿Debería prohibirse el móvil en los colegios?",
  "¿Hay que implantar la semana laboral de cuatro días?",
]

/** Clases de color por proveedor (escritas completas para que Tailwind las detecte). */
const TONE: Record<Provider, { text: string; bg: string; border: string }> = {
  openai: { text: "text-openai", bg: "bg-openai", border: "border-openai" },
  mistral: { text: "text-mistral", bg: "bg-mistral", border: "border-mistral" },
  ollama: {
    text: "text-deepseek",
    bg: "bg-deepseek",
    border: "border-deepseek",
  },
}

const STAGE_LABEL: Record<DebateError["stage"], string> = {
  validation: "Petición no válida",
  ollama: "Ha fallado DeepSeek (Ollama)",
  openai: "Ha fallado OpenAI",
  mistral: "Ha fallado Mistral",
  server: "Error del servidor",
}

function hintFor(error: DebateError): string | null {
  if (error.stage === "ollama" && error.kind !== "timeout") return null // el mensaje ya dice qué revisar
  if (error.kind === "timeout")
    return "El modelo ha tardado demasiado. Vuelve a intentarlo."
  if (error.kind === "config")
    return "Revisa las claves en .env.local (o en Vercel) y reinicia el servidor."
  if (error.kind === "http")
    return "Revisa la clave, el saldo de la cuenta o el nombre del modelo."
  return null
}

/** Quita el razonamiento <think> mientras se escribe en directo. */
const visible = (text: string) =>
  text
    .replace(/<think>[\s\S]*?(<\/think>|$)/g, "")
    .replace(/^[\s\S]*<\/think>/, "")
    .trimStart()

export function Debate() {
  const [input, setInput] = React.useState("")
  const [inputHint, setInputHint] = React.useState<string | null>(null)
  const [profiles, setProfiles] =
    React.useState<Record<DebaterId, ProfileId>>(DEFAULT_PROFILES)
  const [question, setQuestion] = React.useState("")
  const [turns, setTurns] = React.useState<DebateTurn[]>([])
  const [phase, setPhase] = React.useState<Phase>(null)
  const [moderation, setModeration] = React.useState<Moderation | null>(null)
  const [error, setError] = React.useState<DebateError | null>(null)
  const [status, setStatus] = React.useState<Status>("idle")
  // Navegación: posición en la lista filtrada, filtro, seguir el último turno y reproducción.
  const [cursor, setCursor] = React.useState(0)
  const [filter, setFilter] = React.useState<Filter>("all")
  const [follow, setFollow] = React.useState(true)
  const [playing, setPlaying] = React.useState(false)
  /** Modo de prueba: debate de ejemplo con todas las expresiones (sin llamar a los modelos). */
  const [demo, setDemo] = React.useState(false)
  /** Cambia con cada debate nuevo, para volver a reproducir aunque se repita el turno. */
  const [session, setSession] = React.useState(0)
  const [toast, setToast] = React.useState<{ id: number; text: string } | null>(
    null
  )
  const abortRef = React.useRef<AbortController | null>(null)
  const toastTimer = React.useRef<ReturnType<typeof setTimeout>>(undefined)
  const synthesisRef = React.useRef<HTMLElement>(null)

  const openaiFace = React.useRef<BotFaceHandle>(null)
  const mistralFace = React.useRef<BotFaceHandle>(null)
  const irisFace = React.useRef<BotFaceHandle>(null)
  const face = (p: Provider) =>
    (p === "openai" ? openaiFace : p === "mistral" ? mistralFace : irisFace)
      .current

  const running = status === "running"

  // ---------------------------------------------------------------- visor

  const items: Item[] = turns.map((turn) => ({ turn }))
  if (phase?.kind === "turn") {
    items.push({
      turn: makeTurn(phase.index, profiles, phase.text),
      live: true,
    })
  }
  if (moderation) {
    // La conclusión de Iris es el último turno: se recorre y reproduce su expresión como los demás.
    const a = moderation.agreements.length
    const d = moderation.disagreements.length
    items.push({
      turn: {
        index: turns.length,
        round: turns.at(-1)?.round ?? DEBATE_ROUNDS,
        role: "moderator",
        provider: MEDIATOR,
        profile: null,
        speaker: MEDIATOR_NAME,
        text: `Conclusión: ${a} ${a === 1 ? "acuerdo" : "acuerdos"} y ${d} ${d === 1 ? "desacuerdo" : "desacuerdos"}. Cuestión abierta: ${moderation.openQuestion}`,
        expresion: moderation.expresion,
      },
      conclusion: moderation,
    })
  }
  const list =
    filter === "all" ? items : items.filter((i) => i.turn.provider === filter)
  const last = list.length - 1
  const pos = list.length ? (follow ? last : Math.min(cursor, last)) : -1
  const current = pos >= 0 ? list[pos] : null
  // Mientras se genera, el total es el previsto (6 intervenciones + conclusión); al terminar, el recibido.
  const expected =
    filter === "all"
      ? DEBATE_TOTAL_TURNS + 1
      : filter === MEDIATOR
        ? 1
        : DEBATE_ROUNDS
  const total = running ? expected : list.length
  /** De quién es el turno que se ve ahora. */
  const visibleProvider = current?.turn.provider ?? null

  function goTo(next: number) {
    if (next < 0 || next > last) return
    setCursor(next)
    // Si llega al último mientras se genera, vuelve a seguir el debate en directo.
    setFollow(next === last && running)
  }
  const prev = () => {
    setPlaying(false)
    goTo(pos - 1)
  }
  const next = () => {
    setPlaying(false)
    goTo(pos + 1)
  }
  function changeFilter(f: Filter) {
    setFilter(f)
    setPlaying(false)
    if (!follow) setCursor(0)
  }
  function togglePlay() {
    if (isPlaying) return setPlaying(false)
    // Desde el último turno, la reproducción empieza por el principio.
    if (pos >= last) {
      setCursor(0)
      setFollow(false)
    } else {
      setCursor(pos)
      setFollow(false)
    }
    setPlaying(true)
  }

  // Reproducción automática: avanza tras el tiempo de lectura y se para en el último turno.
  const isPlaying = playing && pos >= 0 && pos < last
  const currentText = current?.turn.text ?? ""
  React.useEffect(() => {
    if (!isPlaying) return
    const t = setTimeout(() => {
      setCursor(pos + 1)
      if (pos + 1 >= last) setPlaying(false)
    }, readingMs(currentText))
    return () => clearTimeout(t)
  }, [isPlaying, pos, last, currentText])

  // Teclado: ← y → recorren los turnos (salvo escribiendo); Esc detiene el debate.
  const onKey = React.useEffectEvent((e: KeyboardEvent) => {
    if (e.key === "Escape") {
      abortRef.current?.abort()
      return
    }
    const target = e.target as HTMLElement | null
    if (target?.closest("input, select, textarea, [contenteditable]")) return
    if (e.key === "ArrowLeft") prev()
    if (e.key === "ArrowRight") next()
  })
  React.useEffect(() => {
    const handler = (e: KeyboardEvent) => onKey(e)
    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  }, [])

  React.useEffect(() => () => abortRef.current?.abort(), [])

  // Al llegar la conclusión de un debate real, se lleva a la vista.
  React.useEffect(() => {
    if (moderation && !demo)
      synthesisRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      })
  }, [moderation, demo])

  // ---------------------------------------------------------------- expresiones

  // Al mostrar un turno (al llegar, al avanzar, al retroceder, al filtrar o al
  // reproducir), el avatar de su modelo ejecuta avatar.play(turno.expresion).
  // Es la misma lógica para el debate real y para el modo de prueba.
  const shownKey =
    current && !current.live
      ? `${session}-${current.turn.provider}-${current.turn.index}`
      : null
  const playShown = React.useEffectEvent(() => {
    if (!current || current.live) return
    // Tras la expresión, "dice" la intervención con su tono (furia, llanto…).
    face(current.turn.provider)?.play(
      current.turn.expresion,
      talkingMs(current.turn.text)
    )
  })
  React.useEffect(() => {
    if (shownKey) playShown()
  }, [shownKey])

  // ---------------------------------------------------------------- debate

  /**
   * Lanza el debate. Con `resume` continúa desde los turnos ya recibidos
   * (reintento tras un error, conservando pregunta y personalidades).
   */
  async function runDebate(text: string, resume: DebateTurn[] = []) {
    const q = text.trim()
    // Validación: una pregunta vacía o con solo espacios no genera ninguna petición.
    if (!q) {
      setInputHint("Escribe una pregunta antes de empezar el debate.")
      return
    }
    if (running) return

    const controller = new AbortController()
    const { signal } = controller
    abortRef.current = controller
    const state: DebateState = { question: q, profiles, turns: [...resume] }

    setInputHint(null)
    setDemo(false)
    setQuestion(q)
    setInput("")
    setTurns(state.turns)
    setModeration(null)
    setError(null)
    setStatus("running")
    if (!resume.length) {
      // Debate nuevo: se reinician el turno, el filtro y la reproducción.
      setSession((n) => n + 1)
      setCursor(0)
      setFilter("all")
      setFollow(true)
      setPlaying(false)
      face(MEDIATOR)?.react("bow")
      for (const d of DEBATERS) face(d)?.react("observe")
    }

    try {
      // Antes de gastar llamadas de pago, se comprueba que la moderadora (Ollama) responde.
      setPhase({ kind: "checking" })
      await checkOllama(signal)

      for (
        let index = state.turns.length;
        index < DEBATE_TOTAL_TURNS;
        index++
      ) {
        const provider = speakerAt(index)
        // Si la respuesta llega vacía se reintenta una vez.
        let reply = ""
        let turn: DebateTurn | null = null
        for (let attempt = 0; attempt < MAX_ATTEMPTS && !reply; attempt++) {
          let raw = ""
          let talking = false
          setPhase({ kind: "turn", index, provider, text: "" })
          face(provider)?.think()
          for await (const event of streamReply(provider, state, signal)) {
            if (event.tipo === "delta") {
              // Texto que va llegando (el campo "texto" del JSON del modelo).
              raw += event.texto
              const shown = visible(raw)
              if (shown && !talking) {
                talking = true
                face(provider)?.speak()
              }
              if (talking) face(provider)?.voice(event.texto.length)
              setPhase({ kind: "turn", index, provider, text: shown })
            } else if (event.tipo === "turno") {
              // Turno final validado por el servidor: modelo, personalidad, texto y expresión.
              const t = event.turno
              if (t.modelo !== MODEL_ID[provider]) {
                throw new ReplyError({
                  stage: "server",
                  kind: "invalid",
                  message: `El servidor devolvió un turno de ${t.modelo} cuando le tocaba a ${MODEL_ID[provider]}`,
                })
              }
              reply = tidyReply(t.texto, PROVIDER_LABEL[provider])
              turn = makeTurn(index, profiles, reply, t.expresion)
            }
          }
        }
        if (!reply || !turn) {
          throw new ReplyError({
            stage: provider,
            kind: "invalid",
            message: `${describeDebater(provider, profiles)} no respondió`,
          })
        }

        state.turns.push(turn)
        setTurns([...state.turns])
        setPhase(null)
        // El turno se muestra y su avatar reproduce la expresión (efecto de arriba).
        await pause(REACTION_MS, signal)
      }

      // Las intervenciones ya se pueden recorrer mientras DeepSeek prepara la conclusión.
      setPhase({ kind: "synthesis" })
      face(MEDIATOR)?.think()
      // La conclusión llega como último turno: Iris reproduce la expresión que ha elegido.
      setModeration(await requestSynthesis(state, signal))
      setStatus("done")
    } catch (e) {
      if (signal.aborted) {
        if (abortRef.current === controller) {
          for (const p of ALL) face(p)?.reset()
          setStatus("stopped")
        }
      } else {
        const stage = e instanceof ReplyError ? e.info.stage : "server"
        for (const p of ALL)
          face(p)?.react(
            p === stage || stage === "server" ? "failure" : "surprise"
          )
        setError(
          e instanceof ReplyError
            ? e.info
            : {
                stage: "server",
                kind: "unknown",
                message: e instanceof Error ? e.message : String(e),
              }
        )
        setStatus("error")
      }
    } finally {
      // Se queda en el último turno recibido (follow sigue activo hasta que el usuario navegue).
      setPhase(null)
    }
  }

  // ---------------------------------------------------------------- barra de herramientas

  /** Aviso breve abajo ("Copiado", "Descargado"…). */
  function notify(text: string) {
    clearTimeout(toastTimer.current)
    setToast({ id: Date.now(), text })
    toastTimer.current = setTimeout(() => setToast(null), 1800)
  }

  async function copy(text: string, what = "Copiado") {
    try {
      await navigator.clipboard.writeText(text)
      notify(what)
    } catch {
      notify("No se pudo copiar")
    }
  }

  /** El debate entero en Markdown, para copiar, descargar o compartir. */
  function transcript(): string {
    const lines = ["# Mesa de debate IA", "", `**Tema:** ${question}`, ""]
    let round = 0
    for (const t of turns) {
      if (t.round !== round) {
        round = t.round
        lines.push(`## Ronda ${round} de ${DEBATE_ROUNDS}`, "")
      }
      lines.push(
        `**${t.speaker}** (${profileName(t)} · expresión ${t.expresion}): ${t.text}`,
        ""
      )
    }
    if (moderation) {
      const bullets = (xs: string[]) =>
        xs.length ? xs.map((x) => `- ${x}`) : ["- Ninguno"]
      lines.push(
        `## Conclusión de la moderadora · ${moderation.speaker} (expresión ${moderation.expresion})`,
        "",
        "**Acuerdos**",
        ...bullets(moderation.agreements),
        "",
        "**Desacuerdos**",
        ...bullets(moderation.disagreements),
        "",
        `**Cuestión abierta:** ${moderation.openQuestion}`,
        ""
      )
    }
    return lines.join("\n")
  }

  function download() {
    const slug =
      question
        .toLowerCase()
        .normalize("NFD")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 40) || "debate"
    const url = URL.createObjectURL(
      new Blob([transcript()], { type: "text/markdown;charset=utf-8" })
    )
    const a = document.createElement("a")
    a.href = url
    a.download = `debate-${slug}.md`
    a.click()
    URL.revokeObjectURL(url)
    notify("Descargado")
  }

  async function share() {
    const text = transcript()
    if (navigator.share) {
      try {
        await navigator.share({ title: `Debate: ${question}`, text })
        return
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") return
      }
    }
    copy(text, "Copiado para compartir")
  }

  /** Borra el debate y deja la mesa como al principio. */
  function restart() {
    const controller = abortRef.current
    abortRef.current = null // así el debate detenido no marca "Debate detenido"
    controller?.abort()
    setQuestion("")
    setTurns([])
    setPhase(null)
    setModeration(null)
    setError(null)
    setInput("")
    setInputHint(null)
    setStatus("idle")
    setDemo(false)
    setSession((n) => n + 1)
    setCursor(0)
    setFilter("all")
    setFollow(true)
    setPlaying(false)
    for (const p of ALL) face(p)?.reset()
    face(MEDIATOR)?.react("bow")
    notify("Mesa reiniciada")
  }

  /**
   * Modo de prueba: carga un debate de ejemplo con un turno por cada una de las
   * expresiones del catálogo y lo reproduce con la misma lógica que un debate real.
   */
  function runDemo() {
    if (running) return
    const controller = abortRef.current
    abortRef.current = null
    controller?.abort()
    for (const p of ALL) face(p)?.reset()
    setDemo(true)
    setSession((n) => n + 1)
    setProfiles(DEMO_PROFILES)
    setQuestion(DEMO_QUESTION)
    setTurns(DEMO_TURNS)
    setModeration(DEMO_MODERATION)
    setPhase(null)
    setError(null)
    setInput("")
    setInputHint(null)
    setStatus("done")
    setFilter("all")
    setCursor(0)
    setFollow(false)
    setPlaying(true)
    notify(`Modo de prueba: ${EXPRESSION_IDS.length} expresiones`)
  }

  // ---------------------------------------------------------------- vista

  const statusText = running
    ? phase?.kind === "checking"
      ? "Comprobando que la moderadora (DeepSeek en Ollama) está disponible…"
      : phase?.kind === "synthesis"
        ? `${MEDIATOR_NAME} (DeepSeek) está preparando la conclusión…`
        : phase?.kind === "turn"
          ? `${describeDebater(phase.provider, profiles)} está argumentando · turno ${phase.index + 1} de ${DEBATE_TOTAL_TURNS}`
          : "Preparando el siguiente turno…"
    : null
  const speaking: Provider | null =
    phase?.kind === "turn"
      ? phase.provider
      : phase?.kind === "synthesis"
        ? MEDIATOR
        : null
  /** Avatar destacado: quien habla ahora o, si no, el dueño del turno visible. */
  const onStage = speaking ?? visibleProvider

  return (
    // Dos tarjetas: participantes (avatares y personalidades) y chat (pregunta,
    // intervenciones y conclusión). En escritorio van lado a lado y cada una se
    // desplaza por su cuenta; en pantallas estrechas, una debajo de otra.
    <div className="relative z-10 mx-auto grid w-full max-w-6xl gap-3 sm:gap-4 lg:h-full lg:grid-cols-[minmax(340px,400px)_minmax(0,1fr)]">
      {/* ================= Columna izquierda: escenario y personalidades ================= */}
      <div className="flex flex-col gap-3 sm:gap-4 lg:min-h-0 lg:overflow-y-auto">
        {/* ---------- Tarjeta 1 · Escenario del debate ---------- */}
        <div className="hud-panel bg-neu/90 relative flex shrink-0 flex-col rounded-3xl shadow-neu backdrop-blur-md">
          {/* ---------- Cabecera ---------- */}
          <header className="relative shrink-0 px-4 pt-4 pb-3 sm:px-6 sm:pt-5">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h1 className="neon-text font-display text-sm font-bold tracking-[0.18em] uppercase sm:text-lg">
                  Mesa de debate <span className="text-neon">IA</span>
                </h1>
                <p className="text-[11px] text-muted-foreground sm:text-xs">
                  OpenAI y Mistral debaten · {MEDIATOR_NAME} (DeepSeek) modera
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span
                  className={cn(
                    "hidden items-center gap-1.5 rounded-full px-3 py-1 font-display text-[9px] tracking-widest uppercase shadow-neu-inset sm:flex",
                    running ? "text-neon" : "text-muted-foreground"
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "size-1.5 rounded-full",
                      running
                        ? "animate-pulse bg-neon"
                        : "bg-muted-foreground/60"
                    )}
                  />
                  {running
                    ? "En directo"
                    : status === "done"
                      ? "Completado"
                      : "En espera"}
                </span>
                <ThemeToggle />
              </div>
            </div>
            <div aria-hidden className="hud-scan mt-3 h-px w-full opacity-70" />
          </header>
          <div className="px-3 pb-3 sm:px-4 sm:pb-4">
            <StageSet
              onStage={onStage}
              speaking={speaking}
              profiles={profiles}
              faces={{
                openai: openaiFace,
                mistral: mistralFace,
                ollama: irisFace,
              }}
            />
          </div>
        </div>

        {/* ---------- Tarjeta 2 · Personalidades ---------- */}
        <section
          aria-labelledby="profiles-title"
          className="hud-panel bg-neu/90 relative flex shrink-0 flex-col gap-2 rounded-3xl p-3 shadow-neu backdrop-blur-md sm:p-4"
        >
          <div>
            <h2
              id="profiles-title"
              className="font-display text-[9px] font-bold tracking-[0.25em] text-muted-foreground uppercase"
            >
              Personalidades
            </h2>
            <p className="text-[11px] text-muted-foreground">
              Elige cómo argumenta cada participante antes de empezar.
            </p>
          </div>
          <ProfileRow
            provider="openai"
            profile={profiles.openai}
            disabled={running}
            onStage={onStage === "openai"}
            onChange={(id) => setProfiles({ ...profiles, openai: id })}
          />
          <ProfileRow
            provider="mistral"
            profile={profiles.mistral}
            disabled={running}
            onStage={onStage === "mistral"}
            onChange={(id) => setProfiles({ ...profiles, mistral: id })}
          />
          <div
            className="seat-card px-2.5 py-2"
            data-provider="ollama"
            data-on={onStage === MEDIATOR || undefined}
          >
            <div className="flex items-center gap-3">
              <BotHead provider="ollama" size={48} />
              <div className="min-w-0 flex-1">
                <span className="block font-display text-[10px] font-bold tracking-[0.2em] text-deepseek uppercase">
                  {MEDIATOR_NAME} · DeepSeek
                </span>
                <span className="block text-sm font-semibold">Moderadora</span>
                <span className="block text-[11px] leading-snug text-muted-foreground">
                  Neutral: no tiene personalidad elegible. Al final presenta
                  acuerdos, desacuerdos y una cuestión abierta.
                </span>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* ================= Tarjeta 2 · Chat ================= */}
      <div className="hud-panel bg-neu/90 relative flex h-[calc(100dvh-1rem)] flex-col overflow-hidden rounded-3xl shadow-neu backdrop-blur-md sm:h-[calc(100dvh-2rem)] lg:h-full">
        {/* ---------- Zona desplazable del chat ---------- */}
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 pt-3 pb-4 sm:px-6 sm:pt-5">
          {/* ---------- Intervenciones ---------- */}
          <section
            aria-labelledby="turns-title"
            className="flex flex-col gap-3 rounded-3xl bg-neu p-3 shadow-neu-inset sm:p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2
                id="turns-title"
                className="font-display text-[9px] font-bold tracking-[0.25em] text-muted-foreground uppercase"
              >
                Intervenciones
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={runDemo}
                  disabled={running}
                  title={`Debate de ejemplo con un turno por cada una de las ${EXPRESSION_IDS.length} expresiones (no llama a los modelos)`}
                  className="flex h-8 items-center gap-1.5 rounded-full border border-neon/20 bg-neu px-3 text-xs font-semibold shadow-neu-sm transition-shadow hover:text-neon active:shadow-neu-inset disabled:cursor-not-allowed disabled:text-muted-foreground/50 disabled:shadow-none"
                >
                  <HugeiconsIcon icon={PlayIcon} size={14} />
                  Modo prueba · {EXPRESSION_IDS.length} expresiones
                </button>
                <FilterBar
                  value={filter}
                  onChange={changeFilter}
                  disabled={!items.length}
                />
                <div className="flex gap-1.5">
                  <IconButton
                    icon={Copy01Icon}
                    label="Copiar la transcripción"
                    disabled={!turns.length}
                    onClick={() => copy(transcript(), "Transcripción copiada")}
                    small
                  />
                  <IconButton
                    icon={Download04Icon}
                    label="Descargar la transcripción (.md)"
                    disabled={!turns.length}
                    onClick={download}
                    small
                  />
                  <IconButton
                    icon={Share08Icon}
                    label="Compartir el debate"
                    disabled={!turns.length}
                    onClick={share}
                    small
                  />
                </div>
              </div>
            </div>

            {question && (
              <p className="rounded-2xl border border-neon/20 bg-neu px-4 py-2 text-center text-sm shadow-neu-sm">
                <span className="block font-display text-[9px] font-bold tracking-[0.25em] text-neon uppercase">
                  {demo ? "Pregunta · modo de prueba" : "Pregunta"}
                </span>
                {question}
                {demo && (
                  <span className="mt-1 block text-xs text-muted-foreground">
                    Debate de ejemplo con las {EXPRESSION_IDS.length}{" "}
                    expresiones (incluidas furia, gritos, tristeza y llanto),
                    sin llamar a los modelos. Se recorre igual que un debate
                    real.
                  </span>
                )}
              </p>
            )}

            {statusText && (
              <p
                role="status"
                aria-live="polite"
                className="flex items-center justify-center gap-2 text-xs text-muted-foreground"
              >
                <Spinner />
                {statusText}
              </p>
            )}

            {current ? (
              <TurnCard
                key={`${session}-${current.turn.provider}-${current.turn.index}-${filter}`}
                item={current}
                onCopy={() =>
                  copy(
                    `${current.turn.speaker} (${profileName(current.turn)}): ${current.turn.text}`,
                    "Intervención copiada"
                  )
                }
                onShowConclusion={() => {
                  synthesisRef.current?.scrollIntoView({
                    behavior: "smooth",
                    block: "start",
                  })
                  synthesisRef.current?.focus({ preventScroll: true })
                }}
              />
            ) : (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {status === "idle"
                  ? "Elige la personalidad de cada participante, escribe una pregunta abajo y envíala."
                  : items.length
                    ? "Este participante todavía no ha intervenido."
                    : running
                      ? "Esperando la primera intervención…"
                      : "No hay intervenciones."}
              </p>
            )}

            {/* Navegación turno a turno */}
            <nav
              aria-label="Navegación por turnos"
              className="flex flex-wrap items-center justify-center gap-2"
            >
              <NavButton
                onClick={prev}
                disabled={pos <= 0}
                icon={ArrowLeft01Icon}
                label="Anterior"
              />
              <span
                aria-live="polite"
                className="min-w-[8.5rem] text-center font-display text-xs font-bold tracking-wider tabular-nums"
              >
                {pos >= 0
                  ? `Turno ${pos + 1} de ${total}`
                  : `Turno 0 de ${total}`}
              </span>
              <NavButton
                onClick={next}
                disabled={pos < 0 || pos >= last}
                icon={ArrowRight01Icon}
                label="Siguiente"
                iconAfter
              />
              <NavButton
                onClick={togglePlay}
                disabled={list.length < 2}
                icon={isPlaying ? PauseIcon : PlayIcon}
                label={isPlaying ? "Pausar" : "Reproducir"}
                pressed={isPlaying}
              />
            </nav>

            {list.length > 0 && (
              <ol
                aria-label="Ir a un turno"
                className="flex flex-wrap justify-center gap-1.5"
              >
                {list.map((item, i) => (
                  <li key={item.turn.index}>
                    <button
                      type="button"
                      onClick={() => {
                        setPlaying(false)
                        goTo(i)
                      }}
                      aria-label={`Turno ${i + 1}: ${item.turn.speaker} (${profileName(item.turn)})${item.conclusion ? ", conclusión" : ""}${item.live ? ", escribiendo" : ""}`}
                      aria-current={i === pos ? "step" : undefined}
                      data-tone={
                        item.live ? undefined : toneOf(item.turn.expresion)
                      }
                      className={cn(
                        "step-dot grid size-8 place-items-center rounded-full border-b-2 bg-neu font-display text-[10px] font-bold tabular-nums transition-shadow",
                        TONE[item.turn.provider].border,
                        i === pos
                          ? cn(
                              "shadow-neu-inset",
                              TONE[item.turn.provider].text
                            )
                          : "text-muted-foreground shadow-neu-sm",
                        item.live && "animate-pulse"
                      )}
                    >
                      {i + 1}
                    </button>
                  </li>
                ))}
              </ol>
            )}
            <p className="text-center text-[10px] text-muted-foreground">
              Atajos: ← → para cambiar de turno · Esc para detener
            </p>
          </section>

          {/* ---------- Cierre: conclusión, error o debate detenido ---------- */}
          {phase?.kind === "synthesis" && (
            <section
              aria-live="polite"
              className="rounded-3xl border-2 border-dashed border-deepseek/50 bg-neu p-4 text-center text-sm text-muted-foreground"
            >
              <Spinner /> {MEDIATOR_NAME} está leyendo el debate para presentar
              la conclusión. Mientras tanto puedes recorrer las intervenciones.
            </section>
          )}
          {moderation && (
            <Synthesis ref={synthesisRef} moderation={moderation} />
          )}
          {status === "stopped" && (
            <p className="text-center text-xs text-muted-foreground">
              Debate detenido.{" "}
              <button
                type="button"
                onClick={() => runDebate(question, turns)}
                className="font-semibold text-foreground underline underline-offset-2"
              >
                Continuar
              </button>
            </p>
          )}
          {status === "error" && error && (
            <ErrorNote
              error={error}
              onRetry={() => runDebate(question, turns)}
              resumable={turns.length > 0}
            />
          )}
        </div>

        {/* ---------- Barra de chat: pregunta y acciones del debate ---------- */}
        <div className="bg-neu/95 relative shrink-0 border-t border-neon/15 px-3 pt-3 pb-3 sm:px-6 sm:pb-5">
          {status === "idle" && (
            <div className="mb-2 flex gap-2 overflow-x-auto pb-1">
              {EXAMPLES.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setInput(q)}
                  className="shrink-0 rounded-full border border-neon/15 bg-neu px-3 py-1.5 text-left text-xs text-muted-foreground shadow-neu-sm transition hover:text-foreground active:shadow-neu-inset"
                >
                  {q}
                </button>
              ))}
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              runDebate(input)
            }}
            className="flex items-center gap-2"
            noValidate
          >
            <IconButton
              icon={RefreshIcon}
              label="Nuevo debate (reiniciar la mesa)"
              disabled={status === "idle" && !input}
              onClick={restart}
            />
            <IconButton
              icon={RepeatIcon}
              label="Repetir el debate con la misma pregunta"
              disabled={running || !question}
              onClick={() => runDebate(question)}
            />
            <label htmlFor="question" className="sr-only">
              Pregunta del debate
            </label>
            <NeuInput
              id="question"
              value={input}
              onChange={(e) => {
                const value = e.target.value
                // Las caras "escuchan" mientras el público escribe el tema.
                if (!!value.trim() !== !!input.trim())
                  for (const p of ALL) face(p)?.typing(!!value.trim())
                setInput(value)
                if (value.trim()) setInputHint(null)
              }}
              onKeyDown={(e) => {
                // Con el envío desactivado, Enter no dispara el formulario: se explica por qué.
                if (e.key === "Enter" && !input.trim())
                  setInputHint(
                    "Escribe una pregunta antes de empezar el debate."
                  )
              }}
              maxLength={MAX_QUESTION_CHARS}
              placeholder={
                running ? "Debate en curso…" : "Escribe la pregunta del debate…"
              }
              aria-describedby={inputHint ? "question-hint" : undefined}
              aria-invalid={!!inputHint}
              disabled={running}
              autoFocus
              className="min-w-0 flex-1 border border-neon/15"
            />
            {running ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                aria-label="Detener el debate"
                title="Detener el debate (Esc)"
                className="grid size-12 shrink-0 place-items-center rounded-full bg-neu text-destructive shadow-neu-sm transition-shadow active:shadow-neu-inset"
              >
                <HugeiconsIcon icon={StopIcon} size={20} />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                aria-label="Enviar la pregunta y empezar el debate"
                title="Enviar y debatir (Enter)"
                className="send-btn grid size-12 shrink-0 place-items-center rounded-full transition disabled:cursor-not-allowed"
              >
                <HugeiconsIcon icon={SentIcon} size={20} />
              </button>
            )}
          </form>
          {inputHint && (
            <p
              id="question-hint"
              role="alert"
              className="mt-2 text-xs font-medium text-destructive"
            >
              {inputHint}
            </p>
          )}
        </div>
      </div>

      {toast && (
        <div
          key={toast.id}
          role="status"
          className="fixed bottom-24 left-1/2 z-50 flex -translate-x-1/2 animate-rise items-center gap-1.5 rounded-full border border-neon/40 bg-background/95 px-4 py-2 text-xs font-semibold text-foreground shadow-lg"
        >
          <HugeiconsIcon icon={Tick02Icon} size={14} className="text-neon" />
          {toast.text}
        </div>
      )}
    </div>
  )
}

/* ---------------------------------------------------------------------------------- */

function Spinner() {
  return (
    <span
      aria-hidden
      className="inline-block size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent align-[-2px]"
    />
  )
}

function IconButton({
  icon,
  label,
  onClick,
  disabled = false,
  small = false,
  className,
}: {
  icon: IconSvgElement
  label: string
  onClick: () => void
  disabled?: boolean
  small?: boolean
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className={cn(
        "grid shrink-0 place-items-center rounded-full border border-neon/15 bg-neu text-foreground shadow-neu-sm transition hover:text-neon active:shadow-neu-inset",
        "disabled:cursor-not-allowed disabled:border-transparent disabled:text-muted-foreground/45 disabled:shadow-none",
        small ? "size-8" : "size-10 sm:size-11",
        className
      )}
    >
      <HugeiconsIcon icon={icon} size={small ? 15 : 18} />
    </button>
  )
}

function NavButton({
  icon,
  label,
  onClick,
  disabled = false,
  iconAfter = false,
  pressed,
}: {
  icon: IconSvgElement
  label: string
  onClick: () => void
  disabled?: boolean
  iconAfter?: boolean
  pressed?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={pressed}
      className={cn(
        "flex h-10 items-center gap-1.5 rounded-full bg-neu px-4 text-sm font-semibold transition-shadow",
        "disabled:cursor-not-allowed disabled:text-muted-foreground/50 disabled:shadow-none",
        pressed ? "shadow-neu-inset" : "shadow-neu-sm active:shadow-neu-inset",
        iconAfter && "flex-row-reverse"
      )}
    >
      <HugeiconsIcon icon={icon} size={16} />
      {label}
    </button>
  )
}

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "Todos" },
  { id: "openai", label: "OpenAI" },
  { id: "mistral", label: "Mistral" },
  { id: "ollama", label: "Iris" },
]

function FilterBar({
  value,
  onChange,
  disabled,
}: {
  value: Filter
  onChange: (f: Filter) => void
  disabled: boolean
}) {
  return (
    <div
      role="group"
      aria-label="Filtrar por participante"
      className="flex gap-1 rounded-full bg-neu p-1 shadow-neu-inset"
    >
      {FILTERS.map((f) => (
        <button
          key={f.id}
          type="button"
          onClick={() => onChange(f.id)}
          disabled={disabled}
          aria-pressed={value === f.id}
          className={cn(
            "rounded-full px-3 py-1 text-xs font-semibold transition",
            "disabled:cursor-not-allowed disabled:opacity-50",
            value === f.id
              ? cn(
                  "bg-neu shadow-neu-sm",
                  f.id === "all" ? "text-foreground" : TONE[f.id].text
                )
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          {f.label}
        </button>
      ))}
    </div>
  )
}

/**
 * Etiqueta de texto del turno activo. No depende de ninguna animación, así que
 * con movimiento reducido sigue indicando quién habla.
 */
function TurnBadge({
  show,
  speaking,
  provider,
}: {
  show: boolean
  speaking: boolean
  provider: Provider
}) {
  if (!show) return null
  return (
    <span
      className={cn(
        "mx-auto mb-0.5 flex w-fit items-center gap-1 rounded-full px-2 py-px text-[9px] font-bold tracking-widest text-background uppercase",
        TONE[provider].bg
      )}
    >
      <span aria-hidden>●</span>
      {speaking ? "Hablando" : "En turno"}
    </span>
  )
}

/** Selector de personalidad de un participante, con su cabeza al lado para reconocerlo. */
function ProfileRow({
  provider,
  profile,
  disabled,
  onStage,
  onChange,
}: {
  provider: DebaterId
  profile: ProfileId
  disabled: boolean
  /** El turno visible (o el que se está generando) es suyo. */
  onStage: boolean
  onChange: (id: ProfileId) => void
}) {
  const id = `profile-${provider}`
  return (
    <div
      className="seat-card px-2.5 py-2"
      data-provider={provider}
      data-on={onStage || undefined}
    >
      <div className="flex items-center gap-3">
        <BotHead provider={provider} size={48} />
        <div className="min-w-0 flex-1">
          <label
            htmlFor={id}
            className={cn(
              "block font-display text-[10px] font-bold tracking-[0.2em] uppercase",
              TONE[provider].text
            )}
          >
            {PROVIDER_LABEL[provider]}
            <span className="sr-only"> · personalidad</span>
          </label>
          <select
            id={id}
            value={profile}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value as ProfileId)}
            aria-describedby={`${id}-desc`}
            className="seat-select mt-0.5 w-full cursor-pointer truncate rounded-full px-3 py-1 text-sm font-semibold disabled:cursor-not-allowed disabled:text-muted-foreground"
          >
            {PROFILES.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
          <span
            id={`${id}-desc`}
            aria-live="polite"
            className="mt-0.5 block text-[11px] leading-snug text-muted-foreground"
          >
            {getProfile(profile).description}
          </span>
        </div>
      </div>
    </div>
  )
}

/**
 * Plató del debate: focos, pantallas de fondo, tres tarimas con el nombre de
 * cada IA y una pantalla curva delante. Los personajes 3D están de pie sobre
 * su tarima (nada les tapa el cuerpo); el foco de quien habla se enciende.
 */
function StageSet({
  onStage,
  speaking,
  profiles,
  faces,
}: {
  onStage: Provider | null
  speaking: Provider | null
  profiles: Record<DebaterId, ProfileId>
  faces: Record<Provider, React.Ref<BotFaceHandle>>
}) {
  const seats: {
    provider: Provider
    name: string
    role: string
    size: number
    facing: 1 | -1
  }[] = [
    {
      provider: "openai",
      name: PROVIDER_LABEL.openai,
      role: getProfile(profiles.openai).name,
      size: 72,
      facing: 1,
    },
    {
      provider: MEDIATOR,
      name: `${MEDIATOR_NAME} · DeepSeek`,
      role: "Moderadora",
      size: 64,
      facing: 1,
    },
    {
      provider: "mistral",
      name: PROVIDER_LABEL.mistral,
      role: getProfile(profiles.mistral).name,
      size: 72,
      facing: -1,
    },
  ]
  return (
    <section aria-labelledby="set-title" className="debate-set">
      <h2 id="set-title" className="stage-title">
        <span aria-hidden className="stage-rec" />
        Escenario del debate
      </h2>
      <div aria-hidden className="set-truss">
        {Array.from({ length: 7 }, (_, i) => (
          <i key={i} />
        ))}
      </div>
      <div aria-hidden className="set-screens">
        <span />
        <span />
        <span />
      </div>
      <div className="set-row">
        {seats.map((seat) => (
          <div
            key={seat.provider}
            className="set-pos"
            data-provider={seat.provider}
            data-center={seat.provider === MEDIATOR || undefined}
            data-on={onStage === seat.provider || undefined}
          >
            <span aria-hidden className="set-spot" />
            {/* De pie sobre su tarima: los pies quedan justo en la superficie */}
            <div className="set-avatar">
              <BotFace
                ref={faces[seat.provider]}
                provider={seat.provider}
                size={seat.size}
                active={onStage === seat.provider}
                facing={seat.facing}
              />
            </div>
            <div className="set-podium">
              <span className="set-plate">
                <span className="set-plate-name">{seat.name}</span>
                <span className="set-plate-role">{seat.role}</span>
              </span>
            </div>
            <div className="set-badge">
              <TurnBadge
                show={onStage === seat.provider}
                speaking={speaking === seat.provider}
                provider={seat.provider}
              />
            </div>
          </div>
        ))}
      </div>
      <div aria-hidden className="set-led">
        <span>
          Mesa de debate IA · OpenAI · Mistral · Iris modera · Mesa de debate IA
          · OpenAI · Mistral · Iris modera ·
        </span>
      </div>
    </section>
  )
}

function TurnCard({
  item,
  onCopy,
  onShowConclusion,
}: {
  item: Item
  onCopy: () => void
  onShowConclusion: () => void
}) {
  const { turn, live, conclusion } = item
  const moderator = turn.provider === MEDIATOR
  const tone = live ? "calm" : toneOf(turn.expresion)
  const toneInfo = TONE_LABEL[tone]
  return (
    <article
      aria-label={`Turno de ${turn.speaker}${moderator ? " (moderadora)" : ""}${tone !== "calm" ? `, tono ${toneInfo.name.toLowerCase()}` : ""}`}
      className={cn("bubble", !live && "animate-rise")}
      data-provider={turn.provider}
      data-tone={tone}
    >
      <header className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 pr-7">
        {/* Cabeza de quien habla: pone la misma expresión que su avatar */}
        <BotHead
          provider={turn.provider}
          size={42}
          expresion={live ? undefined : turn.expresion}
        />
        <span
          className={cn(
            "font-display text-xs font-bold tracking-widest uppercase",
            TONE[turn.provider].text
          )}
        >
          {turn.speaker}
          {moderator && " · DeepSeek"}
        </span>
        <span className="chip">{profileName(turn)}</span>
        {conclusion ? (
          <span className="text-[11px] font-semibold text-deepseek">
            Conclusión
          </span>
        ) : (
          turn.role === "debater" && (
            <span className="text-[11px] text-muted-foreground">
              Ronda {turn.round} de {DEBATE_ROUNDS}
            </span>
          )
        )}
        {!live && (
          <span
            title={`avatar.play("${turn.expresion}")`}
            className="chip chip-expr"
          >
            {expressionName(turn.expresion)}{" "}
            <code className="font-mono text-[9px] opacity-70">
              {turn.expresion}
            </code>
          </span>
        )}
        {tone !== "calm" && (
          <span className="tone-chip" data-tone={tone}>
            <span aria-hidden>{toneInfo.icon}</span> {toneInfo.name}
          </span>
        )}
      </header>
      {!live && !conclusion && (
        <button
          type="button"
          onClick={onCopy}
          title="Copiar intervención"
          aria-label={`Copiar la intervención de ${turn.speaker}`}
          className="absolute top-2.5 right-2.5 grid size-7 place-items-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground"
        >
          <HugeiconsIcon icon={Copy01Icon} size={14} />
        </button>
      )}
      {turn.text ? (
        <p className="bubble-text whitespace-pre-wrap">{turn.text}</p>
      ) : (
        <p className="animate-pulse text-muted-foreground">Pensando…</p>
      )}
      {conclusion && (
        <button
          type="button"
          onClick={onShowConclusion}
          className="mt-2 rounded-full bg-neu px-4 py-1.5 text-xs font-semibold text-deepseek shadow-neu-sm transition-shadow active:shadow-neu-inset"
        >
          Ver la conclusión completa ↓
        </button>
      )}
    </article>
  )
}

function Synthesis({
  moderation: m,
  ref,
}: {
  moderation: Moderation
  ref?: React.Ref<HTMLElement>
}) {
  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-labelledby="synthesis-title"
      className="hud-panel animate-rise rounded-3xl border-2 border-deepseek bg-neu p-4 shadow-[0_0_28px_color-mix(in_oklab,var(--deepseek)_35%,transparent)] sm:p-5"
    >
      <h2
        id="synthesis-title"
        className="neon-text font-display text-sm font-bold tracking-[0.2em] text-deepseek uppercase"
      >
        Conclusión de la moderadora
      </h2>
      <p className="text-xs text-muted-foreground">
        {m.speaker} · Moderadora · resumen del debate · expresión{" "}
        {expressionName(m.expresion)}
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Points
          title="Acuerdos"
          items={m.agreements}
          empty="No llegaron a ningún acuerdo."
          agree
        />
        <Points
          title="Desacuerdos"
          items={m.disagreements}
          empty="Sin desacuerdos destacados."
        />
      </div>
      <div className="mt-3 rounded-2xl bg-neu p-3 shadow-neu-inset">
        <span className="block text-[10px] font-bold tracking-widest text-deepseek uppercase">
          Cuestión abierta
        </span>
        <span className="font-medium">{m.openQuestion}</span>
      </div>
    </section>
  )
}

function Points({
  title,
  items,
  empty,
  agree = false,
}: {
  title: string
  items: string[]
  empty: string
  agree?: boolean
}) {
  const color = agree ? "text-agree" : "text-disagree"
  return (
    <div className="rounded-2xl bg-neu p-3 shadow-neu-sm">
      <h3
        className={cn("text-[10px] font-bold tracking-widest uppercase", color)}
      >
        {title}
      </h3>
      {items.length ? (
        <ul className="mt-1 flex flex-col gap-1 text-sm">
          {items.map((x, i) => (
            <li key={i} className="flex gap-2">
              <span className={cn("font-bold", color)} aria-hidden>
                {agree ? "✓" : "✕"}
              </span>
              <span>{x}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">{empty}</p>
      )}
    </div>
  )
}

function ErrorNote({
  error,
  onRetry,
  resumable,
}: {
  error: DebateError
  onRetry: () => void
  resumable: boolean
}) {
  const hint = hintFor(error)
  return (
    <div
      role="alert"
      className="rounded-2xl border-l-4 border-destructive bg-neu px-4 py-3 text-sm shadow-neu-sm"
    >
      <span className="block font-semibold text-destructive">
        ⚠ {STAGE_LABEL[error.stage]}
      </span>
      <span className="block">{error.message}</span>
      {hint && (
        <span className="mt-1 block text-xs text-muted-foreground">{hint}</span>
      )}
      {error.stage !== "validation" && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-2 rounded-full bg-neu px-4 py-1.5 text-xs font-semibold shadow-neu-sm transition-shadow active:shadow-neu-inset"
        >
          {resumable
            ? "Reintentar (se conservan la pregunta, las personalidades y los turnos)"
            : "Reintentar con la misma pregunta y personalidades"}
        </button>
      )}
    </div>
  )
}

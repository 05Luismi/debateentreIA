"use client"

import * as React from "react"

import { NeuInput } from "@/components/neu-input"
import {
  DEBATERS,
  DEFAULT_PROFILES,
  DEFAULT_ROUNDS,
  MAX_QUESTION_CHARS,
  MAX_ROUNDS,
  MIN_ROUNDS,
  PROFILES,
  PROVIDER_LABEL,
  getProfile,
  type DebateFailure,
  type DebateResponse,
  type DebateSuccess,
  type DebateTurn,
  type DebaterId,
  type ProfileId,
} from "@/lib/profiles"
import { cn } from "@/lib/utils"

type FailedError = DebateFailure["error"]

type State =
  | { status: "idle" }
  | { status: "running"; question: string; rounds: number; startedAt: number }
  | { status: "done"; result: DebateSuccess }
  | { status: "error"; question: string; error: FailedError; turns: DebateTurn[] }
  | { status: "stopped"; question: string }

const EXAMPLES = [
  "¿Debería el Estado limitar el precio del alquiler?",
  "¿Hay que subir los impuestos a las grandes fortunas?",
  "¿Debería prohibirse el móvil en los colegios?",
  "¿Es buena idea la semana laboral de cuatro días?",
]

/** Clases de color por proveedor (escritas completas para que Tailwind las detecte). */
const TONE = {
  openai: { text: "text-openai", bg: "bg-openai", border: "border-openai" },
  mistral: { text: "text-mistral", bg: "bg-mistral", border: "border-mistral" },
  ollama: { text: "text-deepseek", bg: "bg-deepseek", border: "border-deepseek" },
} as const

const STAGE_LABEL: Record<FailedError["stage"], string> = {
  validation: "Petición no válida",
  openai: "Ha fallado OpenAI",
  mistral: "Ha fallado Mistral",
  ollama: "Ha fallado Ollama (DeepSeek)",
  server: "Error del servidor",
}

/** Qué revisar según la parte que ha fallado. */
function hintFor(error: FailedError): string | null {
  if (error.stage === "ollama" && error.kind === "unavailable")
    return "Abre la aplicación de Ollama o ejecuta «ollama serve» y vuelve a intentarlo."
  if (error.stage === "ollama" && error.kind === "config")
    return "Descarga el modelo con «ollama pull deepseek-r1:8b»."
  if (error.kind === "timeout") return "El modelo ha tardado demasiado. Prueba de nuevo o reduce las rondas."
  if (error.kind === "config") return "Revisa las claves en .env.local y reinicia el servidor."
  if (error.kind === "http") return "Revisa la clave, el saldo de la cuenta o el nombre del modelo."
  return null
}

export function Debate() {
  const [input, setInput] = React.useState("")
  const [profiles, setProfiles] = React.useState<Record<DebaterId, ProfileId>>(DEFAULT_PROFILES)
  const [rounds, setRounds] = React.useState(DEFAULT_ROUNDS)
  const [state, setState] = React.useState<State>({ status: "idle" })
  const abortRef = React.useRef<AbortController | null>(null)
  const resultRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => () => abortRef.current?.abort(), [])

  React.useEffect(() => {
    if (state.status !== "idle") resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
  }, [state.status])

  const running = state.status === "running"

  async function start(question: string) {
    question = question.trim()
    if (!question || running) return

    const controller = new AbortController()
    abortRef.current = controller
    setState({ status: "running", question, rounds, startedAt: Date.now() })

    try {
      // Toda la coordinación (OpenAI ↔ Mistral y moderación con DeepSeek) ocurre en el servidor.
      const res = await fetch("/api/debate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, profiles, rounds }),
        signal: controller.signal,
      })
      const data = (await res.json()) as DebateResponse
      if (data.ok) setState({ status: "done", result: data })
      else setState({ status: "error", question, error: data.error, turns: data.turns ?? [] })
    } catch (err) {
      if (controller.signal.aborted) return setState({ status: "stopped", question })
      setState({
        status: "error",
        question,
        error: {
          stage: "server",
          kind: "network",
          message: err instanceof Error ? err.message : String(err),
        },
        turns: [],
      })
    }
  }

  const swap = () => setProfiles({ openai: profiles.mistral, mistral: profiles.openai })

  return (
    <div className="flex flex-col gap-8">
      {/* ---------- Configuración ---------- */}
      <section className="bg-neu shadow-neu flex flex-col gap-6 rounded-3xl p-5 sm:p-6">
        <div className="grid items-stretch gap-4 sm:grid-cols-[1fr_auto_1fr]">
          <ParticipantPicker
            provider="openai"
            value={profiles.openai}
            disabled={running}
            onChange={(id) => setProfiles({ ...profiles, openai: id })}
          />
          <div className="flex items-center justify-center gap-2 sm:flex-col">
            <span className="text-muted-foreground text-xs font-black tracking-[0.3em]">VS</span>
            <button
              type="button"
              onClick={swap}
              disabled={running}
              title="Intercambiar perfiles"
              aria-label="Intercambiar perfiles"
              className="bg-neu shadow-neu-sm active:shadow-neu-inset text-muted-foreground grid size-9 place-items-center rounded-full text-sm transition-shadow disabled:opacity-50"
            >
              ⇄
            </button>
          </div>
          <ParticipantPicker
            provider="mistral"
            value={profiles.mistral}
            disabled={running}
            onChange={(id) => setProfiles({ ...profiles, mistral: id })}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-sm">
            <span className="text-muted-foreground">Rondas</span>
            <div className="bg-neu shadow-neu-inset flex rounded-full p-1" role="radiogroup" aria-label="Rondas">
              {Array.from({ length: MAX_ROUNDS - MIN_ROUNDS + 1 }, (_, i) => MIN_ROUNDS + i).map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={rounds === n}
                  disabled={running}
                  onClick={() => setRounds(n)}
                  className={cn(
                    "size-8 rounded-full text-sm font-semibold transition-shadow disabled:opacity-50",
                    rounds === n ? "bg-neu shadow-neu-sm" : "text-muted-foreground"
                  )}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>
          <span className="text-muted-foreground flex items-center gap-2 text-xs">
            <span className="bg-deepseek size-2 rounded-full" />
            Modera {PROVIDER_LABEL.ollama} al final
          </span>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            start(input)
          }}
          className="flex flex-col gap-3 sm:flex-row"
        >
          <NeuInput
            value={input}
            onChange={(e) => setInput(e.target.value)}
            maxLength={MAX_QUESTION_CHARS}
            placeholder="Escribe la pregunta del debate…"
            aria-label="Pregunta del debate"
            disabled={running}
            autoFocus
          />
          {running ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="bg-neu shadow-neu-sm active:shadow-neu-inset h-12 shrink-0 rounded-2xl px-6 text-sm font-semibold transition-shadow"
            >
              Detener
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="bg-foreground text-background h-12 shrink-0 rounded-2xl px-6 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              Empezar debate
            </button>
          )}
        </form>

        {state.status === "idle" && (
          <div className="flex flex-wrap gap-2">
            {EXAMPLES.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => setInput(q)}
                className="bg-neu shadow-neu-sm active:shadow-neu-inset text-muted-foreground hover:text-foreground rounded-full px-3 py-1.5 text-left text-xs transition"
              >
                {q}
              </button>
            ))}
          </div>
        )}
      </section>

      {/* ---------- Resultado ---------- */}
      <div ref={resultRef} className="scroll-mt-6">
        {state.status === "idle" && <EmptyState />}

        {state.status === "running" && (
          <Running question={state.question} rounds={state.rounds} startedAt={state.startedAt} profiles={profiles} />
        )}

        {state.status === "done" && (
          <div className="flex flex-col gap-6">
            <QuestionBanner question={state.result.question} />
            <Transcript turns={state.result.turns} />
            <ModerationCard result={state.result} />
          </div>
        )}

        {state.status === "error" && (
          <div className="flex flex-col gap-6">
            <QuestionBanner question={state.question} />
            {state.turns.length > 0 && <Transcript turns={state.turns} />}
            <ErrorCard error={state.error} onRetry={() => start(state.question)} />
          </div>
        )}

        {state.status === "stopped" && (
          <div className="flex flex-col items-center gap-3">
            <QuestionBanner question={state.question} />
            <p className="text-muted-foreground text-sm">Debate detenido.</p>
          </div>
        )}
      </div>
    </div>
  )
}

/* ---------------------------------------------------------------------------------- */

function Avatar({ provider, label }: { provider: DebaterId | "ollama"; label: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-10 shrink-0 place-items-center rounded-full text-sm font-bold text-white shadow-sm",
        TONE[provider].bg
      )}
    >
      {label.charAt(0)}
    </span>
  )
}

function ParticipantPicker({
  provider,
  value,
  disabled,
  onChange,
}: {
  provider: DebaterId
  value: ProfileId
  disabled: boolean
  onChange: (id: ProfileId) => void
}) {
  const profile = getProfile(value)
  return (
    <fieldset
      disabled={disabled}
      className={cn(
        "bg-neu shadow-neu-inset flex flex-col gap-4 rounded-2xl border-t-4 p-4 disabled:opacity-70",
        TONE[provider].border
      )}
    >
      <legend className="sr-only">Personalidad de {PROVIDER_LABEL[provider]}</legend>
      <div className="flex items-center gap-3">
        <Avatar provider={provider} label={profile.name} />
        <div className="min-w-0">
          <span className={cn("block text-[10px] font-bold tracking-widest uppercase", TONE[provider].text)}>
            {PROVIDER_LABEL[provider]}
          </span>
          <span className="block font-semibold">{profile.name}</span>
          <span className="text-muted-foreground block truncate text-xs">{profile.description}</span>
        </div>
      </div>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={`Perfil de ${PROVIDER_LABEL[provider]}`}>
        {PROFILES.map((p) => (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={value === p.id}
            title={p.description}
            onClick={() => onChange(p.id)}
            className={cn(
              "rounded-full px-3 py-1 text-xs font-medium transition",
              value === p.id
                ? cn(TONE[provider].bg, "text-white shadow-sm")
                : "bg-neu shadow-neu-sm text-muted-foreground hover:text-foreground"
            )}
          >
            {p.name}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

function EmptyState() {
  const steps = [
    { tone: TONE.openai, title: "OpenAI y Mistral debaten", text: "Cada uno con la personalidad elegida, respondiendo al otro." },
    { tone: TONE.ollama, title: "DeepSeek modera", text: "En local con Ollama, resume el debate al terminar." },
    { tone: TONE.mistral, title: "Síntesis", text: "Acuerdos, desacuerdos y una cuestión abierta." },
  ]
  return (
    <ol className="grid gap-4 sm:grid-cols-3">
      {steps.map((s, i) => (
        <li key={s.title} className="bg-neu shadow-neu-sm rounded-2xl p-4">
          <span className={cn("text-xs font-black", s.tone.text)}>0{i + 1}</span>
          <span className="mt-1 block text-sm font-semibold">{s.title}</span>
          <span className="text-muted-foreground mt-1 block text-xs">{s.text}</span>
        </li>
      ))}
    </ol>
  )
}

function QuestionBanner({ question }: { question: string }) {
  return (
    <div className="bg-neu shadow-neu-inset animate-rise mx-auto max-w-2xl rounded-2xl px-5 py-4 text-center">
      <span className="text-muted-foreground block text-[10px] font-bold tracking-widest uppercase">Pregunta</span>
      <span className="mt-1 block text-base font-medium sm:text-lg">{question}</span>
    </div>
  )
}

function Running({
  question,
  rounds,
  startedAt,
  profiles,
}: {
  question: string
  rounds: number
  startedAt: number
  profiles: Record<DebaterId, ProfileId>
}) {
  const [now, setNow] = React.useState(startedAt)
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000))

  // Secuencia que ejecuta el servidor (la respuesta llega completa al final).
  const plan: { provider: DebaterId | "ollama"; label: string }[] = [
    ...Array.from({ length: rounds }, (_, r) =>
      DEBATERS.map((p) => ({ provider: p, label: `Ronda ${r + 1} · ${getProfile(profiles[p]).name}` }))
    ).flat(),
    { provider: "ollama", label: "Síntesis de la moderadora" },
  ]

  return (
    <div className="flex flex-col gap-6" aria-live="polite">
      <QuestionBanner question={question} />
      <div className="bg-neu shadow-neu-sm mx-auto flex w-full max-w-md flex-col gap-3 rounded-2xl p-5">
        <div className="flex items-center justify-between text-sm">
          <span className="font-semibold">Debatiendo en el servidor…</span>
          <span className="text-muted-foreground font-mono tabular-nums">{seconds}s</span>
        </div>
        <ol className="flex flex-col gap-2">
          {plan.map((step, i) => (
            <li key={i} className="text-muted-foreground flex items-center gap-3 text-xs">
              <span
                className={cn("size-2 animate-pulse rounded-full", TONE[step.provider].bg)}
                style={{ animationDelay: `${i * 150}ms` }}
              />
              <span className={cn("font-semibold", TONE[step.provider].text)}>{PROVIDER_LABEL[step.provider]}</span>
              <span>{step.label}</span>
            </li>
          ))}
        </ol>
        <span className="text-muted-foreground text-[11px]">
          Puede tardar uno o dos minutos: el modelo local es el paso más lento.
        </span>
      </div>
    </div>
  )
}

function Transcript({ turns }: { turns: DebateTurn[] }) {
  return (
    <ol className="flex flex-col gap-5">
      {turns.map((t, i) => {
        const left = t.provider === "openai"
        const newRound = i === 0 || turns[i - 1].round !== t.round
        return (
          <React.Fragment key={t.index}>
            {newRound && (
              <li aria-hidden className="text-muted-foreground flex items-center gap-3 text-[10px] font-bold tracking-widest uppercase">
                <span className="bg-border h-px flex-1" />
                Ronda {t.round}
                <span className="bg-border h-px flex-1" />
              </li>
            )}
            <li
              className={cn("animate-rise flex items-end gap-3", left ? "flex-row" : "flex-row-reverse")}
              style={{ animationDelay: `${i * 80}ms` }}
            >
              <Avatar provider={t.provider} label={t.speaker} />
              <div
                className={cn(
                  "bg-neu shadow-neu-sm max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed sm:max-w-[75%]",
                  left ? "rounded-bl-md border-l-4" : "rounded-br-md border-r-4",
                  TONE[t.provider].border
                )}
              >
                <span className={cn("mb-1 block text-xs font-semibold", !left && "text-right")}>
                  {t.speaker}{" "}
                  <span className={cn("font-normal", TONE[t.provider].text)}>· {PROVIDER_LABEL[t.provider]}</span>
                </span>
                <p className="whitespace-pre-wrap">{t.text}</p>
              </div>
            </li>
          </React.Fragment>
        )
      })}
    </ol>
  )
}

function ModerationCard({ result }: { result: DebateSuccess }) {
  const m = result.moderation
  return (
    <section
      className="bg-neu shadow-neu animate-rise border-deepseek rounded-3xl border-t-4 p-5 sm:p-6"
      style={{ animationDelay: `${result.turns.length * 80}ms` }}
      aria-label="Síntesis de la moderadora"
    >
      <div className="mb-5 flex items-center gap-3">
        <Avatar provider="ollama" label="D" />
        <div>
          <span className="block font-semibold">Síntesis de la moderadora</span>
          <span className="text-deepseek block text-xs">
            {PROVIDER_LABEL.ollama} · {m.model}
          </span>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <PointList title="Acuerdos" tone="agree" items={m.agreements} empty="No se encontraron acuerdos." />
        <PointList title="Desacuerdos" tone="disagree" items={m.disagreements} empty="Sin desacuerdos destacados." />
      </div>

      <div className="bg-neu shadow-neu-inset mt-4 rounded-2xl p-4">
        <span className="text-deepseek block text-[10px] font-bold tracking-widest uppercase">Cuestión abierta</span>
        <p className="mt-1 text-base font-medium">{m.openQuestion}</p>
      </div>

      <p className="text-muted-foreground mt-4 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
        <span>Debate {result.id}</span>
        <span>{(result.durationMs / 1000).toFixed(1)} s</span>
        {result.participants.map((p) => (
          <span key={p.provider}>
            {PROVIDER_LABEL[p.provider]}: {p.model}
          </span>
        ))}
      </p>
    </section>
  )
}

function PointList({
  title,
  tone,
  items,
  empty,
}: {
  title: string
  tone: "agree" | "disagree"
  items: string[]
  empty: string
}) {
  const color = tone === "agree" ? "text-agree" : "text-disagree"
  const mark = tone === "agree" ? "✓" : "✕"
  return (
    <div className="bg-neu shadow-neu-sm rounded-2xl p-4">
      <span className={cn("block text-[10px] font-bold tracking-widest uppercase", color)}>{title}</span>
      {items.length ? (
        <ul className="mt-2 flex flex-col gap-2 text-sm">
          {items.map((x, i) => (
            <li key={i} className="flex gap-2">
              <span className={cn("font-bold", color)} aria-hidden>
                {mark}
              </span>
              <span>{x}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground mt-2 text-sm">{empty}</p>
      )}
    </div>
  )
}

function ErrorCard({ error, onRetry }: { error: FailedError; onRetry: () => void }) {
  const hint = hintFor(error)
  return (
    <div
      role="alert"
      className="bg-neu shadow-neu-sm animate-rise border-destructive mx-auto w-full max-w-xl rounded-2xl border-l-4 p-5"
    >
      <span className="text-destructive block text-sm font-semibold">⚠ {STAGE_LABEL[error.stage]}</span>
      <p className="mt-1 text-sm">{error.message}</p>
      {hint && <p className="text-muted-foreground mt-2 text-xs">{hint}</p>}
      <div className="mt-4 flex items-center justify-between gap-3">
        <code className="text-muted-foreground text-[11px]">
          {error.stage} · {error.kind}
        </code>
        {error.stage !== "validation" && (
          <button
            type="button"
            onClick={onRetry}
            className="bg-neu shadow-neu-sm active:shadow-neu-inset rounded-full px-4 py-1.5 text-xs font-semibold transition-shadow"
          >
            Reintentar
          </button>
        )}
      </div>
    </div>
  )
}

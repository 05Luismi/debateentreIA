"use client"

import * as React from "react"

import { NeuInput } from "@/components/neu-input"
import { ThemeToggle } from "@/components/theme-toggle"
import {
  DEBATE_ROUNDS,
  DEFAULT_PROFILES,
  MAX_QUESTION_CHARS,
  MEDIATOR_NAME,
  PROFILES,
  PROVIDER_LABEL,
  getProfile,
  type DebateEvent,
  type DebateFailure,
  type DebateSuccess,
  type DebateTurn,
  type DebaterId,
  type Moderation,
  type ProfileId,
  type SpeakerProvider,
} from "@/lib/profiles"
import { cn } from "@/lib/utils"

type FailedError = DebateFailure["error"]
type Status = "idle" | "running" | "done" | "error" | "stopped"
type Speaking = { provider: SpeakerProvider; round: number; synthesis?: boolean } | null

const EXAMPLES = [
  "¿Debería el Estado limitar el precio del alquiler?",
  "¿Hay que subir los impuestos a las grandes fortunas?",
  "¿Debería prohibirse el móvil en los colegios?",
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

function hintFor(error: FailedError): string | null {
  if (error.stage === "ollama" && error.kind === "unavailable")
    return "Abre Ollama o ejecuta «ollama serve» y vuelve a intentarlo."
  if (error.stage === "ollama" && error.kind === "config")
    return "Descarga el modelo con «ollama pull deepseek-r1:8b»."
  if (error.kind === "timeout") return "El modelo ha tardado demasiado. Vuelve a intentarlo."
  if (error.kind === "config") return "Revisa las claves en .env.local y reinicia el servidor."
  if (error.kind === "http") return "Revisa la clave, el saldo de la cuenta o el nombre del modelo."
  return null
}

export function Debate() {
  const [input, setInput] = React.useState("")
  const [profiles, setProfiles] = React.useState<Record<DebaterId, ProfileId>>(DEFAULT_PROFILES)
  const [question, setQuestion] = React.useState("")
  const [turns, setTurns] = React.useState<DebateTurn[]>([])
  const [speaking, setSpeaking] = React.useState<Speaking>(null)
  const [moderation, setModeration] = React.useState<Moderation | null>(null)
  const [result, setResult] = React.useState<DebateSuccess | null>(null)
  const [error, setError] = React.useState<FailedError | null>(null)
  const [status, setStatus] = React.useState<Status>("idle")
  const abortRef = React.useRef<AbortController | null>(null)
  const bottomRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" })
  }, [turns, speaking, moderation, error])

  React.useEffect(() => () => abortRef.current?.abort(), [])

  const running = status === "running"

  async function start(text: string) {
    const q = text.trim()
    if (!q || running) return

    const controller = new AbortController()
    abortRef.current = controller
    setQuestion(q)
    setInput("")
    setTurns([])
    setModeration(null)
    setResult(null)
    setError(null)
    setSpeaking(null)
    setStatus("running")

    const handle = (event: DebateEvent) => {
      if (event.type === "speaking") setSpeaking(event)
      else if (event.type === "turn") setTurns((prev) => [...prev, event.turn])
      else if (event.type === "done") {
        setResult(event.result)
        setModeration(event.result.moderation)
        setTurns(event.result.turns)
        setStatus("done")
      } else {
        setError(event.failure.error)
        if (event.failure.turns) setTurns(event.failure.turns)
        setStatus("error")
      }
    }

    try {
      // Toda la coordinación ocurre en el servidor; aquí solo se leen los turnos según llegan.
      const res = await fetch("/api/debate?stream=1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q, profiles }),
        signal: controller.signal,
      })
      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => null)) as DebateFailure | null
        throw Object.assign(new Error(data?.error.message ?? `Error ${res.status}`), { failure: data })
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ""
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split("\n")
        buffer = lines.pop() ?? ""
        for (const line of lines) if (line.trim()) handle(JSON.parse(line) as DebateEvent)
      }
      if (buffer.trim()) handle(JSON.parse(buffer) as DebateEvent)
    } catch (e) {
      if (controller.signal.aborted) {
        setStatus("stopped")
      } else {
        const failure = (e as { failure?: DebateFailure | null }).failure
        setError(
          failure?.error ?? {
            stage: "server",
            kind: "network",
            message: e instanceof Error ? e.message : String(e),
          }
        )
        setStatus("error")
      }
    } finally {
      setSpeaking(null)
      setStatus((s) => (s === "running" ? "error" : s))
    }
  }

  const currentRound = speaking?.round ?? turns.at(-1)?.round ?? 0

  return (
    <>
      {/* ---------- Cabecera ---------- */}
      <header className="mb-4 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-lg font-bold tracking-tight sm:text-xl">Mesa de debate IA</h1>
          <p className="text-muted-foreground text-xs">
            {running
              ? speaking?.synthesis
                ? "Cierre · síntesis de la mediadora"
                : `Ronda ${currentRound} de ${DEBATE_ROUNDS}`
              : `${DEBATE_ROUNDS} rondas · la mediadora interviene al final de cada una`}
          </p>
        </div>
        <ThemeToggle />
      </header>

      {/* ---------- Participantes ---------- */}
      <div className="mb-4 flex flex-col gap-3">
        <div className="flex items-stretch gap-2 sm:gap-3">
          <DebaterCard
            provider="openai"
            profile={profiles.openai}
            disabled={running}
            speaking={speaking?.provider === "openai"}
            onChange={(id) => setProfiles({ ...profiles, openai: id })}
          />
          <span className="text-muted-foreground self-center text-[10px] font-black tracking-[0.25em]">VS</span>
          <DebaterCard
            provider="mistral"
            profile={profiles.mistral}
            disabled={running}
            speaking={speaking?.provider === "mistral"}
            onChange={(id) => setProfiles({ ...profiles, mistral: id })}
            alignRight
          />
        </div>
        <div
          className={cn(
            "bg-neu border-deepseek flex items-center gap-2 self-center rounded-full border px-4 py-1.5 text-xs transition-shadow",
            speaking?.provider === "ollama" ? "shadow-neu-inset" : "shadow-neu-sm"
          )}
        >
          <span className="bg-deepseek size-2 rounded-full" />
          <span className="font-semibold">{MEDIATOR_NAME}</span>
          <span className="text-muted-foreground">· Mediadora · {PROVIDER_LABEL.ollama}</span>
          {speaking?.provider === "ollama" && <span className="text-deepseek animate-pulse">· hablando</span>}
        </div>
      </div>

      {/* ---------- Transcripción ---------- */}
      <div className="bg-neu shadow-neu-inset -mx-1 flex flex-1 flex-col gap-3 overflow-y-auto rounded-2xl p-3 sm:p-4">
        {status === "idle" && (
          <div className="m-auto flex max-w-sm flex-col items-center gap-4 text-center">
            <p className="text-muted-foreground text-sm">
              Elige la personalidad de cada IA y escribe una pregunta. Debatirán durante {DEBATE_ROUNDS}{" "}
              rondas y {MEDIATOR_NAME} intentará que lleguen a un acuerdo.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {EXAMPLES.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setInput(q)}
                  className="bg-neu shadow-neu-sm active:shadow-neu-inset text-muted-foreground hover:text-foreground rounded-full px-3 py-1.5 text-xs transition"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {question && (
          <div className="bg-neu shadow-neu-sm self-center rounded-2xl px-4 py-2.5 text-center text-sm">
            <span className="text-muted-foreground block text-[10px] font-bold tracking-widest uppercase">
              Pregunta
            </span>
            {question}
          </div>
        )}

        {turns.map((t, i) => (
          <React.Fragment key={t.index}>
            {(i === 0 || turns[i - 1].round !== t.round) && <RoundDivider round={t.round} />}
            <TurnBubble turn={t} />
          </React.Fragment>
        ))}

        {speaking && !speaking.synthesis && (
          <>
            {turns.at(-1)?.round !== speaking.round && <RoundDivider round={speaking.round} />}
            <TypingBubble provider={speaking.provider} profiles={profiles} />
          </>
        )}
        {speaking?.synthesis && (
          <p className="text-deepseek animate-pulse self-center text-xs">
            {MEDIATOR_NAME} está preparando el balance final…
          </p>
        )}

        {moderation && <Synthesis moderation={moderation} result={result} />}

        {status === "stopped" && <p className="text-muted-foreground self-center text-xs">Debate detenido</p>}
        {status === "error" && error && <ErrorNote error={error} onRetry={() => start(question)} />}
        <div ref={bottomRef} />
      </div>

      {/* ---------- Entrada ---------- */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          start(input)
        }}
        className="mt-4 flex gap-2 sm:gap-3"
      >
        <NeuInput
          value={input}
          onChange={(e) => setInput(e.target.value)}
          maxLength={MAX_QUESTION_CHARS}
          placeholder={running ? "Debatiendo…" : "Propón una pregunta para debatir…"}
          aria-label="Pregunta del debate"
          disabled={running}
          autoFocus
        />
        {running ? (
          <button
            type="button"
            onClick={() => abortRef.current?.abort()}
            className="bg-neu shadow-neu-sm active:shadow-neu-inset h-12 shrink-0 rounded-2xl px-5 text-sm font-semibold transition-shadow"
          >
            Detener
          </button>
        ) : (
          <button
            type="submit"
            disabled={!input.trim()}
            className="bg-foreground text-background h-12 shrink-0 rounded-2xl px-5 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            Debatir
          </button>
        )}
      </form>
    </>
  )
}

/* ---------------------------------------------------------------------------------- */

function DebaterCard({
  provider,
  profile,
  disabled,
  speaking,
  onChange,
  alignRight = false,
}: {
  provider: DebaterId
  profile: ProfileId
  disabled: boolean
  speaking: boolean
  onChange: (id: ProfileId) => void
  alignRight?: boolean
}) {
  const p = getProfile(profile)
  return (
    <div
      className={cn(
        "bg-neu min-w-0 flex-1 rounded-2xl px-3 py-2.5 transition-shadow sm:px-4",
        alignRight ? "border-r-4 text-right" : "border-l-4",
        TONE[provider].border,
        speaking ? "shadow-neu-inset" : "shadow-neu-sm"
      )}
    >
      <span className={cn("block text-[10px] font-bold tracking-widest uppercase", TONE[provider].text)}>
        {PROVIDER_LABEL[provider]}
        {speaking && <span className="animate-pulse"> · hablando</span>}
      </span>
      <select
        value={profile}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as ProfileId)}
        aria-label={`Personalidad de ${PROVIDER_LABEL[provider]}`}
        className={cn(
          "bg-neu w-full cursor-pointer truncate text-sm font-semibold outline-none disabled:cursor-default",
          alignRight && "text-right"
        )}
      >
        {PROFILES.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
      </select>
      <span className="text-muted-foreground block truncate text-[11px]">{p.description}</span>
    </div>
  )
}

function RoundDivider({ round }: { round: number }) {
  return (
    <div
      aria-hidden
      className="text-muted-foreground mt-1 flex items-center gap-3 text-[10px] font-bold tracking-widest uppercase"
    >
      <span className="bg-border h-px flex-1" />
      Ronda {round}/{DEBATE_ROUNDS}
      <span className="bg-border h-px flex-1" />
    </div>
  )
}

function TurnBubble({ turn }: { turn: DebateTurn }) {
  const mediator = turn.role === "mediator"
  const left = turn.provider === "openai"
  return (
    <div
      className={cn(
        "bg-neu animate-rise max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed",
        mediator
          ? "border-deepseek shadow-neu-sm self-center border-t-2 text-center"
          : cn("shadow-neu-sm", left ? "self-start rounded-bl-md border-l-4" : "self-end rounded-br-md border-r-4"),
        !mediator && TONE[turn.provider].border
      )}
    >
      <span className={cn("mb-0.5 block text-xs font-semibold", TONE[turn.provider].text)}>
        {turn.speaker}
        <span className="text-muted-foreground font-normal">
          {" "}
          · {mediator ? "Mediadora" : PROVIDER_LABEL[turn.provider]}
        </span>
      </span>
      <p className="whitespace-pre-wrap">{turn.text}</p>
    </div>
  )
}

function TypingBubble({
  provider,
  profiles,
}: {
  provider: SpeakerProvider
  profiles: Record<DebaterId, ProfileId>
}) {
  const name = provider === "ollama" ? MEDIATOR_NAME : getProfile(profiles[provider]).name
  return (
    <div
      className={cn(
        "bg-neu shadow-neu-sm rounded-2xl px-4 py-2.5 text-xs",
        provider === "openai" ? "self-start" : provider === "mistral" ? "self-end" : "self-center"
      )}
    >
      <span className={cn("font-semibold", TONE[provider].text)}>{name}</span>
      <span className="text-muted-foreground"> está escribiendo</span>
      <span className="ml-1 inline-flex gap-0.5 align-middle">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className={cn("size-1 animate-pulse rounded-full", TONE[provider].bg)}
            style={{ animationDelay: `${i * 200}ms` }}
          />
        ))}
      </span>
    </div>
  )
}

function Synthesis({ moderation: m, result }: { moderation: Moderation; result: DebateSuccess | null }) {
  return (
    <section
      aria-label="Balance final de la mediadora"
      className="bg-neu shadow-neu-sm border-deepseek animate-rise mt-2 rounded-2xl border-t-4 p-4 text-sm"
    >
      <span className="text-deepseek block text-xs font-semibold">
        Balance final · {MEDIATOR_NAME} ({PROVIDER_LABEL.ollama})
      </span>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Points title="Acuerdos" items={m.agreements} empty="No llegaron a ningún acuerdo." agree />
        <Points title="Desacuerdos" items={m.disagreements} empty="Sin desacuerdos destacados." />
      </div>
      <p className="mt-3">
        <span className="text-deepseek text-[10px] font-bold tracking-widest uppercase">Cuestión abierta · </span>
        <span className="font-medium">{m.openQuestion}</span>
      </p>
      {result && (
        <p className="text-muted-foreground mt-3 text-[10px]">
          Debate {result.id} · {(result.durationMs / 1000).toFixed(0)} s
        </p>
      )}
    </section>
  )
}

function Points({ title, items, empty, agree = false }: { title: string; items: string[]; empty: string; agree?: boolean }) {
  const color = agree ? "text-agree" : "text-disagree"
  return (
    <div>
      <span className={cn("text-[10px] font-bold tracking-widest uppercase", color)}>{title}</span>
      {items.length ? (
        <ul className="mt-1 flex flex-col gap-1">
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
        <p className="text-muted-foreground mt-1">{empty}</p>
      )}
    </div>
  )
}

function ErrorNote({ error, onRetry }: { error: FailedError; onRetry: () => void }) {
  const hint = hintFor(error)
  return (
    <div role="alert" className="bg-neu shadow-neu-sm border-destructive self-center rounded-2xl border-l-4 px-4 py-3 text-sm">
      <span className="text-destructive block font-semibold">⚠ {STAGE_LABEL[error.stage]}</span>
      <span className="block">{error.message}</span>
      {hint && <span className="text-muted-foreground mt-1 block text-xs">{hint}</span>}
      {error.stage !== "validation" && (
        <button
          type="button"
          onClick={onRetry}
          className="bg-neu shadow-neu-sm active:shadow-neu-inset mt-2 rounded-full px-3 py-1 text-xs font-semibold transition-shadow"
        >
          Reintentar
        </button>
      )}
    </div>
  )
}

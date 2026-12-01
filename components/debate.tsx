"use client"

import * as React from "react"

import { NeuInput } from "@/components/neu-input"
import { ThemeToggle } from "@/components/theme-toggle"
import { makeTurn, speakerNames, tidyReply } from "@/lib/debate"
import {
  DEBATE_ROUNDS,
  DEBATE_TOTAL_TURNS,
  DEFAULT_PROFILES,
  MAX_QUESTION_CHARS,
  MEDIATOR_NAME,
  PROFILES,
  PROVIDER_LABEL,
  getProfile,
  isSynthesisTurn,
  roundAt,
  speakerAt,
  type DebateError,
  type DebateState,
  type DebateTurn,
  type DebaterId,
  type Moderation,
  type ProfileId,
  type Provider,
} from "@/lib/profiles"
import { ReplyError, checkOllama, requestSynthesis, streamReply } from "@/lib/stream-reply"
import { cn } from "@/lib/utils"

type Status = "idle" | "running" | "done" | "error" | "stopped"
type Live = { index: number; provider: Provider; text: string; synthesis?: boolean } | null

const MAX_ATTEMPTS = 2

const EXAMPLES = [
  "¿Debería el Estado limitar el precio del alquiler?",
  "¿Hay que subir los impuestos a las grandes fortunas?",
  "¿Debería prohibirse el móvil en los colegios?",
]

/** Clases de color por proveedor (escritas completas para que Tailwind las detecte). */
const TONE: Record<Provider, { text: string; bg: string; border: string }> = {
  ollama: { text: "text-deepseek", bg: "bg-deepseek", border: "border-deepseek" },
  openai: { text: "text-openai", bg: "bg-openai", border: "border-openai" },
  mistral: { text: "text-mistral", bg: "bg-mistral", border: "border-mistral" },
}

const STAGE_LABEL: Record<DebateError["stage"], string> = {
  validation: "Petición no válida",
  ollama: "Ha fallado Ollama (DeepSeek)",
  openai: "Ha fallado OpenAI",
  mistral: "Ha fallado Mistral",
  server: "Error del servidor",
}

function hintFor(error: DebateError): string | null {
  if (error.stage === "ollama") return null // el mensaje de Ollama ya dice qué revisar
  if (error.kind === "timeout") return "El modelo ha tardado demasiado. Vuelve a intentarlo."
  if (error.kind === "config") return "Revisa las claves en .env.local (o en Vercel) y reinicia el servidor."
  if (error.kind === "http") return "Revisa la clave, el saldo de la cuenta o el nombre del modelo."
  return null
}

/** Quita el razonamiento <think> mientras se escribe en directo. */
const visible = (text: string) =>
  text.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").replace(/^[\s\S]*<\/think>/, "").trimStart()

export function Debate() {
  const [input, setInput] = React.useState("")
  const [profiles, setProfiles] = React.useState<Record<DebaterId, ProfileId>>(DEFAULT_PROFILES)
  const [question, setQuestion] = React.useState("")
  const [turns, setTurns] = React.useState<DebateTurn[]>([])
  const [live, setLive] = React.useState<Live>(null)
  const [moderation, setModeration] = React.useState<Moderation | null>(null)
  const [error, setError] = React.useState<DebateError | null>(null)
  const [status, setStatus] = React.useState<Status>("idle")
  const abortRef = React.useRef<AbortController | null>(null)
  const bottomRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" })
  }, [turns, live, moderation, error])

  React.useEffect(() => () => abortRef.current?.abort(), [])

  const running = status === "running"

  async function runDebate(text: string) {
    const q = text.trim()
    if (!q || running) return

    const controller = new AbortController()
    const { signal } = controller
    abortRef.current = controller
    const names = speakerNames(profiles)
    const state: DebateState = { question: q, profiles, turns: [] }

    setQuestion(q)
    setInput("")
    setTurns([])
    setModeration(null)
    setError(null)
    setStatus("running")

    try {
      // Antes de gastar llamadas de pago, se comprueba que Ollama responde desde este navegador.
      await checkOllama(signal)

      for (let index = 0; index < DEBATE_TOTAL_TURNS; index++) {
        const provider = speakerAt(index)

        if (isSynthesisTurn(index)) {
          setLive({ index, provider, text: "", synthesis: true })
          setModeration(await requestSynthesis(state, signal))
          break
        }

        // Cada persona habla a través de su IA. Si la respuesta llega vacía
        // (a DeepSeek le pasa a veces) se reintenta una vez.
        let reply = ""
        for (let attempt = 0; attempt < MAX_ATTEMPTS && !reply; attempt++) {
          let raw = ""
          setLive({ index, provider, text: "" })
          for await (const chunk of streamReply(provider, state, signal)) {
            raw += chunk
            setLive({ index, provider, text: visible(raw) })
          }
          reply = tidyReply(raw, names[provider])
        }
        if (!reply) {
          throw new ReplyError({
            stage: provider,
            kind: "invalid",
            message: `${names[provider]} (${PROVIDER_LABEL[provider]}) no respondió`,
          })
        }

        state.turns.push(makeTurn(index, profiles, names, reply))
        setTurns([...state.turns])
      }
      setStatus("done")
    } catch (e) {
      if (signal.aborted) {
        setStatus("stopped")
      } else {
        setError(
          e instanceof ReplyError
            ? e.info
            : { stage: "server", kind: "unknown", message: e instanceof Error ? e.message : String(e) }
        )
        setStatus("error")
      }
    } finally {
      setLive(null)
    }
  }

  const speaking = live?.provider ?? null
  const currentRound = live ? roundAt(live.index) : (turns.at(-1)?.round ?? 0)

  return (
    <>
      {/* ---------- Cabecera ---------- */}
      <header className="mb-4 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-lg font-bold tracking-tight sm:text-xl">Mesa de debate IA</h1>
          <p className="text-muted-foreground text-xs">
            {running
              ? live?.synthesis
                ? `${MEDIATOR_NAME} prepara el balance final`
                : `Ronda ${currentRound} de ${DEBATE_ROUNDS}`
              : `${DEBATE_ROUNDS} rondas · ${MEDIATOR_NAME} media al final de cada una`}
          </p>
        </div>
        <ThemeToggle />
      </header>

      {/* ---------- Participantes ---------- */}
      <div className="mb-4 flex flex-col gap-3">
        <div className="flex items-stretch gap-2 sm:gap-3">
          <DebaterCard
            provider="ollama"
            profile={profiles.ollama}
            disabled={running}
            speaking={speaking === "ollama"}
            onChange={(id) => setProfiles({ ...profiles, ollama: id })}
          />
          <span className="text-muted-foreground self-center text-[10px] font-black tracking-[0.25em]">VS</span>
          <DebaterCard
            provider="openai"
            profile={profiles.openai}
            disabled={running}
            speaking={speaking === "openai"}
            onChange={(id) => setProfiles({ ...profiles, openai: id })}
            alignRight
          />
        </div>
        <div
          className={cn(
            "bg-neu border-mistral flex items-center gap-2 self-center rounded-full border px-4 py-1.5 text-xs transition-shadow",
            speaking === "mistral" ? "shadow-neu-inset" : "shadow-neu-sm"
          )}
        >
          <span className="bg-mistral size-2 rounded-full" />
          <span className="font-semibold">{MEDIATOR_NAME}</span>
          <span className="text-muted-foreground">· Mediadora · {PROVIDER_LABEL.mistral}</span>
          {speaking === "mistral" && <span className="text-mistral animate-pulse">· hablando</span>}
        </div>
      </div>

      {/* ---------- Transcripción ---------- */}
      <div className="bg-neu shadow-neu-inset -mx-1 flex flex-1 flex-col gap-3 overflow-y-auto rounded-2xl p-3 sm:p-4">
        {status === "idle" && (
          <div className="m-auto flex max-w-sm flex-col items-center gap-4 text-center">
            <p className="text-muted-foreground text-sm">
              Escribe una pregunta: {getProfile(profiles.ollama).name} y {getProfile(profiles.openai).name} la
              debatirán durante {DEBATE_ROUNDS} rondas y {MEDIATOR_NAME} intentará que lleguen a un acuerdo.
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
              Tema del público
            </span>
            {question}
          </div>
        )}

        {turns.map((t, i) => (
          <React.Fragment key={t.index}>
            {(i === 0 || turns[i - 1].round !== t.round) && <RoundDivider round={t.round} />}
            <TurnBubble provider={t.provider} speaker={t.speaker} text={t.text} />
          </React.Fragment>
        ))}

        {live && !live.synthesis && (
          <>
            {turns.at(-1)?.round !== roundAt(live.index) && <RoundDivider round={roundAt(live.index)} />}
            <TurnBubble
              provider={live.provider}
              speaker={speakerNames(profiles)[live.provider]}
              text={live.text}
              typing
            />
          </>
        )}
        {live?.synthesis && (
          <p className="text-mistral animate-pulse self-center text-xs">
            {MEDIATOR_NAME} está preparando el balance final…
          </p>
        )}

        {moderation && <Synthesis moderation={moderation} />}

        {status === "stopped" && <p className="text-muted-foreground self-center text-xs">Debate detenido</p>}
        {status === "error" && error && <ErrorNote error={error} onRetry={() => runDebate(question)} />}
        <div ref={bottomRef} />
      </div>

      {/* ---------- Entrada ---------- */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          runDebate(input)
        }}
        className="mt-4 flex gap-2 sm:gap-3"
      >
        <NeuInput
          value={input}
          onChange={(e) => setInput(e.target.value)}
          maxLength={MAX_QUESTION_CHARS}
          placeholder={
            running ? `Debatiendo… ${turns.length}/${DEBATE_TOTAL_TURNS}` : "Propón un tema u opinión para debatir…"
          }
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
      <span className="text-muted-foreground block truncate text-[11px]">{getProfile(profile).description}</span>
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
      {round === DEBATE_ROUNDS ? "Ronda final" : `Ronda ${round}/${DEBATE_ROUNDS}`}
      <span className="bg-border h-px flex-1" />
    </div>
  )
}

function TurnBubble({
  provider,
  speaker,
  text,
  typing = false,
}: {
  provider: Provider
  speaker: string
  text: string
  typing?: boolean
}) {
  const mediator = provider === "mistral"
  return (
    <div
      className={cn(
        "bg-neu shadow-neu-sm max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed",
        !typing && "animate-rise",
        mediator
          ? "border-mistral self-center border-t-2 text-center"
          : provider === "ollama"
            ? "self-start rounded-bl-md border-l-4"
            : "self-end rounded-br-md border-r-4",
        TONE[provider].border
      )}
    >
      <span className={cn("mb-0.5 block text-xs font-semibold", TONE[provider].text)}>
        {speaker}
        <span className="text-muted-foreground font-normal">
          {" "}
          · {mediator ? `Mediadora · ${PROVIDER_LABEL.mistral}` : PROVIDER_LABEL[provider]}
        </span>
      </span>
      {text ? (
        <p className="whitespace-pre-wrap">{text}</p>
      ) : (
        <span className="text-muted-foreground animate-pulse">Pensando…</span>
      )}
    </div>
  )
}

function Synthesis({ moderation: m }: { moderation: Moderation }) {
  return (
    <section
      aria-label="Balance final de la mediadora"
      className="bg-neu shadow-neu-sm border-mistral animate-rise mt-2 rounded-2xl border-t-4 p-4 text-sm"
    >
      <span className="text-mistral block text-xs font-semibold">
        Balance final · {MEDIATOR_NAME} ({PROVIDER_LABEL.mistral})
      </span>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Points title="Acuerdos" items={m.agreements} empty="No llegaron a ningún acuerdo." agree />
        <Points title="Desacuerdos" items={m.disagreements} empty="Sin desacuerdos destacados." />
      </div>
      <p className="mt-3">
        <span className="text-mistral text-[10px] font-bold tracking-widest uppercase">Cuestión abierta · </span>
        <span className="font-medium">{m.openQuestion}</span>
      </p>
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

function ErrorNote({ error, onRetry }: { error: DebateError; onRetry: () => void }) {
  const hint = hintFor(error)
  return (
    <div
      role="alert"
      className="bg-neu shadow-neu-sm border-destructive max-w-[95%] self-center rounded-2xl border-l-4 px-4 py-3 text-sm"
    >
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

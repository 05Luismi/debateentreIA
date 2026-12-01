"use client"

import * as React from "react"

import { NeuInput } from "@/components/neu-input"
import {
  DEBATERS,
  DEBATE_ROUNDS,
  DEBATE_TOTAL_TURNS,
  MEDIATOR,
  roundAt,
  speakerAt,
  trimToLastSentence,
  type DebateTurn,
} from "@/lib/debate"
import { PERSONAS, getPersona, type PersonaId } from "@/lib/personas"
import { cn } from "@/lib/utils"

const personaName = (id: PersonaId) => PERSONAS.find((p) => p.id === id)!.name

const MAX_ATTEMPTS = 3

/** Error que no merece reintento. */
class FatalError extends Error {}

type Status = "idle" | "running" | "done" | "stopped" | "error"

export function Debate() {
  const [input, setInput] = React.useState("")
  const [topic, setTopic] = React.useState("")
  const [turns, setTurns] = React.useState<DebateTurn[]>([])
  const [status, setStatus] = React.useState<Status>("idle")
  const [error, setError] = React.useState("")
  const abortRef = React.useRef<AbortController | null>(null)
  const bottomRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [turns])

  React.useEffect(() => () => abortRef.current?.abort(), [])

  const running = status === "running"

  async function runDebate(newTopic: string) {
    const controller = new AbortController()
    abortRef.current = controller
    setTopic(newTopic)
    setTurns([])
    setError("")
    setStatus("running")

    const done: DebateTurn[] = []

    try {
      for (let i = 0; i < DEBATE_TOTAL_TURNS; i++) {
        const persona = speakerAt(i)
        setTurns([...done, { persona, content: "" }])

        // Cada persona habla a través de su propia IA (Ollama, OpenAI o Mistral).
        // Si la respuesta llega vacía (le pasa a veces a DeepSeek) o falla la conexión, se reintenta.
        let content = ""
        let lastError = ""
        for (let attempt = 0; attempt < MAX_ATTEMPTS && !content.trim(); attempt++) {
          content = ""
          try {
            const res = await fetch(getPersona(persona).endpoint, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ debate: { topic: newTopic, turns: done } }),
              signal: controller.signal,
            })
            if (!res.ok || !res.body) {
              const err = await res.json().catch(() => ({}))
              // Los errores 4xx (petición inválida) no se arreglan reintentando.
              if (res.status < 500) throw new FatalError(err.error ?? `Error ${res.status}`)
              throw new Error(err.error ?? `Error ${res.status}`)
            }

            const reader = res.body.getReader()
            const decoder = new TextDecoder()
            while (true) {
              const { done: finished, value } = await reader.read()
              if (finished) break
              content += decoder.decode(value, { stream: true })
              setTurns([...done, { persona, content }])
            }
          } catch (e) {
            if (controller.signal.aborted || e instanceof FatalError) throw e
            lastError = e instanceof Error ? e.message : String(e)
            content = ""
            setTurns([...done, { persona, content: "" }])
            await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)))
          }
        }
        if (!content.trim()) {
          throw new Error(`${personaName(persona)} no respondió${lastError ? ` (${lastError})` : ""}`)
        }

        done.push({ persona, content: trimToLastSentence(content) })
        setTurns([...done])
      }
      setStatus("done")
    } catch (e) {
      setTurns([...done])
      if (controller.signal.aborted) {
        setStatus("stopped")
      } else {
        setError(e instanceof Error ? e.message : "Error desconocido")
        setStatus("error")
      }
    }
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const text = input.trim()
    if (!text || running) return
    setInput("")
    runDebate(text)
  }

  const speakingId = running && turns.length > 0 ? speakerAt(turns.length - 1) : null

  return (
    <>
      {/* Cabecera: los dos contendientes y la mediadora */}
      <div className="mb-6 flex flex-col gap-3">
        <div className="flex items-center gap-3">
          {DEBATERS.map((id, side) => (
            <React.Fragment key={id}>
              {side === 1 && (
                <span className="text-muted-foreground text-xs font-bold tracking-widest">VS</span>
              )}
              <PersonaCard id={id} speaking={speakingId === id} align={side === 1 ? "right" : "left"} />
            </React.Fragment>
          ))}
        </div>
        <PersonaCard id={MEDIATOR} speaking={speakingId === MEDIATOR} align="center" compact />
      </div>

      {/* Transcripción */}
      <div className="-mx-2 flex flex-1 flex-col gap-4 overflow-y-auto px-2 py-2">
        {!topic && (
          <p className="text-muted-foreground m-auto max-w-xs text-center text-sm">
            Escribe una pregunta u opinión: {personaName(DEBATERS[0])} y {personaName(DEBATERS[1])} la
            debatirán y {personaName(MEDIATOR)} intentará que lleguen a un acuerdo ({DEBATE_ROUNDS} rondas).
          </p>
        )}

        {topic && (
          <div className="bg-neu shadow-neu-inset self-center rounded-2xl px-4 py-3 text-center text-sm">
            <span className="text-muted-foreground block text-xs">Tema del público</span>
            {topic}
          </div>
        )}

        {turns.map((t, i) => {
          const isMediator = t.persona === MEDIATOR
          const round = roundAt(i)
          const isFinal = round === DEBATE_ROUNDS
          const label = isFinal
            ? isMediator
              ? "Balance final"
              : "Opinión final"
            : `Ronda ${round}/${DEBATE_ROUNDS}`
          return (
            <div
              key={i}
              className={cn(
                "bg-neu max-w-[80%] rounded-2xl px-4 py-3 text-sm whitespace-pre-wrap",
                isMediator
                  ? "shadow-neu-inset self-center border-l-2 border-current/20"
                  : "shadow-neu-sm",
                t.persona === DEBATERS[0] && "self-start",
                t.persona === DEBATERS[1] && "self-end"
              )}
            >
              <span className="text-muted-foreground mb-1 block text-xs font-semibold">
                {personaName(t.persona)} · {getPersona(t.persona).provider} · {label}
              </span>
              {t.content || <span className="text-muted-foreground animate-pulse">Pensando…</span>}
            </div>
          )
        })}

        {status === "done" && (
          <p className="text-muted-foreground self-center text-xs">Fin del debate</p>
        )}
        {status === "stopped" && (
          <p className="text-muted-foreground self-center text-xs">Debate detenido</p>
        )}
        {status === "error" && (
          <p className="text-destructive self-center text-xs">⚠️ {error}</p>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Entrada */}
      <form onSubmit={handleSubmit} className="mt-6 flex gap-3">
        <NeuInput
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            running
              ? `Debatiendo… ${Math.min(turns.length, DEBATE_TOTAL_TURNS)}/${DEBATE_TOTAL_TURNS}`
              : "Propón un tema u opinión para debatir..."
          }
          disabled={running}
          autoFocus
        />
        {running && (
          <button
            type="button"
            onClick={() => abortRef.current?.abort()}
            className="bg-neu shadow-neu-sm active:shadow-neu-inset h-12 shrink-0 rounded-2xl px-5 text-sm font-medium transition-shadow"
          >
            Detener
          </button>
        )}
      </form>
    </>
  )
}

function PersonaCard({
  id,
  speaking,
  align,
  compact = false,
}: {
  id: PersonaId
  speaking: boolean
  align: "left" | "right" | "center"
  compact?: boolean
}) {
  const p = getPersona(id)
  return (
    <div
      className={cn(
        "bg-neu rounded-2xl transition-shadow",
        compact ? "self-center px-4 py-2 text-center" : "flex-1 px-4 py-3",
        align === "right" && "text-right",
        speaking ? "shadow-neu-inset" : "shadow-neu-sm"
      )}
    >
      <span className="block text-sm font-semibold">
        {p.name}
        {speaking && <span className="text-muted-foreground animate-pulse"> · hablando</span>}
      </span>
      <span className="text-muted-foreground block text-xs">{p.description}</span>
      <span className="text-muted-foreground/70 block text-[10px] tracking-wide uppercase">
        {p.provider}
      </span>
    </div>
  )
}

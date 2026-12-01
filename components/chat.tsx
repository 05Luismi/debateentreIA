"use client"

import * as React from "react"

import { NeuInput } from "@/components/neu-input"
import type { ChatMessage } from "@/lib/chat-types"
import { DEFAULT_PERSONA, PERSONAS, getPersona, type PersonaId } from "@/lib/personas"
import { cn } from "@/lib/utils"

export function Chat() {
  const [messages, setMessages] = React.useState<ChatMessage[]>([])
  const [input, setInput] = React.useState("")
  const [loading, setLoading] = React.useState(false)
  const [persona, setPersona] = React.useState<PersonaId>(DEFAULT_PERSONA)

  function changePersona(id: PersonaId) {
    if (id === persona || loading) return
    setPersona(id)
    setMessages([]) // cada persona empieza una conversación nueva
  }
  const bottomRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [messages])

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const text = input.trim()
    if (!text || loading) return

    const history: ChatMessage[] = [...messages, { role: "user", content: text }]
    setMessages([...history, { role: "assistant", content: "" }])
    setInput("")
    setLoading(true)

    const appendToLast = (chunk: string) =>
      setMessages((prev) => {
        const next = [...prev]
        const last = next[next.length - 1]
        next[next.length - 1] = { ...last, content: last.content + chunk }
        return next
      })

    try {
      const res = await fetch(getPersona(persona).endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history, persona }),
      })

      if (!res.ok || !res.body) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error ?? `Error ${res.status}`)
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        appendToLast(decoder.decode(value, { stream: true }))
      }
    } catch (error) {
      appendToLast(`⚠️ ${error instanceof Error ? error.message : "Error desconocido"}`)
    } finally {
      setLoading(false)
    }
  }

  const current = PERSONAS.find((p) => p.id === persona)!

  return (
    <>
      <div className="mb-6 flex gap-3">
        {PERSONAS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => changePersona(p.id)}
            disabled={loading}
            aria-pressed={p.id === persona}
            className={cn(
              "bg-neu flex-1 rounded-2xl px-4 py-3 text-left transition-shadow disabled:cursor-not-allowed",
              p.id === persona ? "shadow-neu-inset" : "shadow-neu-sm hover:shadow-neu"
            )}
          >
            <span className="block text-sm font-semibold">{p.name}</span>
            <span className="text-muted-foreground block text-xs">{p.description}</span>
          </button>
        ))}
      </div>

      <div className="-mx-2 flex flex-1 flex-col gap-4 overflow-y-auto px-2 py-2">
        {messages.length === 0 && (
          <p className="text-muted-foreground m-auto text-sm">
            Escribe algo para hablar con {current.name}
          </p>
        )}
        {messages.map((m, i) => (
          <div
            key={i}
            className={cn(
              "bg-neu max-w-[80%] rounded-2xl px-4 py-3 text-sm whitespace-pre-wrap",
              m.role === "user"
                ? "shadow-neu-inset self-end"
                : "shadow-neu-sm self-start"
            )}
          >
            {m.content || <span className="text-muted-foreground animate-pulse">Pensando…</span>}
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      <form onSubmit={handleSubmit} className="mt-6">
        <NeuInput
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={loading ? "Esperando respuesta..." : "Escribe un mensaje..."}
          disabled={loading}
          autoFocus
        />
      </form>
    </>
  )
}

// SOLO SERVIDOR: lógica común de /api/openai y /api/mistral.
// El navegador coordina el debate (porque DeepSeek se llama desde el navegador)
// y pide aquí, turno a turno, las intervenciones que necesitan una API key.
import {
  REPLY_MAX_TOKENS,
  TurnTextStreamer,
  buildTurnMessages,
  makeTurn,
  parseTurnOutput,
  tidyReply,
  toWireTurn,
  validateState,
} from "@/lib/debate"
import {
  DEBATE_TOTAL_TURNS,
  PROVIDER_LABEL,
  roundAt,
  speakerAt,
  type DebateFailure,
  type DebateState,
  type TurnEvent,
} from "@/lib/profiles"
import { ProviderError, log, streamCompletion } from "@/lib/server/providers"

/**
 * Body: { question, profiles: { openai: <perfil>, mistral: <perfil> }, turns: [{ text }, …] }
 * Respuesta: NDJSON en streaming (una línea JSON por evento):
 *   {"tipo":"delta","texto":"…"}  → trozo del texto, para mostrarlo mientras se escribe
 *   {"tipo":"turno","turno":{ modelo, personalidad, texto, expresion, … }} → turno final
 * El modelo devuelve {"texto","expresion"}; el servidor valida la expresión contra el
 * catálogo (si falta o es desconocida, conserva el texto y usa "idle") y añade
 * modelo y personalidad a partir de la configuración.
 * Errores: JSON { ok: false, error: { stage, kind, message } }.
 * (La conclusión la hace DeepSeek, desde el navegador o desde /api/debate.)
 */
export async function handleTurn(
  request: Request,
  provider: "openai" | "mistral"
): Promise<Response> {
  const id = crypto.randomUUID().slice(0, 8)
  const fail = (status: number, error: DebateFailure["error"]) =>
    Response.json({ ok: false, id, error } satisfies DebateFailure, { status })

  const body = await request.json().catch(() => undefined)
  const state = validateState(body)
  if ("error" in state) {
    log(
      id,
      `✗ /api/${provider} · petición rechazada (400) sin llamar a ningún modelo · ${state.error}`
    )
    return fail(400, {
      stage: "validation",
      kind: "invalid_input",
      message: state.error,
    })
  }

  const index = state.turns.length
  const expected = speakerAt(index)
  if (expected !== provider) {
    const message = `El turno ${index + 1} le corresponde a ${PROVIDER_LABEL[expected]}, no a ${PROVIDER_LABEL[provider]}`
    log(id, `✗ /api/${provider} · petición rechazada (400) · ${message}`)
    return fail(400, { stage: "validation", kind: "invalid_input", message })
  }

  // El identificador de perfil que envía el cliente decide las instrucciones del participante.
  const what = `perfil ${state.profiles[provider]}`
  log(
    id,
    `/api/${provider} · turno ${index + 1}/${DEBATE_TOTAL_TURNS} · ronda ${roundAt(index)} · ${what}`
  )

  try {
    const stream = await streamCompletion(provider, buildTurnMessages(state), {
      requestId: id,
      detail: `ronda ${roundAt(index)} · ${what}`,
      signal: request.signal,
      maxTokens: REPLY_MAX_TOKENS,
      json: true,
    })
    return new Response(stream.pipeThrough(turnEvents(state, provider, id)), {
      headers: { "Content-Type": "application/x-ndjson; charset=utf-8" },
    })
  } catch (e) {
    if (e instanceof ProviderError) {
      return fail(e.httpStatus, {
        stage: e.stage,
        kind: e.kind,
        message: e.message,
      })
    }
    if (request.signal.aborted) return new Response(null, { status: 499 })
    console.error(`[debate ${id}] error inesperado`, e)
    return fail(500, {
      stage: "server",
      kind: "internal",
      message: "Error interno del servidor",
    })
  }
}

/** Convierte el texto del modelo en eventos: trozos de "texto" y, al final, el turno validado. */
function turnEvents(
  state: DebateState,
  provider: "openai" | "mistral",
  requestId: string
): TransformStream<Uint8Array, Uint8Array> {
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  const streamer = new TurnTextStreamer()
  const send = (
    controller: TransformStreamDefaultController<Uint8Array>,
    event: TurnEvent
  ) => controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"))

  return new TransformStream({
    transform(chunk, controller) {
      const texto = streamer.feed(decoder.decode(chunk, { stream: true }))
      if (texto) send(controller, { tipo: "delta", texto })
    },
    flush(controller) {
      const out = parseTurnOutput(streamer.raw)
      const index = state.turns.length
      const turn = makeTurn(
        index,
        state.profiles,
        tidyReply(out.texto, PROVIDER_LABEL[provider]),
        out.expresion
      )
      log(
        requestId,
        `turno ${index + 1} · ${provider} · expresion ${out.expresion}${out.valid ? "" : " (falta o no está en el catálogo → idle)"}`
      )
      send(controller, { tipo: "turno", turno: toWireTurn(turn, out.valid) })
    },
  })
}

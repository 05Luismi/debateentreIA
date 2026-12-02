import { validateConfig } from "@/lib/debate"
import {
  DEBATE_ROUNDS,
  type DebateFailure,
  type DebateSuccess,
} from "@/lib/profiles"
import { DebateRunError, runDebate } from "@/lib/server/debate"
import { log } from "@/lib/server/providers"

// Un debate completo encadena 6 intervenciones y la conclusión local de DeepSeek: puede tardar minutos.
// 300 s es el máximo que admite Vercel en el plan Hobby; un valor mayor hace fallar el despliegue.
export const maxDuration = 300

/**
 * POST /api/debate — ejecuta el debate entero en el servidor y devuelve UN JSON.
 * Body: { "question": string, "profiles": { "openai": PerfilId, "mistral": PerfilId } }
 *
 * DeepSeek (la moderadora) se llama desde el servidor (OLLAMA_URL), así que este endpoint funciona
 * en local o si el servidor puede alcanzar Ollama. La interfaz web, en cambio, llama a Ollama desde el navegador.
 */
export async function POST(request: Request) {
  const id = crypto.randomUUID().slice(0, 8)
  const started = Date.now()

  const body = await request.json().catch(() => undefined)
  const cfg = validateConfig(body)
  if ("error" in cfg) {
    // Rechazo antes de contactar con ningún modelo.
    log(
      id,
      `✗ petición rechazada (400) sin llamar a ningún modelo · ${cfg.error}`
    )
    return Response.json(
      {
        ok: false,
        id,
        error: {
          stage: "validation",
          kind: "invalid_input",
          message: cfg.error,
        },
      } satisfies DebateFailure,
      { status: 400 }
    )
  }

  log(
    id,
    `nueva petición · openai=${cfg.profiles.openai} · mistral=${cfg.profiles.mistral} · moderadora=deepseek · rondas=${DEBATE_ROUNDS} · pregunta="${cfg.question.slice(0, 80)}"`
  )

  try {
    const result = await runDebate(cfg, id, request.signal)
    const durationMs = Date.now() - started
    log(
      id,
      `✓ debate completado en ${durationMs} ms (${result.turns.length} turnos + conclusión)`
    )
    return Response.json({
      ok: true,
      id,
      question: cfg.question,
      rounds: DEBATE_ROUNDS,
      ...result,
      durationMs,
    } satisfies DebateSuccess)
  } catch (e) {
    if (e instanceof DebateRunError) {
      const { stage, kind, message, httpStatus } = e.failure
      log(
        id,
        `✗ debate abortado · falla ${stage} (${kind}) → HTTP ${httpStatus}`
      )
      return Response.json(
        {
          ok: false,
          id,
          error: { stage, kind, message },
          turns: e.turns,
        } satisfies DebateFailure,
        { status: httpStatus }
      )
    }
    if (request.signal.aborted) {
      log(id, "petición cancelada por el cliente")
      return new Response(null, { status: 499 })
    }
    console.error(`[debate ${id}] error inesperado`, e)
    return Response.json(
      {
        ok: false,
        id,
        error: {
          stage: "server",
          kind: "internal",
          message: "Error interno del servidor",
        },
      } satisfies DebateFailure,
      { status: 500 }
    )
  }
}

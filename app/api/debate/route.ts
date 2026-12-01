import {
  DEBATE_ROUNDS,
  type DebateEvent,
  type DebateFailure,
  type DebateSuccess,
} from "@/lib/profiles"
import { DebateError, runDebate, validateConfig, type DebateConfig } from "@/lib/server/debate"
import { log } from "@/lib/server/providers"

// Un debate completo encadena unas 15 llamadas a modelos: puede tardar minutos.
// 300 s es el máximo que admite Vercel en el plan Hobby; un valor mayor hace fallar el despliegue.
export const maxDuration = 300

/**
 * POST /api/debate
 * Body: { "question": string, "profiles": { "openai": PerfilId, "mistral": PerfilId } }
 *
 * - Por defecto devuelve UN JSON con todos los turnos y la síntesis (DebateSuccess / DebateFailure).
 * - Con ?stream=1 devuelve NDJSON (un DebateEvent por línea) para ver el debate en directo.
 */
export async function POST(request: Request) {
  const id = crypto.randomUUID().slice(0, 8)
  const started = Date.now()

  const body = await request.json().catch(() => undefined)
  const cfg = validateConfig(body)
  if ("error" in cfg) {
    // Rechazo antes de contactar con ningún modelo.
    log(id, `✗ petición rechazada (400) sin llamar a ningún modelo · ${cfg.error}`)
    return Response.json(
      {
        ok: false,
        id,
        error: { stage: "validation", kind: "invalid_input", message: cfg.error },
      } satisfies DebateFailure,
      { status: 400 }
    )
  }

  log(
    id,
    `nueva petición · openai=${cfg.profiles.openai} · mistral=${cfg.profiles.mistral} · rondas=${DEBATE_ROUNDS} · pregunta="${cfg.question.slice(0, 80)}"`
  )

  const stream = new URL(request.url).searchParams.get("stream") === "1"
  if (stream) return streamDebate(cfg, id, started, request.signal)

  const outcome = await execute(cfg, id, started, request.signal)
  return Response.json(outcome.body, { status: outcome.status })
}

/** Ejecuta el debate y lo traduce a una respuesta JSON (correcta o de error controlado). */
async function execute(
  cfg: DebateConfig,
  id: string,
  started: number,
  signal: AbortSignal,
  onEvent?: (e: DebateEvent) => void
): Promise<{ status: number; body: DebateSuccess | DebateFailure }> {
  try {
    const result = await runDebate(cfg, id, signal, onEvent)
    const durationMs = Date.now() - started
    log(id, `✓ debate completado en ${durationMs} ms (${result.turns.length} turnos + síntesis)`)
    return {
      status: 200,
      body: { ok: true, id, question: cfg.question, rounds: DEBATE_ROUNDS, ...result, durationMs },
    }
  } catch (e) {
    if (e instanceof DebateError) {
      const { stage, kind, message, httpStatus } = e.failure
      log(id, `✗ debate abortado · falla ${stage} (${kind}) → HTTP ${httpStatus}`)
      return { status: httpStatus, body: { ok: false, id, error: { stage, kind, message }, turns: e.turns } }
    }
    if (signal.aborted) {
      log(id, "petición cancelada por el cliente")
      return {
        status: 499,
        body: { ok: false, id, error: { stage: "server", kind: "aborted", message: "Petición cancelada" } },
      }
    }
    // Error no previsto: no se exponen detalles internos al cliente.
    console.error(`[debate ${id}] error inesperado`, e)
    return {
      status: 500,
      body: { ok: false, id, error: { stage: "server", kind: "internal", message: "Error interno del servidor" } },
    }
  }
}

function streamDebate(cfg: DebateConfig, id: string, started: number, signal: AbortSignal): Response {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: DebateEvent) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"))
        } catch {
          // el cliente ya se desconectó
        }
      }
      const outcome = await execute(cfg, id, started, signal, send)
      send(outcome.body.ok ? { type: "done", result: outcome.body } : { type: "error", failure: outcome.body })
      try {
        controller.close()
      } catch {}
    },
  })
  return new Response(body, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-cache" },
  })
}

// SOLO SERVIDOR: ejecuta el debate completo de una vez (endpoint /api/debate, respuesta JSON).
//
// Cada ronda: OpenAI → Mistral, cada uno con la personalidad elegida.
// Al final, Iris (DeepSeek en Ollama) presenta acuerdos, desacuerdos y una cuestión abierta.
import {
  REPLY_MAX_TOKENS,
  SYNTHESIS_SCHEMA,
  buildSynthesisMessages,
  buildTurnMessages,
  makeTurn,
  parseSynthesis,
  parseTurnOutput,
  tidyReply,
  toWireTurn,
  type DebateConfig,
} from "@/lib/debate"
import {
  DEBATERS,
  DEBATE_TOTAL_TURNS,
  MEDIATOR,
  MEDIATOR_NAME,
  PROVIDER_LABEL,
  roundAt,
  speakerAt,
  type DebateState,
  type Moderation,
  type WireTurn,
} from "@/lib/profiles"
import {
  CONFIG,
  ProviderError,
  chatCompletion,
  checkOllama,
  log,
  ollamaJson,
} from "@/lib/server/providers"

export class DebateRunError extends Error {
  constructor(
    readonly failure: ProviderError,
    readonly turns: WireTurn[]
  ) {
    super(failure.message)
  }
}

/** Conclusión de Iris (DeepSeek) en formato JSON. Un reintento si el formato no es válido. */
export async function synthesize(
  state: DebateState,
  requestId: string,
  signal?: AbortSignal
): Promise<Moderation> {
  const messages = buildSynthesisMessages(state)
  for (let attempt = 1; attempt <= 2; attempt++) {
    const text = await ollamaJson(messages, {
      requestId,
      detail: `conclusión de ${MEDIATOR_NAME} (intento ${attempt})`,
      format: SYNTHESIS_SCHEMA,
      signal,
    })
    const parsed = parseSynthesis(text)
    if (parsed) {
      const { expresionValida, ...rest } = parsed
      log(
        requestId,
        `conclusión de deepseek · expresion ${rest.expresion}${expresionValida ? "" : " (falta o no está en el catálogo → idle)"}`
      )
      return {
        provider: MEDIATOR,
        modelo: "deepseek",
        speaker: `${MEDIATOR_NAME} · ${PROVIDER_LABEL[MEDIATOR]}`,
        ...rest,
      }
    }
  }
  throw new ProviderError(
    "ollama",
    "invalid",
    "La conclusión de DeepSeek no tiene acuerdos, desacuerdos y cuestión abierta"
  )
}

export async function runDebate(
  cfg: DebateConfig,
  requestId: string,
  signal?: AbortSignal
) {
  const state: DebateState = { ...cfg, turns: [] }
  const wire: WireTurn[] = []

  try {
    // Si Ollama no está, se avisa antes de gastar llamadas a las APIs de pago.
    await checkOllama(requestId, signal)

    for (let index = 0; index < DEBATE_TOTAL_TURNS; index++) {
      const provider = speakerAt(index)
      const { text } = await chatCompletion(
        provider,
        buildTurnMessages(state),
        {
          requestId,
          detail: `ronda ${roundAt(index)} · perfil ${cfg.profiles[provider]}`,
          signal,
          maxTokens: REPLY_MAX_TOKENS,
          json: true,
        }
      )
      // Texto y expresión los genera el modelo; la expresión se valida contra el catálogo.
      const out = parseTurnOutput(text)
      const turn = makeTurn(
        index,
        cfg.profiles,
        tidyReply(out.texto, PROVIDER_LABEL[provider]),
        out.expresion
      )
      log(
        requestId,
        `turno ${index + 1} · ${provider} · expresion ${out.expresion}${out.valid ? "" : " (falta o no está en el catálogo → idle)"}`
      )
      state.turns.push(turn)
      wire.push(toWireTurn(turn, out.valid))
    }

    const moderation = await synthesize(state, requestId, signal)
    return {
      participants: [
        ...DEBATERS.map((provider) => ({
          provider,
          role: "debater" as const,
          profile: cfg.profiles[provider],
          speaker: PROVIDER_LABEL[provider],
          model: CONFIG[provider].model,
        })),
        {
          provider: MEDIATOR,
          role: "moderator" as const,
          profile: null,
          speaker: MEDIATOR_NAME,
          model: CONFIG.ollama.model,
        },
      ],
      turns: wire,
      moderation,
    }
  } catch (e) {
    if (e instanceof ProviderError) throw new DebateRunError(e, wire)
    throw e
  }
}

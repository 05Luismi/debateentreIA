import { handleTurn } from "@/lib/server/turn-route"

// Un turno del debate a través de la API de OpenAI (participante 1).
// La API key se lee en el servidor y nunca llega al navegador.
export const maxDuration = 60

export async function POST(request: Request) {
  return handleTurn(request, "openai")
}

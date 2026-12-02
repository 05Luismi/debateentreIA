import { handleTurn } from "@/lib/server/turn-route"

// Un turno del debate a través de la API de Mistral (participante 2).
// La API key se lee en el servidor y nunca llega al navegador.
export const maxDuration = 60

export async function POST(request: Request) {
  return handleTurn(request, "mistral")
}

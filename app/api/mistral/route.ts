import { handleTurn } from "@/lib/server/turn-route"

// Un turno del debate a través de la API de Mistral (Iris, la mediadora).
// La API key se lee en el servidor y nunca llega al navegador.
export const maxDuration = 60

export async function POST(request: Request) {
  return handleTurn(request, "mistral")
}

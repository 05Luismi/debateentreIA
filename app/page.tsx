import { existsSync } from "node:fs"
import path from "node:path"

import { Backdrop } from "@/components/backdrop"
import { Debate } from "@/components/debate"

/** Vídeo de fondo opcional: si añades public/bg-loop.mp4 se usa con desenfoque. */
const VIDEO = "bg-loop.mp4"
const video = existsSync(path.join(process.cwd(), "public", VIDEO))
  ? `/${VIDEO}`
  : null

export default function Page() {
  return (
    // En escritorio las dos tarjetas ocupan la pantalla y se desplazan por dentro;
    // en pantallas estrechas se apilan y se desplaza la página.
    <main className="hud-bg relative h-dvh w-full overflow-y-auto p-2 sm:p-4 lg:overflow-hidden lg:p-6">
      <Backdrop video={video} />
      <div aria-hidden className="hud-stars" />
      <Debate />
    </main>
  )
}

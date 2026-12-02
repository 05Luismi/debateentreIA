import { Debate } from "@/components/debate"

export default function Page() {
  return (
    <main className="hud-bg relative flex h-dvh w-full items-center justify-center overflow-hidden p-2 sm:p-6">
      <div aria-hidden className="hud-stars" />
      <section className="hud-panel bg-neu/90 relative flex h-full max-h-[980px] w-full max-w-3xl flex-col overflow-hidden rounded-3xl shadow-neu backdrop-blur-md">
        <Debate />
      </section>
    </main>
  )
}

import { Debate } from "@/components/debate"

export default function Page() {
  return (
    <main className="bg-neu flex h-dvh w-full items-center justify-center overflow-hidden p-3 sm:p-6">
      <section className="bg-neu shadow-neu flex h-full max-h-[920px] w-full max-w-3xl flex-col rounded-3xl p-4 sm:p-6">
        <Debate />
      </section>
    </main>
  )
}

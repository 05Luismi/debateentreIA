import { Debate } from "@/components/debate"

export default function Page() {
  return (
    <main className="bg-neu flex h-screen w-screen items-center justify-center overflow-hidden">
      <section className="bg-neu shadow-neu flex h-[85vh] w-[90vw] max-w-3xl flex-col rounded-3xl p-6">
        <Debate />
      </section>
    </main>
  )
}

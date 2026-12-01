import { Debate } from "@/components/debate"
import { ThemeToggle } from "@/components/theme-toggle"

export default function Page() {
  return (
    <main className="bg-neu min-h-screen w-full px-4 py-8 sm:px-6">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-8">
        <header className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Mesa de debate IA</h1>
            <p className="text-muted-foreground mt-1 text-sm">
              <span className="text-openai font-semibold">OpenAI</span> contra{" "}
              <span className="text-mistral font-semibold">Mistral</span>, moderado por{" "}
              <span className="text-deepseek font-semibold">DeepSeek</span> en local con Ollama.
            </p>
          </div>
          <ThemeToggle />
        </header>
        <Debate />
      </div>
    </main>
  )
}

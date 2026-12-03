import { Geist_Mono, Manrope, Sora } from "next/font/google"

import "./globals.css"
import { ThemeProvider } from "@/components/theme-provider"
import { cn } from "@/lib/utils"

// Texto: Manrope, redondeada y muy legible (va con las formas suaves de los BoopFace).
const sans = Manrope({ subsets: ["latin"], variable: "--font-sans" })

// Títulos, etiquetas y cifras: Sora, geométrica y amable.
const display = Sora({ subsets: ["latin"], variable: "--font-display" })

const fontMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
})

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html
      lang="es"
      suppressHydrationWarning
      className={cn(
        "antialiased",
        fontMono.variable,
        display.variable,
        "font-sans",
        sans.variable
      )}
    >
      <body>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  )
}

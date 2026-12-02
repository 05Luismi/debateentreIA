import type { BoopFace } from "boopface"
import type { DetailedHTMLProps, HTMLAttributes } from "react"

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "boop-face": DetailedHTMLProps<HTMLAttributes<BoopFace>, BoopFace> & {
        class?: string
        size?: number | string
        view?: "2d" | "3d"
        color?: string
        "eye-color"?: string
        skin?: string
        "auto-sleep"?: number | string
        antenna?: "true" | "false"
      }
    }
  }
}

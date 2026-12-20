import type { Config } from "tailwindcss";

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        swiggy: {
          orange: "#FC8019",
          "orange-hover": "#E56D0B",
          "orange-soft": "#FFF4EC"
        },
        savings: {
          green: "#1BA672",
          soft: "#ECFDF5"
        },
        dineout: {
          plum: "#5D1049",
          soft: "#FDF2F8"
        },
        canvas: "#F8F9FA",
        ink: {
          primary: "#1C1C1C",
          secondary: "#535665",
          muted: "#7E808C"
        }
      },
      fontFamily: {
        display: ['"Plus Jakarta Sans"', "Inter", "sans-serif"],
        sans: ["Inter", "system-ui", "sans-serif"],
        mono: ['"JetBrains Mono"', "monospace"]
      }
    }
  },
  plugins: []
} satisfies Config;

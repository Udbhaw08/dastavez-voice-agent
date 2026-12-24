import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./hooks/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        serif: ["var(--font-serif)", "Georgia", "serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
      colors: {
        paper: "#FBF9F4",
        card: "#FFFFFF",
        ink: "#171A1F",
        muted: "#5B6470",
        line: "#E5DFD5",
        accent: "#0F5E4B",
        accentSoft: "#E6F2EE",
        amberSoft: "#FEF3D8",
        amberInk: "#8A5400",
        dangerSoft: "#FDECEC",
        dangerInk: "#9E2A2B",
      },
      boxShadow: {
        paper: "0 1px 2px rgba(23, 26, 31, 0.04), 0 8px 24px -12px rgba(23, 26, 31, 0.08)",
      },
    },
  },
  plugins: [],
};

export default config;

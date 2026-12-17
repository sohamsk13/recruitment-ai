/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // Dark navy surfaces sampled from the reference: ink = surfaces, mist = type.
        ink: {
          950: "#162232", // app canvas
          900: "#1B2434", // card surface
          850: "#202B3E", // raised surface
          800: "#253047", // hover / track
          700: "#263049", // hairline border
          600: "#33405C", // strong border
        },
        mist: { 100: "#F2F5FA", 300: "#D6DCE8", 400: "#A7B0C4", 500: "#8A94AB", 600: "#6E7992" },
        iris: { 400: "#7C8BFF", 500: "#4A52D0", 600: "#5A62E0" },
        night: { 950: "#131B29", 900: "#131B29", 850: "#1B2434", 800: "#253047", 700: "#2A3550", 600: "#8A94AB" },
        jade: { 400: "#82E4A9", 500: "#5BD394" },
        teal: { 400: "#82E4A9", 500: "#5BD394" },
        amber: { 400: "#F2B75E" },
        rose: { 400: "#F27D7D" },
        node: { green: "#82E4A9", blue: "#4C8DFF", violet: "#B373FB", red: "#F27D7D", amber: "#F2B75E" },
        series: { 1: "#B373FB", 2: "#7C8BFF", 3: "#4C8DFF", 4: "#82E4A9", track: "#333E58" },
        mint: { DEFAULT: "#82E4A9", ink: "#0E3B27" },
      },
      fontFamily: {
        sans: ["Inter Variable", "Inter", "system-ui", "sans-serif"],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      fontSize: {
        "2xs": ["11px", "15px"],
        "3xs": ["10.5px", "14px"],
        title: ["28px", "34px"],
        metric: ["30px", "34px"],
      },
      borderRadius: { card: "16px", tile: "12px", control: "10px" },
      boxShadow: {
        panel: "0 1px 0 rgba(255,255,255,0.03) inset, 0 8px 24px rgba(5,9,17,0.35)",
        pop: "0 16px 40px rgba(5,9,17,0.5)",
      },
    },
  },
  plugins: [],
};

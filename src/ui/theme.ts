import { createTheme } from "@mui/material/styles";

const display = "'Bricolage Grotesque Variable', system-ui, sans-serif";

/** The scrolling chart is dark in both colour schemes, like a stage. */
export const STAGE = {
  back: "#171a36", ink: "#f1f2fb", soft: "#9a9fc6", line: "#2c3160", bar: "#5a61a3",
  block: "#2c3160", blockNow: "#4d55c4", now: "#ffb84d", good: "#5fdc97", bad: "#ff8177",
};

// Green and red are kept for right and wrong, so the brand uses neither.
export const theme = createTheme({
  cssVariables: { colorSchemeSelector: "media" },
  colorSchemes: {
    light: { palette: { primary: { main: "#3f46a8" }, success: { main: "#14804a" }, error: { main: "#c22f27" }, background: { default: "#eff0f8", paper: "#ffffff" }, text: { primary: "#1b1e3d", secondary: "#555a80" } } },
    dark: { palette: { primary: { main: "#ffb84d" }, success: { main: "#5fdc97" }, error: { main: "#ff8177" }, background: { default: "#0f1124", paper: "#191c38" }, text: { primary: "#f1f2fb", secondary: "#a9aed2" }, divider: "#2f3460" } },
  },
  shape: { borderRadius: 14 },
  typography: {
    fontFamily: "Roboto, system-ui, 'Segoe UI', sans-serif",
    h1: { fontFamily: display, fontSize: "1.45rem", fontWeight: 700 },
    h2: { fontFamily: display, fontSize: "1.1rem", fontWeight: 700 },
    h3: { fontFamily: display, fontSize: "1.9rem", fontWeight: 700, letterSpacing: "-0.01em", lineHeight: 1.1 },
    button: { textTransform: "none", fontWeight: 600 },
  },
  components: {
    MuiButton: { defaultProps: { disableElevation: true }, styleOverrides: { root: { borderRadius: 999 }, sizeLarge: { paddingInline: 24 } } },
    MuiToggleButton: { styleOverrides: { root: { textTransform: "none" } } },
    MuiFab: { styleOverrides: { root: { boxShadow: "none" } } },
    MuiDialog: { styleOverrides: { paper: { backgroundImage: "none" } } },
    MuiDrawer: { styleOverrides: { paper: { backgroundImage: "none" } } },
  },
});

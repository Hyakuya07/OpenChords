import { createTheme } from "@mui/material/styles";

export const theme = createTheme({
  cssVariables: { colorSchemeSelector: "media" },
  colorSchemes: {
    light: { palette: { primary: { main: "#1d6b4f" }, success: { main: "#14804a" }, error: { main: "#c22f27" }, background: { default: "#f3f5f1", paper: "#ffffff" } } },
    dark: { palette: { primary: { main: "#6fcba4" }, success: { main: "#58d68d" }, error: { main: "#ff7b6e" }, background: { default: "#101613", paper: "#19211d" } } },
  },
  shape: { borderRadius: 10 },
  typography: {
    fontFamily: "Roboto, system-ui, 'Segoe UI', sans-serif",
    h1: { fontSize: "1.5rem", fontWeight: 700 }, h2: { fontSize: "1rem", fontWeight: 700 }, button: { textTransform: "none", fontWeight: 600 },
  },
  components: {
    MuiButton: { defaultProps: { disableElevation: true } },
    MuiToggleButton: { styleOverrides: { root: { textTransform: "none" } } },
  },
});

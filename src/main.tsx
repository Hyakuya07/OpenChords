import "@fontsource-variable/bricolage-grotesque";
import { createRoot } from "react-dom/client";
import { App } from "./ui/App";
import { start } from "./library";

void start();
createRoot(document.getElementById("root")!).render(<App />);

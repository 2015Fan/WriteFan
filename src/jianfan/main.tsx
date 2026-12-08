import ReactDOM from "react-dom/client";
import { App } from "./app";
import "./styles.css";
import "./theme.css";
import "./refine.css";

const root = document.getElementById("root");
if (root) ReactDOM.createRoot(root).render(<App />);

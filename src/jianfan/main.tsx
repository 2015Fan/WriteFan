import ReactDOM from "react-dom/client";
import { App } from "./app";
import "./styles.css";
import "./theme.css";
import "./refine.css";

const savedTheme = localStorage.getItem("jianfan.theme");
document.documentElement.dataset.jfTheme =
  savedTheme === "star" || savedTheme === "ink" ? savedTheme : savedTheme === "warm" ? "ink" : "night";

const root = document.getElementById("root");
if (root) ReactDOM.createRoot(root).render(<App />);

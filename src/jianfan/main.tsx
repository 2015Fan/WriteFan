import ReactDOM from "react-dom/client";
import { App } from "./app";
import "./styles.css";
import "./theme.css";
import "./refine.css";

const savedTheme = localStorage.getItem("jianfan.theme");
if (savedTheme === "night" || savedTheme === "warm") {
  document.documentElement.dataset.jfTheme = savedTheme;
}

const root = document.getElementById("root");
if (root) ReactDOM.createRoot(root).render(<App />);

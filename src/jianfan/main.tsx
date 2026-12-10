import ReactDOM from "react-dom/client";
import { App } from "./app";
import "./styles.css";
import "./theme.css";
import "./refine.css";
import "./sujian.css";

/* 首帧就把主题写到 <html> 上，避免先闪一下别的纸色。 */
const savedTheme = localStorage.getItem("jianfan.theme");
const knownThemes = new Set(["sujian", "moyan", "night", "star", "ink"]);
document.documentElement.dataset.jfTheme =
  savedTheme && knownThemes.has(savedTheme) ? savedTheme : savedTheme === "warm" ? "ink" : "sujian";

const root = document.getElementById("root");
if (root) ReactDOM.createRoot(root).render(<App />);

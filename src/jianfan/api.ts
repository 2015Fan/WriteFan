import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export type Protocol = "openai" | "anthropic";

export interface Connection {
  id: string;
  name: string;
  protocol: Protocol;
  baseUrl: string;
  model: string;
  proxy: string;
}

export interface StoreView {
  connections: Connection[];
  activeId: string;
  promptTokens: number;
  completionTokens: number;
}

export interface ConnectionInput {
  id?: string;
  name: string;
  protocol: Protocol;
  baseUrl: string;
  model: string;
  proxy: string;
  apiKey?: string;
}

export interface TestStep {
  name: string;
  ok: boolean;
  detail: string;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/* ------------------------------------------------------------------ 预览用假数据 */

const MOCK_STORE: StoreView = {
  connections: [
    {
      id: "c_demo",
      name: "DeepSeek",
      protocol: "openai",
      baseUrl: "https://api.deepseek.com/v1",
      model: "deepseek-chat",
      proxy: "",
    },
  ],
  activeId: "c_demo",
  promptTokens: 0,
  completionTokens: 3120,
};

const MOCK_TEXT = `秋天的风是从屋檐上下来的。

它先掠过瓦片，把一夜的凉意抖落，再顺着窗棂往里探。屋里的人还在睡，桌上的稿纸压着一支笔，纸角被风掀起一点，又落回去，像谁轻轻叹了口气。

巷口的银杏最先知道。叶子先是边缘泛黄，过两三天，整棵树就亮起来了。阳光穿过的时候，地上是一片碎金。卖早点的推着车经过，车轮碾过落叶，发出干脆的声响。

午后最适合坐着。泡一杯茶，看它慢慢凉下去；翻两页书，看到一半就走神。秋天不催人，它只是把时间拉长，让每一件事都显得不那么急。

傍晚来得早。天色从灰蓝转成橙，再沉下去。有人收衣服，有人关窗，有人在楼下喊孩子回家吃饭。这些声音叠在一起，就是一天的结尾。

秋天其实很短。短到你还没来得及把薄外套找出来，风就已经带着冬天的意思了。但它每年都来，安静、准时，像一个不太说话的老朋友。`;

/** 预览里按大纲小节各写各的，避免每节都重复整篇。 */
const MOCK_PARAS = [
  `秋天的风是从屋檐上下来的。

它先掠过瓦片，把一夜的凉意抖落，再顺着窗棂往里探。屋里的人还在睡，桌上的稿纸压着一支笔，纸角被风掀起一点，又落回去，像谁轻轻叹了口气。`,
  `巷口的银杏最先知道。

叶子先是边缘泛黄，过两三天，整棵树就亮起来了。阳光穿过的时候，地上是一片碎金。卖早点的推着车经过，车轮碾过落叶，发出干脆的声响。`,
  `午后最适合坐着。

泡一杯茶，看它慢慢凉下去；翻两页书，看到一半就走神。秋天不催人，它只是把时间拉长，让每一件事都显得不那么急。`,
  `傍晚来得早。

天色从灰蓝转成橙，再沉下去。有人收衣服，有人关窗，有人在楼下喊孩子回家吃饭。这些声音叠在一起，就是一天的结尾。`,
  `秋天其实很短。

短到你还没来得及把薄外套找出来，风就已经带着冬天的意思了。但它每年都来，安静、准时，像一个不太说话的老朋友。`,
];

/* ------------------------------------------------------------------ 连接 */

export async function loadStore(): Promise<StoreView> {
  if (!isTauri) return MOCK_STORE;
  return invoke<StoreView>("jf_connections");
}

export async function saveConnection(input: ConnectionInput): Promise<StoreView> {
  if (!isTauri) {
    const id = input.id || `c_${Math.random().toString(36).slice(2, 8)}`;
    const next: Connection = {
      id,
      name: input.name,
      protocol: input.protocol,
      baseUrl: input.baseUrl,
      model: input.model,
      proxy: input.proxy,
    };
    const others = MOCK_STORE.connections.filter((c) => c.id !== id);
    MOCK_STORE.connections = [...others, next];
    MOCK_STORE.activeId = MOCK_STORE.activeId || id;
    return { ...MOCK_STORE };
  }
  return invoke<StoreView>("jf_save_connection", { input });
}

export async function deleteConnection(id: string): Promise<StoreView> {
  if (!isTauri) {
    MOCK_STORE.connections = MOCK_STORE.connections.filter((c) => c.id !== id);
    if (MOCK_STORE.activeId === id) MOCK_STORE.activeId = MOCK_STORE.connections[0]?.id ?? "";
    return { ...MOCK_STORE };
  }
  return invoke<StoreView>("jf_delete_connection", { id });
}

export async function setActive(id: string): Promise<void> {
  if (!isTauri) {
    MOCK_STORE.activeId = id;
    return;
  }
  await invoke("jf_set_active", { id });
}

export async function hasKey(id: string): Promise<boolean> {
  if (!isTauri) return true;
  return invoke<boolean>("jf_has_key", { id });
}

export async function listModels(id: string): Promise<string[]> {
  if (!isTauri) return ["deepseek-chat", "deepseek-reasoner", "gpt-4o-mini", "claude-sonnet-4-5"];
  return invoke<string[]>("jf_list_models", { id });
}

export async function testConnection(id: string): Promise<TestStep[]> {
  if (!isTauri) {
    await new Promise((r) => setTimeout(r, 600));
    return [
      { name: "对话", ok: true, detail: "模型已响应（预览模式）" },
      { name: "工具调用", ok: true, detail: "支持结构化生成（预览模式）" },
    ];
  }
  return invoke<TestStep[]>("jf_test_connection", { id });
}

/* ------------------------------------------------------------------ 对话 */

interface ChatOptions {
  connId: string | null;
  messages: ChatMessage[];
  onDelta: (text: string) => void;
  onDone: (info: { tokens: number }) => void;
  onError: (message: string) => void;
}

export async function chat(options: ChatOptions): Promise<() => void> {
  const streamId = `s_${Math.random().toString(36).slice(2, 10)}`;

  if (!isTauri) {
    let i = 0;
    const all = options.messages.map((m) => m.content).join("\n");
    const sec = all.match(/现在只写第 (\d+)\/(\d+) 节/);
    const text = sec
      ? MOCK_PARAS[Math.min(Number(sec[1]) - 1, MOCK_PARAS.length - 1)]
      : MOCK_TEXT;
    const timer = setInterval(() => {
      const step = 6 + Math.floor(Math.random() * 8);
      const piece = text.slice(i, i + step);
      i += step;
      if (piece) options.onDelta(piece);
      if (i >= text.length) {
        clearInterval(timer);
        options.onDone({ tokens: Math.round(text.length * 0.7) });
      }
    }, 36);
    return () => clearInterval(timer);
  }

  const unlisten = await Promise.all([
    listen<{ streamId: string; text: string }>("jf://delta", (event) => {
      if (event.payload.streamId === streamId) options.onDelta(event.payload.text);
    }),
    listen<{ streamId: string; tokens: number }>("jf://done", (event) => {
      if (event.payload.streamId === streamId) options.onDone({ tokens: event.payload.tokens });
    }),
    listen<{ streamId: string; message: string }>("jf://error", (event) => {
      if (event.payload.streamId === streamId) options.onError(event.payload.message);
    }),
  ]);

  invoke("jf_chat", {
    connId: options.connId,
    messages: options.messages,
    streamId,
  }).catch((error: unknown) => options.onError(String(error)));

  return () => {
    void invoke("jf_cancel", { streamId });
    for (const off of unlisten) off();
  };
}

/* ------------------------------------------------------------------ 导出 */

export async function saveText(path: string, text: string): Promise<string> {
  if (!isTauri) return path;
  return invoke<string>("jf_save_text", { path, text });
}

export async function documentsDir(): Promise<string> {
  if (!isTauri) return "C:\\Users\\Fan\\Documents\\笺帆\\灵感";
  return invoke<string>("jf_documents_dir");
}

export async function creativeDir(): Promise<string> {
  if (!isTauri) return "C:\\Users\\Fan\\Documents\\笺帆\\创作";
  return invoke<string>("jf_creative_dir");
}

/* ------------------------------------------------------------------ M1：补全与文稿 */

export interface CompleteOut {
  text: string;
  promptTokens: number;
  completionTokens: number;
}

/** 非流式补全，理解/提问/大纲/标疑用。 */
export async function complete(
  connId: string | null,
  messages: ChatMessage[],
  maxTokens = 2048,
): Promise<CompleteOut> {
  if (!isTauri) {
    await new Promise((r) => setTimeout(r, 500));
    const all = messages.map((m) => m.content).join("\n");
    let text = MOCK_JSON;
    if (all.includes("需要改写的选中文字")) {
      const picked = all.match(/"""([\s\S]*?)"""/);
      const sel = (picked?.[1] ?? "这一段").trim();
      text = `${sel}\n\n风过后，屋里屋外都静了一瞬，像谁把呼吸放轻了。`;
    } else if (all.includes("sections")) {
      text = JSON.stringify({
        sections: [
          { title: "风从屋檐下来", words: 800 },
          { title: "巷口的银杏", words: 900 },
          { title: "午后的茶", words: 800 },
          { title: "傍晚的声音", words: 900 },
          { title: "秋天很短", words: 700 },
        ],
      });
    } else if (all.includes("JSON 数组") && all.includes("问")) {
      text = JSON.stringify([
        { q: "这篇写给谁看？", hint: "决定语气", options: ["自己", "公众号读者", "朋友"] },
        { q: "你最想写秋天的哪个时刻？", hint: "决定结构", options: ["清晨", "午后", "傍晚"] },
        { q: "结尾要不要落到人身上？", hint: "决定收束", options: ["落到人", "只写景"] },
      ]);
    } else if (all.includes("核实")) {
      text = JSON.stringify([
        { quote: "卖早点的推着车经过", reason: "确认这种摊子是否还存在" },
      ]);
    }
    return { text, promptTokens: 0, completionTokens: 120 };
  }
  return invoke<CompleteOut>("jf_complete", { connId, messages, maxTokens });
}

export interface DocEntry {
  name: string;
  path: string;
  words: number;
  updated: number;
}

export async function listDocs(dir: string | null): Promise<DocEntry[]> {
  if (!isTauri) return [];
  return invoke<DocEntry[]>("jf_list_docs", { dir });
}

export async function readDoc(path: string): Promise<string> {
  return invoke<string>("jf_read_doc", { path });
}

export async function saveDoc(dir: string | null, title: string, markdown: string): Promise<string> {
  if (!isTauri) return `${dir ?? "文档\\笺帆\\灵感"}\\${title}.md`;
  return invoke<string>("jf_save_doc", { dir, title, markdown });
}

/** 第一次把稿子存成文件：同名就自动加序号，避免覆盖旧稿。 */
export async function saveNewText(path: string, text: string): Promise<string> {
  if (!isTauri) return path;
  return invoke<string>("jf_save_new_text", { path, text });
}

export async function saveTemp(dir: string | null, title: string, markdown: string): Promise<string> {
  if (!isTauri) return "";
  return invoke<string>("jf_save_temp", { dir, title, markdown });
}

/** 保存成稿后清掉对应的临时稿；只接受 `.draft-*.md`。 */
export async function discardTemp(path: string): Promise<void> {
  if (!isTauri || !path) return;
  await invoke<void>("jf_discard_temp", { path });
}

export async function exportTxt(dir: string | null, title: string, markdown: string): Promise<string> {
  if (!isTauri) return `${dir ?? ""}\\笺帆导出\\${title}.txt`;
  return invoke<string>("jf_export_txt", { dir, title, markdown });
}

export async function pickFolder(): Promise<string | null> {
  if (!isTauri) return "C:\\Users\\Fan\\Documents\\我的写作";
  return invoke<string | null>("jf_pick_folder");
}

/** 创作模式里选一篇已有的 txt / md。 */
export async function pickTextFile(): Promise<string | null> {
  if (!isTauri) return null;
  return invoke<string | null>("jf_pick_text_file");
}

/** 新建文稿前选保存位置；只接受 .txt。 */
export async function pickNewTextPath(name: string, dir: string | null): Promise<string | null> {
  if (!isTauri) return `${dir ?? ""}\\${name}`;
  return invoke<string | null>("jf_pick_new_text_path", { name, dir });
}

/** 只在文件不存在时创建，避免误覆盖旧稿。 */
export async function createTextFile(path: string): Promise<void> {
  if (!isTauri) return;
  await invoke("create_text_file", { path, contents: "" });
}

/* ------------------------------------------------------------------ 预览用假 JSON */

const MOCK_JSON = `{"title":"秋天傍晚的光","genre":"散文","targetWords":5000,"assumptions":["写的是北方小城的秋天","作者是观察者而不是游客","结尾不抒情"],"summary":"用一天的时间写秋天的到来"}`;



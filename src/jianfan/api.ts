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
    const timer = setInterval(() => {
      const step = 6 + Math.floor(Math.random() * 8);
      const piece = MOCK_TEXT.slice(i, i + step);
      i += step;
      if (piece) options.onDelta(piece);
      if (i >= MOCK_TEXT.length) {
        clearInterval(timer);
        options.onDone({ tokens: Math.round(MOCK_TEXT.length * 0.7) });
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

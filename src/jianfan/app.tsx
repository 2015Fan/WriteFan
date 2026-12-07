import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  chat,
  deleteConnection,
  documentsDir,
  hasKey,
  listModels,
  loadStore,
  saveConnection,
  saveText,
  setActive,
  testConnection,
  type ChatMessage,
  type Connection,
  type ConnectionInput,
  type StoreView,
  type TestStep,
} from "./api";

type Mode = "inspire" | "studio";
type Phase = "idle" | "writing" | "done";

interface Bubble {
  id: number;
  role: "user" | "assistant";
  content: string;
}

const SYSTEM_PROMPT =
  "你是中文写作助手。用户给你一个主题或想法，你直接写出成稿：不要寒暄，不要解释写作过程，不要列提纲，直接给正文。默认写 2500 字左右；用户指定了字数就按要求写。用小标题分段，语言自然，不要堆砌形容词。";

export function App() {
  const [mode, setMode] = useState<Mode>("inspire");
  const [store, setStore] = useState<StoreView>({
    connections: [],
    activeId: "",
    promptTokens: 0,
    completionTokens: 0,
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [input, setInput] = useState("");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [toast, setToast] = useState<{ text: string; kind: "ok" | "error" } | null>(null);
  const cancelRef = useRef<(() => void) | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    void loadStore().then(setStore).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3600);
    return () => clearTimeout(timer);
  }, [toast]);

  const active = useMemo(
    () => store.connections.find((c) => c.id === store.activeId) ?? null,
    [store],
  );

  const submit = useCallback(async () => {
    const text = input.trim();
    if (!text || busy) return;
    if (!active) {
      setSettingsOpen(true);
      setToast({ text: "先在设置里添加一条连接", kind: "error" });
      return;
    }
    const userBubble: Bubble = { id: Date.now(), role: "user", content: text };
    setBubbles((prev) => [...prev, userBubble]);
    setInput("");
    setDraft("");
    setPhase("writing");
    setBusy(true);

    const messages: ChatMessage[] = [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: text },
    ];
    let buffer = "";
    try {
      const cancel = await chat({
        connId: active.id,
        messages,
        onDelta: (piece) => {
          buffer += piece;
          setDraft(buffer);
        },
        onDone: () => {
          setBubbles((prev) => [
            ...prev,
            {
              id: Date.now() + 1,
              role: "assistant",
              content: `写完了，共 ${buffer.replace(/\s/g, "").length} 字。`,
            },
          ]);
          setPhase("done");
          setBusy(false);
          cancelRef.current = null;
        },
        onError: (message) => {
          setBubbles((prev) => [
            ...prev,
            { id: Date.now() + 2, role: "assistant", content: `生成失败：${message}` },
          ]);
          setPhase(draft ? "done" : "idle");
          setBusy(false);
          cancelRef.current = null;
        },
      });
      cancelRef.current = cancel;
    } catch (error) {
      setToast({ text: String(error), kind: "error" });
      setBusy(false);
      setPhase("idle");
    }
  }, [active, busy, input, draft]);

  const stop = () => {
    cancelRef.current?.();
    cancelRef.current = null;
    setBusy(false);
    setPhase(draft ? "done" : "idle");
  };

  const exportDraft = async () => {
    if (!draft.trim()) return;
    const firstLine = draft.split("\n").find((line) => line.trim()) ?? "未命名";
    const title = firstLine.replace(/^#+\s*/, "").slice(0, 40);
    const stamp = new Date();
    const date = `${stamp.getFullYear()}-${String(stamp.getMonth() + 1).padStart(2, "0")}-${String(
      stamp.getDate(),
    ).padStart(2, "0")}`;
    const dir = await documentsDir();
    const path = `${dir}\\${date} ${title.replace(/[\\/:*?"<>|]/g, "_")}.md`;
    await saveText(path, draft);
    setToast({ text: `已导出到 ${path}`, kind: "ok" });
  };

  return (
    <div className="jf-app">
      <header className="jf-top">
        <div className="jf-brand">
          <Logo />
          <span className="jf-brand-name">笺帆</span>
          <span className="jf-brand-en">Verse Wind</span>
        </div>
        <ModeSwitch mode={mode} onChange={setMode} />
        <div className="jf-top-right">
          <button
            className="jf-status"
            type="button"
            onClick={() => setSettingsOpen(true)}
            title={active ? `${active.name} · ${active.model}` : "未配置连接"}
          >
            <span className={`jf-dot ${active ? "jf-dot-on" : ""}`} />
            <span className="jf-status-text">{active ? active.model : "未连接"}</span>
          </button>
          <button className="jf-icon-btn" type="button" onClick={() => setSettingsOpen(true)} title="设置">
            <GearIcon />
          </button>
        </div>
      </header>

      <div className="jf-body">
        <aside className="jf-side">
          <div className="jf-side-head">
            <span>{mode === "inspire" ? "文稿" : "文件"}</span>
            <div className="jf-side-actions">
              <button className="jf-icon-btn" type="button" title="新建" onClick={() => setMode("inspire")}>
                <PlusIcon />
              </button>
              <button
                className="jf-icon-btn"
                type="button"
                title="打开文件夹（M2）"
                onClick={() => setToast({ text: "打开工作区在 M2 实现", kind: "error" })}
              >
                <FolderIcon />
              </button>
            </div>
          </div>
          <div className="jf-side-list">
            {bubbles.length === 0 ? (
              <p className="jf-side-empty">写下第一篇，文稿会出现在这里。</p>
            ) : (
              <div className="jf-side-item jf-side-item-active">
                <span className="jf-side-item-title">
                  {(bubbles.find((b) => b.role === "user")?.content ?? "未命名").slice(0, 18)}
                </span>
                <span className="jf-side-item-meta">{draft.replace(/\s/g, "").length} 字</span>
              </div>
            )}
          </div>
          <div className="jf-side-foot">本地 · 未同步</div>
        </aside>

        <main className="jf-main">
          <div className="jf-pane" key={mode}>
            {mode === "inspire" ? (
              <InspirePane
                bubbles={bubbles}
                busy={busy}
                phase={phase}
                input={input}
                setInput={setInput}
                onSubmit={submit}
                onStop={stop}
                inputRef={inputRef}
              />
            ) : (
              <StudioPane />
            )}
          </div>
        </main>

        <aside className="jf-right">
          {mode === "inspire" ? (
            <Workbench draft={draft} busy={busy} phase={phase} onExport={exportDraft} />
          ) : (
            <div className="jf-panel">
              <div className="jf-panel-head">AI</div>
              <div className="jf-panel-empty">打开一篇文稿后，选中文字就能改写。</div>
            </div>
          )}
        </aside>
      </div>

      {settingsOpen ? (
        <SettingsDialog
          store={store}
          onClose={() => setSettingsOpen(false)}
          onChanged={(next) => {
            setStore(next);
          }}
          notify={setToast}
        />
      ) : null}

      {toast ? <div className={`jf-toast jf-toast-${toast.kind}`}>{toast.text}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ 灵感 */

function InspirePane(props: {
  bubbles: Bubble[];
  busy: boolean;
  phase: Phase;
  input: string;
  setInput: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const { bubbles, busy, phase, input, setInput, onSubmit, onStop, inputRef } = props;

  if (bubbles.length === 0 && phase === "idle") {
    return (
      <div className="jf-hero">
        <h1>你想写点什么？</h1>
        <p className="jf-hero-sub">给一个主题、一句想法，或者半篇没写完的稿子。</p>
        <div className="jf-hero-box">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                onSubmit();
              }
            }}
            placeholder="例如：写一篇关于秋天的散文"
            rows={3}
            autoFocus
          />
          <div className="jf-hero-foot">
            <span className="jf-kbd">Ctrl + Enter</span>
            <button className="jf-primary" type="button" onClick={onSubmit} disabled={!input.trim()}>
              开始写
            </button>
          </div>
        </div>
        <div className="jf-examples">
          {["写一篇关于秋天的散文", "写一段产品发布会的开场白", "帮我写一封辞职邮件"].map((text) => (
            <button key={text} type="button" className="jf-example" onClick={() => setInput(text)}>
              {text}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="jf-chat">
      <div className="jf-chat-list">
        {bubbles.map((bubble) => (
          <div key={bubble.id} className={`jf-msg jf-msg-${bubble.role}`}>
            <div className="jf-msg-role">{bubble.role === "user" ? "你" : "笺帆"}</div>
            <div className="jf-msg-body">{bubble.content}</div>
          </div>
        ))}
        {busy ? (
          <div className="jf-msg jf-msg-assistant">
            <div className="jf-msg-role">笺帆</div>
            <div className="jf-msg-body jf-thinking">正在写 · 正文出现在右侧</div>
          </div>
        ) : null}
      </div>
      <div className="jf-composer">
        <textarea
          ref={inputRef}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              onSubmit();
            }
          }}
          placeholder={busy ? "正在生成…" : "继续说，或者换个主题"}
          rows={2}
          disabled={busy}
        />
        <div className="jf-composer-foot">
          <span className="jf-kbd">Ctrl + Enter</span>
          {busy ? (
            <button className="jf-ghost" type="button" onClick={onStop}>
              停止
            </button>
          ) : (
            <button className="jf-primary" type="button" onClick={onSubmit} disabled={!input.trim()}>
              发送
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Workbench(props: {
  draft: string;
  busy: boolean;
  phase: Phase;
  onExport: () => void;
}) {
  const { draft, busy, phase, onExport } = props;
  const chars = draft.replace(/\s/g, "").length;
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
  }, [draft]);

  return (
    <div className="jf-panel">
      <div className="jf-panel-head">
        <span>成稿</span>
        <span className="jf-panel-meta">
          {chars} 字{busy ? " · 生成中" : ""}
        </span>
      </div>
      {draft ? (
        <>
          <div className="jf-draft" ref={boxRef}>
            {draft}
            {busy ? <span className="jf-caret" /> : null}
          </div>
          <div className="jf-panel-foot">
            <button className="jf-ghost" type="button" onClick={onExport}>
              导出文档
            </button>
            <button
              className="jf-ghost"
              type="button"
              disabled={busy || phase !== "done"}
              onClick={() => undefined}
              title="M1 实现"
            >
              转入创作
            </button>
          </div>
        </>
      ) : (
        <div className="jf-panel-empty">写出来的正文会出现在这里。</div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ 创作 */

function StudioPane() {
  return (
    <div className="jf-studio-empty">
      <div className="jf-studio-card">
        <h2>打开一个文件夹开始</h2>
        <p>左边会变成文件树。选中一段文字，就能扩写、缩写、润色、重写。</p>
        <button className="jf-primary" type="button" disabled title="M2 实现">
          选择工作区
        </button>
        <span className="jf-muted">M2 开放</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ 设置 */

function SettingsDialog(props: {
  store: StoreView;
  onClose: () => void;
  onChanged: (store: StoreView) => void;
  notify: (toast: { text: string; kind: "ok" | "error" }) => void;
}) {
  const { store, onClose, onChanged, notify } = props;
  const [tab, setTab] = useState<"connections" | "style" | "layout" | "about">("connections");
  const [selected, setSelected] = useState<string | null>(store.activeId || store.connections[0]?.id || null);
  const [form, setForm] = useState<ConnectionInput>(() => blank());
  const [keyFilled, setKeyFilled] = useState(false);
  const [steps, setSteps] = useState<TestStep[] | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  function blank(): ConnectionInput {
    return { name: "", protocol: "openai", baseUrl: "", model: "", proxy: "", apiKey: "" };
  }

  const pick = (conn: Connection) => {
    setSelected(conn.id);
    setForm({ ...conn, apiKey: "" });
    setSteps(null);
    setModels([]);
    void hasKey(conn.id).then(setKeyFilled);
  };

  useEffect(() => {
    const first = store.connections.find((c) => c.id === selected);
    if (first) pick(first);
    else setSelected(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async () => {
    if (!form.name.trim() || !form.baseUrl.trim() || !form.model.trim()) {
      notify({ text: "名称、地址、模型都要填", kind: "error" });
      return;
    }
    setBusy(true);
    try {
      const next = await saveConnection({ ...form, id: selected ?? undefined });
      onChanged(next);
      const saved = next.connections.find((c) => c.name === form.name && c.baseUrl === form.baseUrl);
      if (saved) setSelected(saved.id);
      setKeyFilled(Boolean(form.apiKey) || keyFilled);
      notify({ text: "已保存", kind: "ok" });
    } catch (error) {
      notify({ text: String(error), kind: "error" });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!selected) return;
    const next = await deleteConnection(selected);
    onChanged(next);
    setForm(blank());
    setSelected(null);
    notify({ text: "已删除", kind: "ok" });
  };

  const test = async () => {
    if (!selected) {
      notify({ text: "先保存这条连接", kind: "error" });
      return;
    }
    setBusy(true);
    setSteps(null);
    try {
      setSteps(await testConnection(selected));
    } catch (error) {
      notify({ text: String(error), kind: "error" });
    } finally {
      setBusy(false);
    }
  };

  const fetchModels = async () => {
    if (!selected) {
      notify({ text: "先保存这条连接", kind: "error" });
      return;
    }
    setBusy(true);
    try {
      setModels(await listModels(selected));
    } catch (error) {
      notify({ text: String(error), kind: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="jf-modal-mask" onMouseDown={onClose}>
      <div className="jf-modal" onMouseDown={(event) => event.stopPropagation()}>
        <div className="jf-modal-head">
          <span>设置</span>
          <button className="jf-icon-btn" type="button" onClick={onClose} title="关闭">
            <CloseIcon />
          </button>
        </div>
        <div className="jf-settings">
          <nav className="jf-settings-nav">
            {[
              ["connections", "连接"],
              ["style", "风格库"],
              ["layout", "排版"],
              ["about", "关于"],
            ].map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={tab === key ? "jf-nav-item jf-nav-item-on" : "jf-nav-item"}
                onClick={() => setTab(key as typeof tab)}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="jf-settings-body">
            {tab === "connections" ? (
              <div className="jf-conn">
                <div className="jf-conn-list">
                  {store.connections.map((conn) => (
                    <button
                      key={conn.id}
                      type="button"
                      className={
                        selected === conn.id ? "jf-conn-item jf-conn-item-on" : "jf-conn-item"
                      }
                      onClick={() => pick(conn)}
                    >
                      <span className="jf-conn-name">{conn.name || "未命名"}</span>
                      <span className="jf-conn-model">{conn.model}</span>
                      {store.activeId === conn.id ? <span className="jf-badge">当前</span> : null}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="jf-conn-item jf-conn-new"
                    onClick={() => {
                      setSelected(null);
                      setForm(blank());
                      setSteps(null);
                      setModels([]);
                      setKeyFilled(false);
                    }}
                  >
                    + 新建连接
                  </button>
                </div>

                <div className="jf-form">
                  <label>
                    <span>显示名称</span>
                    <input
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      placeholder="例如：DeepSeek"
                    />
                  </label>
                  <label>
                    <span>协议</span>
                    <select
                      value={form.protocol}
                      onChange={(e) =>
                        setForm({ ...form, protocol: e.target.value as "openai" | "anthropic" })
                      }
                    >
                      <option value="openai">OpenAI 兼容</option>
                      <option value="anthropic">Anthropic</option>
                    </select>
                  </label>
                  <label>
                    <span>API 地址</span>
                    <input
                      value={form.baseUrl}
                      onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
                      placeholder="https://api.deepseek.com/v1"
                    />
                  </label>
                  <label>
                    <span>API Key</span>
                    <input
                      type="password"
                      value={form.apiKey ?? ""}
                      onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
                      placeholder={keyFilled ? "已保存，留空则不修改" : "sk-…"}
                    />
                  </label>
                  <label>
                    <span>模型</span>
                    <div className="jf-row">
                      <input
                        value={form.model}
                        onChange={(e) => setForm({ ...form, model: e.target.value })}
                        placeholder="deepseek-chat"
                        list="jf-models"
                      />
                      <datalist id="jf-models">
                        {models.map((model) => (
                          <option key={model} value={model} />
                        ))}
                      </datalist>
                      <button className="jf-ghost" type="button" onClick={fetchModels} disabled={busy}>
                        获取模型
                      </button>
                    </div>
                  </label>
                  <label>
                    <span>代理（可选）</span>
                    <input
                      value={form.proxy}
                      onChange={(e) => setForm({ ...form, proxy: e.target.value })}
                      placeholder="http://127.0.0.1:7890"
                    />
                  </label>

                  {steps ? (
                    <div className="jf-steps">
                      {steps.map((step) => (
                        <div key={step.name} className={step.ok ? "jf-step jf-step-ok" : "jf-step jf-step-bad"}>
                          <span className="jf-step-name">{step.name}</span>
                          <span className="jf-step-detail">{step.detail}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  <div className="jf-form-actions">
                    <button className="jf-primary" type="button" onClick={save} disabled={busy}>
                      保存
                    </button>
                    <button className="jf-ghost" type="button" onClick={test} disabled={busy || !selected}>
                      测试连接
                    </button>
                    <button
                      className="jf-ghost"
                      type="button"
                      disabled={!selected}
                      onClick={() => selected && void setActive(selected).then(async () => {
                        onChanged(await loadStore());
                        notify({ text: "已设为当前连接", kind: "ok" });
                      })}
                    >
                      设为当前
                    </button>
                    <button className="jf-danger" type="button" onClick={remove} disabled={!selected}>
                      删除
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            {tab === "style" ? (
              <div className="jf-placeholder">
                <p>风格库</p>
                <span>手写几条风格描述，生成时自动带进提示词。M1 开放。</span>
              </div>
            ) : null}
            {tab === "layout" ? (
              <div className="jf-placeholder">
                <p>排版</p>
                <span>首行缩进、段间距、中文标点。M3 开放。</span>
              </div>
            ) : null}
            {tab === "about" ? (
              <div className="jf-placeholder">
                <p>笺帆 / Verse Wind</p>
                <span>本地 AI 写作工具 · M0 骨架 · 基于 Textus（MIT）与 Writing Agent 的方法。</span>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ 小件 */

function ModeSwitch({ mode, onChange }: { mode: Mode; onChange: (mode: Mode) => void }) {
  return (
    <div className="jf-switch" role="tablist">
      <span className={`jf-switch-thumb jf-switch-thumb-${mode}`} />
      <button
        type="button"
        role="tab"
        aria-selected={mode === "inspire"}
        className={mode === "inspire" ? "jf-switch-btn jf-switch-btn-on" : "jf-switch-btn"}
        onClick={() => onChange("inspire")}
      >
        灵感
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={mode === "studio"}
        className={mode === "studio" ? "jf-switch-btn jf-switch-btn-on" : "jf-switch-btn"}
        onClick={() => onChange("studio")}
      >
        创作
      </button>
    </div>
  );
}

function Logo() {
  return (
    <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden="true">
      <path d="M16 4v18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M16 6l9 12h-9z" fill="currentColor" opacity="0.9" />
      <path d="M14 20h6l-2 5h-2z" fill="currentColor" opacity="0.5" />
    </svg>
  );
}

function GearIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M12 5v14M5 12h14" strokeLinecap="round" />
    </svg>
  );
}

function FolderIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
    </svg>
  );
}

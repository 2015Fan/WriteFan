import { useCallback, useEffect, useMemo, useState } from "react";
import {
  deleteConnection,
  hasKey,
  listDocs,
  listModels,
  loadStore,
  pickFolder,
  readDoc,
  saveConnection,
  setActive,
  testConnection,
  type Connection,
  type ConnectionInput,
  type DocEntry,
  type StoreView,
  type TestStep,
} from "./api";
import { InspireMode, MarkdownLite, type OpenedDoc } from "./inspire-mode";

type Mode = "inspire" | "studio";
type Toast = { text: string; kind: "ok" | "error" };

export function App() {
  const [mode, setMode] = useState<Mode>("inspire");
  const [store, setStore] = useState<StoreView>({
    connections: [],
    activeId: "",
    promptTokens: 0,
    completionTokens: 0,
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [docs, setDocs] = useState<DocEntry[]>([]);
  const [workspace, setWorkspace] = useState<string | null>(null);
  const [openedDoc, setOpenedDoc] = useState<OpenedDoc | null>(null);
  const [newSession, setNewSession] = useState(0);
  const [studioSeed, setStudioSeed] = useState<{ title: string; text: string } | null>(null);

  useEffect(() => {
    void loadStore().then(setStore).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(timer);
  }, [toast]);

  const active = useMemo(
    () => store.connections.find((c) => c.id === store.activeId) ?? null,
    [store],
  );

  const refreshDocs = useCallback(() => {
    void listDocs(workspace)
      .then(setDocs)
      .catch(() => undefined);
  }, [workspace]);

  useEffect(() => {
    refreshDocs();
  }, [refreshDocs]);

  const chooseWorkspace = async () => {
    try {
      const dir = await pickFolder();
      if (!dir) return;
      setWorkspace(dir);
      setOpenedDoc(null);
      setNewSession((value) => value + 1);
      setToast({ text: `工作区已切到 ${dir}`, kind: "ok" });
    } catch (error) {
      setToast({ text: `选不了文件夹：${String(error)}`, kind: "error" });
    }
  };

  const openDoc = async (doc: DocEntry) => {
    try {
      const text = await readDoc(doc.path);
      setOpenedDoc({ path: doc.path, text, nonce: Date.now() });
      setMode("inspire");
    } catch (error) {
      setToast({ text: `打不开：${String(error)}`, kind: "error" });
    }
  };

  const newDoc = () => {
    setNewSession((value) => value + 1);
    setOpenedDoc(null);
    setMode("inspire");
  };

  const dateOf = (seconds: number) =>
    seconds > 0
      ? new Date(seconds * 1000).toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" })
      : "";

  const workspaceName = workspace ? workspace.split(/[\\/]/).filter(Boolean).pop() : "";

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
              <button className="jf-icon-btn" type="button" title="新建" onClick={newDoc}>
                <PlusIcon />
              </button>
              <button
                className="jf-icon-btn"
                type="button"
                title={workspace ? `工作区：${workspace}` : "选择工作区"}
                onClick={() => void chooseWorkspace()}
              >
                <FolderIcon />
              </button>
            </div>
          </div>
          <div className="jf-side-list">
            {docs.length === 0 ? (
              <p className="jf-side-empty">写下第一篇，文稿会出现在这里。</p>
            ) : (
              docs.map((doc) => (
                <button
                  key={doc.path}
                  type="button"
                  className={
                    openedDoc?.path === doc.path ? "jf-side-item jf-side-item-active" : "jf-side-item"
                  }
                  onClick={() => void openDoc(doc)}
                  title={doc.path}
                >
                  <span className="jf-side-item-title">{doc.name}</span>
                  <span className="jf-side-item-meta">
                    {dateOf(doc.updated)} · {doc.words} 字
                  </span>
                </button>
              ))
            )}
          </div>
          <div className="jf-side-foot" title={workspace ?? "默认目录"}>
            {workspaceName ? `工作区 · ${workspaceName}` : "本地 · 默认文稿库"}
          </div>
        </aside>

        {mode === "inspire" ? (
          <InspireMode
            conn={active}
            workspace={workspace}
            styleText=""
            openedDoc={openedDoc}
            newSession={newSession}
            onNeedConnection={() => setSettingsOpen(true)}
            onDocsChanged={refreshDocs}
            onTransfer={(markdown, title) => {
              setStudioSeed({ title, text: markdown });
              setMode("studio");
            }}
            notify={setToast}
          />
        ) : (
          <>
            <main className="jf-main">
              <div className="jf-pane" key="studio">
                <StudioPane seed={studioSeed} />
              </div>
            </main>
            <aside className="jf-right">
              <div className="jf-panel">
                <div className="jf-panel-head">
                  <span>AI</span>
                </div>
                <div className="jf-panel-empty">打开一篇文稿后，选中文字就能改写。</div>
              </div>
            </aside>
          </>
        )}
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

/* ------------------------------------------------------------------ 创作 */

function StudioPane({ seed }: { seed: { title: string; text: string } | null }) {
  if (seed) {
    const body = seed.text.replace(/^#\s+.*(\r?\n)+/, "");
    return (
      <div className="jf-studio-preview">
        <div className="jf-studio-head">
          <h2>{seed.title}</h2>
          <span className="jf-muted">{seed.text.replace(/\s/g, "").length} 字</span>
        </div>
        <div className="jf-studio-body">
          <MarkdownLite text={body} highlight="" />
        </div>
        <p className="jf-muted jf-studio-note">
          这是灵感模式转过来的稿子。M2 会把这里换成可编辑的正文，框选就能让 AI 改写。
        </p>
      </div>
    );
  }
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

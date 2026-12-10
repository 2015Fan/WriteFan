import { useEffect, useMemo, useState } from "react";
import { isTauri, type Connection } from "./api";
import { runCritique, type CriticPersona, type Critique } from "./taste";
import { countWords } from "./inspire";
import { GlyphCopy, GlyphPen } from "./glyphs";

export interface CritiqueTarget {
  title: string;
  text: string;
}

interface Props {
  doc: CritiqueTarget | null;
  conn: Connection | null;
  /** 内置 + 自定义，全在设置里管 */
  critics: CriticPersona[];
  criticId: string;
  onPickCritic: (id: string) => void;
  onCreateCritic: (draft: Pick<CriticPersona, "name" | "role" | "line" | "prompt">) => string;
  onRemoveCritic: (id: string) => void;
  onManageCritics: () => void;
  onNeedConnection: () => void;
  onGoInspire: () => void;
}

/**
 * 评模式：左边是稿子，右边是评稿人。
 * 评稿人 = 一条评价设定提示词，用户在设置里写；批语由用户配置的模型生成，这里不预设标准。
 */
export function CritiqueMode({
  doc,
  conn,
  critics,
  criticId,
  onPickCritic,
  onCreateCritic,
  onRemoveCritic,
  onManageCritics,
  onNeedConnection,
  onGoInspire,
}: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [form, setForm] = useState({ name: "", prompt: "" });
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<Critique | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  const persona = critics.find((item) => item.id === criticId) ?? critics[0];

  /** 稿子是 Markdown 存的：# 当小标题，和标题重复的那行不重复显示。 */
  const blocks = useMemo(() => {
    if (!doc) return [] as { head: boolean; text: string }[];
    const out: { head: boolean; text: string }[] = [];
    let first = true;
    for (const raw of doc.text.split(/\n{2,}/)) {
      let line = raw.trim();
      if (!line) continue;
      const m = /^(#{1,6})\s+(.*)$/.exec(line);
      const head = Boolean(m);
      if (m) line = m[2].trim();
      line = line.replace(/^#{1,6}\s*/, "").replace(/\*\*/g, "");
      if (head && first && line === doc.title.trim()) {
        first = false;
        continue;
      }
      first = false;
      out.push({ head: head || (line.length <= 26 && !/[。！？，、；：]/.test(line)), text: line });
    }
    return out;
  }, [doc]);

  // 换稿子或换人，旧批语就不作数了
  useEffect(() => {
    setResult(null);
    setError("");
  }, [doc?.title, doc?.text, persona.id]);

  const saveCustom = () => {
    const prompt = form.prompt.trim();
    if (!prompt) {
      setError("至少写一句设定，模型才知道该怎么看稿。");
      return;
    }
    onCreateCritic({ name: form.name.trim(), role: "", line: "", prompt });
    setDrafting(false);
    setMenuOpen(false);
    setForm({ name: "", prompt: "" });
    setError("");
  };

  const run = async () => {
    if (!doc) return;
    if (!conn) {
      onNeedConnection();
      return;
    }
    if (!isTauri) {
      setError("网页预览模式不调用模型。装好应用、接上连接再评。");
      return;
    }
    setRunning(true);
    setError("");
    try {
      const next = await runCritique(conn.id, persona, { title: doc.title, text: doc.text });
      setResult(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  };

  const copy = async () => {
    if (!result) return;
    const plain = [
      `评稿人：${persona.name}${persona.role ? `（${persona.role}）` : ""}`,
      result.verdict,
      "",
      result.comment,
      "",
      ...result.notes.map((n, i) => `${i + 1}. ${n.where}｜${n.what}\n   原文：“${n.quote}”\n   改法：${n.how}`),
    ].join("\n");
    try {
      await navigator.clipboard.writeText(plain);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setError("复制失败，可以手动选中。");
    }
  };

  if (!doc) {
    return (
      <div className="jf-critique jf-critique-empty">
        <div className="jf-critique-blank">
          <span className="jf-critique-blank-seal">评</span>
          <h2>还没有可以评的稿子</h2>
          <p>先在灵感模式写一篇，或者在左边点开一份稿子。写完的稿子会自动出现在这里。</p>
          <button type="button" className="jf-primary" onClick={onGoInspire}>
            去写一篇
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="jf-critique">
      <section className="jf-critique-doc">
        <header className="jf-critique-doc-head">
          <h1>{doc.title}</h1>
          <span>{countWords(doc.text)} 字</span>
        </header>
        <div className="jf-critique-text">
          {blocks.map((b, i) =>
            b.head ? (
              <h3 key={i} className="jf-critique-sub">
                {b.text}
              </h3>
            ) : (
              <p key={i}>{b.text}</p>
            ),
          )}
        </div>
      </section>

      <aside className="jf-critique-side">
        <div className="jf-critique-side-head">
          <p className="jf-critique-kicker">CRITIQUE</p>
          <div className="jf-critique-side-title">
            <h2>请谁来看</h2>
            <button type="button" className="jf-critic-manage" onClick={onManageCritics} title="在设置里管理评稿人">
              管理 →
            </button>
          </div>
        </div>

        <div className={`jf-critic-pick${menuOpen ? " is-open" : ""}`}>
          <button type="button" className="jf-critic-current" onClick={() => setMenuOpen((v) => !v)}>
            <span className="jf-critic-seal">{persona.name.slice(0, 1)}</span>
            <span className="jf-critic-id">
              <span className="jf-critic-name">{persona.name}</span>
              {persona.role ? <span className="jf-critic-role">{persona.role}</span> : null}
            </span>
            <span className="jf-critic-chevron">▾</span>
          </button>

          {menuOpen ? (
            <div className="jf-critic-menu">
              <button
                type="button"
                className="jf-ghost jf-critic-add"
                onClick={() => {
                  setDrafting(true);
                  setMenuOpen(false);
                }}
              >
                ＋ 新建评价者
              </button>
              {critics.map((item) => (
                <div key={item.id} className={item.id === persona.id ? "jf-critic-row is-on" : "jf-critic-row"}>
                  <button
                    type="button"
                    className="jf-critic-option"
                    onClick={() => {
                      onPickCritic(item.id);
                      setMenuOpen(false);
                    }}
                  >
                    <span className="jf-critic-option-name">
                      {item.name}
                      {item.role ? <em>{item.role}</em> : null}
                    </span>
                    <span className="jf-critic-option-line">{item.line || item.prompt.slice(0, 40)}</span>
                  </button>
                  {item.custom ? (
                    <button
                      type="button"
                      className="jf-critic-remove"
                      title="删掉这位评稿人"
                      onClick={() => onRemoveCritic(item.id)}
                    >
                      ×
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>

        {drafting ? (
          <div className="jf-critic-form">
            <div className="jf-critic-form-note">写给模型看的评价设定，越具体越像那个人。</div>
            <input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="名字，例如：老周"
            />

            <textarea
              value={form.prompt}
              rows={5}
              onChange={(e) => setForm({ ...form, prompt: e.target.value })}
              placeholder="评价设定：他是什么脾气、怎么说话、只在意哪几件事。这段话会原样交给模型。"
            />
            <div className="jf-critic-form-foot">
              <button type="button" className="jf-ghost" onClick={() => setDrafting(false)}>
                取消
              </button>
              <button type="button" className="jf-primary" onClick={saveCustom}>
                保存并选用
              </button>
            </div>
          </div>
        ) : null}

        <div className="jf-critic-brief">
          <span>设定</span>
          <p>{persona.prompt}</p>
        </div>

        <button type="button" className="jf-primary jf-critique-run" onClick={() => void run()} disabled={running}>
          <GlyphPen size={14} />
          {running ? "正在读稿…" : result ? "换个说法再评一次" : "请他评一评"}
        </button>

        {error ? <p className="jf-critique-error">{error}</p> : null}

        {running ? (
          <div className="jf-critique-wait">
            <span className="jf-critique-wait-dot" />
            {persona.name}在看你的稿子…
          </div>
        ) : null}

        {result ? (
          <div className="jf-critique-result">
            <p className="jf-verdict">{result.verdict}</p>
            {result.comment
              .split(/\n{2,}/)
              .filter(Boolean)
              .map((p, i) => (
                <p key={i} className="jf-comment">
                  {p}
                </p>
              ))}

            {result.notes.length ? (
              <ol className="jf-notes">
                {result.notes.map((note, i) => (
                  <li key={i} className="jf-note">
                    <div className="jf-note-head">
                      <span className="jf-note-where">{note.where}</span>
                      <span className="jf-note-what">{note.what}</span>
                    </div>
                    {note.quote ? <p className="jf-note-quote">“{note.quote}”</p> : null}
                    <p className="jf-note-how">{note.how}</p>
                  </li>
                ))}
              </ol>
            ) : null}

            <button type="button" className="jf-ghost jf-critique-copy" onClick={() => void copy()}>
              <GlyphCopy size={13} />
              {copied ? "已复制" : "复制批语"}
            </button>
          </div>
        ) : (
          !running && <p className="jf-critique-hint">批语只写看法和改法，不动你的原文。改不改、怎么改，你自己定。</p>
        )}
      </aside>
    </div>
  );
}

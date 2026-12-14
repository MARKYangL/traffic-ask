import { useEffect, useState, type FormEvent } from "react";
import { askApi, type AskFailure, type AskResult, type InputCode } from "./api";
import { detectLang, STRINGS, type Lang } from "./i18n";
import Answer from "./Answer";

const MAX = 300;
const REPO = "https://github.com/MARKYangL/traffic-ask";
const TW = "https://markyangl.github.io/traffic-watch/";

export default function App() {
  const [lang, setLang] = useState<Lang>(detectLang);
  const t = STRINGS[lang];
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AskResult | null>(null);
  const [failure, setFailure] = useState<{ why: AskFailure; code?: InputCode } | null>(null);

  useEffect(() => {
    document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
    document.title = lang === "zh" ? "Traffic Ask · 用一句话问高速车流" : "Traffic Ask · ask about freeway traffic";
  }, [lang]);

  const toggleLang = () => {
    const next = lang === "en" ? "zh" : "en";
    setLang(next);
    try { localStorage.setItem("lang", next); } catch { /* storage blocked */ }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const question = q.trim();
    if (!question || busy) return;
    setBusy(true); setFailure(null); setResult(null);
    const r = await askApi(question, lang);
    setBusy(false);
    if (r.ok) setResult(r.result); else setFailure({ why: r.why, code: r.code });
  };

  const failureText = failure && (failure.why === "input" ? (failure.code && t.inputErrors[failure.code]) || t.error : t[failure.why]);
  return (
    <>
      <header className="top">
        <span className="brand">{t.title}</span>
        <div className="top-right">
          <a className="gh" href={REPO} target="_blank" rel="noopener" aria-label="GitHub">
            <svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" /></svg>
          </a>
          <button className="lang" onClick={toggleLang} aria-label="EN / 中 — switch language">
            <span className={lang === "en" ? "on" : ""}>EN</span><i>/</i><span className={lang === "zh" ? "on" : ""}>中</span>
          </button>
        </div>
      </header>
      <main className="wrap">
        <p className="tagline">{t.tagline}</p>
        <form className="card ask" onSubmit={submit}>
          <textarea id="q" value={q} maxLength={MAX} rows={2} placeholder={t.placeholder} aria-label={t.placeholder}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); (e.currentTarget.form as HTMLFormElement).requestSubmit(); } }} />
          <div className="ask-row">
            <span className="muted small">{q.length}/{MAX}</span>
            <button type="submit" className="btn" disabled={busy || !q.trim()}>{busy ? t.asking : t.ask}</button>
          </div>
        </form>
        <div className="examples">
          <span className="muted small">{t.examplesTitle}:</span>
          {t.examples.map((x) => <button key={x} type="button" className="example" onClick={() => setQ(x)}>{x}</button>)}
        </div>
        {busy && <p className="muted pending" aria-live="polite"><span className="spinner" aria-hidden="true" /> {t.asking}</p>}
        {failureText && <p className={`notice ${failure!.why}`} role="alert">{failureText}</p>}
        {result && <Answer result={result} t={t} />}
      </main>
      <footer className="foot">
        <span>{t.footData} <a href={TW} target="_blank" rel="noopener">Traffic Watch ↗</a></span>
        <span>{t.footModel}</span>
        <span><a href={REPO} target="_blank" rel="noopener">{t.footSource} ↗</a> · Yang Li</span>
      </footer>
    </>
  );
}

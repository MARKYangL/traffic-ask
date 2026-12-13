import type { AskResult } from "./api";
import type { Strings } from "./i18n";
import Calls from "./Calls";
import Chart from "./Chart";

export default function Answer({ result, t }: { result: AskResult; t: Strings }) {
  return (
    <section className="card panel result" aria-live="polite">
      <p className="answer">{result.answer}</p>
      {result.chart && <Chart chart={result.chart} t={t} />}
      <Calls calls={result.calls} t={t} />
    </section>
  );
}

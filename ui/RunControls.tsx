/**
 * @file ui/RunControls.tsx
 * @stamp 2026-11-09
 * @architectural-role Pure Presentation — the inbox classification run form and last-run summary
 * @description
 * Draws the "Classify inbox" card: the Gmail query, max-emails, and reclassify controls, the run
 * button, and the counts and error lines from the last run. It receives the draft and the run
 * result with the run action; it starts no run itself and owns no state. The JSX is the view's
 * original run section moved here unchanged, props being the values and setters the view used
 * inline.
 *
 * @api-declaration
 * RunControls — props are the config gate, the query/max/force draft, the run action, and the last result.
 * @contract
 *   assertions:
 *     purity:          pure (props in, JSX out)
 *     state_ownership: []
 *     external_io:     []
 */

import type { EmailClassifierConfig, EmailClassifierRunResult } from './api-types';

interface RunControlsProps {
  config: EmailClassifierConfig | null;
  query: string;
  setQuery: (value: string) => void;
  maxResults: number;
  setMaxResults: (value: number) => void;
  force: boolean;
  setForce: (value: boolean) => void;
  run: () => void;
  running: boolean;
  runResult: EmailClassifierRunResult | null;
}

export default function RunControls({
  config,
  query,
  setQuery,
  maxResults,
  setMaxResults,
  force,
  setForce,
  run,
  running,
  runResult,
}: RunControlsProps) {
  return (
    <section className="email-card">
      <div className="email-card-head">
        <div>
          <h2>Classify inbox</h2>
          <p className="email-hint">
            Fetches sender, subject, snippet, and labels only — never the message body.
          </p>
        </div>
      </div>
      <div className="email-run-grid">
        <label>
          Gmail query
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="in:inbox newer_than:7d" />
        </label>
        <label>
          Max emails
          <input
            type="number"
            min={1}
            max={100}
            value={maxResults}
            onChange={(event) => setMaxResults(Number(event.target.value))}
          />
        </label>
        <label className="email-check">
          <input type="checkbox" checked={force} onChange={(event) => setForce(event.target.checked)} />
          Reclassify already classified
        </label>
        <button
          className="email-btn primary"
          onClick={run}
          disabled={running || !config?.gmailConnected || !config?.models.length}
        >
          {running ? 'Classifying…' : 'Run classification'}
        </button>
      </div>
      {runResult && (
        <div className="email-run-summary">
          <span>Important {runResult.counts.important_direct}</span>
          <span>Orders {runResult.counts.receipts_shipping}</span>
          <span>Notifications {runResult.counts.notifications}</span>
          <span>Cyber {runResult.counts.cyber_ai}</span>
          <span>Promotions {runResult.counts.promotions}</span>
          <span>Social {runResult.counts.social}</span>
          {runResult.failed > 0 && <span className="warn">{runResult.failed} failed</span>}
        </div>
      )}
      {runResult?.errors.length ? (
        <ul className="email-errors">
          {runResult.errors.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

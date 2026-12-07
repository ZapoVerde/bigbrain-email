/**
 * @file ui/EmailView.tsx
 * @stamp 2026-11-13
 * @architectural-role Stateful Owner — owns the classifier form draft, results, and in-flight run
 * @description
 * The email classifier's stateful owner. It loads the config and stored classifications, holds the
 * form draft (prompt, model, query, max results, force), the active bucket filter, and the
 * in-flight save/run status, and it composes the presentational sections. Purity lives in
 * emailFormat.ts and the render sections under email/, so this file is only state, effects, and
 * the calls to api/client that keep that state current.
 *
 * @api-declaration
 * EmailView — the /email route; takes apiKey and renders the classifier or its loading state.
 * @contract
 *   assertions:
 *     purity:          impure (fetches config and results; saves settings; runs the classifier)
 *     state_ownership: [config, results, category filter, prompt, modelId, query, maxResults, force, loading, saving, running, status, error, runResult]
 *     external_io:     [api/client]
 */

import { useCallback, useEffect, useState } from 'react';
import {
  getEmailClassifierConfig,
  getEmailClassifierResults,
  runEmailClassifier,
  saveEmailClassifierConfig,
} from './clientEmail';
import type {
  EmailCategory,
  EmailClassification,
  EmailClassifierConfig,
  EmailClassifierRunResult,
} from './api-types';
import { Page } from '@bigbrain/frontend/ui';
import { CATEGORY_ORDER, errorMessage, isPriority } from './emailFormat';
import type { CategoryFilter } from './emailFormat';
import ClassifierConfigForm from './ClassifierConfigForm';
import RunControls from './RunControls';
import ResultsPanel from './ResultsPanel';
import './EmailView.css';

interface EmailViewProps {
  apiKey: string | null;
}

export default function EmailView({ apiKey }: EmailViewProps) {
  const [config, setConfig] = useState<EmailClassifierConfig | null>(null);
  const [results, setResults] = useState<EmailClassification[]>([]);
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [prompt, setPrompt] = useState('');
  const [modelId, setModelId] = useState('');
  const [query, setQuery] = useState('in:inbox newer_than:7d');
  const [maxResults, setMaxResults] = useState(30);
  const [force, setForce] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [runResult, setRunResult] = useState<EmailClassifierRunResult | null>(null);

  const loadResults = useCallback(async () => {
    const rows = await getEmailClassifierResults(apiKey, undefined, 500);
    setResults(rows);
  }, [apiKey]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const loaded = await getEmailClassifierConfig(apiKey);
        if (cancelled) return;
        setConfig(loaded);
        setPrompt(loaded.prompt);
        setModelId(loaded.modelId ?? '');
        await loadResults();
      } catch (err) {
        if (!cancelled) setError(errorMessage(err, 'could not load the email classifier'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiKey, loadResults]);

  async function saveSettings(overrides?: { resetPrompt?: boolean; resetModel?: boolean }) {
    setSaving(true);
    setError(null);
    setStatus('');
    try {
      // A reset clears only what was reset. Sending the other field's current draft would quietly
      // create an override the member never asked for — e.g. clicking "use default prompt" would
      // pin the inherited model as if they had chosen it.
      const body = overrides?.resetPrompt
        ? { resetPrompt: true, ...(overrides.resetModel ? { resetModel: true } : {}) }
        : overrides?.resetModel
          ? { resetModel: true }
          : { prompt, ...(modelId ? { modelId } : {}) };
      const saved = await saveEmailClassifierConfig(apiKey, body);
      setConfig(saved);
      setPrompt(saved.prompt);
      setModelId(saved.modelId ?? '');
      setStatus(overrides?.resetPrompt || overrides?.resetModel ? 'Reverted to the deployment default.' : 'Classifier settings saved.');
    } catch (err) {
      setError(errorMessage(err, 'could not save classifier settings'));
    } finally {
      setSaving(false);
    }
  }

  async function run() {
    setRunning(true);
    setError(null);
    setStatus('');
    setRunResult(null);
    try {
      const result = await runEmailClassifier(apiKey, { query, maxResults, force });
      setRunResult(result);
      setStatus(
        `Classified ${result.classified}; skipped ${result.skipped} already classified; ${result.failed} failed.`,
      );
      await loadResults();
    } catch (err) {
      setError(errorMessage(err, 'classification run failed'));
    } finally {
      setRunning(false);
    }
  }

  const counts: Record<EmailCategory, number> = {
    important_direct: 0,
    receipts_shipping: 0,
    notifications: 0,
    promotions: 0,
    social: 0,
    cyber_ai: 0,
  };
  for (const row of results) counts[row.category] += 1;

  const visibleCategories = category === 'all' || category === 'priority' ? CATEGORY_ORDER : [category];
  const priorityCount = results.filter(isPriority).length;
  const visibleCount = category === 'all'
    ? results.length
    : category === 'priority'
      ? priorityCount
      : results.filter((row) => row.category === category).length;

  if (loading) return <Page width="wide" className="email-view-loading">Loading email classifier…</Page>;

  return (
    <Page width="wide" className="email-view">
      <div className="email-head">
        <div>
          <p className="email-subtitle">
            Read-only Gmail triage into local buckets. Nothing is moved, labelled, or deleted in Gmail.
          </p>
        </div>
        <span className={`email-status-pill ${config?.gmailConnected ? 'ok' : 'warn'}`}>
          {config?.gmailConnected ? 'Gmail connected' : 'Gmail not connected'}
        </span>
      </div>

      {error && <div className="email-error">{error}</div>}
      {status && <div className="email-status-text">{status}</div>}

      <ClassifierConfigForm
        config={config}
        modelId={modelId}
        setModelId={setModelId}
        prompt={prompt}
        setPrompt={setPrompt}
        saveSettings={saveSettings}
        saving={saving}
      />

      <RunControls
        config={config}
        query={query}
        setQuery={setQuery}
        maxResults={maxResults}
        setMaxResults={setMaxResults}
        force={force}
        setForce={setForce}
        run={run}
        running={running}
        runResult={runResult}
      />

      <ResultsPanel
        results={results}
        category={category}
        setCategory={setCategory}
        counts={counts}
        priorityCount={priorityCount}
        visibleCount={visibleCount}
        visibleCategories={visibleCategories}
      />
    </Page>
  );
}

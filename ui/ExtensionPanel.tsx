/**
 * @file ui/ExtensionPanel.tsx
 * @stamp 2026-11-13
 * @architectural-role Stateful Owner — the Email entry's classifier form in the Extensions tab
 * @description
 * The per-member classifier configuration belongs where the catalogue says it lives. The declared
 * prompt and model keys are marked `memberVisible: 'hidden'` in the manifest, because a generic
 * read-only row cannot show a form the prompt deserves (an 8,799-character textarea) or a model
 * select (a UUID is not a choice). This panel is the control the declaration points at.
 *
 * It reuses the same client and the same presentational form as the Email view, so the two doors
 * write the same `user_integration_settings` row for the caller and cannot drift. The panel is
 * member-facing: the route it calls is scoped to the caller, and there is no admin key here.
 *
 * @api-declaration
 * ExtensionPanel — props: apiKey, active
 *
 * @contract
 *   assertions:
 *     purity:          impure (HTTP via clientEmail)
 *     state_ownership: [the loaded config, the prompt/model draft, saving and status]
 *     external_io:     [GET/POST /v1/email/classifier/config]
 */

import { useEffect, useState } from 'react';
import { getEmailClassifierConfig, saveEmailClassifierConfig } from './clientEmail';
import type { EmailClassifierConfig } from './api-types';
import { errorMessage } from './emailFormat';
import ClassifierConfigForm from './ClassifierConfigForm';
import './EmailView.css';

interface ExtensionPanelProps {
  apiKey: string | null;
  /** False while another tab is showing. The Extensions view only mounts the panel when open, but
   *  the load is gated here too so a hidden panel never starts a request. */
  active: boolean;
}

export default function ExtensionPanel({ apiKey, active }: ExtensionPanelProps) {
  const [config, setConfig] = useState<EmailClassifierConfig | null>(null);
  const [prompt, setPrompt] = useState('');
  const [modelId, setModelId] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    getEmailClassifierConfig(apiKey)
      .then((loaded) => {
        if (cancelled) return;
        setConfig(loaded);
        setPrompt(loaded.prompt);
        setModelId(loaded.modelId ?? '');
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err, 'could not load the classifier'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apiKey, active]);

  async function saveSettings(overrides?: { resetPrompt?: boolean; resetModel?: boolean }) {
    setSaving(true);
    setError(null);
    setStatus('');
    try {
      // A reset clears only what was reset; sending the other draft would pin an inherited value as
      // an override the member never asked for (the same rule the Email view follows).
      const body = overrides?.resetPrompt
        ? { resetPrompt: true, ...(overrides.resetModel ? { resetModel: true } : {}) }
        : overrides?.resetModel
          ? { resetModel: true }
          : { prompt, ...(modelId ? { modelId } : {}) };
      const saved = await saveEmailClassifierConfig(apiKey, body);
      setConfig(saved);
      setPrompt(saved.prompt);
      setModelId(saved.modelId ?? '');
      setStatus(
        overrides?.resetPrompt || overrides?.resetModel
          ? 'Reverted to the deployment default.'
          : 'Classifier settings saved.',
      );
    } catch (err) {
      setError(errorMessage(err, 'could not save classifier settings'));
    } finally {
      setSaving(false);
    }
  }

  if (!active) return null;
  if (loading) return <p className="email-hint">Loading classifier…</p>;
  if (!config) return <div className="email-error">{error ?? 'Could not load the classifier.'}</div>;

  return (
    <div>
      {error ? <div className="email-error">{error}</div> : null}
      {status ? <div className="email-status-text">{status}</div> : null}
      <ClassifierConfigForm
        config={config}
        modelId={modelId}
        setModelId={setModelId}
        prompt={prompt}
        setPrompt={setPrompt}
        saveSettings={saveSettings}
        saving={saving}
      />
    </div>
  );
}

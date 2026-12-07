/**
 * @file ui/ResultsPanel.tsx
 * @stamp 2026-11-09
 * @architectural-role Pure Presentation — the classified-mail filters, groups, and empty states
 * @description
 * Draws the results section: the filter chips with their counts, the per-bucket groups of mail
 * links, and the priority and empty states. It receives the already-loaded classifications, the
 * active filter, and the derived counts; it loads nothing and owns no state. The JSX is the
 * view's original results section moved here unchanged. Whether a row counts as priority and how
 * a date or confidence looks stay in emailFormat.ts, so this file only draws what it is given.
 *
 * @api-declaration
 * ResultsPanel — props are the loaded rows, the active category filter, and the derived counts.
 * @contract
 *   assertions:
 *     purity:          pure (props in, JSX out)
 *     state_ownership: []
 *     external_io:     []
 */

import type { EmailCategory, EmailClassification } from './api-types';
import { Chip } from '@bigbrain/frontend/ui';
import { CATEGORY_LABEL, CATEGORY_ORDER, confidenceLabel, formatDate, isPriority } from './emailFormat';
import type { CategoryFilter } from './emailFormat';

interface ResultsPanelProps {
  results: EmailClassification[];
  category: CategoryFilter;
  setCategory: (value: CategoryFilter) => void;
  counts: Record<EmailCategory, number>;
  priorityCount: number;
  visibleCount: number;
  visibleCategories: EmailCategory[];
}

export default function ResultsPanel({
  results,
  category,
  setCategory,
  counts,
  priorityCount,
  visibleCount,
  visibleCategories,
}: ResultsPanelProps) {
  return (
    <section className="email-results">
      <div className="email-results-head">
        <h2>Classified mail</h2>
        <span className="email-hint">{visibleCount} shown</span>
      </div>
      <div className="email-filters" role="group" aria-label="Email categories">
        <Chip selected={category === 'all'} onClick={() => setCategory('all')}>
          All <span className="chip-count">{results.length}</span>
        </Chip>
        <Chip selected={category === 'priority'} onClick={() => setCategory('priority')}>
          Priority <span className="chip-count">{priorityCount}</span>
        </Chip>
        {CATEGORY_ORDER.map((item) => (
          <Chip key={item} selected={category === item} onClick={() => setCategory(item)}>
            {CATEGORY_LABEL[item]} <span className="chip-count">{counts[item]}</span>
          </Chip>
        ))}
      </div>

      {results.length === 0 ? (
        <div className="email-empty">
          No classifications yet. Run the classifier above to sort recent inbox mail.
        </div>
      ) : category === 'priority' ? (
        (() => {
          const rows = results.filter(isPriority);
          if (rows.length === 0) {
            return <div className="email-empty">Nothing flagged as priority in the loaded mail.</div>;
          }
          return (
            <div className="email-group">
              <h3 className="email-group-title priority">Priority <span>{rows.length}</span></h3>
              <div className="email-list">
                {rows.map((row) => (
                  <a
                    className="email-row"
                    key={row.messageId}
                    href={`https://mail.google.com/mail/u/0/#all/${encodeURIComponent(row.messageId)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <span className={`email-dot ${row.category}`} aria-hidden="true" />
                    <span className="email-from" title={row.sender}>{row.sender}</span>
                    <span className="email-subject" title={row.subject}>{row.subject}</span>
                    {row.needsAction && <span className="email-needs">action</span>}
                    <span className="email-confidence">{CATEGORY_LABEL[row.category]}</span>
                    <span className="email-date">{formatDate(row.receivedAt ?? row.classifiedAt)}</span>
                  </a>
                ))}
              </div>
            </div>
          );
        })()
      ) : (
        visibleCategories.map((item) => {
          const rows = results.filter((row) => row.category === item);
          if (rows.length === 0) return null;
          return (
            <div key={item} className="email-group">
              <h3 className={`email-group-title ${item}`}>
                {CATEGORY_LABEL[item]} <span>{rows.length}</span>
              </h3>
              <div className="email-list">
                {rows.map((row) => (
                  <a
                    className="email-row"
                    key={row.messageId}
                    href={`https://mail.google.com/mail/u/0/#all/${encodeURIComponent(row.messageId)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <span className={`email-dot ${row.category}`} aria-hidden="true" />
                    <span className="email-from" title={row.sender}>{row.sender}</span>
                    <span className="email-subject" title={row.subject}>{row.subject}</span>
                    {row.needsAction && <span className="email-needs">action</span>}
                    <span className="email-confidence">{confidenceLabel(row.confidence)}</span>
                    <span className="email-date">{formatDate(row.receivedAt ?? row.classifiedAt)}</span>
                  </a>
                ))}
              </div>
            </div>
          );
        })
      )}
    </section>
  );
}

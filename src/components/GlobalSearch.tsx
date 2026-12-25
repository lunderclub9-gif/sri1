import React, { useEffect, useState } from 'react';
import { Search, ArrowRight } from 'lucide-react';
import { apiRequest } from '../api/client';
import type { ModuleResource } from '../types/domain';
import { Modal, inputCls } from './ui/Primitives';

interface SearchResult {
  id: string;
  module: ModuleResource;
  title: string;
  subtitle: string;
}

export function GlobalSearch({
  open,
  onClose,
  onNavigate,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (module: ModuleResource, recordId: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (query.trim().length < 2) {
      setResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await apiRequest<{ results: SearchResult[] }>(
          `/api/search?q=${encodeURIComponent(query.trim())}`
        );
        setResults(res.results);
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [query, open]);

  return (
    <Modal open={open} title="Recherche globale" onClose={onClose}>
      <div className="space-y-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            type="search"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Chantier, client, contrat, facture, collaborateur, véhicule, document…"
            className={`${inputCls} pl-10`}
          />
        </div>

        {loading && <p className="text-xs text-[var(--text-secondary)]">Recherche en cours…</p>}

        {!loading && query.trim().length >= 2 && results.length === 0 && (
          <p className="py-6 text-center text-sm text-[var(--text-secondary)]">
            Aucun résultat pour « {query} ».
          </p>
        )}

        {results.length > 0 && (
          <div className="divide-y divide-[var(--border-subtle)]">
            {results.map((r) => (
              <button
                key={`${r.module}-${r.id}`}
                type="button"
                onClick={() => {
                  onNavigate(r.module, r.id);
                  onClose();
                }}
                className="flex w-full items-center justify-between gap-4 py-3 text-left transition-colors hover:bg-[var(--bg-panel)] px-2 rounded-lg cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[var(--text-primary)]">{r.title}</p>
                  <p className="truncate text-xs text-[var(--text-secondary)]">{r.subtitle}</p>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
              </button>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}

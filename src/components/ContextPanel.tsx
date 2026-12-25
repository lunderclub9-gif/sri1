import React from 'react';
import { X, ArrowUpRight, Layers, Calendar, MapPin, User } from 'lucide-react';
import type { ModuleResource } from '../types/domain';
import { Button } from './ui/Primitives';

export interface ContextSelection {
  module: ModuleResource;
  id: string;
  title: string;
  subtitle?: string;
  meta: Array<{ label: string; value: string }>;
  notes?: string;
  image?: string | null;
  onOpenFull?: () => void;
}

export function ContextPanel({
  selection,
  onClose,
}: {
  selection: ContextSelection | null;
  onClose: () => void;
}) {
  if (!selection) return null;
  return (
    <aside
      aria-label="Panneau contextuel"
      className="hidden xl:flex w-80 shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-nav)]"
    >
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
        <div className="min-w-0">
          <p className="text-xs text-[var(--text-secondary)]">Détail sélectionné</p>
          <p className="truncate font-display text-sm font-semibold text-[var(--text-primary)]">
            {selection.title}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer le panneau contextuel"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-panel)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-5">
        {selection.image && (
          <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)]">
            <img
              src={selection.image}
              alt={selection.title}
              referrerPolicy="no-referrer"
              className="h-36 w-full object-cover"
            />
          </div>
        )}

        {selection.subtitle && (
          <p className="text-sm text-[var(--text-secondary)]">{selection.subtitle}</p>
        )}

        <div className="divide-y divide-[var(--border-subtle)] border-t border-b border-[var(--border-subtle)]">
          {selection.meta.map((item, idx) => {
            const Icon = idx === 0 ? Layers : idx === 1 ? User : idx === 2 ? MapPin : Calendar;
            return (
              <div key={item.label} className="flex items-start justify-between gap-3 py-3 text-xs">
                <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)] shrink-0">
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{item.label}</span>
                </span>
                <span className="text-right font-medium text-[var(--text-primary)] tabular-nums">
                  {item.value}
                </span>
              </div>
            );
          })}
        </div>

        {selection.notes && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-[var(--text-secondary)]">Notes</p>
            <p className="text-xs leading-relaxed text-[var(--text-primary)]">{selection.notes}</p>
          </div>
        )}
      </div>

      {selection.onOpenFull && (
        <div className="border-t border-[var(--border-subtle)] p-4">
          <Button variant="primary" className="w-full" onClick={selection.onOpenFull}>
            <span>Ouvrir la fiche complète</span>
            <ArrowUpRight className="h-4 w-4" />
          </Button>
        </div>
      )}
    </aside>
  );
}

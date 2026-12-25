import React from 'react';
import { Briefcase, CheckSquare, FileText, Users, StickyNote, Calendar, Truck } from 'lucide-react';
import type { ModuleResource, RoleKey } from '../types/domain';
import { hasPermission } from '../domain/rbac';
import { Modal } from './ui/Primitives';

export function QuickCreate({
  open,
  role,
  onClose,
  onSelect,
}: {
  open: boolean;
  role: RoleKey;
  onClose: () => void;
  onSelect: (module: ModuleResource, action: string) => void;
}) {
  const items: Array<{
    module: ModuleResource;
    action: string;
    label: string;
    desc: string;
    Icon: React.FC<{ className?: string }>;
  }> = [
    { module: 'projects', action: 'new', label: 'Nouveau chantier', desc: 'Projet multi-activités avec phases et contrôle qualité', Icon: Briefcase },
    { module: 'crm', action: 'new', label: 'Nouveau client / fournisseur', desc: 'Créer une fiche partenaire commerciale', Icon: Users },
    { module: 'finance', action: 'new-invoice', label: 'Nouveau devis / facture', desc: 'Calcul automatique HT, TVA et TTC exact', Icon: FileText },
    { module: 'planning', action: 'new-task', label: 'Nouvelle tâche', desc: 'Assigner avec échéance, priorité et notification', Icon: CheckSquare },
    { module: 'planning', action: 'new-event', label: 'Nouvel événement', desc: 'Planifier un rendez-vous ou contrôle chantier', Icon: Calendar },
    { module: 'assets', action: 'new', label: 'Nouveau véhicule / équipement', desc: 'Ajouter un véhicule ou matériel au parc avec maintenance', Icon: Truck },
    { module: 'notes', action: 'new', label: 'Nouvelle note', desc: 'Observation privée ou partagée liée à un dossier', Icon: StickyNote },
  ];

  const allowed = items.filter((item) => hasPermission(role, item.module, 'create'));

  return (
    <Modal open={open} title="Création rapide" onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-2">
        {allowed.map(({ module, action, label, desc, Icon }) => (
          <button
            key={action + module}
            type="button"
            onClick={() => {
              onClose();
              onSelect(module, action);
            }}
            className="flex flex-col items-start gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 text-left transition-colors hover:border-[var(--accent)] hover:bg-[var(--bg-panel-elevated)] cursor-pointer"
          >
            <Icon className="h-5 w-5 text-[var(--accent-text)]" />
            <span className="text-sm font-semibold text-[var(--text-primary)]">{label}</span>
            <span className="text-xs text-[var(--text-secondary)]">{desc}</span>
          </button>
        ))}
      </div>
    </Modal>
  );
}

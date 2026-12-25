import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, ShieldCheck, UserCircle2 } from 'lucide-react';
import { apiRequest } from '../api/client';
import { ROLE_LABELS } from '../i18n/strings';
import type { UserProfile } from '../types/domain';
import { Button, Field, Modal, inputCls } from './ui/Primitives';

interface AccountModalProps {
  open: boolean;
  user: UserProfile;
  onClose: () => void;
}

export function AccountModal({ open, user, onClose }: AccountModalProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  function resetForm() {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setError(null);
    setSuccess(null);
    setShowPasswords(false);
  }

  function handleClose() {
    if (saving) return;
    resetForm();
    onClose();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (newPassword.length < 8) {
      setError('Le nouveau mot de passe doit contenir au moins 8 caractères.');
      return;
    }
    if (newPassword === currentPassword) {
      setError('Le nouveau mot de passe doit être différent du mot de passe actuel.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('La confirmation ne correspond pas au nouveau mot de passe.');
      return;
    }

    setSaving(true);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSuccess(
        'Votre mot de passe a été modifié avec succès. Par sécurité, vos autres sessions ouvertes ont été déconnectées.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de modifier le mot de passe pour le moment.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} title="Mon compte" onClose={handleClose}>
      <div className="space-y-5">
        <div className="flex items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)]/60 p-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)]">
            <UserCircle2 className="h-6 w-6" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[var(--text-primary)]">{user.fullName}</p>
            <p className="truncate text-xs text-[var(--text-secondary)]">{user.email}</p>
            <p className="mt-0.5 text-[11px] font-medium text-[var(--accent-text)]">
              {ROLE_LABELS.fr[user.role]}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
              <KeyRound className="h-4 w-4 text-[var(--accent-text)]" />
              <span>Modifier mon mot de passe</span>
            </div>
            <button
              type="button"
              onClick={() => setShowPasswords((v) => !v)}
              className="inline-flex items-center gap-1 text-xs text-[var(--accent-text)] hover:underline cursor-pointer"
            >
              {showPasswords ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              <span>{showPasswords ? 'Masquer' : 'Afficher'}</span>
            </button>
          </div>

          <Field label="Mot de passe actuel">
            <input
              type={showPasswords ? 'text' : 'password'}
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className={inputCls}
              placeholder="Saisissez votre mot de passe actuel"
            />
          </Field>

          <Field label="Nouveau mot de passe">
            <input
              type={showPasswords ? 'text' : 'password'}
              required
              minLength={8}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className={inputCls}
              placeholder="Minimum 8 caractères"
            />
          </Field>

          <Field label="Confirmer le nouveau mot de passe">
            <input
              type={showPasswords ? 'text' : 'password'}
              required
              minLength={8}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className={inputCls}
              placeholder="Répétez le nouveau mot de passe"
            />
          </Field>

          <p className="flex items-start gap-2 text-[11px] leading-relaxed text-[var(--text-secondary)]">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[var(--accent-text)]" />
            <span>
              Cette session reste ouverte. Tous vos autres appareils connectés seront automatiquement déconnectés.
            </span>
          </p>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-4 py-3 text-xs text-[var(--danger)]"
            >
              {error}
            </div>
          )}

          {success && (
            <div
              role="status"
              className="rounded-xl border border-[var(--success)]/40 bg-[var(--success-soft)] px-4 py-3 text-xs text-[var(--success)]"
            >
              {success}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={handleClose} disabled={saving}>
              Fermer
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Enregistrement…' : 'Mettre à jour'}
            </Button>
          </div>
        </form>
      </div>
    </Modal>
  );
}

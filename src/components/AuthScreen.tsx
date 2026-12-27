import React, { useEffect, useState } from 'react';
import { ShieldCheck, ArrowRight, KeyRound, Eye, EyeOff } from 'lucide-react';
import { apiRequest, setMemoryCsrfToken, setMemoryToken } from '../api/client';
import type { UserProfile } from '../types/domain';
import { Button, Field, inputCls } from './ui/Primitives';
import authHeroImg from '../assets/images/auth_coating_atelier_1797956978731.jpg';

interface AuthScreenProps {
  setupRequired: boolean;
  initialNotice?: string | null;
  onAuthenticated: (user: UserProfile, sessionId: string) => void;
}

export function AuthScreen({ setupRequired, initialNotice, onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'setup' | 'welcome' | 'login' | 'request' | 'recover'>(setupRequired ? 'setup' : 'welcome');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [deviceName] = useState('Poste Windows ERP');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(initialNotice || null);

  useEffect(() => {
    setMode(setupRequired ? 'setup' : 'welcome');
  }, [setupRequired]);

  useEffect(() => {
    setNotice(initialNotice || null);
  }, [initialNotice]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (mode === 'setup') {
      if (password.length < 8) {
        setError('Le mot de passe doit contenir au moins 8 caractères.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Les deux mots de passe ne correspondent pas.');
        return;
      }
      setLoading(true);
      try {
        const res = await apiRequest<{
          token: string;
          csrfToken?: string | null;
          sessionId: string;
          user: UserProfile;
        }>(
          '/api/auth/setup',
          {
            method: 'POST',
            body: JSON.stringify({ fullName, email, password, deviceName, platform: 'WINDOWS_ERP' }),
          }
        );
        setMemoryToken(res.token);
        setMemoryCsrfToken(res.csrfToken ?? null);
        onAuthenticated(res.user, res.sessionId);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erreur d’activation.');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (mode === 'request') {
      if (password.length < 8) {
        setError('Le mot de passe doit contenir au moins 8 caractères.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Les deux mots de passe ne correspondent pas.');
        return;
      }
      setLoading(true);
      try {
        const res = await apiRequest<{ message: string }>('/api/auth/request-account', {
          method: 'POST',
          body: JSON.stringify({ fullName, email, password }),
        });
        setNotice(res.message);
        setPassword('');
        setConfirmPassword('');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Impossible d’envoyer la demande.');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (mode === 'recover') {
      setLoading(true);
      try {
        const res = await apiRequest<{ message: string }>('/api/auth/recover', {
          method: 'POST',
          body: JSON.stringify({ email }),
        });
        setNotice(res.message);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erreur lors de la demande.');
      } finally {
        setLoading(false);
      }
      return;
    }

    setLoading(true);
    try {
      const res = await apiRequest<{
        token: string;
        csrfToken?: string | null;
        sessionId: string;
        user: UserProfile;
      }>(
        '/api/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({ email, password, deviceName, platform: 'WINDOWS_ERP' }),
        }
      );
      setMemoryToken(res.token);
      setMemoryCsrfToken(res.csrfToken ?? null);
      onAuthenticated(res.user, res.sessionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connexion impossible.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative min-h-screen overflow-hidden bg-[#08070b] text-[var(--text-primary)] grid lg:grid-cols-12 items-stretch before:pointer-events-none before:absolute before:-left-40 before:-top-40 before:h-[520px] before:w-[520px] before:rounded-full before:bg-[#8e174b]/15 before:blur-[120px] after:pointer-events-none after:absolute after:-bottom-48 after:right-0 after:h-[560px] after:w-[560px] after:rounded-full after:bg-fuchsia-900/10 after:blur-[130px]">
      {/* Visual brand panel — burgundy & charcoal editorial overlay */}
      <div className="relative z-10 hidden lg:flex lg:col-span-6 overflow-hidden border-r border-white/[0.08] bg-[#120D10]">
        <img
          src={authHeroImg}
          alt="Atelier industriel de revêtements, peinture et protection de surfaces"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full scale-[1.035] object-cover opacity-65 saturate-[.82]"
        />
        <div className="absolute inset-0 bg-[linear-gradient(115deg,rgba(8,7,11,.92),rgba(30,8,20,.48)_48%,rgba(8,7,11,.88)),linear-gradient(to_top,#08070b,transparent_68%)]" />
        <div className="relative z-10 flex flex-col justify-between p-12 xl:p-16 w-full">
          <div className="flex items-center gap-3">
            <img src="/icon.svg" alt="" className="h-10 w-10 rounded-xl shadow-lg" />
            <div>
              <span className="block font-display text-2xl font-extrabold tracking-[0.2em] text-transparent bg-clip-text bg-gradient-to-r from-white via-[#f4dce7] to-[#df8eaf]">
                REVÊTEMENT
              </span>
              <span className="block text-[10px] font-medium tracking-[0.18em] text-[#E5A3B2]">
                PEINTURE · DÉCORATION · PROTECTION
              </span>
            </div>
          </div>
          <div className="max-w-xl space-y-6">
            <p className="inline-flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.28em] text-[#e69abd]">NOIR IMPÉRIAL · ESPACE DE PILOTAGE</p>
            <h1 className="font-display text-4xl xl:text-5xl font-bold leading-[1.12] tracking-[-0.035em] text-[#F9F1F5]">
              Pilotage centralisé de vos chantiers et opérations.
            </h1>
            <p className="max-w-md text-[15px] leading-7 text-[#D8CBD0]">
              Suivez vos projets, devis, factures, stocks, équipes et parc matériel depuis une interface unique, sécurisée et conçue pour un usage quotidien.
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-2 text-xs text-[#C7B3BA]">
              <span>Accès par rôle</span>
              <span aria-hidden="true">·</span>
              <span>Sessions révocables</span>
              <span aria-hidden="true">·</span>
              <span>Données centralisées</span>
            </div>
          </div>
        </div>
      </div>

      {/* Form panel */}
      <div className="relative z-10 lg:col-span-6 flex items-center justify-center p-6 sm:p-12 xl:p-16">
        <div className="w-full max-w-md space-y-8 rounded-[32px] border border-[#d98bad]/15 bg-[linear-gradient(145deg,rgba(39,24,39,.94),rgba(18,14,22,.97)_52%,rgba(11,10,15,.98))] p-7 sm:p-10 shadow-[0_34px_110px_-48px_rgba(0,0,0,.98),0_0_70px_-38px_rgba(148,27,75,.62),inset_0_1px_0_rgba(255,255,255,.055)] backdrop-blur-2xl">
          <div className="space-y-2">
            <div className="lg:hidden mb-6 flex items-center gap-3">
              <img src="/icon.svg" alt="" className="h-9 w-9 rounded-xl" />
              <div>
                <span className="block font-display text-xl font-bold tracking-[0.14em] text-[var(--text-primary)]">
                  REVÊTEMENT
                </span>
                <span className="block text-[10px] tracking-[0.14em] text-[var(--accent-text)]">
                  PEINTURE · DÉCORATION · PROTECTION
                </span>
              </div>
            </div>
            <h2 className="font-display text-[28px] font-bold tracking-tight text-[var(--text-primary)]">
              {mode === 'setup'
                ? 'Initialisation de l’entreprise'
                : mode === 'welcome'
                ? 'Bienvenue sur REVÊTEMENT'
                : mode === 'request'
                ? 'Créer un compte'
                : mode === 'recover'
                ? 'Récupération d’accès'
                : 'Connexion'}
            </h2>
            <p className="text-sm text-[var(--text-secondary)]">
              {mode === 'setup'
                ? 'Créez l’unique compte Propriétaire pour activer votre espace REVÊTEMENT.'
                : mode === 'welcome'
                ? 'Choisissez une option pour accéder à votre espace de travail.'
                : mode === 'request'
                ? 'Envoyez une demande de création de compte. L’accès sera activé uniquement après validation par l’administrateur.'
                : mode === 'recover'
                ? 'La réinitialisation du mot de passe est effectuée par l’administrateur de l’entreprise.'
                : 'Connectez-vous avec votre adresse e-mail professionnelle.'}
            </p>
          </div>

          {mode === 'welcome' ? (
            <div className="space-y-3">
              <Button type="button" variant="primary" className="w-full" onClick={() => { setError(null); setNotice(null); setMode('login'); }}>
                <ArrowRight className="h-4 w-4" />
                <span>Se connecter</span>
              </Button>
              <Button type="button" variant="secondary" className="w-full" onClick={() => { setError(null); setNotice(null); setMode('request'); }}>
                <ShieldCheck className="h-4 w-4" />
                <span>Créer un compte</span>
              </Button>
              <p className="text-center text-[11px] leading-relaxed text-[var(--text-secondary)]">Les nouvelles demandes sont soumises à l’approbation de l’administrateur.</p>
            </div>
          ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            {(mode === 'setup' || mode === 'request') && (
              <Field label={mode === 'setup' ? 'Nom complet du Propriétaire' : 'Nom complet'}>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className={inputCls}
                />
              </Field>
            )}

            <Field label="Adresse e-mail professionnelle">
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                className={inputCls}
                placeholder="nom@entreprise.dz"
              />
            </Field>

            {mode !== 'recover' && (
              <Field label="Mot de passe">
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    className={`${inputCls} pr-10`}
                    placeholder={mode === 'login' ? 'Votre mot de passe' : 'Minimum 8 caractères'}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </Field>
            )}

            {(mode === 'setup' || mode === 'request') && (
              <Field label="Confirmer le mot de passe">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  className={inputCls}
                  placeholder="Répétez le mot de passe"
                />
              </Field>
            )}

            {mode === 'login' && (
              <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                Les comptes collaborateurs sont créés après validation par l’administrateur de votre entreprise.
              </p>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-4 py-3 text-xs text-[var(--danger)]"
              >
                {error}
              </div>
            )}

            {notice && (
              <div
                role="status"
                className="rounded-xl border border-[var(--success)]/40 bg-[var(--success-soft)] px-4 py-3 text-xs text-[var(--success)]"
              >
                {notice}
              </div>
            )}

            <Button type="submit" variant="primary" disabled={loading} className="w-full">
              {loading ? (
                'Veuillez patienter…'
              ) : mode === 'setup' ? (
                <>
                  <ShieldCheck className="h-4 w-4" />
                  <span>Activer et ouvrir l’ERP</span>
                </>
              ) : mode === 'request' ? (
                <>
                  <ShieldCheck className="h-4 w-4" />
                  <span>Envoyer la demande</span>
                </>
              ) : mode === 'recover' ? (
                <>
                  <KeyRound className="h-4 w-4" />
                  <span>Voir la procédure</span>
                </>
              ) : (
                <>
                  <span>Se connecter</span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </Button>
          </form>
          )}

          {mode !== 'setup' && mode !== 'welcome' && (
          <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between pt-2 text-xs text-[var(--text-secondary)]">
            {mode === 'login' ? (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setNotice(null);
                  setMode('recover');
                }}
                className="whitespace-nowrap hover:text-[var(--accent-text)] transition-colors cursor-pointer"
              >
                Mot de passe oublié ?
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setNotice(null);
                  setMode('login');
                }}
                className="whitespace-nowrap hover:text-[var(--accent-text)] transition-colors cursor-pointer"
              >
                Retour à la connexion
              </button>
            )}
            <span className="whitespace-nowrap text-[var(--text-muted)]">Connexion chiffrée &amp; révocable</span>
          </div>
          )}
        </div>
      </div>
    </div>
  );
}

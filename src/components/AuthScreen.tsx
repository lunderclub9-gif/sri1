import React, { useEffect, useState } from 'react';
import { ShieldCheck, ArrowRight, KeyRound, Eye, EyeOff, ArrowLeft, UserPlus } from 'lucide-react';
import { apiRequest, setMemoryCsrfToken, setMemoryToken } from '../api/client';
import type { UserProfile } from '../types/domain';
import { Button, Field, inputCls } from './ui/Primitives';
import { CommercialShowcaseModal } from './CommercialShowcaseModal';
import authHeroImg from '../assets/images/auth_coating_atelier_1797956978731.jpg';

interface AuthScreenProps {
  setupRequired: boolean;
  initialNotice?: string | null;
  onAuthenticated: (user: UserProfile, sessionId: string) => void;
}

type AuthMode = 'welcome' | 'login' | 'register' | 'recover';

const USERNAME_CLIENT_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{2,39}$/;

function detectPlatform(): { platform: 'WINDOWS_ERP' | 'WEB'; deviceName: string } {
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    return { platform: 'WINDOWS_ERP', deviceName: 'Poste Windows ERP' };
  }
  return { platform: 'WEB', deviceName: 'Navigateur Web' };
}

export function AuthScreen({ setupRequired, initialNotice, onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>('welcome');
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(initialNotice || null);
  const [registrationComplete, setRegistrationComplete] = useState(false);
  const [showcaseOpen, setShowcaseOpen] = useState(false);

  useEffect(() => {
    setNotice(initialNotice || null);
  }, [initialNotice]);

  function switchMode(nextMode: AuthMode, keepNotice = false) {
    setMode(nextMode);
    setError(null);
    if (!keepNotice) setNotice(null);
    setRegistrationComplete(false);
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowConfirmPassword(false);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const { platform, deviceName } = detectPlatform();

    if (mode === 'register') {
      const trimmedName = fullName.trim();
      const trimmedUsername = username.trim().toLowerCase();
      const trimmedEmail = email.trim().toLowerCase();

      if (trimmedName.length < 2) {
        setError('Veuillez saisir votre nom complet (minimum 2 caractères).');
        return;
      }
      if (trimmedUsername.length < 3 || !USERNAME_CLIENT_REGEX.test(trimmedUsername)) {
        setError(
          "Le nom d'utilisateur doit contenir entre 3 et 40 caractères (lettres, chiffres, point, tiret ou souligné)."
        );
        return;
      }
      if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        setError('Veuillez saisir une adresse e-mail valide.');
        return;
      }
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
        if (setupRequired) {
          const res = await apiRequest<{
            token: string;
            csrfToken?: string | null;
            sessionId: string;
            user: UserProfile;
          }>('/api/auth/setup', {
            method: 'POST',
            body: JSON.stringify({
              fullName: trimmedName,
              username: trimmedUsername,
              email: trimmedEmail,
              password,
              deviceName,
              platform,
            }),
          });
          setMemoryToken(res.token);
          setMemoryCsrfToken(res.csrfToken ?? null);
          onAuthenticated(res.user, res.sessionId);
        } else {
          const res = await apiRequest<{ message: string }>('/api/auth/request-account', {
            method: 'POST',
            body: JSON.stringify({
              fullName: trimmedName,
              username: trimmedUsername,
              email: trimmedEmail,
              password,
            }),
          });
          setNotice(res.message);
          setRegistrationComplete(true);
          setIdentifier(trimmedUsername || trimmedEmail);
          setPassword('');
          setConfirmPassword('');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Impossible de créer le compte.');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (mode === 'recover') {
      const target = identifier.trim();
      if (!target) {
        setError("Veuillez saisir votre adresse e-mail ou votre nom d'utilisateur.");
        return;
      }
      setLoading(true);
      try {
        const res = await apiRequest<{ message: string }>('/api/auth/recover', {
          method: 'POST',
          body: JSON.stringify({ identifier: target, email: target }),
        });
        setNotice(res.message);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erreur lors de la demande.');
      } finally {
        setLoading(false);
      }
      return;
    }

    // Login flow
    const loginId = identifier.trim();
    if (!loginId) {
      setError("Veuillez saisir votre adresse e-mail ou votre nom d'utilisateur.");
      return;
    }
    if (!password) {
      setError('Veuillez saisir votre mot de passe.');
      return;
    }

    setLoading(true);
    try {
      const res = await apiRequest<{
        token: string;
        csrfToken?: string | null;
        sessionId: string;
        user: UserProfile;
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier: loginId,
          email: loginId,
          password,
          deviceName,
          platform,
        }),
      });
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
            <p className="inline-flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.28em] text-[#e69abd]">
              NOIR IMPÉRIAL · ESPACE DE PILOTAGE
            </p>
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

      {/* Authentication panel */}
      <div className="relative z-10 lg:col-span-6 flex items-center justify-center p-6 sm:p-12 xl:p-16">
        <div className="w-full max-w-md space-y-7 rounded-[32px] border border-[#d98bad]/15 bg-[linear-gradient(145deg,rgba(39,24,39,.94),rgba(18,14,22,.97)_52%,rgba(11,10,15,.98))] p-7 sm:p-10 shadow-[0_34px_110px_-48px_rgba(0,0,0,.98),0_0_70px_-38px_rgba(148,27,75,.62),inset_0_1px_0_rgba(255,255,255,.055)] backdrop-blur-2xl">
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
              {mode === 'welcome'
                ? 'Bienvenue sur REVÊTEMENT'
                : mode === 'register'
                ? 'Créer un compte'
                : mode === 'recover'
                ? 'Mot de passe oublié ?'
                : 'Se connecter'}
            </h2>
            <p className="text-sm text-[var(--text-secondary)]">
              {mode === 'welcome'
                ? 'Connectez-vous à votre espace existant ou créez un nouveau compte pour démarrer.'
                : mode === 'register'
                ? setupRequired
                  ? 'Initialisez l’espace entreprise en créant le premier compte Propriétaire.'
                  : 'Créez votre profil. Votre accès sera activé dès validation par l’administrateur.'
                : mode === 'recover'
                ? 'Indiquez votre identifiant pour consulter la procédure de réinitialisation sécurisée.'
                : "Accédez à votre espace avec votre adresse e-mail ou votre nom d'utilisateur."}
            </p>
          </div>

          {notice && mode === 'welcome' && (
            <div
              role="status"
              className="rounded-xl border border-[var(--warning)]/40 bg-[var(--warning-soft)] px-4 py-3 text-xs text-[var(--warning)]"
            >
              {notice}
            </div>
          )}

          {mode === 'welcome' ? (
            <div className="space-y-3.5 pt-1">
              <Button
                type="button"
                variant="primary"
                className="w-full py-3.5 text-sm font-semibold"
                onClick={() => switchMode('login')}
              >
                <ArrowRight className="h-4 w-4" />
                <span>Se connecter</span>
              </Button>
              <Button
                type="button"
                variant="secondary"
                className="w-full py-3.5 text-sm font-semibold"
                onClick={() => switchMode('register')}
              >
                <UserPlus className="h-4 w-4" />
                <span>Créer un compte</span>
              </Button>
              <p className="pt-2 text-center text-[11px] leading-relaxed text-[var(--text-muted)]">
                Compte unifié compatible Web, Windows et Android.
              </p>
              <div className="text-center">
                <button
                  type="button"
                  onClick={() => setShowcaseOpen(true)}
                  className="text-xs font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
                >
                  Découvrir les offres &amp; tarifs
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'register' && (
                <>
                  <Field label={setupRequired ? 'Nom complet du Propriétaire' : 'Nom complet'}>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      autoComplete="name"
                      className={inputCls}
                      placeholder="Ex. Amine Benali"
                    />
                  </Field>

                  <Field label="Nom d'utilisateur">
                    <input
                      type="text"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      autoComplete="username"
                      className={inputCls}
                      placeholder="Ex. amine.benali"
                    />
                  </Field>

                  <Field label="Adresse e-mail">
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
                </>
              )}

              {(mode === 'login' || mode === 'recover') && (
                <Field label="Adresse e-mail / Nom d'utilisateur">
                  <input
                    type="text"
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    autoComplete="username"
                    className={inputCls}
                    placeholder="nom@entreprise.dz ou identifiant"
                  />
                </Field>
              )}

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

              {mode === 'register' && (
                <Field label="Confirmer le mot de passe">
                  <div className="relative">
                    <input
                      type={showConfirmPassword ? 'text' : 'password'}
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      autoComplete="new-password"
                      className={`${inputCls} pr-10`}
                      placeholder="Répétez le mot de passe"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((v) => !v)}
                      aria-label={showConfirmPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </Field>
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

              {registrationComplete ? (
                <Button
                  type="button"
                  variant="primary"
                  className="w-full"
                  onClick={() => switchMode('login', true)}
                >
                  <ArrowRight className="h-4 w-4" />
                  <span>Se connecter</span>
                </Button>
              ) : (
                <Button type="submit" variant="primary" disabled={loading} className="w-full">
                  {loading ? (
                    'Veuillez patienter…'
                  ) : mode === 'register' ? (
                    <>
                      <ShieldCheck className="h-4 w-4" />
                      <span>Créer un compte</span>
                    </>
                  ) : mode === 'recover' ? (
                    <>
                      <KeyRound className="h-4 w-4" />
                      <span>Obtenir la procédure</span>
                    </>
                  ) : (
                    <>
                      <span>Se connecter</span>
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </Button>
              )}
            </form>
          )}

          {mode !== 'welcome' && (
            <div className="space-y-3 border-t border-white/[0.08] pt-4 text-xs text-[var(--text-secondary)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => switchMode('welcome')}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap hover:text-[var(--accent-text)] transition-colors cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Accueil</span>
                </button>
                {mode === 'login' ? (
                  <button
                    type="button"
                    onClick={() => switchMode('recover')}
                    className="whitespace-nowrap hover:text-[var(--accent-text)] transition-colors cursor-pointer"
                  >
                    Mot de passe oublié ?
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="whitespace-nowrap hover:text-[var(--accent-text)] transition-colors cursor-pointer"
                  >
                    Se connecter
                  </button>
                )}
              </div>
              {mode === 'login' && (
                <button
                  type="button"
                  onClick={() => switchMode('register')}
                  className="w-full text-center text-[var(--text-muted)] hover:text-[var(--accent-text)] transition-colors cursor-pointer"
                >
                  Nouveau sur REVÊTEMENT ? <span className="font-semibold text-[var(--accent-text)]">Créer un compte</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <CommercialShowcaseModal
        open={showcaseOpen}
        onClose={() => setShowcaseOpen(false)}
        onSelectRegister={() => switchMode('register')}
      />
    </div>
  );
}

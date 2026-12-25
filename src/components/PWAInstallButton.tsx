import { useState } from 'react';
import { Download, MonitorSmartphone, Share, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { Button } from './ui/Primitives';

interface PWAInstallButtonProps {
  compact?: boolean;
  label?: string;
}

export function PWAInstallButton({ compact = false, label = 'Installer' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  // Already running as an installed desktop/mobile app
  if (isInstalled) {
    return null;
  }

  // Native Chromium / Edge / Android install prompt
  if (isInstallable) {
    return (
      <Button
        variant={compact ? 'secondary' : 'primary'}
        size="sm"
        onClick={install}
        title="Installer REVÊTEMENT sur cet appareil (Windows / Android)"
        className="whitespace-nowrap shrink-0"
      >
        <Download className="h-3.5 w-3.5" />
        <span className={compact ? 'hidden xl:inline' : ''}>{label}</span>
      </Button>
    );
  }

  // iOS Safari guided install
  if (isIOS) {
    return (
      <>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setShowGuide(true)}
          className="whitespace-nowrap shrink-0"
        >
          <Share className="h-3.5 w-3.5" />
          <span className={compact ? 'hidden xl:inline' : ''}>Installer</span>
        </Button>

        {showGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
            <div className="w-full max-w-sm rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-panel)] p-6 shadow-2xl">
              <div className="flex items-start justify-between gap-3">
                <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                  Installer sur iPhone / iPad
                </h3>
                <button
                  onClick={() => setShowGuide(false)}
                  aria-label="Fermer"
                  className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-panel-elevated)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <ol className="mt-3 space-y-2 text-sm text-[var(--text-secondary)]">
                <li>
                  1. Appuyez sur <strong className="text-[var(--text-primary)]">Partager</strong> dans la barre Safari.
                </li>
                <li>
                  2. Sélectionnez <strong className="text-[var(--text-primary)]">Sur l&apos;écran d&apos;accueil</strong>.
                </li>
                <li>
                  3. Validez avec <strong className="text-[var(--text-primary)]">Ajouter</strong> pour lancer en plein écran.
                </li>
              </ol>
              <Button variant="primary" size="md" className="mt-5 w-full" onClick={() => setShowGuide(false)}>
                Compris
              </Button>
            </div>
          </div>
        )}
      </>
    );
  }

  // Fallback subtle install button for desktop browsers before beforeinstallprompt fires
  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        title="Installer en application Windows / Android"
        className={`inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)]/40 hover:bg-[var(--bg-panel-elevated)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'h-8 px-2.5' : 'h-9 px-3'
        }`}
      >
        <MonitorSmartphone className="h-3.5 w-3.5 text-[var(--accent)]" />
        <span className={compact ? 'hidden 2xl:inline' : ''}>{label}</span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-panel)] p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                  Installer REVÊTEMENT
                </h3>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  Application autonome pour Windows et Android
                </p>
              </div>
              <button
                onClick={() => setShowGuide(false)}
                aria-label="Fermer"
                className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-panel-elevated)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-sm text-[var(--text-secondary)]">
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3.5">
                <p className="text-xs font-semibold text-[var(--text-primary)]">Windows (Chrome / Edge)</p>
                <p className="mt-1 text-xs leading-relaxed">
                  Cliquez sur l&apos;icône <strong className="text-[var(--text-primary)]">Installer l&apos;application</strong> à droite de la barre d&apos;adresse (ou menu ⋮ → Applications → Installer ce site).
                </p>
              </div>
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3.5">
                <p className="text-xs font-semibold text-[var(--text-primary)]">Android (Chrome)</p>
                <p className="mt-1 text-xs leading-relaxed">
                  Ouvrez le menu ⋮ en haut à droite puis sélectionnez <strong className="text-[var(--text-primary)]">Installer l&apos;application</strong> pour l&apos;ajouter à l&apos;écran d&apos;accueil.
                </p>
              </div>
            </div>
            <Button variant="primary" size="md" className="mt-5 w-full" onClick={() => setShowGuide(false)}>
              Fermer
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl border border-[var(--warning)]/40 bg-[var(--bg-nav)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] shadow-xl no-print"
    >
      <WifiOff className="h-3.5 w-3.5 text-[var(--warning)]" />
      Mode hors ligne — Données locales affichées
    </div>
  );
}

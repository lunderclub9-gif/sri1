import React, { useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, RotateCcw, Trash2, Check, ShieldCheck, AlertTriangle } from 'lucide-react';
import {
  captureVideoFrameToJpeg,
  compressImageFile,
  isCameraApiSupported,
  stopCameraStream,
  type CompressedImageResult,
} from '../services/cameraService';
import { Button, Modal } from './ui/Primitives';

interface CameraCaptureModalProps {
  open: boolean;
  title?: string;
  contextLabel?: string;
  onClose: () => void;
  onCapture: (result: CompressedImageResult) => void;
}

function formatKo(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

export function CameraCaptureModal({
  open,
  title = 'Capture photo / document',
  contextLabel,
  onClose,
  onCapture,
}: CameraCaptureModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [step, setStep] = useState<'intro' | 'live' | 'preview'>('intro');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [captured, setCaptured] = useState<CompressedImageResult | null>(null);
  const cameraSupported = isCameraApiSupported();

  const stopStream = () => {
    stopCameraStream(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  useEffect(() => {
    if (!open) {
      stopStream();
      setStep('intro');
      setError('');
      setCaptured(null);
      setBusy(false);
    }
    return () => {
      stopStream();
    };
  }, [open]);

  const startCamera = async () => {
    if (!cameraSupported) {
      setError('Aucune caméra compatible détectée sur cet appareil. Utilisez la sélection depuis vos fichiers ou la galerie.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1600 },
          height: { ideal: 1200 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setStep('live');
      // Attach stream after video element renders
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setError(
          'Autorisation caméra refusée. Vous pouvez l’activer dans les paramètres du navigateur ou Windows, ou sélectionner une image depuis vos fichiers.'
        );
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setError('Aucune caméra n’est détectée sur ce poste. Sélectionnez une photo depuis vos fichiers.');
      } else {
        setError('Impossible d’ouvrir la caméra pour le moment. Utilisez la galerie ou vérifiez qu’aucune autre application n’utilise la caméra.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleTakeShot = () => {
    if (!videoRef.current) return;
    setError('');
    try {
      const result = captureVideoFrameToJpeg(videoRef.current, 'photo-revetement');
      stopStream();
      setCaptured(result);
      setStep('preview');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la capture.');
    }
  };

  const handlePickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      stopStream();
      const result = await compressImageFile(file);
      setCaptured(result);
      setStep('preview');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image invalide.');
    } finally {
      setBusy(false);
    }
  };

  const handleRetake = () => {
    setCaptured(null);
    setError('');
    if (cameraSupported) {
      void startCamera();
    } else {
      setStep('intro');
    }
  };

  const handleConfirm = () => {
    if (!captured) return;
    onCapture(captured);
    onClose();
  };

  return (
    <Modal open={open} title={title} onClose={onClose} wide>
      <div className="space-y-4">
        {contextLabel && (
          <p className="text-xs text-[var(--text-secondary)]">
            Élément associé : <strong className="text-[var(--text-primary)]">{contextLabel}</strong>
          </p>
        )}

        {error && (
          <div className="flex items-start gap-2.5 rounded-xl border border-[var(--warning)]/40 bg-[var(--warning-soft)] px-3.5 py-3 text-xs text-[var(--text-primary)]">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--warning)] mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => void handlePickFile(e)}
        />

        {step === 'intro' && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)]">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-[var(--text-primary)]">
                    Accès caméra à la demande uniquement
                  </p>
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                    REVÊTEMENT n’active la caméra que lorsque vous cliquez sur « Activer la caméra ». Les photos sont compressées automatiquement (lisibilité préservée) et conservées localement si le serveur est hors ligne avant envoi automatique.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center sm:justify-end">
              <Button variant="ghost" className="w-full sm:w-auto justify-center" onClick={onClose}>
                Annuler
              </Button>
              <Button
                variant="secondary"
                className="w-full sm:w-auto justify-center"
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
              >
                <ImagePlus className="h-4 w-4" />
                <span>Choisir depuis la galerie / fichiers</span>
              </Button>
              <Button
                variant="primary"
                className="w-full sm:w-auto justify-center"
                disabled={busy}
                onClick={() => void startCamera()}
              >
                <Camera className="h-4 w-4" />
                <span>{busy ? 'Ouverture…' : 'Activer la caméra'}</span>
              </Button>
            </div>
          </div>
        )}

        {step === 'live' && (
          <div className="space-y-4">
            <div className="relative overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-black">
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className="max-h-[58vh] w-full object-contain"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <Button
                variant="secondary"
                onClick={() => fileInputRef.current?.click()}
              >
                <ImagePlus className="h-4 w-4" />
                <span>Importer une image</span>
              </Button>
              <div className="flex items-center gap-2">
                <Button variant="ghost" onClick={onClose}>
                  Fermer
                </Button>
                <Button variant="primary" onClick={handleTakeShot}>
                  <Camera className="h-4 w-4" />
                  <span>Capturer la photo</span>
                </Button>
              </div>
            </div>
          </div>
        )}

        {step === 'preview' && captured && (
          <div className="space-y-4">
            <div className="overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-black/60 p-2">
              <img
                src={captured.previewDataUrl}
                alt="Aperçu avant enregistrement"
                className="max-h-[54vh] w-full rounded-xl object-contain"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs text-[var(--text-secondary)]">
              <span className="truncate font-medium text-[var(--text-primary)]">{captured.fileName}</span>
              <span className="font-mono-tabular">
                {captured.width}×{captured.height}px · {formatKo(captured.sizeBytes)}
                {captured.originalSizeBytes > captured.sizeBytes
                  ? ` (optimisée depuis ${formatKo(captured.originalSizeBytes)})`
                  : ''}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                variant="ghost"
                className="text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                onClick={() => {
                  setCaptured(null);
                  setStep('intro');
                }}
              >
                <Trash2 className="h-4 w-4" />
                <span>Supprimer</span>
              </Button>
              <Button variant="secondary" onClick={handleRetake}>
                <RotateCcw className="h-4 w-4" />
                <span>Reprendre</span>
              </Button>
              <Button variant="primary" onClick={handleConfirm}>
                <Check className="h-4 w-4" />
                <span>Utiliser cette photo</span>
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

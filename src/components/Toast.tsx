import React from 'react';
import { CheckCircle2, AlertCircle, AlertTriangle, Info, X } from 'lucide-react';

export type ToastKind = 'success' | 'error' | 'warning' | 'info';

export interface ToastMessage {
  id: number;
  kind: ToastKind;
  title: string;
  detail?: string;
}

interface ToastStackProps {
  toasts: ToastMessage[];
  onDismiss: (id: number) => void;
}

const icons = {
  success: CheckCircle2,
  error: AlertCircle,
  warning: AlertTriangle,
  info: Info,
};

const styles = {
  success: 'border-[rgba(229,195,120,0.4)] bg-[rgba(229,195,120,0.12)] text-[#e5c378]',
  error: 'border-red-500/40 bg-red-500/10 text-red-300',
  warning: 'border-amber-400/40 bg-amber-400/10 text-amber-200',
  info: 'border-[rgba(226,232,240,0.25)] bg-white/[0.08] text-[#f3f5f8]',
};

export const ToastStack: React.FC<ToastStackProps> = ({ toasts, onDismiss }) => (
  <div className="fixed bottom-5 right-4 z-[80] flex w-[min(360px,calc(100vw-2rem))] flex-col gap-2">
    {toasts.map((toast) => {
      const Icon = icons[toast.kind];
      return (
        <div
          key={toast.id}
          className={`rounded-2xl border px-3.5 py-3 shadow-2xl backdrop-blur-xl ${styles[toast.kind]}`}
        >
          <div className="flex items-start gap-2.5">
            <Icon size={17} className="mt-0.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="font-heading text-xs font-bold text-white">{toast.title}</p>
              {toast.detail && (
                <p className="mt-0.5 break-words font-mono text-[10px] leading-relaxed text-white/60">
                  {toast.detail}
                </p>
              )}
            </div>
            <button
              onClick={() => onDismiss(toast.id)}
              className="rounded p-0.5 text-white/40 hover:text-white"
              aria-label="Dismiss"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      );
    })}
  </div>
);

'use client';

import { Component, useEffect, useState, type ReactNode } from 'react';

/** True when the browser can create a WebGL context (some devices, VMs and locked-down browsers cannot). */
export function isWebglAvailable(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

class SceneBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}

/**
 * Keeps a 3D failure inside the viewport: without WebGL, after a rendering error or after the GPU
 * drops the context, the rest of the workspace (data, calculations, PDF) keeps working and the scene
 * can be restarted in place.
 */
export function SceneGuard({ children, className = 'lfg-3d-fallback' }: { children: ReactNode; className?: string }) {
  const [support, setSupport] = useState<'checking' | 'ok' | 'unsupported'>('checking');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setSupport(isWebglAvailable() ? 'ok' : 'unsupported');
  }, []);

  if (support === 'checking') return null;
  if (support === 'unsupported') {
    return (
      <div className={className} role="status">
        <strong>3D-просмотр недоступен</strong>
        <span>
          Браузер или устройство не поддерживает WebGL. Данные проекта, расчёты и PDF для фабрики работают без 3D.
        </span>
      </div>
    );
  }
  return (
    <SceneBoundary
      key={attempt}
      fallback={
        <div className={className} role="alert">
          <strong>3D-сцена остановилась</strong>
          <span>Ошибка отрисовки или потеря видеоконтекста. Данные проекта не затронуты.</span>
          <button type="button" className="lf-btn lf-btn--sm" onClick={() => setAttempt(value => value + 1)}>
            Перезапустить 3D
          </button>
        </div>
      }
    >
      {children}
    </SceneBoundary>
  );
}

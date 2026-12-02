'use client';

import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { resolveComposition } from '@/geometry/resolve';
import type { Composition } from '@/geometry/schema';
import type { RfqTier } from '@/rfq/detailed';
import type { RfqLanguage } from '@/rfq/quick';
import { openCompositionStore } from '@/storage/compositions';
import { issueRfqDocument } from '../documents/issueRfqDocument';
import type { ProjectSnapshot } from '@/storage/projects';
import {
  AlertIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FilePdfIcon,
  LayersIcon,
  RefreshIcon,
  ShieldIcon,
} from '../icons';
import {
  visualMaterialPresets,
  type CameraPreset,
} from '../geometry/helpers';
import type { SelectionTarget } from '../geometry/Scene3D';
import { SceneGuard } from '../geometry/SceneGuard';
import { componentLooksFromProject } from '../geometry/visual/looks';
import { routes } from '../routes';
import {
  formatIssuePath,
  languageOptions,
  requestDetailedRfqText,
  requestQuickRfqText,
} from '../quick-rfq/helpers';
import {
  buildPreviewCompositionFromProject,
  buildReviewAudit,
  mapIssuePathToStep,
} from './installationAnd3d';
import type { WizardStepId } from './wizardState';

const Scene3D = dynamic(() => import('../geometry/Scene3D').then((mod) => mod.Scene3D), {
  ssr: false,
  loading: () => (
    <div className="lfw-3d-placeholder">
      <RefreshIcon size={18} className="lf-spin" />
      <span>Инициализация 3D-предпросмотра…</span>
    </div>
  ),
});

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

const cameraPresets: { id: CameraPreset; label: string }[] = [
  { id: 'iso', label: '3D' },
  { id: 'top', label: 'Сверху' },
  { id: 'front', label: 'Спереди' },
  { id: 'side', label: 'Сбоку' },
];

type Review3DStageProps = {
  snapshot: ProjectSnapshot;
  linkedComposition?: Composition;
  saving: boolean;
  onSaveProject: () => Promise<boolean>;
  onCompositionLinked: (composition: Composition) => void;
  onJumpStep: (step: WizardStepId) => void;
  onBack: () => void;
};

export function Review3DStage({
  snapshot,
  linkedComposition,
  saving,
  onSaveProject,
  onCompositionLinked,
  onJumpStep,
  onBack,
}: Review3DStageProps) {
  const router = useRouter();
  const { project } = snapshot;

  // 3D viewport controls (pure presentation, never mutate project data)
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('iso');
  const [cameraTrigger, setCameraTrigger] = useState(0);
  const [selection, setSelection] = useState<SelectionTarget>(null);
  const [opening3d, setOpening3d] = useState(false);
  const captureRef = useRef<(() => string | null) | null>(null);

  // RFQ export controls
  const [tier, setTier] = useState<RfqTier>('detailed');
  const [language, setLanguage] = useState<RfqLanguage>('en-zh');
  const [releaseNote, setReleaseNote] = useState('');
  const [pdfStatus, setPdfStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfFilename, setPdfFilename] = useState('');
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [showPdfPreview, setShowPdfPreview] = useState(false);

  const [textLoading, setTextLoading] = useState(false);
  const [rfqText, setRfqText] = useState<string | null>(null);
  const [copiedText, setCopiedText] = useState(false);
  const [navBusy, setNavBusy] = useState<string | null>(null);

  const pdfUrlRef = useRef<string | null>(null);
  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  const preview3d = useMemo(() => {
    if (linkedComposition) {
      try {
        return {
          composition: linkedComposition,
          resolved: resolveComposition(linkedComposition),
          isEstimatedPreview: false,
          notes: [] as string[],
          linked: true,
        };
      } catch {
        // Fallback to generated preview if linked composition has an issue
      }
    }
    return { ...buildPreviewCompositionFromProject(project), linked: false };
  }, [linkedComposition, project]);

  const audit = useMemo(
    () => buildReviewAudit(project, linkedComposition),
    [linkedComposition, project],
  );

  // Pick a visual material finish matching project materials when available
  const visualPreset = useMemo(() => {
    const firstMat = project.components[0]?.materials[0];
    if (firstMat?.material === 'solidBrass' || firstMat?.material === 'copper') {
      return visualMaterialPresets.find((p) => p.id === 'satinBrass') ?? visualMaterialPresets[0];
    }
    if (
      firstMat?.material === 'steel' ||
      firstMat?.material === 'stainlessSteel' ||
      firstMat?.material === 'aluminium'
    ) {
      return visualMaterialPresets.find((p) => p.id === 'matteBlack') ?? visualMaterialPresets[0];
    }
    return visualMaterialPresets[0];
  }, [project.components]);

  const looks = useMemo(() => componentLooksFromProject(project), [project]);

  const saveFailedMessage =
    'Проект не сохранён: проверьте выделенные поля или сохраните заново. Переход и выпуск PDF остановлены, чтобы документ совпадал с сохранённым проектом.';

  async function handleSafeNavigate(targetPath: string, key: string) {
    setNavBusy(key);
    try {
      if (!(await onSaveProject())) {
        setPdfError(saveFailedMessage);
        return;
      }
      router.push(targetPath);
    } finally {
      setNavBusy(null);
    }
  }

  async function handleOpen3dStudio() {
    setOpening3d(true);
    try {
      if (!(await onSaveProject())) {
        setPdfError(saveFailedMessage);
        return;
      }
      if (!linkedComposition) {
        try {
          const store = await openCompositionStore();
          try {
            const existing = await store.list();
            // Only a composition saved in 3D Studio is linked. The estimated preview is never stored:
            // Studio opens it as an unsaved draft so placeholder levels cannot reach the RFQ unseen.
            const match = existing.find((item) => item.composition.projectId === project.id);
            if (match) onCompositionLinked(match.composition);
          } finally {
            store.close();
          }
        } catch {
          // Non-fatal: still navigate to 3D Studio
        }
      }
      router.push(routes.studio3d(project.id));
    } finally {
      setOpening3d(false);
    }
  }

  async function handleGeneratePdf() {
    setPdfStatus('loading');
    setPdfError(null);
    try {
      if (!(await onSaveProject())) {
        setPdfStatus('error');
        setPdfError(saveFailedMessage);
        return;
      }
      const { blob, filename } = await issueRfqDocument({
        snapshot,
        composition: linkedComposition,
        tier,
        language,
        releaseNote,
        historyNote: releaseNote.trim() || 'Выпущено из шага 6 Конфигуратора',
        unknownCount: audit.openItems.length,
      });

      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
      const nextUrl = URL.createObjectURL(blob);
      pdfUrlRef.current = nextUrl;
      setPdfUrl(nextUrl);
      setPdfFilename(filename);
      setPdfStatus('ready');
      triggerDownload(blob, filename);
    } catch (err) {
      setPdfStatus('error');
      const message =
        err && typeof err === 'object' && 'message' in err
          ? String((err as { message: unknown }).message)
          : 'Не удалось сформировать PDF. Проверьте поля проекта и повторите попытку.';
      setPdfError(message);
    }
  }

  async function handleFetchAndCopyText() {
    setTextLoading(true);
    setCopiedText(false);
    setPdfError(null);
    try {
      await onSaveProject();
      const response =
        tier === 'detailed'
          ? await requestDetailedRfqText(snapshot, language, {
              composition: linkedComposition,
              releaseNote: releaseNote.trim() || undefined,
            })
          : await requestQuickRfqText(snapshot, language, linkedComposition);
      setRfqText(response.text);
      try {
        await navigator.clipboard.writeText(response.text);
        setCopiedText(true);
        setTimeout(() => setCopiedText(false), 2400);
      } catch {
        // Clipboard permission denied — text preview still displayed below
      }
    } catch {
      setPdfError('Не удалось получить двуязычный текст RFQ с сервера.');
    } finally {
      setTextLoading(false);
    }
  }

  const openCount = audit.openItems.length;
  const errorCount = audit.validationIssues.length;

  return (
    <section aria-labelledby="lfw-stage6-title" className="lfw-review-stage">
      <div className="lfw-stage-head lfw-stage-head--quiet">
        <div>
          <h1 id="lfw-stage6-title">Проверка и запрос фабрике</h1>
          <p>Посмотрите светильник в 3D и выпустите PDF для фабрики (EN / 中文).</p>
        </div>
      </div>

      {/* The picture first: the luminaire as it will look. */}
      <div className="lfw-showcase">
        <div className="lfw-3d-viewport lfw-showcase-viewport" id="lfw-stage6-3d-viewport">
          <SceneGuard className="lfw-3d-placeholder">
            <Scene3D
              resolved={preview3d.resolved}
              selection={selection}
              onSelect={setSelection}
              cameraPreset={cameraPreset}
              cameraTrigger={cameraTrigger}
              materialPreset={visualPreset}
              lightMode="auto"
              showAxes={false}
              showDimensions={false}
              showRoomPlanes={true}
              captureRef={captureRef}
              looks={looks}
            />
          </SceneGuard>
        </div>
        <span
          className={`lfw-showcase-note ${
            preview3d.linked ? 'lfw-showcase-note--user' : linkedComposition ? 'lfw-showcase-note--danger' : ''
          }`}
        >
          {preview3d.linked && linkedComposition
            ? `3D-композиция из 3D Studio: ${linkedComposition.name}`
            : linkedComposition
              ? 'Связанная 3D-композиция содержит ошибку · показан оценочный предпросмотр'
              : 'Предпросмотр по параметрам проекта · оценочно'}
        </span>
        <div className="lfw-showcase-dock" role="toolbar" aria-label="Вид 3D">
          {cameraPresets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`lfw-dock-btn${cameraPreset === preset.id ? ' lfw-dock-btn--active' : ''}`}
              aria-pressed={cameraPreset === preset.id}
              onClick={() => {
                setCameraPreset(preset.id);
                setCameraTrigger((n) => n + 1);
              }}
            >
              {preset.label}
            </button>
          ))}
          <span className="lfw-dock-sep" aria-hidden="true" />
          <button
            id="lfw-open-3d-link"
            type="button"
            className="lfw-dock-btn"
            aria-label="Редактировать в 3D Studio"
            disabled={opening3d}
            onClick={() => void handleOpen3dStudio()}
          >
            <LayersIcon size={14} />
            <span>{opening3d ? 'Открываем…' : 'Редактировать в 3D Studio'}</span>
          </button>
        </div>
      </div>
      <p className="lfw-showcase-caption">
        Элементов в сцене: <strong>{preview3d.resolved.elements.length}</strong>
        <span aria-hidden="true"> · </span>
        Потолок {project.mounting.ceilingFromFloorMm ? <strong>{project.mounting.ceilingFromFloorMm.value} мм</strong> : 'не задан'}
        <span aria-hidden="true"> · </span>
        Стол {project.mounting.tabletopFromFloorMm ? <strong>{project.mounting.tabletopFromFloorMm.value} мм</strong> : 'не задан'}
      </p>
      {preview3d.notes.length > 0 && (
        <details className="lfw-disclosure lfw-showcase-notes">
          <summary>Что на картинке оценено ({preview3d.notes.length})</summary>
          <ul>
            {preview3d.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </details>
      )}

      {/* One card: what is ready, what the factory confirms, one main action. */}
      <div className="lfw-panel lfw-release">
        <div className="lfw-release-status">
          <div className={`lfw-release-state ${audit.canExportPdf ? 'lfw-release-state--ok' : 'lfw-release-state--error'}`}>
            {audit.canExportPdf ? <CheckIcon size={18} /> : <AlertIcon size={18} />}
            <div>
              <strong>{audit.canExportPdf ? 'Готово к выпуску PDF' : `Исправьте ошибки: ${errorCount}`}</strong>
              <span>
                {openCount > 0
                  ? `${openCount} пунктов уйдут фабрике на подтверждение — они не заменяются выдуманными значениями.`
                  : 'Ключевые разделы заполнены.'}
              </span>
            </div>
          </div>

          <div className="lfw-release-tags">
            <span className={`lf-badge ${project.strictMaterials ? 'lf-badge--documentation' : 'lf-badge--unknown'}`}>
              <ShieldIcon size={13} /> Strict Materials: {project.strictMaterials ? 'ВКЛ' : 'ВЫКЛ'}
            </span>
            {audit.readiness.hasSolidBrass && <span className="lf-badge lf-badge--brass">Solid Brass</span>}
            {audit.readiness.hasGenuineLeather && <span className="lf-badge lf-badge--brass">Genuine Leather</span>}
          </div>

          {audit.validationIssues.length > 0 && (
            <div className="lfw-diag-row lfw-diag-row--error" role="alert">
              <AlertIcon size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <ul className="lfw-issue-list">
                {audit.validationIssues.map((issue, idx) => (
                  <li key={`${issue.path.join('.')}-${idx}`}>
                    <span>
                      {formatIssuePath(issue.path, project)}: {issue.message}
                    </span>
                    <button
                      type="button"
                      className="lf-btn lf-btn--sm lf-btn--subtle"
                      onClick={() => onJumpStep(mapIssuePathToStep(issue.path))}
                    >
                      Исправить
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {audit.mounting.conflictCount > 0 && (
            <div className="lfw-diag-row lfw-diag-row--error" role="alert">
              <AlertIcon size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <span style={{ flex: 1 }}>Конфликт монтажных высот ({audit.mounting.conflictCount}): проверьте потолок, стол и нижние точки.</span>
              <button type="button" className="lf-btn lf-btn--sm" onClick={() => onJumpStep('installation')}>
                К монтажу
              </button>
            </div>
          )}

          {openCount > 0 && (
            <details className="lfw-disclosure">
              <summary>Что уйдёт фабрике на подтверждение ({openCount})</summary>
              <ul className="lfw-open-list">
                {audit.openItems.map((item, idx) => (
                  <li key={`${item.category}-${idx}`} className="lfw-open-item">
                    <span>{item.labelRu}</span>
                    <button
                      type="button"
                      className="lf-btn lf-btn--sm lf-btn--subtle"
                      onClick={() => onJumpStep(item.targetStep)}
                    >
                      Уточнить
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}

          <p className="lfw-release-provenance">
            По документации {audit.readiness.documentationCount} · Ваши данные {audit.readiness.userCount} · Оценки{' '}
            {audit.readiness.estimatedCount}
          </p>
        </div>

        <div className="lfw-release-action">
          <div className="lf-segment" role="group" aria-label="Язык документа RFQ">
            {languageOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className="lf-segment-btn"
                aria-pressed={language === opt.id}
                onClick={() => setLanguage(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            id="lfw-generate-pdf-btn"
            type="button"
            className="lf-btn lf-btn--primary lfw-release-cta"
            disabled={!audit.canExportPdf || pdfStatus === 'loading'}
            onClick={() => void handleGeneratePdf()}
          >
            <FilePdfIcon size={16} />
            <span>
              {pdfStatus === 'loading'
                ? 'Формируем PDF A4…'
                : `Сформировать и скачать ${tier === 'detailed' ? 'Detailed' : 'Quick'} RFQ PDF`}
            </span>
          </button>

          <details className="lfw-disclosure">
            <summary>Параметры документа</summary>
            <div className="lfw-field">
              <span className="lf-label">Формат пакета</span>
              <div className="lf-segment" role="group" aria-label="Уровень документа RFQ">
                <button
                  id="lfw-tier-quick"
                  type="button"
                  className="lf-segment-btn"
                  aria-pressed={tier === 'quick'}
                  onClick={() => setTier('quick')}
                >
                  Quick RFQ
                </button>
                <button
                  id="lfw-tier-detailed"
                  type="button"
                  className="lf-segment-btn"
                  aria-pressed={tier === 'detailed'}
                  onClick={() => setTier('detailed')}
                >
                  Detailed RFQ (с перечнем деталей)
                </button>
              </div>
            </div>
            {tier === 'detailed' && (
              <div className="lfw-field">
                <label htmlFor="lfw-release-note">Комментарий к версии</label>
                <input
                  id="lfw-release-note"
                  type="text"
                  maxLength={400}
                  placeholder="Например: первичный запрос цены и срока"
                  value={releaseNote}
                  onChange={(e) => setReleaseNote(e.target.value)}
                />
              </div>
            )}
            <button
              id="lfw-copy-rfq-text-btn"
              type="button"
              className="lf-btn lf-btn--sm"
              disabled={!audit.canExportPdf || textLoading}
              onClick={() => void handleFetchAndCopyText()}
            >
              {copiedText ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
              <span>{textLoading ? 'Загрузка…' : copiedText ? 'Текст скопирован' : 'Скопировать текст запроса'}</span>
            </button>
          </details>

          {pdfError && (
            <div className="lfw-diag-row lfw-diag-row--error" role="alert">
              <AlertIcon size={15} />
              <span>{pdfError}</span>
            </div>
          )}

          {pdfStatus === 'ready' && pdfUrl && (
            <div className="lfw-diag-row lfw-diag-row--ok" role="status">
              <CheckIcon size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <div style={{ flex: 1 }}>
                <strong>PDF сформирован: {pdfFilename}</strong>
                <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                  <a id="lfw-download-pdf-link" href={pdfUrl} download={pdfFilename} className="lf-btn lf-btn--sm">
                    <DownloadIcon size={13} /> Скачать снова
                  </a>
                  <button
                    type="button"
                    className="lf-btn lf-btn--sm lf-btn--subtle"
                    onClick={() => setShowPdfPreview((prev) => !prev)}
                  >
                    {showPdfPreview ? 'Скрыть предпросмотр' : 'Показать PDF здесь'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {showPdfPreview && pdfUrl && (
            <iframe id="lfw-stage6-pdf-iframe" title="Предпросмотр RFQ PDF" src={pdfUrl} className="lfw-inline-pdf" />
          )}

          {rfqText && (
            <details className="lfw-text-preview" open>
              <summary>Двуязычный текст запроса ({language.toUpperCase()})</summary>
              <pre>{rfqText}</pre>
            </details>
          )}

          <div className="lfw-release-links">
            <button
              id="lfw-open-documents-link"
              type="button"
              className="lf-btn lf-btn--sm lf-btn--subtle"
              disabled={navBusy !== null}
              onClick={() => void handleSafeNavigate(routes.documents(project.id), 'documents')}
            >
              <FilePdfIcon size={14} />
              <span>{navBusy === 'documents' ? 'Сохраняем…' : 'Документы и ревизии'}</span>
            </button>
            <button
              id="lfw-open-quick-rfq-link"
              type="button"
              className="lf-btn lf-btn--sm lf-btn--subtle"
              disabled={navBusy !== null}
              onClick={() => void handleSafeNavigate(routes.quickRfq(project.id), 'quick-rfq')}
            >
              <ExternalLinkIcon size={14} />
              <span>{navBusy === 'quick-rfq' ? 'Сохраняем…' : 'Быстрый RFQ'}</span>
            </button>
          </div>
        </div>
      </div>

      <div className="lfw-footer-nav">
        <button type="button" className="lf-btn lf-btn--subtle" onClick={onBack}>
          ← Назад к монтажу
        </button>
      </div>
    </section>
  );
}
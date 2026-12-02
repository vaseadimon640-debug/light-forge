'use client';

import './wizard.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { GeminiDrawingAnalysis, GeminiPhotoAnalysis } from '@/ai/gemini-contract';
import { createMyline } from '@/domain/myline';
import { newProject, projectSchema, withSourcedLightChoice, type Project } from '@/domain/project';
import type { Composition } from '@/geometry/schema';
import { openCompositionStore } from '@/storage/compositions';
import { loadStudioPreferences } from '@/storage/preferences';
import { openDrawingStore } from '@/storage/drawings';
import { openProjectStore, ProjectConflictError, type ProjectSnapshot } from '@/storage/projects';
import { projectFromSearch, searchResponseSchema, type SearchResult } from '@/visual-search/catalogue';
import {
  applyGeminiProposals,
  buildDrawingProposals,
  buildPhotoProposals,
  GeminiClientError,
  requestGeminiDrawingAnalysis,
  requestGeminiPhotoAnalysis,
} from '../quick-rfq/geminiAutofill';
import { removePhotoFromSnapshot, setPrimaryPhoto } from '../quick-rfq/helpers';
import { DimensionsStage } from './DimensionsStage';
import { InstallationStage } from './InstallationStage';
import { LightingStage } from './LightingStage';
import { MaterialsStage } from './MaterialsStage';
import { Review3DStage } from './Review3DStage';
import { UploadStage } from './UploadStage';
import {
  commitWizardProject,
  computeStepBadges,
  createWizardHistory,
  originalsForProject,
  processWizardUploads,
  redoWizardHistory,
  undoWizardHistory,
  WIZARD_STEPS,
  type AttachedDrawing,
  type WizardStepId,
} from './wizardState';

/** What the number next to each step counts (shown as a tooltip). */
const stepBadgeMeaning: Record<WizardStepId, string> = {
  upload: '— фото и чертежей загружено',
  dimensions: '— размеров заполнено',
  materials: '— деталей с материалами',
  lighting: '— параметров света задано',
  installation: '— заказ',
  studio3d: '— компонентов в проекте',
};

export function ConfiguratorWizard() {
  const searchParams = useSearchParams();
  const requestedProjectId = searchParams.get('rfqProject');
  const requestedNew = searchParams.get('new') === '1';
  const requestedExample = searchParams.get('example');
  const requestedStep = WIZARD_STEPS.find((item) => item.id === searchParams.get('step'))?.id;

  const [history, setHistory] = useState(() => createWizardHistory(newProject()));
  // Session pool of original photo bytes; undo/redo never prunes it (see originalsForProject).
  const [blobPool, setBlobPool] = useState<Record<string, Blob>>({});
  const [drawings, setDrawings] = useState<AttachedDrawing[]>([]);
  const [step, setStep] = useState<WizardStepId>('upload');
  const [manualFields, setManualFields] = useState<Set<string>>(() => new Set());

  const [uploadErrors, setUploadErrors] = useState<string[]>([]);
  const [searchOriginals, setSearchOriginals] = useState(false);
  const [requireConsent, setRequireConsent] = useState(true);
  const [consentGranted, setConsentGranted] = useState(true);

  const [analyzing, setAnalyzing] = useState(false);
  const [analysisStageText, setAnalysisStageText] = useState<string | null>(null);
  const [analysisError, setAnalysisError] = useState<{ code: string; message: string } | null>(null);
  const [aiPhoto, setAiPhoto] = useState<GeminiPhotoAnalysis | null>(null);
  const [aiDrawing, setAiDrawing] = useState<GeminiDrawingAnalysis | null>(null);
  const [originalMatches, setOriginalMatches] = useState<SearchResult[]>([]);
  const [installationMode, setInstallationMode] = useState<'standard' | 'advanced'>('standard');
  const [linkedComposition, setLinkedComposition] = useState<Composition | undefined>(undefined);

  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error' | 'conflict'>('idle');
  const [hydrated, setHydrated] = useState(false);
  const dirtyRef = useRef(false);
  /** `updatedAt` of the stored copy this editor last loaded or saved (undefined = never stored). */
  const baseUpdatedAtRef = useRef<string | undefined>(undefined);

  const project = history.present;
  const originals = useMemo(() => originalsForProject(project, blobPool), [project, blobPool]);
  const snapshot: ProjectSnapshot = useMemo(() => ({ project, originals }), [project, originals]);
  // Latest state for saves that run outside React's render cycle (leaving the page, async callbacks).
  const latestRef = useRef({ snapshot, drawings });
  latestRef.current = { snapshot, drawings };
  const currentIdRef = useRef(project.id);
  currentIdRef.current = project.id;
  const persistRef = useRef<((target: ProjectSnapshot, targetDrawings?: AttachedDrawing[], updateUrl?: boolean) => Promise<boolean>) | null>(null);
  const [loadNotice, setLoadNotice] = useState<string | null>(null);
  const manualFieldsRef = useRef(manualFields);
  manualFieldsRef.current = manualFields;

  useEffect(() => {
    const prefs = loadStudioPreferences();
    setRequireConsent(prefs.requireExternalAiConsent);
    // Keep explicit unchecked default if commercial PDF drawing is uploaded, or pre-allow once user toggles
    setConsentGranted(!prefs.requireExternalAiConsent);
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [step]);

  // Object URLs for uploaded photos (revoked cleanly on change/unmount)
  const [photoUrls, setPhotoUrls] = useState<Record<string, string>>({});
  const urlMapRef = useRef<Record<string, string>>({});
  useEffect(() => {
    for (const url of Object.values(urlMapRef.current)) URL.revokeObjectURL(url);
    const next: Record<string, string> = {};
    for (const p of project.photos) {
      const blob = originals[p.id];
      if (blob) next[p.id] = URL.createObjectURL(blob);
    }
    urlMapRef.current = next;
    setPhotoUrls(next);
    return () => {
      for (const url of Object.values(urlMapRef.current)) URL.revokeObjectURL(url);
      urlMapRef.current = {};
    };
  }, [originals, project.photos]);

  /** Replaces the whole editing session (another project, a new one or the MYLINE preset). */
  const resetSession = useCallback(
    (next: { project: Project; originals: Record<string, Blob>; drawings: AttachedDrawing[]; storedUpdatedAt?: string }) => {
      setHistory(createWizardHistory(next.project));
      setBlobPool(next.originals);
      setDrawings(next.drawings);
      setAiPhoto(null);
      setAiDrawing(null);
      setOriginalMatches([]);
      setManualFields(new Set());
      setLinkedComposition(undefined);
      setUploadErrors([]);
      setAnalysisError(null);
      baseUpdatedAtRef.current = next.storedUpdatedAt;
      dirtyRef.current = false;
      setSaveState(next.storedUpdatedAt ? 'saved' : 'idle');
      setInstallationMode(
        next.project.mounting.ceilingFromFloorMm ||
          next.project.mounting.tabletopFromFloorMm ||
          next.project.mounting.placements.length > 0 ||
          next.project.components.length > 1
          ? 'advanced'
          : 'standard',
      );
    },
    [],
  );

  // Load the project named in ?rfqProject=ID (with its drawings and linked 3D composition), or start a
  // new one for ?new=1. The editor stays locked until this finishes so early edits cannot be overwritten.
  useEffect(() => {
    let active = true;
    async function hydrate() {
      // The URL was just updated to the project already open here (after its first save): keep editing.
      if (requestedProjectId && !requestedNew && requestedProjectId === currentIdRef.current) {
        setHydrated(true);
        return;
      }
      setHydrated(false);
      setLoadNotice(null);
      // Switching projects on the same page: store pending edits of the one being left first.
      if (dirtyRef.current) await persistRef.current?.(latestRef.current.snapshot, latestRef.current.drawings, false);
      if (!active) return;
      if (requestedProjectId && !requestedNew) {
        try {
          const store = await openProjectStore();
          let existing: ProjectSnapshot | undefined;
          try {
            existing = await store.get(requestedProjectId);
          } finally {
            store.close();
          }
          if (!active) return;
          if (existing) {
            let storedDrawings: AttachedDrawing[] = [];
            try {
              const drawingStore = await openDrawingStore();
              try {
                storedDrawings = (await drawingStore.get(existing.project.id)).map((item) => ({
                  id: item.id,
                  name: item.name,
                  size: item.size,
                  type: item.type,
                  file: new File([item.blob], item.name, { type: item.type }),
                }));
              } finally {
                drawingStore.close();
              }
            } catch {
              // Drawings are optional; the project itself is intact.
            }
            if (!active) return;
            resetSession({
              project: existing.project,
              originals: existing.originals,
              drawings: storedDrawings,
              storedUpdatedAt: existing.project.updatedAt,
            });
            // ?step= (e.g. from “Продолжить работу” on the dashboard) opens the step that needs attention.
            if (requestedStep) setStep(requestedStep);

            try {
              const compStore = await openCompositionStore();
              try {
                const savedComps = await compStore.list();
                const linked = savedComps.find(
                  (item) => item.composition.projectId === existing.project.id,
                );
                if (active) setLinkedComposition(linked?.composition);
              } finally {
                compStore.close();
              }
            } catch {
              // Linked 3D composition lookup is optional
            }
          } else {
            setLoadNotice('Проект по ссылке не найден в этом браузере — открыт новый черновик.');
            resetSession({ project: newProject(), originals: {}, drawings: [] });
          }
        } catch {
          setLoadNotice('Не удалось прочитать проект из хранилища браузера — открыт новый черновик.');
          resetSession({ project: newProject(), originals: {}, drawings: [] });
        }
      } else if (requestedExample === 'myline') {
        // ?example=myline opens the MYLINE reference project as a new, autosaved project.
        resetSession({ project: createMyline(), originals: {}, drawings: [] });
        dirtyRef.current = true;
        setStep('dimensions');
      } else if (requestedNew && baseUpdatedAtRef.current !== undefined) {
        // Switching from a stored project to ?new=1 on the same page starts a clean draft.
        resetSession({ project: newProject(), originals: {}, drawings: [] });
      }
      if (active) setHydrated(true);
    }
    void hydrate();
    return () => {
      active = false;
    };
  }, [requestedExample, requestedNew, requestedProjectId, requestedStep, resetSession]);

  const persistSnapshot = useCallback(async (target: ProjectSnapshot, targetDrawings?: AttachedDrawing[], updateUrl = true): Promise<boolean> => {
    const valid = projectSchema.safeParse(target.project);
    if (!valid.success) {
      setSaveState('error');
      return false;
    }
    setSaveState('saving');
    try {
      const store = await openProjectStore();
      let saved: ProjectSnapshot;
      try {
        saved = await store.save(
          { project: valid.data, originals: target.originals },
          { expectedUpdatedAt: baseUpdatedAtRef.current },
        );
      } finally {
        store.close();
      }
      baseUpdatedAtRef.current = saved.project.updatedAt;
      const drawingsToStore = targetDrawings ?? latestRef.current.drawings;
      try {
        const drawingStore = await openDrawingStore();
        try {
          await drawingStore.put(
            saved.project.id,
            drawingsToStore.map((item) => ({ id: item.id, name: item.name, size: item.size, type: 'application/pdf' as const, blob: item.file })),
          );
        } finally {
          drawingStore.close();
        }
      } catch {
        // The project is saved; drawings will be retried on the next save.
      }
      dirtyRef.current = false;
      setSaveState('saved');
      // Give the URL the project id so a reload or a shared link reopens this project.
      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        if (updateUrl && url.pathname === '/configure' && url.searchParams.get('rfqProject') !== saved.project.id) {
          url.searchParams.delete('new');
          url.searchParams.delete('example');
          url.searchParams.set('rfqProject', saved.project.id);
          window.history.replaceState(window.history.state, '', `${url.pathname}?${url.searchParams.toString()}`);
        }
        window.dispatchEvent(new Event('light-forge-project-saved'));
      }
      return true;
    } catch (error) {
      setSaveState(error instanceof ProjectConflictError ? 'conflict' : 'error');
      return false;
    }
  }, []);

  persistRef.current = persistSnapshot;

  // Debounced autosave whenever user edits project or drawings
  useEffect(() => {
    if (!hydrated || !dirtyRef.current || saveState === 'conflict') return;
    const timer = setTimeout(() => {
      void persistSnapshot({ project, originals }, drawings);
    }, 650);
    return () => clearTimeout(timer);
  }, [drawings, hydrated, originals, persistSnapshot, project, saveState]);

  // Never drop the last edits: flush when leaving the wizard or the page, and warn while a save is pending.
  useEffect(() => {
    const flush = () => {
      if (dirtyRef.current) void persistSnapshot(latestRef.current.snapshot, latestRef.current.drawings, false);
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      flush();
      event.preventDefault();
    };
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', onBeforeUnload);
      flush();
    };
  }, [persistSnapshot]);

  const handleUpdateProject = useCallback(
    (mutator: (p: Project) => Project, touchedKey?: string) => {
      dirtyRef.current = true;
      setSaveState((prev) => (prev === 'conflict' ? prev : 'idle'));
      if (touchedKey) {
        setManualFields((prev) => new Set(prev).add(touchedKey));
      }
      setHistory((prev) => commitWizardProject(prev, mutator(prev.present), touchedKey));
    },
    [],
  );

  const handleUndo = useCallback(() => {
    dirtyRef.current = true;
    setHistory((prev) => undoWizardHistory(prev));
  }, []);

  const handleRedo = useCallback(() => {
    dirtyRef.current = true;
    setHistory((prev) => redoWizardHistory(prev));
  }, []);

  // Keyboard shortcuts for Undo (Ctrl+Z) & Redo (Ctrl+Y / Ctrl+Shift+Z)
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) handleRedo();
        else handleUndo();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        handleRedo();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRedo, handleUndo]);

  const handleAddFiles = useCallback(
    (files: File[]) => {
      const res = processWizardUploads(snapshot, drawings, files);
      setUploadErrors(res.errors);
      if (res.addedDrawings.length > 0) {
        dirtyRef.current = true;
        setDrawings((prev) => [...prev, ...res.addedDrawings]);
      }
      if (res.addedPhotoCount > 0) {
        dirtyRef.current = true;
        setBlobPool((prev) => ({ ...prev, ...res.snapshot.originals }));
        setHistory((prev) => commitWizardProject(prev, res.snapshot.project));
      }
      setAnalysisError(null);
    },
    [drawings, snapshot],
  );

  const handleSelectPrimaryPhoto = useCallback(
    (photoId: string) => {
      dirtyRef.current = true;
      const next = setPrimaryPhoto(snapshot, photoId);
      setHistory((prev) => commitWizardProject(prev, next.project));
    },
    [snapshot],
  );

  const handleRemovePhoto = useCallback(
    (photoId: string) => {
      dirtyRef.current = true;
      const next = removePhotoFromSnapshot(snapshot, photoId);
      setHistory((prev) => commitWizardProject(prev, next.project));
    },
    [snapshot],
  );

  const handleRemoveDrawing = useCallback((drawingId: string) => {
    dirtyRef.current = true;
    setDrawings((prev) => prev.filter((d) => d.id !== drawingId));
  }, []);

  const handleLoadMylinePreset = useCallback(() => {
    // Keep pending edits of the project being replaced, then start the MYLINE example as a new project.
    if (dirtyRef.current) void persistRef.current?.(latestRef.current.snapshot, latestRef.current.drawings, false);
    resetSession({ project: createMyline(), originals: {}, drawings: [] });
    dirtyRef.current = true;
    setStep('dimensions');
  }, [resetSession]);

  const handleImportCatalogueResult = useCallback(
    (result: SearchResult, sku?: string) => {
      const variant = sku
        ? result.variants?.find((v) => v.sku === sku)
        : result.variants?.[0];
      const imported = projectFromSearch(result, variant).project;
      const importedComp = imported.components[0];

      handleUpdateProject((p) => {
        const comp = p.components[0];
        const nextDims = { ...comp.dimensions };
        for (const [k, v] of Object.entries(importedComp.dimensions)) {
          if (v && !manualFields.has(`dim:${k}`)) {
            nextDims[k as keyof typeof nextDims] = v;
          }
        }
        const nextLight =
          importedComp.light.dimming && !manualFields.has('light:dimming')
            ? withSourcedLightChoice(comp.light, 'dimming', importedComp.light.dimming, 'documentation')
            : comp.light;
        return {
          ...p,
          name:
            !manualFields.has('name') && (p.name === 'Новый светильник' || !p.name.trim())
              ? imported.name
              : p.name,
          code: !manualFields.has('code') && imported.code ? imported.code : p.code,
          components: p.components.map((item, idx) =>
            idx === 0 ? { ...item, dimensions: nextDims, light: nextLight } : item,
          ),
        };
      });
    },
    [handleUpdateProject, manualFields],
  );

  const handleRecognizeAndFill = useCallback(async () => {
    const primaryPhoto =
      project.photos.find((p) => p.id === project.primaryPhotoId) ?? project.photos[0];
    const firstDrawing = drawings[0];

    if (!primaryPhoto && !firstDrawing) return;

    setAnalyzing(true);
    setAnalysisError(null);
    const analysedProjectId = project.id;
    let nextPhotoRes: GeminiPhotoAnalysis | null = aiPhoto;
    let nextDrawingRes: GeminiDrawingAnalysis | null = aiDrawing;
    let freshPhoto: GeminiPhotoAnalysis | null = null;
    let freshDrawing: GeminiDrawingAnalysis | null = null;

    try {
      if (primaryPhoto && originals[primaryPhoto.id]) {
        setAnalysisStageText(`Отправка фото «${primaryPhoto.name}» в Gemini Vision…`);
        nextPhotoRes = await requestGeminiPhotoAnalysis(
          originals[primaryPhoto.id],
          primaryPhoto.name,
        );
        freshPhoto = nextPhotoRes;
        setAiPhoto(nextPhotoRes);
      }

      if (firstDrawing) {
        setAnalysisStageText(`Чтение технического чертежа «${firstDrawing.name}»…`);
        nextDrawingRes = await requestGeminiDrawingAnalysis(firstDrawing.file);
        freshDrawing = nextDrawingRes;
        setAiDrawing(nextDrawingRes);
      }

      if (searchOriginals) {
        const searchTerms = [
          nextDrawingRes?.identity.sku.value,
          nextDrawingRes?.identity.modelName.value,
          nextPhotoRes?.possibleBrand.value,
          nextPhotoRes?.possibleCollection.value,
          nextPhotoRes?.shape.value,
          nextPhotoRes?.suspectedMaterial.label,
        ]
          .filter(Boolean)
          .join(' ')
          .trim();

        if (searchTerms) {
          setAnalysisStageText('Отдельный поиск по каталогу оригиналов и спецификаций…');
          try {
            const searchRes = await fetch('/api/visual-search', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ query: searchTerms.slice(0, 120), mode: 'deep' }),
            });
            if (searchRes.ok) {
              const parsedSearch = searchResponseSchema.safeParse(await searchRes.json());
              if (parsedSearch.success) {
                setOriginalMatches(parsedSearch.data.results);
              }
            }
          } catch {
            // Non-fatal: catalogue search failure does not discard Gemini analysis
          }
        }
      }

      // Apply the results to the project as it is now, not as it was when the analysis started:
      // edits made while Gemini was working (and fields touched since) are kept.
      if ((freshPhoto || freshDrawing) && currentIdRef.current === analysedProjectId) {
        const touched = manualFieldsRef.current;
        setHistory((prev) => {
          let next = prev.present;
          if (freshPhoto) {
            const photoProposals = buildPhotoProposals(next, freshPhoto, touched);
            // Materials guessed from a photo are never applied automatically: they are offered on the
            // Materials step (AI palette) for an explicit choice. Other estimates are applied as `estimated`.
            const ids = new Set(
              photoProposals
                .filter((item) => item.defaultChecked && item.payload.kind !== 'material')
                .map((item) => item.id),
            );
            next = applyGeminiProposals(next, photoProposals, ids).project;
          }
          if (freshDrawing) {
            const drawingProposals = buildDrawingProposals(next, freshDrawing, touched);
            // Drawing values are applied with their provenance; only cited ones arrive as `documentation`,
            // and estimated materials wait for an explicit choice like photo guesses do.
            const ids = new Set(
              drawingProposals
                .filter((item) => item.defaultChecked && !(item.payload.kind === 'material' && item.source !== 'documentation'))
                .map((item) => item.id),
            );
            next = applyGeminiProposals(next, drawingProposals, ids).project;
          }
          return commitWizardProject(prev, next);
        });
        dirtyRef.current = true;
      }

      setStep('dimensions');
    } catch (error) {
      if (error instanceof GeminiClientError) {
        setAnalysisError({ code: error.code, message: error.message });
      } else {
        setAnalysisError({
          code: 'network_error',
          message: error instanceof Error ? error.message : 'Ошибка анализа Gemini AI.',
        });
      }
    } finally {
      setAnalyzing(false);
      setAnalysisStageText(null);
    }
  }, [aiDrawing, aiPhoto, drawings, manualFields, originals, project, searchOriginals]);

  const badges = useMemo(
    () => computeStepBadges(project, drawings.length),
    [drawings.length, project],
  );

  return (
    <div className="lfw-shell" data-wizard-step={step}>
      <header className="lfw-topbar">
        <div className="lfw-topbar-left">
          <span className="lfw-project-pill" title={project.name}>
            {project.name}
          </span>
          <span
            id="lfw-autosave-badge"
            className={`lfw-save-badge${saveState === 'saved' ? ' lfw-save-badge--saved' : ''}${saveState === 'conflict' || saveState === 'error' ? ' lfw-save-badge--error' : ''}`}
            role="status"
          >
            {!hydrated
              ? 'Загрузка…'
              : saveState === 'saving'
                ? 'Сохранение…'
                : saveState === 'saved'
                  ? 'Сохранено'
                  : saveState === 'error'
                    ? 'Не сохранено — проверьте поля'
                    : saveState === 'conflict'
                      ? 'Изменён в другой вкладке'
                      : 'Черновик'}
          </span>
        </div>

        <div className="lfw-topbar-actions">
          <button
            id="lfw-undo-btn"
            type="button"
            className="lf-btn lf-btn--subtle lf-btn--sm"
            disabled={history.past.length === 0}
            title="Отменить последнее изменение (Ctrl+Z)"
            onClick={handleUndo}
          >
            ↶ Отменить
          </button>
          <button
            id="lfw-redo-btn"
            type="button"
            className="lf-btn lf-btn--subtle lf-btn--sm"
            disabled={history.future.length === 0}
            title="Повторить изменение (Ctrl+Y)"
            onClick={handleRedo}
          >
            ↷ Повторить
          </button>
          <button
            id="lfw-save-now-btn"
            type="button"
            className="lf-btn lf-btn--subtle lf-btn--sm"
            onClick={() => void persistSnapshot(snapshot)}
          >
            Сохранить
          </button>
        </div>
      </header>

      <nav className="lfw-stepper-wrap" aria-label="Этапы создания светильника">
        <ol className="lfw-stepper">
          {WIZARD_STEPS.map((item) => {
            const badge = badges[item.id];
            return (
              <li key={item.id}>
                <button
                  id={`lfw-step-${item.id}`}
                  type="button"
                  className="lfw-step-btn"
                  aria-current={step === item.id ? 'step' : undefined}
                  onClick={() => setStep(item.id)}
                >
                  <span className="lfw-step-num" aria-hidden="true">
                    {item.index}
                  </span>
                  <span className="lfw-step-title">{item.shortTitle}</span>
                  {badge && (
                    <span className="lfw-step-count" title={`${badge} ${stepBadgeMeaning[item.id]}`}>
                      {badge}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      {saveState === 'conflict' && (
        <div className="lf-notice lf-notice--warning lfw-conflict-notice" role="alert">
          <span>
            Этот проект сохранён в другой вкладке или разделе после того, как вы открыли его здесь.
            Изменения на этой странице не записаны, чтобы не затереть ту версию.
          </span>
          <button
            type="button"
            className="lf-btn lf-btn--sm"
            onClick={() => window.location.reload()}
          >
            Открыть сохранённую версию
          </button>
        </div>
      )}
      {loadNotice && (
        <div className="lf-notice lf-notice--warning lfw-conflict-notice" role="status">
          <span>{loadNotice}</span>
        </div>
      )}

      <main className="lfw-stage-container" aria-busy={!hydrated}>
        {!hydrated ? (
          <p className="lfw-loading" role="status">Загрузка проекта…</p>
        ) : (
        <>
        {step === 'upload' && (
          <UploadStage
            project={project}
            photoUrls={photoUrls}
            drawings={drawings}
            uploadErrors={uploadErrors}
            searchOriginals={searchOriginals}
            onToggleSearchOriginals={setSearchOriginals}
            requireExternalAiConsent={requireConsent}
            externalAiConsentGranted={consentGranted}
            onToggleExternalAiConsent={setConsentGranted}
            analyzing={analyzing}
            analysisStageText={analysisStageText}
            analysisError={analysisError}
            onAddFiles={handleAddFiles}
            onSelectPrimaryPhoto={handleSelectPrimaryPhoto}
            onRemovePhoto={handleRemovePhoto}
            onRemoveDrawing={handleRemoveDrawing}
            onRecognizeAndFill={() => void handleRecognizeAndFill()}
            onContinueManual={() => setStep('dimensions')}
            onLoadMylinePreset={handleLoadMylinePreset}
          />
        )}

        {step === 'dimensions' && (
          <DimensionsStage
            project={project}
            photoUrls={photoUrls}
            drawings={drawings}
            aiPhoto={aiPhoto}
            aiDrawing={aiDrawing}
            originalMatches={originalMatches}
            onImportCatalogueResult={handleImportCatalogueResult}
            onUpdateProject={handleUpdateProject}
            onBack={() => setStep('upload')}
            onNext={() => setStep('materials')}
          />
        )}

        {step === 'materials' && (
          <MaterialsStage
            project={project}
            photoUrls={photoUrls}
            aiPhoto={aiPhoto}
            onUpdateProject={handleUpdateProject}
            onBack={() => setStep('dimensions')}
            onNext={() => setStep('lighting')}
          />
        )}

        {step === 'lighting' && (
          <LightingStage
            project={project}
            photoUrls={photoUrls}
            onUpdateProject={handleUpdateProject}
            onBack={() => setStep('materials')}
            onNext={() => setStep('installation')}
          />
        )}

        {step === 'installation' && (
          <InstallationStage
            project={project}
            photoUrls={photoUrls}
            mode={installationMode}
            onModeChange={setInstallationMode}
            onUpdateProject={handleUpdateProject}
            onBack={() => setStep('lighting')}
            onNext={() => setStep('studio3d')}
          />
        )}

        {step === 'studio3d' && (
          <Review3DStage
            snapshot={snapshot}
            linkedComposition={linkedComposition}
            saving={saveState === 'saving'}
            onSaveProject={() => persistSnapshot(snapshot)}
            onCompositionLinked={setLinkedComposition}
            onJumpStep={setStep}
            onBack={() => setStep('installation')}
          />
        )}
        </>
        )}
      </main>
    </div>
  );
}

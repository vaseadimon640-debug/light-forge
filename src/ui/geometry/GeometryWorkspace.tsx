'use client';


import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Project } from '@/domain/project';
import { createGeometryExample, createMylineComposition } from '@/geometry/examples';
import type { ResolvedComposition } from '@/geometry/result';
import type { Composition, Shape } from '@/geometry/schema';
import {
  exportComposition,
  importComposition,
  openCompositionStore,
  type SavedComposition,
} from '@/storage/compositions';
import { openProjectStore } from '@/storage/projects';
import { buildPreviewCompositionFromProject } from '@/ui/configurator/installationAnd3d';
import { CanopiesTab, SuspensionsTab } from './CanopiesSuspensionsTab';
import { CompositionLibraryModal } from './CompositionLibraryModal';
import { ElementsTab } from './ElementsTab';
import {
  addCanopyToComposition,
  addElementToComposition,
  addSuspensionToComposition,
  cloneCompositionWithNewId,
  linkCompositionToProject,
  removeCanopyExitFromComposition,
  removeCanopyFromComposition,
  removeElementAttachmentFromComposition,
  removeElementFromComposition,
  resolveCompositionViaApi,
  safeResolveLocal,
  visualMaterialPresets,
  type CameraPreset,
  type GeometryFieldIssue,
  type LightVisualMode,
} from './helpers';
import { LevelsSummaryTab } from './LevelsSummaryTab';
import type { SceneMode, SelectionTarget } from './Scene3D';
import { routes } from '../routes';
import { SceneGuard } from './SceneGuard';
import { SceneOutliner } from './SceneOutliner';
import { componentLooksFromProject } from './visual/looks';
import { createMyline } from '@/domain/myline';
import './geometry.css';

/** Adds a light caption strip under a 3D snapshot (bilingual, for the factory). */
async function captionSnapshot(dataUrl: string, lines: string[]): Promise<string> {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const scale = Math.max(1, image.width / 1200);
  const lineHeight = Math.round(20 * scale);
  const padding = Math.round(14 * scale);
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height + padding * 2 + lineHeight * lines.length;
  const context = canvas.getContext('2d');
  if (!context) return dataUrl;
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0);
  context.fillStyle = '#e4e2dc';
  context.fillRect(0, image.height, canvas.width, Math.max(1, Math.round(scale)));
  context.fillStyle = '#1a2326';
  context.textBaseline = 'top';
  lines.forEach((line, index) => {
    context.font = `${index === 0 ? 600 : 400} ${Math.round(13 * scale)}px system-ui, "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif`;
    context.fillText(line, padding, image.height + padding + index * lineHeight, canvas.width - padding * 2);
  });
  return canvas.toDataURL('image/png');
}

const Scene3D = dynamic(() => import('./Scene3D').then(mod => mod.Scene3D), {
  ssr: false,
  loading: () => (
    <div
      style={{
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: '#5a6a70',
        fontSize: 13,
      }}
    >
      Инициализация 3D-сцены React Three Fiber...
    </div>
  ),
});

type InspectorTab = 'elements' | 'canopies' | 'suspensions' | 'levels';

const cameraButtons: { id: CameraPreset; label: string }[] = [
  { id: 'iso', label: '3D' },
  { id: 'top', label: 'Сверху' },
  { id: 'front', label: 'Спереди' },
  { id: 'side', label: 'Сбоку' },
];

export function GeometryWorkspace() {
  const [composition, setComposition] = useState<Composition>(() => createMylineComposition());
  const [activeTab, setActiveTab] = useState<InspectorTab>('elements');
  // Nothing is highlighted until the user picks a piece: the showcase opens on the clean picture.
  const [selection, setSelection] = useState<SelectionTarget>(null);
  const [selectedElementId, setSelectedElementId] = useState<string>('mount-1');
  const [selectedCanopyId, setSelectedCanopyId] = useState<string | null>(null);
  const [selectedSuspensionId, setSelectedSuspensionId] = useState<string | null>(null);

  // Viewport presentation controls (strictly visual — never mutate canonical geometry data)
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('iso');
  const [cameraTrigger, setCameraTrigger] = useState<number>(0);
  // 'project' = each piece shows the finish recorded in the project.
  const [materialId, setMaterialId] = useState<string>('project');
  const lightMode: LightVisualMode = 'auto';
  const [sceneMode, setSceneMode] = useState<SceneMode>('showcase');
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(false);
  const [showAxes, setShowAxes] = useState<boolean>(true);
  const [showDimensions, setShowDimensions] = useState<boolean>(true);
  const [showRoomPlanes, setShowRoomPlanes] = useState<boolean>(true);
  const [compactViewport, setCompactViewport] = useState<boolean>(false);
  const [outlinerOpen, setOutlinerOpen] = useState<boolean>(false);
  const [mobilePane, setMobilePane] = useState<'scene' | 'outliner' | 'inspector'>('scene');

  // Linked RFQ projects + Server API verification & IndexedDB storage
  const [projects, setProjects] = useState<Project[]>([]);
  const [apiStatus, setApiStatus] = useState<{ state: 'idle' | 'checking' | 'ok' | 'error'; message: string }>({
    state: 'idle',
    message: '',
  });
  const [apiIssues, setApiIssues] = useState<GeometryFieldIssue[]>([]);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [savedItems, setSavedItems] = useState<SavedComposition[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const captureRef = useRef<(() => string | null) | null>(null);
  const lastValidResolvedRef = useRef<ResolvedComposition | null>(null);
  const loadedSavedIdRef = useRef<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 768px)');
    const sync = () => setCompactViewport(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  // Load saved RFQ projects & honor ?rfqProject=ID handoff
  useEffect(() => {
    let active = true;
    async function loadLinkedContext() {
      let loadedProjects: Project[] = [];
      try {
        const pStore = await openProjectStore();
        try {
          loadedProjects = await pStore.list();
        } finally {
          pStore.close();
        }
      } catch {
        // IndexedDB optional
      }
      if (!active) return;
      setProjects(loadedProjects);

      const urlProjectId = new URLSearchParams(window.location.search).get('rfqProject');
      if (!urlProjectId) return;

      try {
        const cStore = await openCompositionStore();
        try {
          const allComps = await cStore.list();
          if (!active) return;
          const match = allComps.find(item => item.composition.projectId === urlProjectId);
          if (match) {
            loadedSavedIdRef.current = match.composition.id;
            setComposition(match.composition);
            const firstEl = match.composition.elements[0]?.id ?? '';
            setSelectedElementId(firstEl);
            setSelection(firstEl ? { kind: 'element', id: firstEl } : null);
            showToast(`Открыта 3D-композиция «${match.composition.name}» для выбранного проекта`);
            return;
          }
        } finally {
          cStore.close();
        }
      } catch {
        // Ignore geometry store errors
      }

      const target = active ? loadedProjects.find(p => p.id === urlProjectId) : undefined;
      if (target) {
        // No saved layout yet: start from the project's own parameters instead of an unrelated example.
        // Missing positions and levels stay marked as estimates; nothing is stored until the user saves.
        try {
          const draft = buildPreviewCompositionFromProject(target).composition;
          loadedSavedIdRef.current = null;
          setComposition(draft);
          const firstEl = draft.elements[0]?.id ?? '';
          setSelectedElementId(firstEl);
          setSelection(firstEl ? { kind: 'element', id: firstEl } : null);
          showToast(`Черновик 3D по проекту «${target.name}»: оценочные значения помечены «Оценка». Сохраните, чтобы связать с RFQ`);
        } catch {
          setComposition(cur => linkCompositionToProject(cur, urlProjectId));
          showToast(`Композиция привязана к проекту «${target.name}»`);
        }
      }
    }

    void loadLinkedContext();
    return () => {
      active = false;
    };
  }, [showToast]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const localResult = useMemo(() => safeResolveLocal(composition), [composition]);
  if (localResult.resolved) {
    lastValidResolvedRef.current = localResult.resolved;
  }
  const activeResolved = localResult.resolved ?? lastValidResolvedRef.current;
  const activeIssues = localResult.issues.length > 0 ? localResult.issues : apiIssues;
  const compNameErr = activeIssues.find(issue => issue.path.length === 1 && issue.path[0] === 'name')?.message;

  const finishOverride = visualMaterialPresets.find(preset => preset.id === materialId);
  const materialPreset = finishOverride ?? visualMaterialPresets[0];

  // Light direction, CCT and straps come from the linked project (or the MYLINE example).
  const looks = useMemo(() => {
    const linked = composition.projectId ? projects.find(p => p.id === composition.projectId) : undefined;
    if (linked) return componentLooksFromProject(linked);
    return composition.id === 'myline-example' ? componentLooksFromProject(createMyline()) : {};
  }, [composition.id, composition.projectId, projects]);

  const handleSelect3D = useCallback((target: SelectionTarget) => {
    setSelection(target);
    if (!target) return;
    setInspectorOpen(true);
    if (target.kind === 'element') {
      setSelectedElementId(target.id);
      setActiveTab('elements');
    } else if (target.kind === 'canopy') {
      setSelectedCanopyId(target.id);
      setActiveTab('canopies');
    } else if (target.kind === 'suspension') {
      setSelectedSuspensionId(target.id);
      setActiveTab('suspensions');
    }
  }, []);

  const loadComposition = useCallback(
    (next: Composition, message: string, openedSavedId: string | null = null) => {
      loadedSavedIdRef.current = openedSavedId;
      setComposition(next);
      const firstEl = next.elements[0]?.id ?? '';
      setSelectedElementId(firstEl);
      setSelectedCanopyId(next.canopies[0]?.id ?? null);
      setSelectedSuspensionId(next.suspensions[0]?.id ?? null);
      setSelection(null);
      setApiIssues([]);
      setApiStatus({ state: 'idle', message: '' });
      setCameraPreset('iso');
      setCameraTrigger(t => t + 1);
      showToast(message);
    },
    [showToast],
  );

  const handleVerifyApi = useCallback(async () => {
    setApiStatus({ state: 'checking', message: 'Отправка в POST /api/geometry/resolve...' });
    try {
      const result = await resolveCompositionViaApi(composition);
      if (result.ok) {
        setApiIssues([]);
        setApiStatus({
          state: 'ok',
          message: `API 200 OK · элементов: ${result.data.elements.length}, оснований: ${result.data.canopies.length}, подвесов: ${result.data.suspensions.length}.`,
        });
        showToast('Геометрия подтверждена через /api/geometry/resolve');
      } else {
        setApiIssues(result.issues);
        setApiStatus({
          state: 'error',
          message: `API ${result.status} (${result.error}) — исправьте отмеченные поля.`,
        });
      }
    } catch (error) {
      setApiStatus({
        state: 'error',
        message: error instanceof Error ? error.message : 'Ошибка сети при обращении к API.',
      });
    }
  }, [composition, showToast]);

  const refreshLibrary = useCallback(async () => {
    setLibraryLoading(true);
    try {
      const store = await openCompositionStore();
      try {
        setSavedItems(await store.list());
      } finally {
        store.close();
      }
    } catch {
      showToast('Не удалось открыть IndexedDB CompositionStore');
    } finally {
      setLibraryLoading(false);
    }
  }, [showToast]);

  const handleSave = useCallback(
    async (forceNewCopy = false) => {
      if (localResult.issues.length > 0) {
        showToast('Устраните ошибки схемы перед сохранением');
        setActiveTab('levels');
        return;
      }
      try {
        const store = await openCompositionStore();
        try {
          let toSave = composition;
          let savedAsCopyMessage: string | null = null;
          if (forceNewCopy) {
            toSave = cloneCompositionWithNewId(composition);
            savedAsCopyMessage = `Сохранена новая копия «${toSave.name}» (${toSave.id})`;
          } else {
            const existing = await store.get(composition.id);
            if (existing && loadedSavedIdRef.current !== composition.id) {
              toSave = cloneCompositionWithNewId(composition);
              savedAsCopyMessage = `Сохранено с новым ID (${toSave.id}), предыдущая «${existing.composition.name}» сохранена`;
            }
          }
          await store.save(toSave);
          loadedSavedIdRef.current = toSave.id;
          if (toSave.id !== composition.id) {
            setComposition(toSave);
          }
          setSavedItems(await store.list());
          showToast(savedAsCopyMessage ?? `Композиция «${toSave.name}» сохранена в IndexedDB`);
        } finally {
          store.close();
        }
      } catch (error) {
        showToast(error instanceof Error ? error.message : 'Ошибка сохранения композиции');
      }
    },
    [composition, localResult.issues.length, showToast],
  );

  const handleOpenSaved = useCallback(
    async (id: string) => {
      try {
        const store = await openCompositionStore();
        try {
          const record = await store.get(id);
          if (record) {
            loadComposition(
              record.composition,
              `Открыта композиция «${record.composition.name}»`,
              record.composition.id,
            );
          }
        } finally {
          store.close();
        }
      } catch {
        showToast('Ошибка загрузки композиции');
      }
    },
    [loadComposition, showToast],
  );

  const handleDeleteSaved = useCallback(
    async (id: string) => {
      try {
        const store = await openCompositionStore();
        try {
          await store.remove(id);
          if (loadedSavedIdRef.current === id) loadedSavedIdRef.current = null;
          setSavedItems(await store.list());
          showToast('Композиция удалена');
        } finally {
          store.close();
        }
      } catch {
        showToast('Ошибка удаления');
      }
    },
    [showToast],
  );

  const handleExportJson = useCallback(() => {
    try {
      const json = exportComposition(composition);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${composition.id}.composition.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('JSON-файл композиции выгружен');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Не удалось экспортировать JSON');
    }
  }, [composition, showToast]);

  const handleImportJson = useCallback(
    async (file: File) => {
      try {
        const imported = importComposition(await file.text());
        loadComposition(imported, `Импортирована композиция «${imported.name}»`, null);
        setLibraryOpen(false);
      } catch (error) {
        showToast(error instanceof Error ? error.message : 'Неверный JSON композиции');
      }
    },
    [loadComposition, showToast],
  );

  const handleCapturePng = useCallback(async () => {
    const dataUrl = captureRef.current?.();
    if (!dataUrl) {
      showToast('3D-сцена ещё загружается');
      return;
    }
    // The canvas has no HTML labels, so the snapshot carries its own caption: what it is and what it is not.
    const hasEnvelope = composition.elements.some(element => element.shape.type === 'envelope');
    const tabletopKnown = composition.site.tabletopFromFloorMm !== undefined;
    const captioned = await captionSnapshot(dataUrl, [
      `LIGHT FORGE · ${composition.name} · 3D layout preview, not a CAD drawing / 三维布局预览，非CAD图纸`,
      [
        hasEnvelope ? 'Envelope = overall size only / 外形包络仅表示总体尺寸' : null,
        'Estimated values are not for production / 估算数值不得用于生产',
        tabletopKnown ? null : 'Tabletop level: to be confirmed / 桌面标高：待确认',
      ].filter(Boolean).join(' · '),
    ]);
    const a = document.createElement('a');
    a.href = captioned;
    a.download = `${composition.id}-3d-rfq-preview.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast('Снимок 3D-вида с подписью сохранён как PNG для RFQ');
  }, [composition, showToast]);

  const handleSaveAndOpenDocuments = useCallback(async () => {
    if (!composition.projectId) return;
    if (localResult.issues.length > 0) {
      showToast('Устраните ошибки геометрии перед переходом к документам');
      setActiveTab('levels');
      setMobilePane('inspector');
      return;
    }
    try {
      const store = await openCompositionStore();
      try {
        await store.save(composition);
        loadedSavedIdRef.current = composition.id;
      } finally {
        store.close();
      }
      window.location.assign(routes.documents(composition.projectId));
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Не удалось сохранить 3D-композицию');
    }
  }, [composition, localResult.issues.length, showToast]);

  const hasUnknownTabletop = !composition.site.tabletopFromFloorMm;
  const hasEnvelope = composition.elements.some(el => el.shape.type === 'envelope');
  const totalStructureCount =
    composition.elements.length + composition.canopies.length + composition.suspensions.length;

  return (
    <div className="lfg-root">
      {/* Top Bar */}
      <header className="lfg-topbar lf-studio-topbar">
        <div className="lfg-title-wrap">
          <h1 className="lfg-title">{composition.name || '3D Studio'}</h1>
          <span className="lfg-title-sub">3D Studio</span>
        </div>

        <div className="lfg-actions">
          <button
            id="lfg-toggle-outliner"
            type="button"
            className={`lfg-btn lfg-btn--sm lfg-btn--quiet${outlinerOpen ? ' lfg-btn--active' : ''}`}
            aria-pressed={outlinerOpen}
            onClick={() => setOutlinerOpen(v => !v)}
          >
            Структура <span className="lfg-count">{totalStructureCount}</span>
          </button>
          <button
            id="lfg-toggle-inspector"
            type="button"
            className={`lfg-btn lfg-btn--sm lfg-btn--quiet${inspectorOpen ? ' lfg-btn--active' : ''}`}
            aria-pressed={inspectorOpen}
            onClick={() => setInspectorOpen(v => !v)}
          >
            Свойства
          </button>
          <details className="lfg-menu">
            <summary className="lfg-btn lfg-btn--sm lfg-btn--quiet" aria-label="Ещё действия">⋯</summary>
            <div className="lfg-menu-list" role="menu">
              <button
                id="lfg-library-btn"
                type="button"
                role="menuitem"
                onClick={event => {
                  (event.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                  setLibraryOpen(true);
                  void refreshLibrary();
                }}
              >
                Мои композиции…
              </button>
              <button
                id="lfg-capture-png-btn"
                type="button"
                role="menuitem"
                onClick={event => {
                  (event.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                  void handleCapturePng();
                }}
              >
                Снимок PNG для фабрики
              </button>
              <hr />
              <button
                id="lfg-preset-myline"
                type="button"
                role="menuitem"
                onClick={event => {
                  (event.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                  loadComposition(createMylineComposition(), 'Загружен пример MYLINE (4 дуги)', null);
                }}
              >
                Пример: MYLINE
              </button>
              <button
                id="lfg-preset-example"
                type="button"
                role="menuitem"
                onClick={event => {
                  (event.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                  loadComposition(
                    createGeometryExample(),
                    'Загружен инженерный пример (кольцо, дуга, линейный, трос, ремень)',
                    null,
                  );
                }}
              >
                Пример: инженерный
              </button>
            </div>
          </details>
          <button
            id="lfg-save-btn"
            type="button"
            className="lfg-btn lfg-btn--primary lfg-btn--sm"
            onClick={() => void handleSave(false)}
          >
            Сохранить
          </button>
        </div>
      </header>

      {/* Mobile & Tablet 3-Pane Mode Switcher */}
      <div id="lfg-mobile-mode-bar" className="lfg-mobile-mode-bar">
        <div className="lfg-segment" role="tablist" aria-label="Панели 3D Studio">
          <button
            id="lfg-mobile-pane-scene"
            type="button"
            role="tab"
            className="lfg-seg-btn"
            aria-selected={mobilePane === 'scene'}
            onClick={() => setMobilePane('scene')}
          >
            Сцена 3D
          </button>
          <button
            id="lfg-mobile-pane-outliner"
            type="button"
            role="tab"
            className="lfg-seg-btn"
            aria-selected={mobilePane === 'outliner'}
            onClick={() => setMobilePane('outliner')}
          >
            Структура ({totalStructureCount})
          </button>
          <button
            id="lfg-mobile-pane-inspector"
            type="button"
            role="tab"
            className="lfg-seg-btn"
            aria-selected={mobilePane === 'inspector'}
            onClick={() => setMobilePane('inspector')}
          >
            Свойства
          </button>
        </div>
      </div>

      {/* Main 3-Pane Studio Workspace: Outliner | 3D Scene | Inspector */}
      <main
        className="lfg-workspace lfg-workspace--three-pane"
        data-outliner={outlinerOpen ? 'open' : 'collapsed'}
        data-inspector={inspectorOpen ? 'open' : 'closed'}
        data-mobile-pane={mobilePane}
      >
        <SceneOutliner
          composition={composition}
          resolved={activeResolved}
          selection={selection}
          activeTab={activeTab}
          projects={projects}
          onLinkProject={projectId => {
            setComposition(cur => linkCompositionToProject(cur, projectId));
            const found = projects.find(p => p.id === projectId);
            showToast(found ? `Привязано к проекту «${found.name}»` : 'Привязка к проекту снята');
          }}
          onSaveAndOpenDocuments={() => void handleSaveAndOpenDocuments()}
          onSelectElement={id => {
            setSelectedElementId(id);
            setSelection({ kind: 'element', id });
            setActiveTab('elements');
            setMobilePane('inspector');
          }}
          onSelectCanopy={id => {
            setSelectedCanopyId(id);
            setSelection({ kind: 'canopy', id });
            setActiveTab('canopies');
            setMobilePane('inspector');
          }}
          onSelectSuspension={id => {
            setSelectedSuspensionId(id);
            setSelection({ kind: 'suspension', id });
            setActiveTab('suspensions');
            setMobilePane('inspector');
          }}
          onSelectLevels={() => {
            setActiveTab('levels');
            setMobilePane('inspector');
          }}
          onAddElement={shapeType => {
            const next = addElementToComposition(composition, shapeType);
            setComposition(next.composition);
            setSelectedElementId(next.elementId);
            setSelection({ kind: 'element', id: next.elementId });
            setActiveTab('elements');
            setMobilePane('inspector');
          }}
          onAddCanopy={() => {
            const next = addCanopyToComposition(composition, 'round');
            setComposition(next.composition);
            setSelectedCanopyId(next.canopyId);
            setSelection({ kind: 'canopy', id: next.canopyId });
            setActiveTab('canopies');
            setMobilePane('inspector');
          }}
          onAddSuspension={type => {
            const next = addSuspensionToComposition(composition, type);
            if (next.suspensionId) {
              setComposition(next.composition);
              setSelectedSuspensionId(next.suspensionId);
              setSelection({ kind: 'suspension', id: next.suspensionId });
              setActiveTab('suspensions');
              setMobilePane('inspector');
            }
          }}
        />

        {/* Center: Interactive 3D Viewport */}
        <section className="lfg-viewport-pane" aria-label="Интерактивный 3D-просмотр">
          <div className="lfg-canvas-wrap">
            <div className="lfg-canvas-stage">
              {/* Honest corner note: what in the picture is drawn rather than known. */}
              {sceneMode === 'showcase' && (hasEnvelope || hasUnknownTabletop) && (
                <div className="lfg-scene-note" role="note">
                  {hasEnvelope ? 'Форма по габариту и расстановка — оценка' : 'Расстановка — оценка'}
                  {hasUnknownTabletop && <span> · высота стола не задана</span>}
                </div>
              )}

              {/* One floating toolbar: view, drawing mode, finish */}
              <div className="lfg-dock" role="toolbar" aria-label="Вид 3D">
                <div className="lfg-dock-group" role="group" aria-label="Виды камеры">
                  {cameraButtons.map(btn => (
                    <button
                      key={btn.id}
                      id={`lfg-cam-${btn.id}`}
                      type="button"
                      className={`lfg-dock-btn${cameraPreset === btn.id ? ' lfg-dock-btn--active' : ''}`}
                      aria-pressed={cameraPreset === btn.id}
                      onClick={() => {
                        setCameraPreset(btn.id);
                        setCameraTrigger(t => t + 1);
                      }}
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>
                <span className="lfg-dock-sep" aria-hidden="true" />
                <button
                  id="lfg-toggle-drawing"
                  type="button"
                  className={`lfg-dock-btn${sceneMode === 'drawing' ? ' lfg-dock-btn--active' : ''}`}
                  aria-pressed={sceneMode === 'drawing'}
                  onClick={() => setSceneMode(mode => (mode === 'drawing' ? 'showcase' : 'drawing'))}
                >
                  Чертёж
                </button>
                <span className="lfg-dock-sep" aria-hidden="true" />
                <details className="lfg-menu lfg-menu--up">
                  <summary className="lfg-dock-btn" aria-label={`Отделка: ${finishOverride?.label ?? 'как в проекте'}`}>
                    <span className="lfg-swatch lfg-swatch--mini" style={{ background: finishOverride?.swatch ?? 'conic-gradient(#c9a45c, #dcdfe1, #2a2c2e, #c9a45c)' }} aria-hidden="true" />
                    Отделка
                  </summary>
                  <div className="lfg-menu-list lfg-menu-list--swatches" role="group" aria-label="Визуальная отделка модели">
                    <button type="button" aria-pressed={!finishOverride} onClick={() => setMaterialId('project')}>
                      Как в проекте
                    </button>
                    {visualMaterialPresets.map(preset => (
                      <button
                        key={preset.id}
                        type="button"
                        aria-pressed={preset.id === materialPreset.id}
                        onClick={() => setMaterialId(preset.id)}
                      >
                        <span className="lfg-swatch lfg-swatch--mini" style={{ background: preset.swatch }} aria-hidden="true" />
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </details>
              </div>

              {sceneMode === 'drawing' && (
              <div className="lfg-hud-top">
                <div className="lfg-hud-group" role="group" aria-label="Слои чертежа">
                  <button
                    id="lfg-toggle-axes"
                    type="button"
                    className={`lfg-btn lfg-btn--sm${showAxes ? ' lfg-btn--active' : ''}`}
                    aria-pressed={showAxes}
                    onClick={() => setShowAxes(v => !v)}
                  >
                    Оси XYZ
                  </button>
                  <button
                    id="lfg-toggle-dims"
                    type="button"
                    className={`lfg-btn lfg-btn--sm${showDimensions ? ' lfg-btn--active' : ''}`}
                    aria-pressed={showDimensions}
                    onClick={() => setShowDimensions(v => !v)}
                  >
                    Размеры
                  </button>
                  <button
                    id="lfg-toggle-room"
                    type="button"
                    className={`lfg-btn lfg-btn--sm${showRoomPlanes ? ' lfg-btn--active' : ''}`}
                    aria-pressed={showRoomPlanes}
                    onClick={() => setShowRoomPlanes(v => !v)}
                  >
                    Потолок / Стол
                  </button>
                </div>
              </div>
              )}

              {activeResolved && (
                <SceneGuard>
                  <Scene3D
                    resolved={activeResolved}
                    selection={selection}
                    onSelect={handleSelect3D}
                    cameraPreset={cameraPreset}
                    cameraTrigger={cameraTrigger}
                    materialPreset={materialPreset}
                    lightMode={lightMode}
                    showAxes={showAxes}
                    showDimensions={showDimensions}
                    showRoomPlanes={showRoomPlanes}
                    compactViewport={compactViewport}
                    captureRef={captureRef}
                    looks={looks}
                    mode={sceneMode}
                    finishOverride={finishOverride}
                  />
                </SceneGuard>
              )}
            </div>

            {/* Engineering caveat: drawing mode only */}
            {sceneMode === 'drawing' && (
            <div className="lfg-hud-bottom">
              <div className="lfg-cad-notice">
                <strong>Предпросмотр геометрии (мм)</strong> · Не является производственным CAD-чертежом.
                {hasEnvelope && ' Элементы «Габарит» показаны условной оболочкой.'}
                {hasUnknownTabletop && ' Высота стола не задана — длины подвесов не вычисляются.'}
              </div>
              {localResult.issues.length > 0 && (
                <button
                  type="button"
                  className="lfg-badge lfg-badge--danger"
                  style={{ pointerEvents: 'auto', border: '1px solid var(--danger-border)', padding: '5px 10px' }}
                  onClick={() => setActiveTab('levels')}
                >
                  Ошибок схемы: {localResult.issues.length}
                </button>
              )}
            </div>
            )}
          </div>
        </section>

        {/* Right: Structured Inspector */}
        <aside className="lfg-inspector" aria-label="Панель параметров композиции">
          <div className="lfg-inspector-head">
            <div className="lfg-inspector-titlebar">
              <h2>Свойства</h2>
              <button
                type="button"
                className="lfg-btn lfg-btn--sm lfg-btn--quiet lfg-inspector-close"
                aria-label="Скрыть свойства"
                onClick={() => setInspectorOpen(false)}
              >
                ✕
              </button>
            </div>
            <div className="lfg-field">
              <label className="lfg-label" htmlFor="lfg-comp-name">
                <span>Название композиции</span>
                <span className="lfg-mono" style={{ fontWeight: 500, color: 'var(--ink-muted)' }}>
                  {composition.id}
                </span>
              </label>
              <input
                id="lfg-comp-name"
                type="text"
                className={`lfg-input${compNameErr ? ' lfg-input--err' : ''}`}
                value={composition.name}
                aria-invalid={Boolean(compNameErr)}
                onChange={e => setComposition(cur => ({ ...cur, name: e.target.value }))}
              />
              {compNameErr && <span className="lfg-err-text">{compNameErr}</span>}
            </div>

            <div className="lfg-inspector-tabs" role="tablist" aria-label="Разделы конструктора">
              <button
                id="lfg-tab-elements"
                type="button"
                role="tab"
                className="lfg-inspector-tab"
                aria-selected={activeTab === 'elements'}
                onClick={() => setActiveTab('elements')}
              >
                <span className="lfg-tab-label">Формы</span>
                <span className="lfg-tab-count">{composition.elements.length}</span>
              </button>
              <button
                id="lfg-tab-canopies"
                type="button"
                role="tab"
                className="lfg-inspector-tab"
                aria-selected={activeTab === 'canopies'}
                onClick={() => setActiveTab('canopies')}
              >
                <span className="lfg-tab-label">Основания</span>
                <span className="lfg-tab-count">{composition.canopies.length}</span>
              </button>
              <button
                id="lfg-tab-suspensions"
                type="button"
                role="tab"
                className="lfg-inspector-tab"
                aria-selected={activeTab === 'suspensions'}
                onClick={() => setActiveTab('suspensions')}
              >
                <span className="lfg-tab-label">Подвесы</span>
                <span className="lfg-tab-count">{composition.suspensions.length}</span>
              </button>
              <button
                id="lfg-tab-levels"
                type="button"
                role="tab"
                className="lfg-inspector-tab"
                aria-selected={activeTab === 'levels'}
                onClick={() => setActiveTab('levels')}
              >
                <span className="lfg-tab-label">Уровни</span>
              </button>
            </div>
          </div>

          <div className="lfg-inspector-body">
            {activeTab === 'elements' && (
              <ElementsTab
                composition={composition}
                resolved={activeResolved}
                selectedElementId={selectedElementId}
                onSelectElement={id => {
                  setSelectedElementId(id);
                  setSelection({ kind: 'element', id });
                }}
                onAddElement={(shapeType: Shape['type']) => {
                  const next = addElementToComposition(composition, shapeType);
                  setComposition(next.composition);
                  setSelectedElementId(next.elementId);
                  setSelection({ kind: 'element', id: next.elementId });
                }}
                onRemoveElement={id => {
                  const next = removeElementFromComposition(composition, id);
                  setComposition(next);
                  const first = next.elements[0]?.id ?? '';
                  setSelectedElementId(first);
                  setSelection(first ? { kind: 'element', id: first } : null);
                }}
                onRemoveAttachment={(elementId, attachmentId) => {
                  const { composition: next, removedSuspensions } = removeElementAttachmentFromComposition(
                    composition,
                    elementId,
                    attachmentId,
                  );
                  setComposition(next);
                  if (removedSuspensions > 0) {
                    setSelectedSuspensionId(next.suspensions[0]?.id ?? null);
                    showToast(`Точка крепления удалена вместе со связанными подвесами (${removedSuspensions})`);
                  }
                }}
                onUpdateElement={(id, updater) =>
                  setComposition(cur => ({
                    ...cur,
                    elements: cur.elements.map(el => (el.id === id ? updater(el) : el)),
                  }))
                }
                issues={activeIssues}
              />
            )}

            {activeTab === 'canopies' && (
              <CanopiesTab
                composition={composition}
                resolved={activeResolved}
                selectedCanopyId={selectedCanopyId}
                onSelectCanopy={id => {
                  setSelectedCanopyId(id);
                  setSelection({ kind: 'canopy', id });
                }}
                onAddCanopy={type => {
                  const next = addCanopyToComposition(composition, type);
                  setComposition(next.composition);
                  setSelectedCanopyId(next.canopyId);
                  setSelection({ kind: 'canopy', id: next.canopyId });
                }}
                onRemoveCanopy={id => {
                  const next = removeCanopyFromComposition(composition, id);
                  setComposition(next);
                  setSelectedCanopyId(next.canopies[0]?.id ?? null);
                }}
                onRemoveExit={(canopyId, exitId) => {
                  const { composition: next, removedSuspensions } = removeCanopyExitFromComposition(
                    composition,
                    canopyId,
                    exitId,
                  );
                  setComposition(next);
                  if (removedSuspensions > 0) {
                    setSelectedSuspensionId(next.suspensions[0]?.id ?? null);
                    showToast(`Точка выхода удалена вместе со связанными подвесами (${removedSuspensions})`);
                  }
                }}
                onUpdateCanopy={(id, updater) =>
                  setComposition(cur => ({
                    ...cur,
                    canopies: cur.canopies.map(c => (c.id === id ? updater(c) : c)),
                  }))
                }
                issues={activeIssues}
              />
            )}

            {activeTab === 'suspensions' && (
              <SuspensionsTab
                composition={composition}
                resolved={activeResolved}
                selectedSuspensionId={selectedSuspensionId}
                onSelectSuspension={id => {
                  setSelectedSuspensionId(id);
                  setSelection({ kind: 'suspension', id });
                }}
                onAddSuspension={type => {
                  const next = addSuspensionToComposition(composition, type);
                  if (next.suspensionId) {
                    setComposition(next.composition);
                    setSelectedSuspensionId(next.suspensionId);
                    setSelection({ kind: 'suspension', id: next.suspensionId });
                  }
                }}
                onRemoveSuspension={id => {
                  setComposition(cur => ({
                    ...cur,
                    suspensions: cur.suspensions.filter(s => s.id !== id),
                  }));
                  setSelectedSuspensionId(null);
                }}
                onUpdateSuspension={(id, updater) =>
                  setComposition(cur => ({
                    ...cur,
                    suspensions: cur.suspensions.map(s => (s.id === id ? updater(s) : s)),
                  }))
                }
              />
            )}

            {activeTab === 'levels' && (
              <LevelsSummaryTab
                composition={composition}
                resolved={activeResolved}
                issues={activeIssues}
                onChangeSite={updater => setComposition(cur => ({ ...cur, site: updater(cur.site) }))}
                apiStatus={apiStatus}
                onVerifyApi={() => void handleVerifyApi()}
              />
            )}
          </div>
        </aside>
      </main>

      <CompositionLibraryModal
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        currentId={composition.id}
        items={savedItems}
        loading={libraryLoading}
        onOpen={id => void handleOpenSaved(id)}
        onDelete={id => void handleDeleteSaved(id)}
        onSaveAsCopy={() => void handleSave(true)}
        onExportJson={handleExportJson}
        onImportJson={file => void handleImportJson(file)}
      />

      {toast && (
        <div className="lfg-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}

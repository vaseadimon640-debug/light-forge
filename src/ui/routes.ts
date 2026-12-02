/**
 * Canonical internal routes. Every “open project”, “new project” and example link goes through
 * these helpers so all workspaces lead to the same editor. All of them open in the same tab.
 */
const withProject = (path: string, projectId?: string) =>
  projectId ? `${path}?rfqProject=${encodeURIComponent(projectId)}` : path;

export const routes = {
  dashboard: '/dashboard',
  /** The main editor: the 6-step configurator. */
  editProject: (projectId: string, step?: 'upload' | 'dimensions' | 'materials' | 'lighting' | 'installation' | 'studio3d') =>
    withProject('/configure', projectId) + (step ? `&step=${step}` : ''),
  newProject: '/configure?new=1',
  mylineExample: '/configure?example=myline',
  /** One-screen editor of the same project with a live document preview. */
  quickRfq: (projectId?: string) => withProject('/', projectId),
  documents: (projectId?: string) => withProject('/documents', projectId),
  studio3d: (projectId?: string) => withProject('/geometry', projectId),
  projects: '/projects',
  search: '/search',
  settings: '/settings',
} as const;

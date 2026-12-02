'use client';

import Link from 'next/link';
import { productTypes } from '@/domain/project';
import { analyzeProjectReadiness, type OpenConfirmationCategory } from '@/rfq/detailed';
import { routes } from '../routes';
import { ProjectCover } from './ProjectCover';
import { useProjects } from './useProjects';

type WizardStep = Parameters<typeof routes.editProject>[1];

/** Where each kind of open question is answered in the configurator, in the order they are worked on. */
const categorySteps: { category: OpenConfirmationCategory; step: NonNullable<WizardStep>; label: string }[] = [
  { category: 'dimensions', step: 'dimensions', label: 'Размеры' },
  { category: 'materials', step: 'materials', label: 'Материалы' },
  { category: 'lighting', step: 'lighting', label: 'Свет и электрика' },
  { category: 'mounting', step: 'installation', label: 'Монтаж' },
  { category: 'order', step: 'installation', label: 'Заказ' },
  { category: 'photos', step: 'upload', label: 'Фото' },
];

/**
 * The dashboard's main card: the most recent project, how far its specification is,
 * and one button to the step that still needs attention.
 */
export function ContinueWork() {
  const { projects, error } = useProjects();
  if (error) return null;
  if (!projects) {
    return <section className="atelier-panel lf-continue" aria-busy="true"><p role="status">Загружаем последний проект…</p></section>;
  }
  if (!projects.length) {
    return (
      <section className="atelier-panel lf-continue lf-continue--empty" aria-labelledby="lf-continue-title">
        <div>
          <p className="lf-continue-eyebrow">С чего начать</p>
          <h2 id="lf-continue-title">Фото светильника → спецификация → PDF для фабрики</h2>
          <p className="lf-continue-meta">Загрузите фото или откройте пример MYLINE, чтобы посмотреть весь путь за пару минут.</p>
        </div>
        <div className="lf-continue-actions">
          <Link className="lf-btn lf-btn--primary" href={routes.newProject}>Начать с фото</Link>
          <Link className="lf-btn" href={routes.mylineExample}>Пример MYLINE</Link>
          <Link className="lf-btn lf-btn--subtle" href={routes.search}>Найти по фото в каталоге</Link>
        </div>
      </section>
    );
  }

  const project = projects[0];
  const readiness = analyzeProjectReadiness(project);
  const counts = new Map<OpenConfirmationCategory, number>();
  for (const item of readiness.unknownItems) counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
  const open = categorySteps.filter(item => counts.get(item.category));
  const next = open[0];
  const stated = readiness.documentationCount + readiness.userCount;

  return (
    <section className="atelier-panel lf-continue" aria-labelledby="lf-continue-title">
      <ProjectCover project={project} />
      <div className="lf-continue-body">
        <p className="lf-continue-eyebrow">Продолжить работу</p>
        <h2 id="lf-continue-title">{project.name}</h2>
        <p className="lf-continue-meta">
          {[project.code, productTypes[project.kind][0], `компонентов: ${project.components.length}`].filter(Boolean).join(' · ')}
          {' · '}изменён {new Date(project.updatedAt).toLocaleDateString('ru-RU')}
        </p>
        <ul className="lf-continue-stats" aria-label="Готовность спецификации">
          <li><strong>{stated}</strong><span>значений задано</span></li>
          <li><strong>{readiness.estimatedCount}</strong><span>оценок</span></li>
          <li><strong>{readiness.unknownItems.length}</strong><span>на подтверждение фабрике</span></li>
        </ul>
        {open.length > 0 ? (
          <p className="lf-continue-open">
            Не хватает: {open.map(item => `${item.label.toLowerCase()} (${counts.get(item.category)})`).join(', ')}.
            Недостающее можно оставить фабрике — в PDF оно уйдёт как «на подтверждение».
          </p>
        ) : (
          <p className="lf-continue-open">Все поля спецификации заданы — можно выпускать PDF.</p>
        )}
        <div className="lf-continue-actions">
          <Link className="lf-btn lf-btn--primary" href={routes.editProject(project.id, next?.step ?? 'studio3d')}>
            {next ? `Продолжить: ${next.label}` : 'Проверить и выпустить PDF'}
          </Link>
          <Link className="lf-btn" href={routes.documents(project.id)}>Документы и PDF</Link>
          <Link className="lf-btn lf-btn--subtle" href={routes.quickRfq(project.id)}>Быстрый RFQ</Link>
        </div>
      </div>
    </section>
  );
}

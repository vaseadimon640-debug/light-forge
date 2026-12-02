import Link from 'next/link';
import { EditIcon, FilePdfIcon, LayersIcon, SearchIcon } from '@/ui/icons';
import { ContinueWork } from '@/ui/projects/ContinueWork';
import { RecentWork } from '@/ui/projects/RecentWork';
import { routes } from '@/ui/routes';

export const metadata = { title: 'Рабочий стол' };

export default function Dashboard() {
  return <main className="atelier-page">
    <header className="lf-studio-banner lf-studio-banner--compact">
      <h1>Рабочий стол</h1>
      <p>От фото светильника до спецификации и PDF для фабрики.</p>
      <div className="lf-studio-banner-actions"><Link className="lf-btn lf-studio-banner-primary" href={routes.newProject}>Новый проект</Link></div>
    </header>
    <ContinueWork />
    <section className="atelier-actions" aria-label="Основные действия">
      <Link href={routes.search}><SearchIcon size={24} /><strong>Поиск по фото</strong><span>Найти модель и похожие светильники</span></Link>
      <Link href={routes.newProject}><EditIcon size={24} /><strong>Настроить светильник</strong><span>Пройти от референса до спецификации</span></Link>
      <Link href={routes.quickRfq()}><FilePdfIcon size={24} /><strong>Быстрый запрос фабрике</strong><span>Вся спецификация и PDF на одном экране</span></Link>
      <Link href={routes.documents()}><FilePdfIcon size={24} /><strong>Документы и версии</strong><span>Detailed RFQ, BOM и архив PDF EN/ZH</span></Link>
      <Link href={routes.studio3d()}><LayersIcon size={24} /><strong>3D Studio</strong><span>Проверить форму, уровни и подвесы</span></Link>
    </section>
    <RecentWork />
  </main>;
}

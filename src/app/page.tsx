import type { Metadata } from 'next';
import { QuickRfqWorkspace } from '@/ui/quick-rfq/QuickRfqWorkspace';

export const metadata: Metadata = { title: 'Быстрый запрос фабрике' };

export default function HomePage() {
  return <QuickRfqWorkspace />;
}

/** Shown on a detail page when the record does not exist or belongs to another company. */
import Link from 'next/link';
import { ArrowLeft, FileQuestion } from 'lucide-react';
import { Card } from '@/components/ui/primitives';

export function RecordNotFound({
  title = 'Hujjat topilmadi',
  description = 'Bunday yozuv mavjud emas, o‘chirilgan yoki boshqa kompaniyaga tegishli.',
  backHref,
  backLabel = 'Ro‘yxatga qaytish',
}: {
  title?: string;
  description?: string;
  backHref: string;
  backLabel?: string;
}) {
  return (
    <Card className="mx-auto max-w-lg p-8 text-center">
      <FileQuestion className="mx-auto h-8 w-8 text-fg-subtle" />
      <h1 className="mt-3 text-base font-semibold text-fg">{title}</h1>
      <p className="mt-1 text-xs leading-5 text-fg-muted">{description}</p>
      <Link href={backHref} className="btn-primary mt-4 inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-medium transition">
        <ArrowLeft className="h-3.5 w-3.5" /> {backLabel}
      </Link>
    </Card>
  );
}

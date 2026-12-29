import { Construction, Droplets, FileText, ShieldAlert, Trash2, Zap } from 'lucide-react'
import { categoryIconKind } from '../lib/format'

export function CategoryIcon({ label, size = 18 }: { label?: string | null; size?: number }) {
  const kind = categoryIconKind(label)
  const Icon =
    kind === 'water'
      ? Droplets
      : kind === 'power'
        ? Zap
        : kind === 'road'
          ? Construction
          : kind === 'waste'
            ? Trash2
            : kind === 'safety'
              ? ShieldAlert
              : FileText
  return (
    <span className={`category-icon-badge ${kind}`} aria-hidden="true">
      <Icon size={size} />
    </span>
  )
}

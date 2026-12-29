import type { ReactNode } from 'react'
import { AlertCircle, AlertTriangle, Info } from 'lucide-react'

export function StatePanel({
  tone,
  message,
  requestId,
  referenceLabel,
  action,
}: {
  tone: 'error' | 'info' | 'warn'
  message: string
  requestId?: string | undefined
  referenceLabel?: string | undefined
  action?: ReactNode
}) {
  const Icon = tone === 'error' ? AlertCircle : tone === 'warn' ? AlertTriangle : Info
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`state-panel ${tone}`}>
      <div className="state-panel-body">
        <Icon size={16} className="state-panel-icon" aria-hidden />
        <div className="state-panel-copy">
          <p>{message}</p>
          {requestId && referenceLabel && (
            <details className="ref-details">
              <summary>{referenceLabel}</summary>
              <code className="ref-code">{requestId}</code>
            </details>
          )}
        </div>
      </div>
      {action && <div className="state-panel-action">{action}</div>}
    </div>
  )
}

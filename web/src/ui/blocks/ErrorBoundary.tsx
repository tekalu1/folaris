import { Component, type ErrorInfo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../parts/Button'
import { Icon } from '../parts/Icon'

interface ErrorBoundaryProps {
  area: string
  resetKey?: string
  children: ReactNode
}

interface ErrorBoundaryState {
  error: Error | null
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[${this.props.area}]`, error, info.componentStack)
  }

  componentDidUpdate(prev: ErrorBoundaryProps): void {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null })
  }

  render(): ReactNode {
    const { error } = this.state
    if (!error) return this.props.children
    return <Fallback area={this.props.area} message={error.message} onRetry={() => this.setState({ error: null })} />
  }
}

function Fallback({ area, message, onRetry }: { area: string; message: string; onRetry: () => void }) {
  const { t } = useTranslation()
  return (
    <div role="alert" className="flex flex-col items-start gap-sp-3 rounded-lg bg-raised p-sp-5">
      <p className="flex items-center gap-sp-2 text-14 font-med text-ink">
        <Icon name="info" size="sm" className="flex-none text-danger" />
        <span className="min-w-0">{t('boundary.title', { area })}</span>
      </p>
      <p className="text-13 leading-snug text-ink-2">{t('boundary.lead')}</p>
      {message ? <p className="max-w-full font-mono text-12 leading-snug break-words text-ink-3">{message}</p> : null}
      <Button icon="refresh" onClick={onRetry}>
        {t('boundary.retry')}
      </Button>
    </div>
  )
}

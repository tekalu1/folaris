import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import { TEXT_BACKS, TEXT_FONTS, type Format, type TextBack, type TextFont, type TextLook, type Track } from '@shared/types'
import { projectSources, type SourceItem } from '../../../lib/sources'
import { Segmented } from '../../parts/Segmented'
import { TextArea } from '../../parts/TextField'
import { SourcePicker } from '../SourcePicker'
import { LAB, SOURCE_OF } from './common'

// i18n-dynamic: studio.font.
// i18n-dynamic: studio.back.

export function TextFace({
  colorMenu,
  projectId,
  format,
  track,
  picked,
  text,
  look,
  onPick,
  onText,
  onLook,
}: {
  colorMenu: ReactNode
  projectId: string
  format?: Format
  track: Track
  picked: SourceItem | null
  text: string
  look: TextLook
  onPick: (item: SourceItem) => void
  onText: (text: string) => void
  onLook: (patch: Partial<TextLook>) => void
}) {
  const { t } = useTranslation()
  const sources = useMemo(() => projectSources(projectId, format), [projectId, format])
  const source = SOURCE_OF[track.kind]
  const textLabel = track.kind === 'voice' ? t('studio.trackVoiceText') : t('studio.trackText')
  if (source) return <SourcePicker kind={source} sources={sources} value={picked?.key ?? null} onPick={onPick} defaultPrompt={text} />
  const area = <TextArea label={textLabel} placeholder={textLabel} value={text} onChange={onText} rows={2} />
  if (track.kind !== 'text') return area
  return (
    <div className="flex flex-col gap-sp-2">
      <div className="flex items-center gap-sp-2">
        <div className="min-w-0 flex-1">{area}</div>
        {colorMenu}
      </div>
      <details>
        <summary className={LAB}>{t('studio.textLook')}</summary>
        <Segmented
          label={t('studio.textFont')}
          items={TEXT_FONTS.map((f: TextFont) => ({ value: f, text: t(`studio.font.${f}`) }))}
          value={look.font}
          onChange={(font) => onLook({ font })}
          spread
        />
        <Segmented
          label={t('studio.textBack')}
          items={TEXT_BACKS.map((b: TextBack) => ({ value: b, text: t(`studio.back.${b}`) }))}
          value={look.back}
          onChange={(back) => onLook({ back })}
          spread
        />
      </details>
    </div>
  )
}

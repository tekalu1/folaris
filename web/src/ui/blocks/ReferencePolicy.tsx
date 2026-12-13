import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Reference } from '@shared/types'
import {
  editablePolicies,
  newPolicy,
  removePolicy,
  sceneNumbers,
  targetChoices,
  updatePolicy,
  type ReferencePolicyInput,
} from '../../lib/reference-policy'
import { layoutScenes } from '../../lib/reference-layout'
import { Button } from '../parts/Button'
import { Icon } from '../parts/Icon'
import { ReferenceWire } from '../parts/ReferenceWire'
import { TextArea } from '../parts/TextField'

interface Props {
  item: Reference
  targetCount: number
  onSave: (policies: ReferencePolicyInput[]) => Promise<boolean>
}

export function ReferencePolicy({ item, targetCount, onSave }: Props) {
  const { t } = useTranslation()
  const scenes = layoutScenes(item)
  const policies = item.policies ?? []
  const [draft, setDraft] = useState<ReferencePolicyInput | null>(null)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)

  const targetLabel = (target: string) => {
    if (target === 'all') return t('references:targetAll')
    if (/^\d+$/.test(target)) return t('references:targetScene', { n: Number(target) })
    return target
  }
  const sourceLabel = (ids: string[]) => {
    const nums = sceneNumbers(scenes, ids)
    return nums.length ? t('references:sourceScenes', { n: nums.join(', ') }) : t('references:sourceMissing')
  }
  const saveList = async (next: ReferencePolicyInput[]) => {
    setSaving(true)
    setFailed(false)
    const ok = await onSave(next)
    setSaving(false)
    setFailed(!ok)
    return ok
  }
  const saveDraft = async () => {
    if (!draft) return
    const instruction = draft.instruction.trim()
    const target = draft.target.trim() || '1'
    if (!instruction) return
    const next = policies.some((policy) => policy.id === draft.id)
      ? updatePolicy(policies, draft.id, { target, instruction })
      : [...editablePolicies(policies), { ...draft, target, instruction }]
    if (await saveList(next)) setDraft(null)
  }
  const drop = async (id: string) => {
    if (await saveList(removePolicy(policies, id))) {
      if (draft?.id === id) setDraft(null)
    }
  }

  const editor = draft && (
    <fieldset disabled={saving} className="flex min-w-0 flex-col gap-sp-2 pt-sp-2">
      <TextArea
        label={t('references:policyInstruction')}
        value={draft.instruction}
        rows={3}
        onChange={(instruction) => setDraft({ ...draft, instruction })}
      />
      <div className="flex flex-wrap items-start gap-sp-2">
        <span className="flex min-h-pill-sm shrink-0 items-center text-12 text-ink-3">{t('references:target')}</span>
        <div className="flex min-w-0 flex-1 flex-wrap gap-sp-1">
          {targetChoices(targetCount, draft.target).map((value) => (
            <Button
              key={value}
              variant="tag"
              icon="check"
              lead={false}
              pressed={draft.target === value}
              onClick={() => setDraft({ ...draft, target: value })}
            >
              {/^\d+$/.test(value) ? value : targetLabel(value)}
            </Button>
          ))}
        </div>
      </div>
      {failed && <span role="alert" className="text-danger">{t('references:saveError')}</span>}
      <div className="flex flex-wrap items-center gap-sp-1">
        {policies.some((policy) => policy.id === draft.id) && (
          <Button icon="trash" size="sm" tone="ghost" disabled={saving} onClick={() => void drop(draft.id)}>
            {t('references:remove')}
          </Button>
        )}
        <span className="flex-1" />
        <Button icon="close" size="sm" tone="ghost" disabled={saving} onClick={() => setDraft(null)}>
          {t('references:cancel')}
        </Button>
        <Button icon="check" size="sm" tone="primary" disabled={saving || !draft.instruction.trim()} onClick={() => void saveDraft()}>
          {t('references:fixed')}
        </Button>
      </div>
    </fieldset>
  )

  return (
    <div className="flex min-w-0 flex-col gap-sp-2 text-12 text-ink-2">
      <div className="flex flex-wrap items-center gap-sp-2">
        <b>{t('references:policy')}</b>
        <span className="text-ink-3">{t('references:policyCount', { n: policies.length })} · {t('references:policyUse')}</span>
      </div>
      {policies.map((policy) => {
        const active = draft?.id === policy.id
        const scene = scenes.find((item) => item.id === policy.sourceSceneIds[0])
        const part = scene?.parts[0]
        return (
          <article key={policy.id} className={`rounded-md p-sp-2 ${active ? 'bg-raised-2' : 'bg-raised hover:bg-raised-2'}`}>
            <div className="flex min-w-0 items-center gap-sp-2">
              <span className="block w-btn-lg flex-none">
                {part ? <ReferenceWire part={part} empty={t('references:noBox')} /> : (
                  <span className="grid aspect-[9/16] w-full place-items-center rounded-xs bg-panel text-ink-3"><Icon name="film" size="sm" /></span>
                )}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <b className="break-words text-12 font-semi">{sourceLabel(policy.sourceSceneIds)}</b>
                <span className="truncate text-11 text-ink-3">{item.title}</span>
              </span>
              <Icon name="chevron" size="xs" className="flex-none text-ink-3" />
              <span className="flex min-w-0 flex-col break-words">
                <b className="text-12 font-semi">{targetLabel(active ? draft.target : policy.target)}</b>
                <span className="text-11 text-ink-3">{t('references:thisScript')}</span>
              </span>
              {!active && <Button icon="pencil" size="sm" tone="ghost" label={t('references:editPolicy')} disabled={saving || !!draft} onClick={() => setDraft({ ...policy })} />}
              {!active && <Button icon="close" size="sm" tone="ghost" label={t('references:removePolicy')} disabled={saving || !!draft} onClick={() => void drop(policy.id)} />}
            </div>
            {!active && <p className="break-words pt-sp-2 text-13 leading-snug">{policy.instruction}</p>}
            {active && editor}
          </article>
        )
      })}
      {draft && !policies.some((policy) => policy.id === draft.id) && (
        <article className="rounded-md bg-raised-2 p-sp-2">
          <div className="flex items-center gap-sp-2 text-12 font-semi">
            <Icon name="plus" size="sm" />{t('references:newPolicy')}
          </div>
          <div className="flex flex-wrap items-center gap-sp-1">
            {t('references:source')}
            {scenes.map((scene, i) => <Button variant="tag" key={scene.id} icon="check" lead={false}
              pressed={draft.sourceSceneIds.includes(scene.id)}
              onClick={() => setDraft({ ...draft, sourceSceneIds: [scene.id] })}>{i + 1}</Button>)}
          </div>
          {editor}
        </article>
      )}
      {!draft && (
        <div>
          <Button
            icon="plus"
            size="sm"
            tone="ghost"
            disabled={saving || !scenes.length || policies.length >= 100}
            onClick={() => setDraft(newPolicy(policies, scenes[0]?.id ?? ''))}
          >
            {t('references:addPolicy')}
          </Button>
        </div>
      )}
      {failed && !draft && <span role="alert" className="text-danger">{t('references:saveError')}</span>}
    </div>
  )
}

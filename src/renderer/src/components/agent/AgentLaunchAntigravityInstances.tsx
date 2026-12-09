import type { AgentPickerDraft } from '../../../../shared/agent-launch/picker/agent-launch-picker'
import type { AgentPickerEdit } from '../../../../shared/agent-launch/picker/agent-launch-picker-edits'
import { AntigravityInstancePickerStrip } from './AntigravityInstancePickerStrip'

export function AgentLaunchAntigravityInstances({
  selectedInstanceId,
  disabled,
  getDraft,
  onDraftChange
}: {
  selectedInstanceId: string | undefined
  disabled?: boolean
  getDraft: () => AgentPickerDraft | undefined
  onDraftChange: (draft: AgentPickerDraft, edit: AgentPickerEdit['kind']) => void
}) {
  return (
    <AntigravityInstancePickerStrip
      selectedInstanceId={selectedInstanceId}
      disabled={disabled}
      onSelectInstance={(nextInstanceId) => {
        const current = getDraft()
        if (!current) {
          return
        }
        const nextDraft: AgentPickerDraft = { ...current }
        if (nextInstanceId) {
          nextDraft.harnessInstanceId = nextInstanceId
        } else {
          delete nextDraft.harnessInstanceId
        }
        onDraftChange(nextDraft, 'choice')
      }}
    />
  )
}

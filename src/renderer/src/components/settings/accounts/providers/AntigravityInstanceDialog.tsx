import { useTranslate } from '@/i18n/use-translate'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { AntigravityAccountSummary } from '../../../../../../shared/agent-accounts/antigravity/antigravity-account-types'
import type { AntigravityInstanceConfig } from '../../../../../../shared/agent-accounts/antigravity/antigravity-instance-types'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../../../ui/dialog'
import { AntigravityInstanceDialogForm } from './AntigravityInstanceDialogForm'

export function AntigravityInstanceDialog({
  open,
  owner,
  editing,
  existingIds,
  accounts,
  onOpenChange,
  onSave
}: {
  open: boolean
  owner: RuntimeClientTarget
  editing: AntigravityInstanceConfig | null
  existingIds: ReadonlySet<string>
  accounts: readonly AntigravityAccountSummary[]
  onOpenChange: (open: boolean) => void
  onSave: (instance: AntigravityInstanceConfig) => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle>
            {editing
              ? t('accounts.antigravity.instances.editTitle', 'Edit Antigravity instance')
              : t('accounts.antigravity.instances.addTitle', 'Add Antigravity instance')}
          </DialogTitle>
        </DialogHeader>
        {open ? (
          <AntigravityInstanceDialogForm
            key={editing?.id ?? 'new'}
            owner={owner}
            editing={editing}
            existingIds={existingIds}
            accounts={accounts}
            onClose={() => onOpenChange(false)}
            onSave={onSave}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

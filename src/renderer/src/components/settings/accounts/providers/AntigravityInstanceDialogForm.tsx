import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { AntigravityAccountSummary } from '../../../../../../shared/agent-accounts/antigravity/antigravity-account-types'
import {
  ANTIGRAVITY_INSTANCE_ACCENT_COLORS,
  ANTIGRAVITY_INSTANCE_AUTH_METHODS,
  ANTIGRAVITY_INSTANCE_ID_PATTERN,
  DEFAULT_ANTIGRAVITY_INSTANCE_ID,
  instanceAuthMethodUsesOAuth,
  type AntigravityInstanceAccentColor,
  type AntigravityInstanceAuthMethod,
  type AntigravityInstanceConfig
} from '../../../../../../shared/agent-accounts/antigravity/antigravity-instance-types'
import { Button } from '../../../ui/button'
import { DialogFooter } from '../../../ui/dialog'
import { Input } from '../../../ui/input'
import { Label } from '../../../ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../ui/select'
import { cn } from '@/lib/class-names'
import {
  antigravityInstanceAccentDotClass,
  normalizeAntigravityAccentColor,
  slugifyAntigravityInstanceId
} from './antigravity-instance-display'

const UNBOUND_ACCOUNT_VALUE = '__none__'

function parseAuthMethod(value: string): AntigravityInstanceAuthMethod {
  return ANTIGRAVITY_INSTANCE_AUTH_METHODS.find((method) => method === value) ?? 'oauth-personal'
}

function authMethodLabel(method: AntigravityInstanceAuthMethod): string {
  switch (method) {
    case 'oauth-personal':
      return 'Google account'
    case 'oauth-business':
      return 'Google Workspace'
    case 'gemini-api-key':
      return 'Gemini API key'
    case 'agent-platform':
      return 'Google Cloud (Vertex)'
  }
}

export function AntigravityInstanceDialogForm({
  owner,
  editing,
  existingIds,
  accounts,
  onClose,
  onSave
}: {
  owner: RuntimeClientTarget
  editing: AntigravityInstanceConfig | null
  existingIds: ReadonlySet<string>
  accounts: readonly AntigravityAccountSummary[]
  onClose: () => void
  onSave: (instance: AntigravityInstanceConfig) => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [displayName, setDisplayName] = useState(editing?.displayName ?? '')
  const [id, setId] = useState(editing?.id ?? '')
  const [idEdited, setIdEdited] = useState(Boolean(editing))
  const [accentColor, setAccentColor] = useState<AntigravityInstanceAccentColor>(() =>
    normalizeAntigravityAccentColor(editing?.accentColor)
  )
  const [authMethod, setAuthMethod] = useState<AntigravityInstanceAuthMethod>(
    editing?.authMethod ?? 'oauth-personal'
  )
  const [accountId, setAccountId] = useState<string>(editing?.accountId ?? UNBOUND_ACCOUNT_VALUE)
  const [gcpProject, setGcpProject] = useState(editing?.gcpProject ?? '')
  const [gcpLocation, setGcpLocation] = useState(editing?.gcpLocation ?? '')
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [apiKeyConfigured, setApiKeyConfigured] = useState<boolean | null>(() =>
    editing && (editing.authMethod === 'gemini-api-key' || editing.apiKeyRef) ? null : false
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!editing || (editing.authMethod !== 'gemini-api-key' && !editing.apiKeyRef)) {
      return
    }
    let cancelled = false
    const ref = editing.apiKeyRef ?? `instance-${editing.id}`
    void callRuntimeRpc<{ configured: boolean }>(
      owner,
      'accounts.antigravityInstanceApiKeyStatus',
      { apiKeyRef: ref }
    )
      .then((res) => {
        if (!cancelled) {
          setApiKeyConfigured(res.configured)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setApiKeyConfigured(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [editing, owner])

  const trimmedId = id.trim()
  const trimmedName = displayName.trim()
  const usesOAuth = instanceAuthMethodUsesOAuth(authMethod)

  const validate = (): string | null => {
    if (!trimmedName) {
      return t('accounts.antigravity.instances.nameRequired', 'Enter an instance name.')
    }
    if (!trimmedId) {
      return t('accounts.antigravity.instances.idRequired', 'Enter an instance ID.')
    }
    if (trimmedId === DEFAULT_ANTIGRAVITY_INSTANCE_ID) {
      return t(
        'accounts.antigravity.instances.idReserved',
        '"antigravity" is reserved for the default instance.'
      )
    }
    if (!ANTIGRAVITY_INSTANCE_ID_PATTERN.test(trimmedId)) {
      return t(
        'accounts.antigravity.instances.idInvalid',
        'Use letters, numbers, hyphens, or underscores.'
      )
    }
    if (!editing && existingIds.has(trimmedId)) {
      return t('accounts.antigravity.instances.idDuplicate', 'An instance with this ID exists.')
    }
    return null
  }

  const handleClearKey = async () => {
    const ref = editing?.apiKeyRef ?? `instance-${trimmedId}`
    if (!ref) {
      return
    }
    setSaving(true)
    setError(null)
    try {
      await callRuntimeRpc(owner, 'accounts.antigravityInstanceApiKeyClear', { apiKeyRef: ref })
      setApiKeyConfigured(false)
      setApiKeyInput('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not remove API key.')
    } finally {
      setSaving(false)
    }
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    const validationError = validate()
    if (validationError) {
      setError(validationError)
      return
    }
    setSaving(true)
    setError(null)
    try {
      const apiKeyRef =
        authMethod === 'gemini-api-key'
          ? (editing?.apiKeyRef ?? `instance-${trimmedId}`)
          : undefined
      if (authMethod === 'gemini-api-key' && apiKeyInput.trim()) {
        await callRuntimeRpc(owner, 'accounts.antigravityChatApiKeySave', {
          apiKey: apiKeyInput.trim(),
          apiKeyRef
        })
      }
      const next: AntigravityInstanceConfig = {
        id: editing?.id ?? trimmedId,
        displayName: trimmedName,
        accentColor,
        enabled: editing?.enabled ?? true,
        authMethod,
        ...(usesOAuth && accountId !== UNBOUND_ACCOUNT_VALUE ? { accountId } : {}),
        ...(apiKeyRef ? { apiKeyRef } : {}),
        ...(authMethod === 'agent-platform' && gcpProject.trim()
          ? { gcpProject: gcpProject.trim() }
          : {}),
        ...(authMethod === 'agent-platform' && gcpLocation.trim()
          ? { gcpLocation: gcpLocation.trim() }
          : {})
      }
      await onSave(next)
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save instance.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="agy-instance-name">
          {t('accounts.antigravity.instances.nameLabel', 'Display name')}
        </Label>
        <Input
          id="agy-instance-name"
          value={displayName}
          placeholder={t('accounts.antigravity.instances.namePlaceholder', 'Work / Neon')}
          autoFocus
          disabled={saving}
          onChange={(event) => {
            const value = event.target.value
            setDisplayName(value)
            if (!editing && !idEdited) {
              setId(slugifyAntigravityInstanceId(value))
            }
          }}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="agy-instance-id">
          {t('accounts.antigravity.instances.idLabel', 'Instance ID')}
        </Label>
        <Input
          id="agy-instance-id"
          variant="code"
          value={id}
          placeholder={t('accounts.antigravity.instances.idPlaceholder', 'work')}
          disabled={saving || Boolean(editing)}
          onChange={(event) => {
            setIdEdited(true)
            setId(event.target.value)
          }}
        />
      </div>

      <div className="space-y-1.5">
        <Label>{t('accounts.antigravity.instances.colorLabel', 'Color badge')}</Label>
        <div className="flex items-center gap-2">
          {ANTIGRAVITY_INSTANCE_ACCENT_COLORS.map((color) => {
            const selected = accentColor === color
            return (
              <button
                key={color}
                type="button"
                aria-label={color}
                aria-pressed={selected}
                disabled={saving}
                onClick={() => setAccentColor(color)}
                className={cn(
                  'flex size-6 items-center justify-center rounded-full border transition-shadow',
                  selected
                    ? 'border-foreground ring-2 ring-ring/50'
                    : 'border-border hover:border-foreground/50'
                )}
              >
                <span
                  className={cn('size-3 rounded-full', antigravityInstanceAccentDotClass(color))}
                />
              </button>
            )
          })}
        </div>
      </div>

      <div className="space-y-1.5">
        <Label>{t('accounts.antigravity.instances.authLabel', 'Authentication')}</Label>
        <Select
          value={authMethod}
          disabled={saving}
          onValueChange={(value) => setAuthMethod(parseAuthMethod(value))}
        >
          <SelectTrigger className="w-full" size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ANTIGRAVITY_INSTANCE_AUTH_METHODS.map((method) => (
              <SelectItem key={method} value={method}>
                {authMethodLabel(method)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {usesOAuth ? (
        <div className="space-y-1.5">
          <Label>{t('accounts.antigravity.instances.accountLabel', 'Bound account')}</Label>
          <Select value={accountId} disabled={saving} onValueChange={setAccountId}>
            <SelectTrigger className="w-full" size="sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={UNBOUND_ACCOUNT_VALUE}>
                {t('accounts.antigravity.instances.unassigned', 'Not bound yet')}
              </SelectItem>
              {accounts.map((account) => (
                <SelectItem key={account.id} value={account.id}>
                  {account.email ?? account.id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}

      {authMethod === 'gemini-api-key' ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="agy-instance-api-key">
              {t('accounts.antigravity.instances.apiKeyLabel', 'Gemini API key')}
            </Label>
            {apiKeyConfigured ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={saving}
                onClick={() => void handleClearKey()}
              >
                {t('accounts.antigravity.instances.clearKey', 'Remove saved key')}
              </Button>
            ) : null}
          </div>
          <Input
            id="agy-instance-api-key"
            type="password"
            value={apiKeyInput}
            disabled={saving}
            placeholder={
              apiKeyConfigured
                ? t(
                    'accounts.antigravity.instances.apiKeySavedPlaceholder',
                    'Saved key kept unless replaced'
                  )
                : t('accounts.antigravity.instances.apiKeyPlaceholder', 'AIza...')
            }
            onChange={(event) => setApiKeyInput(event.target.value)}
          />
        </div>
      ) : null}

      {authMethod === 'agent-platform' ? (
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="agy-instance-gcp-project">
              {t('accounts.antigravity.instances.gcpProject', 'Project ID')}
            </Label>
            <Input
              id="agy-instance-gcp-project"
              value={gcpProject}
              disabled={saving}
              placeholder={t(
                'accounts.antigravity.instances.gcpProjectPlaceholder',
                'my-gcp-project'
              )}
              onChange={(event) => setGcpProject(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="agy-instance-gcp-location">
              {t('accounts.antigravity.instances.gcpLocation', 'Location')}
            </Label>
            <Input
              id="agy-instance-gcp-location"
              value={gcpLocation}
              disabled={saving}
              placeholder={t(
                'accounts.antigravity.instances.gcpLocationPlaceholder',
                'us-central1'
              )}
              onChange={(event) => setGcpLocation(event.target.value)}
            />
          </div>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>
          {t('common.cancel', 'Cancel')}
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? <Loader2 className="size-3.5 animate-spin" /> : null}
          {editing
            ? t('accounts.antigravity.instances.save', 'Save instance')
            : t('accounts.antigravity.instances.add', 'Add instance')}
        </Button>
      </DialogFooter>
    </form>
  )
}

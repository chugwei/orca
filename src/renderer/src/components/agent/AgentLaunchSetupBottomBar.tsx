import type { ReactNode, RefObject } from 'react'
import type { SessionOptionDescriptor } from '../../../../shared/native-chat/input/native-chat-session-options'
import type {
  AgentPickerDraft,
  AgentPickerEntry
} from '../../../../shared/agent-launch/picker/agent-launch-picker'
import {
  acceptAgentPickerArguments,
  type AgentPickerEdit
} from '../../../../shared/agent-launch/picker/agent-launch-picker-edits'
import { NativeChatSessionOptionRows } from '../native-chat/session/options/controls/NativeChatSessionOptionRows'
import { AgentLaunchSetupFooter, type AgentLaunchSetupFooterHandle } from './AgentLaunchSetupFooter'
import { AgentLaunchSetupPermission } from './AgentLaunchSetupPermission'
import { AgentPickerChoiceRows, type AgentPickerChoice } from './agent-picker-search-rows'

type AgentLaunchSetupBottomBarProps = {
  entry: AgentPickerEntry
  draft: AgentPickerDraft
  optionRows: readonly SessionOptionDescriptor[]
  currentModel?: string
  installed: boolean
  searching: boolean
  mode: 'select' | 'launch'
  disabled: boolean
  terminalBlocked?: boolean
  choices: readonly AgentPickerChoice[]
  choiceList: RefObject<HTMLDivElement | null>
  footer: RefObject<AgentLaunchSetupFooterHandle | null>
  focusSearch: () => void
  editDraft: (edit: AgentPickerEdit) => void
  getDraft: () => AgentPickerDraft | undefined
  onUse: (draft: AgentPickerDraft) => boolean | void | Promise<boolean>
  children?: ReactNode
}

export function AgentLaunchSetupBottomBar({
  entry,
  draft,
  optionRows,
  currentModel,
  installed,
  searching,
  mode,
  disabled,
  terminalBlocked,
  choices,
  choiceList,
  footer,
  focusSearch,
  editDraft,
  getDraft,
  onUse,
  children
}: AgentLaunchSetupBottomBarProps): React.JSX.Element {
  return (
    <>
      {optionRows.length ? (
        <div className="flex min-h-9 min-w-0 shrink-0 items-center border-t border-border px-2.5 py-1.5">
          <div className="min-w-0 flex-1">
            <NativeChatSessionOptionRows
              options={optionRows}
              shownReason={null}
              pendingIds={new Set()}
              divided={false}
              layout="inline"
              onSet={(option, value) => {
                if (entry.textGeneration && value === 'arguments') {
                  return
                }
                editDraft(
                  option.id === 'fastMode' || option.id === 'serviceTier'
                    ? { kind: 'speed', key: option.id, value: String(value), model: currentModel }
                    : { kind: 'choice', patch: { options: { [option.id]: String(value) } } }
                )
              }}
              onAction={() => {}}
            />
          </div>
        </div>
      ) : null}
      {mode === 'select' ? (
        <>
          {installed && !searching ? (
            <AgentLaunchSetupPermission {...{ entry, draft, disabled }} onEdit={editDraft} />
          ) : null}
          {installed || searching ? children : null}
          {choices.length && !searching ? (
            <AgentPickerChoiceRows
              ref={choiceList}
              choices={choices}
              disabled={disabled}
              onLeaveUp={focusSearch}
            />
          ) : null}
        </>
      ) : (
        <AgentLaunchSetupFooter
          ref={footer}
          entry={entry}
          terminalBlocked={terminalBlocked}
          disabled={disabled}
          onLaunch={(surface, prompt) => {
            const current = getDraft()
            return current
              ? onUse({
                  ...acceptAgentPickerArguments(entry, current),
                  surface,
                  ...(prompt ? { prompt } : {})
                })
              : false
          }}
        />
      )}
    </>
  )
}

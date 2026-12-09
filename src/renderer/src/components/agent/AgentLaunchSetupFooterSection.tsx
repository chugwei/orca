import type { ReactNode, RefObject } from 'react'
import { AgentPickerChoiceRows, focusSetupSearch } from './agent-picker-search-rows'
import {
  AgentLaunchSetupFooter,
  AgentLaunchSetupOptionBar,
  AgentLaunchSetupSelectFooter,
  type AgentLaunchSetupFooterHandle
} from './AgentLaunchSetupFooter'
import {
  acceptAgentPickerArguments,
  type AgentPickerEdit
} from '../../../../shared/agent-launch/picker/agent-launch-picker-edits'
import type {
  AgentPickerDraft,
  AgentPickerEntry,
  AgentPickerSurface
} from '../../../../shared/agent-launch/picker/agent-launch-picker'
import type { AgentLaunchSetupSearch } from './agent-picker-search-rows'
import type { useAgentLaunchSetupState } from './agent-launch-setup-state'

export function AgentLaunchSetupFooterSection({
  mode,
  entry,
  draft,
  optionRows,
  currentModel,
  installed,
  searching,
  disabled,
  isSwitcher,
  effortSlot,
  density,
  choices,
  choiceList,
  modelList,
  footer,
  terminalBlocked,
  editDraft,
  getDraft,
  onUse,
  children
}: {
  mode: 'launch' | 'select'
  entry: AgentPickerEntry
  draft: AgentPickerDraft
  optionRows: ReturnType<typeof useAgentLaunchSetupState>['optionRows']
  currentModel: string | undefined
  installed: boolean
  searching: boolean
  disabled?: boolean
  isSwitcher: boolean
  effortSlot?: HTMLElement | null
  density: 'model' | 'switcher'
  choices: NonNullable<AgentLaunchSetupSearch['choices']>
  choiceList: RefObject<HTMLDivElement | null>
  modelList: RefObject<HTMLDivElement | null>
  footer: RefObject<AgentLaunchSetupFooterHandle | null>
  terminalBlocked?: boolean
  editDraft: (edit: AgentPickerEdit) => void
  getDraft: () => AgentPickerDraft | undefined
  onUse: (draft: AgentPickerDraft) => boolean | void | Promise<boolean>
  children?: ReactNode
}) {
  if (mode === 'select') {
    return (
      <>
        <AgentLaunchSetupSelectFooter
          {...{ entry, draft, optionRows, currentModel, installed, searching, disabled }}
          effortSlot={isSwitcher ? null : effortSlot}
          density={density}
          onEdit={editDraft}
        >
          {children}
        </AgentLaunchSetupSelectFooter>
        {choices.length && !searching ? (
          <AgentPickerChoiceRows
            ref={choiceList}
            {...{ choices, disabled }}
            onLeaveUp={() => focusSetupSearch(modelList.current)}
          />
        ) : null}
      </>
    )
  }
  return (
    <>
      {installed && !searching && optionRows.length > 0 ? (
        <div className="shrink-0 px-2.5 py-1.5">
          <AgentLaunchSetupOptionBar {...{ entry, optionRows, currentModel }} onEdit={editDraft} />
        </div>
      ) : null}
      <AgentLaunchSetupFooter
        ref={footer}
        entry={entry}
        terminalBlocked={terminalBlocked}
        disabled={disabled}
        onLaunch={(surface: AgentPickerSurface, prompt?: string) => {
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
    </>
  )
}

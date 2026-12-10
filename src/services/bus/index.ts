import { emit, emitTo } from '@tauri-apps/api/event'

import { OPEN_CUSTOM_GROUPS_EVENT, TEST_ALL_EVENT } from './create-bus-handlers'

export const emitOpenCustomGroups = () =>
  emitTo('main', OPEN_CUSTOM_GROUPS_EVENT)

export { useEventBus } from './use-event-bus'

/** The only emitter of the frontend-internal test-all event. */
export const emitTestAll = () => {
  void emit(TEST_ALL_EVENT)
}

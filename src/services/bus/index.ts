import { emit, emitTo } from '@tauri-apps/api/event'

import {
  OPEN_TRAY_PAGE_EVENT,
  TEST_ALL_EVENT,
  type TrayPage,
} from './create-bus-handlers'

export type { TrayPage } from './create-bus-handlers'

export const emitOpenTrayPage = (page: TrayPage) =>
  emitTo('main', OPEN_TRAY_PAGE_EVENT, page)

// A newly restored main window cannot receive events until its webview has loaded.
const pendingPage = 'tray-requested-page'
export function requestPageOnRestore(page?: TrayPage) {
  if (page) localStorage.setItem(pendingPage, page)
  else localStorage.removeItem(pendingPage)
}

export function consumePageOnRestore() {
  const page = localStorage.getItem(pendingPage)
  if (page) localStorage.removeItem(pendingPage)
  if (page === 'home' || page === 'groups' || page === 'lines') return page
}

export { useEventBus } from './use-event-bus'

/** The only emitter of the frontend-internal test-all event. */
export const emitTestAll = () => {
  void emit(TEST_ALL_EVENT)
}

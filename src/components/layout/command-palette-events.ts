export const OPEN_COMMAND_PALETTE_EVENT = 'super-clash:open-command-palette'

export const openCommandPalette = () => {
  window.dispatchEvent(new CustomEvent(OPEN_COMMAND_PALETTE_EVENT))
}

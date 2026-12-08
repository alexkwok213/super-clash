import { createContext, use } from 'react'

export const TabActiveContext = createContext(true)

export const useIsTabActive = () => use(TabActiveContext)

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

export type HelpTab = 'audience' | 'bidder' | 'seller' | 'admin';

interface UIState {
  aboutOpen: boolean;
  helpOpen: boolean;
  helpTab: HelpTab;
  openAbout: () => void;
  openHelp: (tab?: HelpTab) => void;
  setHelpTab: (tab: HelpTab) => void;
  closeAll: () => void;
}

const UIContext = createContext<UIState | null>(null);

export function UIProvider({ children }: { children: ReactNode }) {
  const [aboutOpen, setAbout] = useState(false);
  const [helpOpen, setHelp] = useState(false);
  const [helpTab, setHelpTab] = useState<HelpTab>('bidder');

  const openAbout = useCallback(() => {
    setHelp(false);
    setAbout(true);
  }, []);
  const openHelp = useCallback((tab?: HelpTab) => {
    setAbout(false);
    if (tab) setHelpTab(tab);
    setHelp(true);
  }, []);
  const closeAll = useCallback(() => {
    setAbout(false);
    setHelp(false);
  }, []);

  const value = useMemo(
    () => ({ aboutOpen, helpOpen, helpTab, openAbout, openHelp, setHelpTab, closeAll }),
    [aboutOpen, helpOpen, helpTab, openAbout, openHelp, closeAll],
  );
  return <UIContext.Provider value={value}>{children}</UIContext.Provider>;
}

export function useUI(): UIState {
  const ctx = useContext(UIContext);
  if (!ctx) throw new Error('useUI must be used inside <UIProvider>');
  return ctx;
}

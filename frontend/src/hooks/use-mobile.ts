import * as React from 'react';

const MOBILE_BREAKPOINT = 768;

export function useIsMobile() {
  const [isMobile, setIsMobile] = React.useState<boolean | undefined>(
    undefined,
  );

  React.useEffect(() => {
    const mql = window.matchMedia?.(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`);
    const onChange = () => {
      setIsMobile(window.innerWidth < MOBILE_BREAKPOINT);
    };
    mql?.addEventListener('change', onChange);
    setIsMobile(window.innerWidth < MOBILE_BREAKPOINT);
    return () => mql?.removeEventListener('change', onChange);
  }, []);

  // undefined means the breakpoint has not resolved yet (the pre-effect
  // first render); consumers that only need a layout hint may treat it as
  // desktop, but consumers whose render correctness depends on the
  // breakpoint — like the PDF viewer's zoom default — must gate on it.
  return isMobile;
}

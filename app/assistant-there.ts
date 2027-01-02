import { useEffect, useState } from 'react';

const LONGEST = 2000; // milliseconds: a slow or broken assistant must not keep the building away

/**
 * False until the assistant is in the page (public/site.js says so), or two seconds have gone by. A 3D view draws its
 * first picture after that: without a graphics card that one picture takes more than a second, and the assistant,
 * which needs a tenth of that, would come after it.
 */
export function useAssistantThere() {
  const [there, setThere] = useState(false);
  useEffect(() => {
    const go = () => setThere(true), late = setTimeout(go, document.querySelector('#agent-app:not([data-settled])') ? LONGEST : 0);
    window.addEventListener('modelshop:assistant', go);
    return () => { clearTimeout(late); window.removeEventListener('modelshop:assistant', go); };
  }, []);
  return there;
}

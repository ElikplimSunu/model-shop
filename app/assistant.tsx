'use client';

import { memo, useEffect } from 'react';
import { BASE } from '@/lib/site';

/**
 * The assistant's mount, from the agentify-website skill (templates/assistant-section.html). public/site.js boots
 * the browser runtime into it once React has drawn the page, and the runtime fills the data-ns-slot boxes itself,
 * so React must never redraw them: no props, no state, and the root layout keeps it across pages.
 */
function Assistant() {
  useEffect(() => {
    if (document.querySelector('script[data-assistant]')) return; // once per visit, also under React's double effects in dev
    const s = Object.assign(document.createElement('script'), { type: 'module', src: `${BASE}/site.js` });
    s.dataset.assistant = '';
    document.head.append(s);
  }, []);
  return (
    <details className="assistant">
      <summary>Ask Model Shop</summary>
      <section aria-label="Ask Model Shop">
        <p className="intro">Reads and changes the building on the Buildings page: its sizes, the samples, the roof, single floors, and undo. It can also say what to check in a drawing that was read. Your messages, the building&apos;s numbers and the reader&apos;s notes go to the AI provider you pick in the settings below.</p>
        <p id="assistant-status" role="status">Connecting the assistant… If this message stays, the assistant could not load. You can still use the page directly.</p>
        <div id="agent-app">
          <div data-ns-slot="header" />
          <div data-ns-slot="chat" />
          <div data-ns-slot="agents" />
          <div data-ns-slot="settings" />
        </div>
      </section>
    </details>
  );
}

export default memo(Assistant);

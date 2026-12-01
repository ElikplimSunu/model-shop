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
      <summary className="mono">Ask Model Shop</summary>
      <section aria-labelledby="assistant-heading">
        <h2 id="assistant-heading" className="label"><b>·</b>Ask Model Shop</h2>
        <p className="hint">On the Buildings page it reads the building on screen, answers questions about its sizes, switches samples, changes the numbers, lifts the roof and shows single floors. It can undo its own changes.</p>
        <p className="hint">Your messages and the building&apos;s numbers go to the AI provider you choose in the settings below.</p>
        <p id="assistant-status" className="hint" role="status">Connecting the assistant… If this message stays, the assistant could not load. You can still use the page directly.</p>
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

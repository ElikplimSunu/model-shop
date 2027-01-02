import { BASE } from '@/lib/site';

/**
 * The assistant's mount, from the agentify-website skill (templates/assistant-section.html). It is part of the page's
 * own HTML, and public/site.js boots the browser runtime into it as soon as that HTML is there: before React, and before
 * the 3D view, which keeps a computer without a graphics card busy for seconds. The runtime fills the data-ns-slot
 * boxes itself, so React must never look inside: to React this is one piece of HTML, and the root layout keeps it
 * across pages.
 */
const PANEL = `
<summary>Ask Model Shop</summary>
<section aria-label="Ask Model Shop">
  <p class="intro">Draws a building from your words and leads you through it. It also changes the one on the Buildings page (sizes, roof, surfaces, furniture) and says what to check in a drawing that was read. Your messages, the building’s numbers and the reader’s notes go to the AI provider you pick in the settings below.</p>
  <p id="assistant-status" role="status">Connecting the assistant… If this message stays, the assistant could not load. You can still use the page directly.</p>
  <div id="agent-app">
    <div data-ns-slot="header"></div>
    <div data-ns-slot="chat"></div>
    <div data-ns-slot="agents"></div>
    <div data-ns-slot="settings"></div>
  </div>
</section>`;

/**
 * Every file that public/site.js brings in on the way to a working panel. They ask for each other in turn, and named
 * here they come all at once. app/assistant.test.tsx follows the files themselves and says when this list is out of date.
 */
export const PARTS = [
  ...['index', 'engine', 'trace', 'ui', 'kernel', 'hocon', 'actions', 'byok', 'openrouter-connect', 'otari-connect', 'llm', 'sandbox', 'remote', 'runner', 'mcp', 'model',
    'cruse', 'execution-stream', 'turn-control', 'action-transport', 'web-crypto', 'cruse-render', 'turn-status', 'in-use-line', 'enter-key', 'trusted-types',
    'provider-error', 'provider-http-error', 'form-actions', 'discovered-actions'].map((name) => `runtime/${name}.js`),
  'runtime/generated/graph.gen.mjs', 'runtime/generated/validation.gen.mjs', 'site-actions.js',
];

export default function Assistant() {
  return (
    <>
      {PARTS.map((file) => <link key={file} rel="modulepreload" href={`${BASE}/${file}`} />)}
      <details className="assistant" suppressHydrationWarning dangerouslySetInnerHTML={{ __html: PANEL }} />
      <script type="module" defer src={`${BASE}/site.js`} />
    </>
  );
}

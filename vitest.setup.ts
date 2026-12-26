import '@testing-library/jest-dom';
import { vi } from 'vitest';

// Mock URL.createObjectURL for file preview tests
global.URL.createObjectURL = vi.fn(() => 'blob:mock-url');
global.URL.revokeObjectURL = vi.fn();

// jsdom has no screen to measure: every page test runs as on a desktop, in the light look
globalThis.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia;

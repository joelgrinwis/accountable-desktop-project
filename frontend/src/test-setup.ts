import { cleanup } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach } from "vitest";

// jsdom keeps storage and the page's own element between tests, so one test's mode
// would otherwise carry into the next.
afterEach(() => {
  cleanup();
  // Sonner gives each new Toaster the messages still showing, which would carry one test's into the next.
  toast.dismiss();
  localStorage.clear();
  delete document.documentElement.dataset.mode;
  document.documentElement.style.colorScheme = "";
});

// jsdom leaves these out, and Radix, cmdk and Sonner call them.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= () => undefined;
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.setPointerCapture ??= () => undefined;

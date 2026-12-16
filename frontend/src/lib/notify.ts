import { toast, type ExternalToast } from "sonner";

type Show = (message: string, options?: ExternalToast) => void;

/** Shows a message at the bottom of the page. */
export type Notify = { success: Show; error: Show };

const NOTIFY: Notify = {
  success: (...message) => void toast.success(...message),
  error: (...message) => void toast.error(...message),
};

export function useNotify(): Notify {
  return NOTIFY;
}

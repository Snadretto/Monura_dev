// Only in-memory DOM baselines, scoped to one mounted household workspace.
// Filters outside editors/forms do not create drafts. An unchanged or removed
// editor stops being dirty; uncertain persistence is deliberately conservative.
type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const selector = 'form input, form select, form textarea, [data-household-draft] input, [data-household-draft] select, [data-household-draft] textarea';
function value(control: Control): string {
  if (control instanceof HTMLInputElement && ["checkbox", "radio"].includes(control.type)) return String(control.checked);
  if (control instanceof HTMLInputElement && control.type === "file") return Array.from(control.files || []).map(file => `${file.name}:${file.size}:${file.lastModified}`).join("|");
  if (control instanceof HTMLSelectElement && control.multiple) return JSON.stringify(Array.from(control.selectedOptions, option => option.value));
  return control.value;
}
export function createHouseholdDraftGuard() {
  const baselines = new Map<Control, string>();
  const structural = new Set<Element>();
  const touched = new Set<Control>();
  let root: HTMLElement | null = null;
  function scan() {
    root?.querySelectorAll<Control>(selector).forEach(control => {
      if (!baselines.has(control)) baselines.set(control, value(control));
    });
    for (const control of baselines.keys()) if (!root?.contains(control)) { baselines.delete(control); touched.delete(control); }
    for (const scope of structural) if (!root?.contains(scope)) structural.delete(scope);
  }
  return {
    attach(element: HTMLElement) {
      root = element;
      scan();
      const observer = new MutationObserver(scan);
      observer.observe(element, { childList: true, subtree: true });
      const edit = (event: Event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.matches(selector)) {
          const control = target as Control;
          if (event.type === "focusin" && !touched.has(control)) baselines.set(control, value(control));
          if (["input", "change"].includes(event.type)) touched.add(control);
        }
        const button = target.closest('[data-household-edit]');
        const scope = button?.closest('form, [data-household-draft]');
        if (event.type === "click" && scope) structural.add(scope);
      };
      const events = ["click", "focusin", "input", "change"];
      events.forEach(event => element.addEventListener(event, edit, true));
      return () => { observer.disconnect(); events.forEach(event => element.removeEventListener(event, edit, true)); root = null; baselines.clear(); structural.clear(); touched.clear(); };
    },
    hasChanges() {
      scan();
      return structural.size > 0 || Array.from(touched).some(control => value(control) !== baselines.get(control));
    }
  };
}

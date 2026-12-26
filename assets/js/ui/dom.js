import { setIcon } from "./icons.js?v=0.6.0";

export const byId = (id) => document.getElementById(id);

/** Creates an element. Text is always set as text, so user content can never become markup. */
export function el(tag, { className, text, icon, on, data, ...attributes } = {}, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  if (data) Object.assign(node.dataset, data);
  Object.entries(attributes).forEach(([name, value]) => {
    if (value === true) node.setAttribute(name, "");
    else if (value !== false && value !== null && value !== undefined) node.setAttribute(name, value);
  });
  Object.entries(on ?? {}).forEach(([type, listener]) => node.addEventListener(type, listener));
  node.append(...children.filter(Boolean));
  if (icon) setIcon(node, icon);
  return node;
}

export function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

/** Runs an async action with its button disabled, and says so to assistive technology. */
export async function whileBusy(button, action) {
  if (button.getAttribute("aria-busy") === "true") return undefined;
  button.setAttribute("aria-busy", "true");
  try {
    return await action();
  } finally {
    button.removeAttribute("aria-busy");
  }
}

/**
 * Keeps a list in step with its data while reusing rows, so focus, hover, and running animations survive
 * updates. New rows animate in; the first fill is staggered.
 */
export function syncList(container, items, { key, create, update }) {
  const existing = new Map([...container.children].map((node) => [node.dataset.key, node]));
  const firstFill = existing.size === 0;
  items.forEach((item, index) => {
    const id = String(key(item));
    let node = existing.get(id);
    if (!node) {
      node = create(item);
      node.dataset.key = id;
      node.classList.add("is-new");
      node.style.setProperty("--order", firstFill ? Math.min(index, 10) : 0);
      node.addEventListener("animationend", () => node.classList.remove("is-new"), { once: true });
    }
    existing.delete(id);
    update(node, item);
    if (container.children[index] !== node) container.insertBefore(node, container.children[index] ?? null);
  });
  existing.forEach((node) => node.remove());
}

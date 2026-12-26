// Small DOM double shared by console state tests and offline verification.
export class Element {
  constructor(tag = 'div') {
    this.style = {setProperty: (k,v) => { this.style[k] = v; }};
    this.dataset = {};
    this.tag = tag; this.children = []; this.events = {};
    this.textContent = ''; this.value = ''; this.hidden = true;
    this.disabled = false; this.checked = false; this.open = false;
    this.returnValue = ''; this.className = ''; this.attrs = {};
    const classes = new Set();
    this.classList = {
      add: k => classes.add(k), remove: k => classes.delete(k),
      contains: k => classes.has(k),
      toggle: (k, enabled) => enabled ? classes.add(k) : classes.delete(k),
    };
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; this.innerHTML = ''; }
  scrollIntoView() { this.scrolled = true; }
  addEventListener(name, handler) { this.events[name] = handler; }
  fire(name) { return this.events[name]?.({preventDefault(){}}); }
  setAttribute(name, value) { this.attrs[name] = value; }
  querySelectorAll(tag) { return this.children.flatMap(e => [
    ...(e.tag === tag ? [e] : []), ...e.querySelectorAll(tag),
  ]); }
  showModal() { this.open = true; }
  close(value) { this.open = false; this.returnValue = value; return this.fire('close'); }
}

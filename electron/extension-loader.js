// Puts the styles and scripts of the extensions that are on into this window.
// What a script of an extension may use is the object the window offers for it,
// see docs/extensions.md. The window waits for load() before it shows itself,
// so an extension's views and settings are there from the start.
(() => {
  const arrived = (node) => new Promise((resolve) => {
    node.addEventListener('load', resolve);
    // One broken file must not keep the window from opening.
    node.addEventListener('error', () => { console.error(`Extension file missing: ${node.src || node.href}`); resolve(); });
    document.head.append(node);
  });

  const icons = {};

  function load(page) {
    const api = window.notype;
    const list = (api && api.extensionAssets && api.extensionAssets(page)) || [];
    const files = [];
    for (const { id, icon, styles, scripts } of list) {
      if (icon) icons[id] = icon;
      for (const href of styles) files.push(arrived(Object.assign(document.createElement('link'), { rel: 'stylesheet', href })));
      // async = false: they run in this order.
      for (const src of scripts) files.push(arrived(Object.assign(document.createElement('script'), { src, async: false })));
    }
    return Promise.all(files);
  }

  // The icon from its folder, in the colour of the text around it. Without one
  // it gets the piece of a puzzle that stands for all of them.
  const PLAIN = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/><path d="M16.75 4v6.5M13.5 7.25H20"/></svg>';
  const drawn = (icon) => (/^data:image\/svg\+xml;base64,[\w+/=]+$/.test(icon || '')
    ? `<span class="ext-mask" style="--icon:url(${icon})" aria-hidden="true"></span>` : PLAIN);

  window.NoTypeExtensions = { load, drawn, iconOf: (id) => drawn(icons[id]) };
})();

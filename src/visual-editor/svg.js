const SVG_NS = 'http://www.w3.org/2000/svg';

/** Build an SVG DOM tree with createElementNS so SVG markup strings are never assigned to DOM properties. */
function createSvgElement(doc, attrs = {}, children = []) {
  const owner = doc || document;
  const svg = owner.createElementNS(SVG_NS, 'svg');
  for (const [key, value] of Object.entries(attrs)) {
    if (value !== undefined && value !== null) svg.setAttribute(key, String(value));
  }
  for (const [tag, childAttrs] of children) {
    const node = owner.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(childAttrs || {})) {
      if (value !== undefined && value !== null) node.setAttribute(key, String(value));
    }
    svg.appendChild(node);
  }
  return svg;
}

module.exports = { createSvgElement };

/* ---------- Hilbert space-filling curve ---------- */
// A Hilbert curve threads every cell of a 2^order x 2^order grid in an order where steps ADJACENT along
// the curve are ADJACENT in the plane — a linearization of 2D space that preserves locality far better than
// row-major scanning. That's the useful property for walking an image in a cluster-preserving order (ahead
// of compression, or to order a progressive thumbnail so early bytes cover the whole frame coarsely rather
// than just the top rows). Canonical bit-twiddling algorithm; a pure bijection, additive.
function hilbertRot(n, p, rx, ry){
  if(ry === 0){
    if(rx === 1){ p.x = n - 1 - p.x; p.y = n - 1 - p.y; }
    const t = p.x; p.x = p.y; p.y = t;   // reflect the quadrant
  }
}
// (x,y) -> distance d along the curve.
function hilbertXY2D(order, x, y){
  const n = 1 << order;
  const p = { x, y };
  let d = 0;
  for(let s = n >> 1; s > 0; s >>= 1){
    const rx = (p.x & s) > 0 ? 1 : 0;
    const ry = (p.y & s) > 0 ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);
    hilbertRot(n, p, rx, ry);
  }
  return d;
}
// distance d -> (x,y).
function hilbertD2XY(order, d){
  const n = 1 << order;
  const p = { x: 0, y: 0 };
  let t = d;
  for(let s = 1; s < n; s <<= 1){
    const rx = 1 & (t >> 1);
    const ry = 1 & (t ^ rx);
    hilbertRot(s, p, rx, ry);
    p.x += s * rx;
    p.y += s * ry;
    t >>= 2;
  }
  return { x: p.x, y: p.y };
}
// Parameter introspection for an order-`order` Hilbert curve: the grid side (2^order), the cell count
// (4^order) and the largest valid distance (cells - 1). Handy for sizing a walk without recomputing.
function hilbertParams(order) {
  const side = 1 << order;
  return { order, side, cells: side * side, maxD: side * side - 1 };
}

// Bounds guards for the two mappings: coordinates must lie in [0,side) and a distance in [0,side^2).
const hilbertInBounds = (order, x, y) => { const side = 1 << order; return x >= 0 && y >= 0 && x < side && y < side; };
const hilbertDInBounds = (order, d) => d >= 0 && d < (1 << order) * (1 << order);

